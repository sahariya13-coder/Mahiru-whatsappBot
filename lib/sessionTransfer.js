/**
 * Mahiru encrypted session transfer (host migration without file upload).
 *
 * Why: Altare GitHub apps have no Files tab / SFTP (docs.altare.gg/platform/
 * connecting: "Apps deployed from GitHub ... don't have SFTP") and env vars
 * are capped at 200 vars / 32 KB total (docs.altare.gg/apps), far too small
 * for a Baileys multi-file session (~2240 files). So the session travels as
 * ONE AES-256-GCM encrypted bundle through Telegram (existing owner bot) or
 * any HTTPS URL (e.g. an Altare U3 presigned URL), and is imported at
 * startup BEFORE any WhatsApp socket is created.
 *
 * Safety rules:
 * - Session files NEVER go to GitHub, chat logs, or console logs. Only
 *   counts/sizes/hashes are logged.
 * - Bundle is encrypted with a random 32-byte key. The key is shown ONLY to
 *   the owner in WhatsApp; the bundle goes to Telegram (separate channel).
 * - Export writes a source-stop marker: after export the source host will
 *   refuse to connect WhatsApp on restart, so two hosts can never run the
 *   same session together. Rollback: delete the marker (or set
 *   MAHIRU_TRANSFER_ALLOW_START=1) on the source and restart it.
 * - Import aborts if a registered session already exists (unless
 *   MAHIRU_TRANSFER_FORCE=1), if the bundle id was already imported, on
 *   wrong key / corrupt data / hash mismatch. On failure the bot does NOT
 *   fall through to fresh pairing.
 * - After a successful Telegram import the bundle message is deleted.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const MAGIC = 'MAHIRU-TRANSFER-1';
const SOURCE_STOP_MARKER = path.join(ROOT, 'data', '.transfer-source-stopped.json');
const IMPORT_MARKER = path.join(ROOT, 'data', '.transfer-imported.json');

const DATA_EXTENSIONS = new Set(['.json', '.json5', '.jsonl', '.db', '.sqlite', '.sqlite3', '.txt', '.csv', '.yaml', '.yml', '.ini', '.conf', '.xml']);
const EXCLUDED_DATA_DIRS = new Set(['cache', 'caches', 'tmp', 'temp', 'media', 'images', 'image', 'audio', 'voice', 'voices', 'video', 'videos', 'uploads', 'downloads', 'thumbnails', 'backups', 'snapshots', 'voice_cache']);
// Never transfer these even if present in data/.
const EXCLUDED_DATA_FILES = new Set(['.transfer-source-stopped.json', '.transfer-imported.json']);

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

function collectDir(absDir, relBase, filter) {
    const out = {};
    if (!fs.existsSync(absDir)) return out;
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
        const full = path.join(absDir, entry.name);
        const rel = relBase + '/' + entry.name;
        if (entry.isDirectory()) {
            if (filter && filter.dir && !filter.dir(entry.name)) continue;
            Object.assign(out, collectDir(full, rel, filter));
        } else if (entry.isFile()) {
            if (filter && filter.file && !filter.file(entry.name)) continue;
            out[rel] = fs.readFileSync(full).toString('base64');
        }
    }
    return out;
}

const CACHE_DIRS = new Set(['cache', 'caches', 'tmp', 'temp', 'node_modules']);

function collectTransferFiles(root = ROOT, { includeSession = true, allData = false, includeBackupDirs = true } = {}) {
    const files = {};
    // Main WhatsApp session (all files, Baileys multi-file auth state).
    // Data-only cutover (dead/logged-out session): includeSession=false so
    // the dead session never travels; fresh pairing happens on new host.
    if (includeSession) Object.assign(files, collectDir(path.join(root, 'session'), 'session'));
    // Sub-bot sessions if present on this host.
    for (const name of fs.existsSync(root) ? fs.readdirSync(root) : []) {
        if (/^session-sub\d+$/.test(name)) {
            Object.assign(files, collectDir(path.join(root, name), name));
        }
    }
    // Persistent app data. Default: same policy as commands/backup.js.
    // allData (host cutover): EVERYTHING persistent under data/ except
    // cache/temp and transfer markers — owner ordered all data moved.
    const BACKUP_DIRS = new Set(['backups', 'backup', 'snapshots', '.mahiru-backup', '.mahiru-session-backups', 'ryze-pylibs']); // ryze-pylibs: reinstallable deps, full backup-e na
    Object.assign(files, collectDir(path.join(root, 'data'), 'data', allData ? {
        dir: (name) => !CACHE_DIRS.has(name.toLowerCase()) && (includeBackupDirs || !BACKUP_DIRS.has(name.toLowerCase())),
        file: (name) => !EXCLUDED_DATA_FILES.has(name) && name !== 'transfer-result.json' && name !== '.env',
    } : {
        dir: (name) => !EXCLUDED_DATA_DIRS.has(name.toLowerCase()),
        file: (name) => DATA_EXTENSIONS.has(path.extname(name).toLowerCase()) && !EXCLUDED_DATA_FILES.has(name),
    }));
    if (allData && includeBackupDirs) {
        // Session archives + pre-pull backups travel too (history/rollback),
        // but import marks archived creds exhausted so a dead session can
        // never auto-restore/connect on the new host.
        for (const dirName of ['.mahiru-backup', '.mahiru-session-backups']) {
            Object.assign(files, collectDir(path.join(root, dirName), dirName, {
                dir: (name) => !CACHE_DIRS.has(name.toLowerCase()),
                file: (name) => name !== '.env',
            }));
        }
    }
    for (const name of ['settings.js', 'config.js', 'baileys_store.json']) {
        const full = path.join(root, name);
        if (fs.existsSync(full) && fs.statSync(full).isFile()) {
            files[name] = fs.readFileSync(full).toString('base64');
        }
    }
    // NOTE: .env is deliberately excluded — env vars move panel-to-panel.
    return files;
}

function assertRegisteredSession(files) {
    const raw = files['session/creds.json'];
    if (!raw) throw new Error('session/creds.json bundle-এ নাই — export abort');
    let creds;
    try { creds = JSON.parse(Buffer.from(raw, 'base64').toString('utf8')); }
    catch { throw new Error('session/creds.json parse fail — export/import abort'); }
    if (!creds || creds.registered !== true || !creds.me?.id) {
        throw new Error('Session registered না (pairing incomplete) — transfer abort');
    }
    // Registered-but-no-prekeys = pair success-er por first reconnect
    // hoyni; boot-e sessionGuard idle/archive kore — emon session
    // backup-e gele restore-e connect hobe na (Msk 2026-12-26).
    if (!Object.keys(files).some(rel => /^session\/pre-key-/.test(rel))) {
        throw new Error('Session incomplete (pre-key নাই, first connect হয়নি) — আগে Bot connected করে তারপর Full Backup নাও');
    }
    return true;
}

function createBundle({ root = ROOT, key = crypto.randomBytes(32), includeSession = true, allData = false, includeBackupDirs = true, kind = null } = {}) {
    const files = collectTransferFiles(root, { includeSession, allData, includeBackupDirs });
    if (includeSession) assertRegisteredSession(files);
    return createBundleFromFiles(files, { key, kind: kind || (includeSession ? 'session' : 'data-only') });
}
// Same encrypted bundle format, caller-scoped file set (user bot backup).
function createBundleFromFiles(files, { key = crypto.randomBytes(32), kind = null, meta = null } = {}) {
    const payload = {
        app: 'Mahiru WhatsApp Bot',
        format: 1,
        kind: kind || 'data-only',
        ...(meta ? { meta } : {}),
        bundleId: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        files,
    };
    const plain = zlib.gzipSync(Buffer.from(JSON.stringify(payload)), { level: 6 });
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
    const header = {
        magic: MAGIC,
        bundleId: payload.bundleId,
        createdAt: payload.createdAt,
        fileCount: Object.keys(files).length,
        plainSha256: sha256(plain),
        iv: iv.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
    };
    const bundle = Buffer.concat([
        Buffer.from(JSON.stringify(header) + '\n', 'utf8'),
        ciphertext,
    ]);
    return { bundle, key, header };
}

function parseKey(value) {
    const text = String(value || '').trim();
    if (!text) throw new Error('Key দেওয়া হয় নাই');
    // Key message theke copy korle code fence / label / line break
    // shoho ashte pare — vitore thaka asol 32-byte base64 key-tai nao.
    const candidates = text.match(/[A-Za-z0-9+/=_-]{40,60}/g) || [text];
    for (const c of candidates) {
        const key = Buffer.from(c.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
        if (key.length === 32) return key;
    }
    throw new Error('Key format ঠিক নাই — পুরা key-টা copy করে দাও');
}

function decryptBundle(bundle, key) {
    const nl = bundle.indexOf(0x0a);
    if (nl < 0) throw new Error('Bundle header নাই — corrupt');
    let header;
    try { header = JSON.parse(bundle.slice(0, nl).toString('utf8')); }
    catch { throw new Error('Bundle header parse fail — corrupt'); }
    if (header.magic !== MAGIC) throw new Error('Bundle magic mismatch — Mahiru transfer file না');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(header.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(header.tag, 'base64'));
    let plain;
    try {
        plain = Buffer.concat([decipher.update(bundle.slice(nl + 1)), decipher.final()]);
    } catch {
        throw new Error('Decrypt fail — key ভুল ba bundle corrupt, import abort');
    }
    if (sha256(plain) !== header.plainSha256) throw new Error('Bundle hash mismatch — import abort');
    let payload;
    try { payload = JSON.parse(zlib.gunzipSync(plain).toString('utf8')); }
    catch { throw new Error('Bundle payload corrupt — import abort'); }
    if (!payload || payload.format !== 1 || !payload.files) throw new Error('Bundle format ভুল — import abort');
    if (payload.bundleId !== header.bundleId) throw new Error('Bundle id mismatch — import abort');
    if (payload.kind !== 'data-only' && payload.kind !== 'user-bot-backup') assertRegisteredSession(payload.files);
    return { header, payload };
}

function safeRelPath(rel) {
    const normalized = path.posix.normalize(String(rel || ''));
    if (!normalized || normalized.startsWith('../') || normalized.startsWith('/') || normalized.includes('\0')) return null;
    if (normalized.split('/').includes('node_modules')) return null;
    if (path.posix.basename(normalized) === '.env') return null;
    if (normalized === 'transfer-result.json') return null;
    const allowed = /^(session|session-sub\d+|data|\.mahiru-backup|\.mahiru-session-backups)\//.test(normalized)
        || ['settings.js', 'config.js', 'baileys_store.json'].includes(normalized);
    return allowed ? normalized : null;
}

function existingRegisteredSession(root = ROOT) {
    try {
        const creds = JSON.parse(fs.readFileSync(path.join(root, 'session', 'creds.json'), 'utf8'));
        return creds && creds.registered === true;
    } catch { return false; }
}

function importBundle(bundle, { root = ROOT, key, force = false } = {}) {
    const { header, payload } = decryptBundle(bundle, key);
    const markerPath = path.join(root, 'data', '.transfer-imported.json');
    try {
        const marker = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
        if (marker.bundleId === header.bundleId && !force) {
            return { status: 'already-imported', bundleId: header.bundleId, fileCount: header.fileCount };
        }
    } catch {}
    if (existingRegisteredSession(root) && !force) {
        throw new Error('এই host-এ already registered session আছে — import abort (MAHIRU_TRANSFER_FORCE=1 দিলেই override)');
    }
    // Validate every path before writing anything.
    const entries = Object.entries(payload.files).map(([rel, b64]) => {
        const safe = safeRelPath(rel);
        if (!safe) throw new Error('Bundle-এ unsafe path আছে — import abort');
        return [safe, Buffer.from(String(b64), 'base64')];
    });
    // Stage session dirs, then swap atomically; data/config written in place
    // only after the session swap succeeds.
    const stamp = Date.now();
    const sessionEntries = entries.filter(([rel]) => /^(session|session-sub\d+)\//.test(rel));
    const otherEntries = entries.filter(([rel]) => !/^(session|session-sub\d+)\//.test(rel));
    const stagedRoots = new Set();
    for (const [rel, buf] of sessionEntries) {
        const top = rel.split('/')[0];
        const staged = path.join(root, `.transfer-staging-${stamp}`, rel);
        fs.mkdirSync(path.dirname(staged), { recursive: true });
        fs.writeFileSync(staged, buf, { mode: 0o600 });
        stagedRoots.add(top);
    }
    for (const top of stagedRoots) {
        const dest = path.join(root, top);
        if (fs.existsSync(dest) && fs.readdirSync(dest).length) {
            const aside = path.join(root, '.mahiru-session-backups', `${top}-pre-transfer-${stamp}`);
            fs.mkdirSync(path.dirname(aside), { recursive: true });
            fs.renameSync(dest, aside);
        } else if (fs.existsSync(dest)) {
            fs.rmSync(dest, { recursive: true, force: true });
        }
        fs.renameSync(path.join(root, `.transfer-staging-${stamp}`, top), dest);
    }
    fs.rmSync(path.join(root, `.transfer-staging-${stamp}`), { recursive: true, force: true });
    for (const [rel, buf] of otherEntries) {
        const dest = path.join(root, rel);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, buf);
    }
    if (payload.kind === 'data-only') {
        // Dead-session archives must NEVER auto-restore on the new host:
        // mark every archived creds set exhausted (sessionGuard ledger).
        try {
            const guard = require('./sessionGuard');
            for (const candidate of guard.listArchiveCandidates(root)) {
                guard.markCredsExhausted(candidate.creds, root);
            }
        } catch {}
    }
    // Full/session restore-e purano blocker thakle restored session
    // boot-e connect hoy na (Msk 2026-12-26): source-stop marker,
    // exhausted/401 ledger, main power OFF — owner restore manei
    // connect chaichen, tai egulo soriye dao.
    let sessionVerified = false;
    if (payload.kind !== 'data-only' && payload.kind !== 'user-bot-backup') {
        try { fs.rmSync(path.join(root, 'data', '.transfer-source-stopped.json'), { force: true }); } catch {}
        try {
            const guard = require('./sessionGuard');
            const creds = guard.readCreds(path.join(root, 'session'));
            sessionVerified = guard.isRegisteredCreds(creds);
            if (creds) guard.clearCredsBlock(creds, root);
        } catch {}
        try {
            const powerFile = path.join(root, 'data', 'main-bot-power.local.json');
            const raw = JSON.parse(fs.readFileSync(powerFile, 'utf8'));
            if (raw?.mode === 'off' || raw?.enabled === false) {
                fs.writeFileSync(powerFile, JSON.stringify({ mode: 'on', enabled: true, updatedAt: new Date().toISOString() }, null, 2));
            }
        } catch {}
        // Sub-bot registry-te OFF mode ferot ele sub session-o chalu
        // hoto na — session ache emon slot ON kore dao.
        try {
            const regFile = path.join(root, 'data', 'subbots.json');
            const reg = JSON.parse(fs.readFileSync(regFile, 'utf8'));
            let changed = false;
            for (const [slot, entry] of Object.entries(reg || {})) {
                if (entry && (entry.mode === 'off' || entry.enabled === false)
                    && fs.existsSync(path.join(root, `session-sub${slot}`, 'creds.json'))) {
                    reg[slot] = { ...entry, mode: 'on', enabled: true, pending: false, consecutive401: 0 };
                    changed = true;
                }
            }
            if (changed) fs.writeFileSync(regFile, JSON.stringify(reg, null, 2));
        } catch {}
        if (!sessionVerified) throw new Error('Restore-এর পর session file যাচাই হয়নি — connected বলা যাবে না');
    }
    fs.mkdirSync(path.dirname(markerPath), { recursive: true });
    fs.writeFileSync(markerPath, JSON.stringify({
        bundleId: header.bundleId, importedAt: new Date().toISOString(), fileCount: entries.length,
        kind: payload.kind || 'session',
    }, null, 2));
    return { status: 'imported', bundleId: header.bundleId, fileCount: entries.length, kind: payload.kind || 'session', sessionVerified };
}

function writeSourceStopMarker(bundleId, root = ROOT) {
    const marker = path.join(root, 'data', '.transfer-source-stopped.json');
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    fs.writeFileSync(marker, JSON.stringify({
        bundleId, exportedAt: new Date().toISOString(),
        note: 'Session exported for host transfer. WhatsApp connect blocked on this host to prevent dual-host session conflict. Rollback: delete this file or set MAHIRU_TRANSFER_ALLOW_START=1, then restart.',
    }, null, 2));
    return marker;
}

function sourceStopActive(root = ROOT) {
    if (String(process.env.MAHIRU_TRANSFER_ALLOW_START || '') === '1') return false;
    return fs.existsSync(path.join(root, 'data', '.transfer-source-stopped.json'));
}

function splitIdList(value) {
    return String(value || '').split(/[\s,]+/).map(v => v.trim()).filter(Boolean);
}

// Part hole header+hash miliye jora; kom/bhul part hole throw —
// import kokhono ordhek bundle diye shuru hobe na.
function joinBundleParts(buffers) {
    const fp = require('./fileParts');
    if (buffers.length === 1 && !fp.parsePart(buffers[0])) return buffers[0];
    return fp.joinParts(buffers).buffer;
}

async function downloadBundleFromEnv(env = process.env, fetchImpl = fetch) {
    const url = String(env.MAHIRU_TRANSFER_URL || '').trim();
    if (url) {
        if (!/^https:\/\//i.test(url)) throw new Error('MAHIRU_TRANSFER_URL https হতে হবে');
        const res = await fetchImpl(url);
        if (!res.ok) throw new Error('Transfer bundle download fail: HTTP ' + res.status);
        return { bundle: joinBundleParts([Buffer.from(await res.arrayBuffer())]), source: 'url' };
    }
    // Boro bundle part akare jay (getFile 20MB limit) — env-e sob
    // part-er file_id comma diye thake, ekta hole ager motoi.
    const fileIds = splitIdList(env.MAHIRU_TRANSFER_TG_FILE_ID);
    if (fileIds.length) {
        const token = String(env.BACKUP_TG_BOT_TOKEN || env.TELEGRAM_BOT_TOKEN || '').trim();
        if (!token) throw new Error('Telegram token env নাই — bundle download হবে না');
        const buffers = [];
        for (const fileId of fileIds) {
            const metaRes = await fetchImpl(`https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`);
            const meta = await metaRes.json().catch(() => null);
            const filePath = meta?.result?.file_path;
            if (!metaRes.ok || !filePath) {
                // Boro bundle getFile-e ashe na — MTProto download.
                const mtBuf = await require('./mtprotoSend').downloadFileMtproto({ token, fileId, env });
                if (mtBuf) { buffers.push(mtBuf); continue; }
                throw new Error('Telegram getFile fail — file_id ভুল ba expired');
            }
            const fileRes = await fetchImpl(`https://api.telegram.org/file/bot${token}/${filePath}`);
            if (!fileRes.ok) throw new Error('Telegram bundle download fail: HTTP ' + fileRes.status);
            buffers.push(Buffer.from(await fileRes.arrayBuffer()));
        }
        return { bundle: joinBundleParts(buffers), source: 'telegram', partCount: buffers.length };
    }
    return null;
}

async function deleteTelegramBundleMessage(env = process.env, fetchImpl = fetch) {
    const chatId = String(env.MAHIRU_TRANSFER_TG_CHAT_ID || '').trim() || require('./mainTransfer').effectiveOwnerChatId(env.BACKUP_TG_CHAT_ID || env.TELEGRAM_CHAT_ID);
    const messageIds = splitIdList(env.MAHIRU_TRANSFER_TG_MESSAGE_ID);
    const token = String(env.BACKUP_TG_BOT_TOKEN || env.TELEGRAM_BOT_TOKEN || '').trim();
    if (!chatId || !messageIds.length || !token) return false;
    let allOk = true;
    for (const messageId of messageIds) {
        try {
            const res = await fetchImpl(`https://api.telegram.org/bot${token}/deleteMessage`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ chat_id: chatId, message_id: Number(messageId) }),
            });
            if (!res.ok) allOk = false;
        } catch { allOk = false; }
    }
    return allOk;
}


const TRANSFER_RESULT_FILE = 'transfer-result.json';

async function uploadBundleToTelegram(bundle, header, env = process.env, fetchImpl = fetch) {
    const token = String(env.BACKUP_TG_BOT_TOKEN || env.TELEGRAM_BOT_TOKEN || '').trim();
    const chatId = require('./mainTransfer').effectiveOwnerChatId(env.BACKUP_TG_CHAT_ID || env.TELEGRAM_CHAT_ID);
    if (!token || !chatId) throw new Error('Telegram backup token/chat env set নাই');
    // Bot API upload 50MB, kintu import-e getFile download limit 20MB —
    // tai boro bundle backup-er motoi 18MB part-e jay, import-e sob
    // part header+hash miliye jora hoy. Chhoto bundle ek file-ei.
    const fp = require('./fileParts');
    const fileName = `Mahiru-Transfer-${new Date().toISOString().slice(0, 10)}.bin`;
    // Boro bundle MTProto diye ek file-e (Msk 2026-12-25); file_id
    // ferot ele import-e MTProto download hobe. Na hole part fallback.
    if (bundle.length > fp.BACKUP_PART_BYTES) {
        const mt = await require('./mtprotoSend').sendDocumentMtproto({ token, chatId, buffer: bundle, fileName,
            caption: '🔐 Mahiru encrypted transfer bundle (all data)\n' +
                `ফাইল: ${require('./backupCard').fmtCount(header.fileCount)}টি | Size: ${(bundle.length / 1024 / 1024).toFixed(2)} MB\n` +
                'Import শেষ হলে এই message auto-delete হবে. Key এখানে নাই.', env });
        if (mt.ok && mt.fileId) {
            return { fileId: mt.fileId, fileIds: [mt.fileId],
                messageId: String(mt.messageId || ''), messageIds: [mt.messageId],
                chatId, partCount: 1, via: 'mtproto' };
        }
        console.warn('[TRANSFER] MTProto fail, part fallback:', mt.error || 'file_id nai');
    }
    const parts = fp.splitBuffer(bundle, fileName, { maxPartBytes: fp.BACKUP_PART_BYTES });
    const fileIds = [];
    const messageIds = [];
    for (const part of parts) {
        const form = new FormData();
        form.append('chat_id', chatId);
        // Classic sendDocument-e plain caption: rich HTML (<hr>) Telegram
        // classic parse-e reject hote pare (backup acad5e8-er motoi).
        form.append('caption',
            '🔐 Mahiru encrypted transfer bundle (all data)' +
            (part.part ? ` — Part ${part.index}/${part.total}` : '') + '\n' +
            `ফাইল: ${require('./backupCard').fmtCount(header.fileCount)}টি | Size: ${(bundle.length / 1024 / 1024).toFixed(2)} MB` +
            (part.part ? ` (${part.total} part)` : '') + '\n' +
            'Import শেষ হলে এই message auto-delete হবে. Key এখানে নাই.');
        form.append('document', new Blob([part.buffer], { type: 'application/octet-stream' }), part.fileName);
        const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendDocument`, { method: 'POST', body: form });
        const data = await res.json().catch(() => null);
        const doc = data?.result?.document;
        if (!res.ok || !doc?.file_id) throw new Error('Telegram-এ bundle পাঠানো fail: HTTP ' + res.status);
        fileIds.push(doc.file_id);
        messageIds.push(data.result.message_id);
    }
    // Env-e bosanor moto comma list; ekta part hole ager motoi ek id.
    return {
        fileId: fileIds.join(','), fileIds,
        messageId: messageIds.join(','), messageIds,
        chatId, partCount: parts.length,
    };
}

/**
 * MAHIRU_TRANSFER_EXPORT=1 startup mode (source host, WhatsApp already
 * dead/restricted): bundle ALL persistent data (dead session excluded),
 * upload encrypted to Telegram, write transfer-result.json (key+file_id
 * ONLY in that file — never logs/chat), source-stop marker, caller exits.
 * Idempotent: existing result file = no re-upload unless
 * MAHIRU_TRANSFER_EXPORT_FORCE=1.
 */
async function runExportOnStartup({ root = ROOT, env = process.env, log = console.log, upload = null } = {}) {
    if (String(env.MAHIRU_TRANSFER_EXPORT || '') !== '1') return { status: 'none' };
    const resultPath = path.join(root, TRANSFER_RESULT_FILE);
    const force = String(env.MAHIRU_TRANSFER_EXPORT_FORCE || '') === '1';
    if (!force && fs.existsSync(resultPath)) {
        try {
            const prev = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
            if (prev && prev.key && prev.file_id) {
                writeSourceStopMarker(prev.bundleId || 'export', root);
                log('[TRANSFER] Export already done (transfer-result.json আছে) — re-upload হবে না. Force: MAHIRU_TRANSFER_EXPORT_FORCE=1.');
                return { status: 'export-already-done', fileCount: prev.fileCount || 0 };
            }
        } catch {}
    }
    try {
        const { bundle, key, header } = createBundle({ root, includeSession: false, allData: true });
        const sent = upload ? await upload(bundle, header) : await uploadBundleToTelegram(bundle, header, env);
        const result = {
            key: key.toString('base64'),
            file_id: sent.fileId,
            message_id: sent.messageId,
            sha256: sha256(bundle),
            size: bundle.length,
            fileCount: header.fileCount,
            partCount: sent.partCount || 1,
            bundleId: header.bundleId,
            createdAt: new Date().toISOString(),
        };
        fs.writeFileSync(resultPath, JSON.stringify(result, null, 2), { mode: 0o600 });
        writeSourceStopMarker(header.bundleId, root);
        log(`[TRANSFER] Export done: ${header.fileCount} files, ${(bundle.length / 1024 / 1024).toFixed(2)} MB, sha256 ${result.sha256.slice(0, 12)}… — key/file_id transfer-result.json-এ আছে (log-এ না).`);
        return { status: 'exported', fileCount: header.fileCount, size: bundle.length, partCount: sent.partCount || 1 };
    } catch (error) {
        log('[TRANSFER] Export FAILED: ' + (error?.message || error) + ' — WhatsApp connect হবে না এই mode-এ.');
        return { status: 'export-failed', error: String(error?.message || error) };
    }
}

function pairingHoldActive(env = process.env) {
    return String(env.MAHIRU_PAIRING_HOLD || '') === '1';
}

/**
 * Startup hook. Returns {status}:
 *  - 'none'            no transfer configured, normal boot
 *  - 'source-stopped'  this host exported its session; do not connect WA
 *  - 'imported' / 'already-imported'
 *  - 'failed'          transfer configured but failed; caller must NOT fall
 *                      through to fresh pairing
 */
async function maybeImportOnStartup({ root = ROOT, env = process.env, log = console.log, upload = null, download = null } = {}) {
    const exported = await runExportOnStartup({ root, env, log, upload });
    if (exported.status !== 'none') return exported;
    const hold = pairingHoldActive(env);
    if (sourceStopActive(root)) {
        if (hold) {
            log('[TRANSFER] Pairing hold ON — WhatsApp socket/pairing code হবে না, Telegram control চলবে. Hold off: MAHIRU_PAIRING_HOLD remove করে restart.');
            return { status: 'pairing-hold' };
        }
        log('[TRANSFER] Source-stop marker আছে — এই host থেকে WhatsApp connect বন্ধ (session অন্য host-এ transfer হইছে). Rollback: data/.transfer-source-stopped.json delete ba MAHIRU_TRANSFER_ALLOW_START=1.');
        return { status: 'source-stopped' };
    }
    const configured = String(env.MAHIRU_TRANSFER_URL || env.MAHIRU_TRANSFER_TG_FILE_ID || '').trim();
    if (!configured) {
        if (hold) {
            log('[TRANSFER] Pairing hold ON — WhatsApp socket/pairing code হবে না, Telegram control চলবে. Hold off: MAHIRU_PAIRING_HOLD remove করে restart.');
            return { status: 'pairing-hold' };
        }
        return { status: 'none' };
    }
    try {
        const key = parseKey(env.MAHIRU_TRANSFER_KEY);
        const downloaded = download ? await download(env) : await downloadBundleFromEnv(env);
        if (!downloaded) {
            // NEVER 'none' here: a configured-but-undownloadable bundle
            // (e.g. Telegram message deleted after first import) used to
            // fall through to normal boot and create a socket under hold.
            if (hold) {
                log('[TRANSFER] Bundle download হয় নাই, কিন্তু pairing hold ON — WhatsApp socket/pairing হবে না.');
                return { status: 'pairing-hold' };
            }
            log('[TRANSFER] Bundle download হয় নাই — fresh pairing-এ jawa হবে না, env/key check করো.');
            return { status: 'failed', error: 'transfer bundle download returned nothing' };
        }
        const result = importBundle(downloaded.bundle, {
            root, key, force: String(env.MAHIRU_TRANSFER_FORCE || '') === '1',
        });
        log(`[TRANSFER] Session import ${result.status}: ${result.fileCount} files (bundle ${String(result.bundleId).slice(0, 8)}…).`);
        if (result.status === 'imported' && downloaded.source === 'telegram') {
            const deleted = await deleteTelegramBundleMessage(env);
            log('[TRANSFER] Telegram bundle message delete: ' + (deleted ? 'done' : 'skipped/failed — manually delete করে dio'));
        }
        if (hold) {
            log('[TRANSFER] Import শেষ, কিন্তু pairing hold ON — WhatsApp socket/pairing হবে না. Restriction উঠলে MAHIRU_PAIRING_HOLD remove + restart.');
            return { ...result, status: 'pairing-hold', importStatus: result.status };
        }
        return result;
    } catch (error) {
        log('[TRANSFER] Import FAILED: ' + (error?.message || error) + ' — fresh pairing-এ jawa হবে না, env/key check করো.');
        if (hold) return { status: 'pairing-hold', error: String(error?.message || error) };
        return { status: 'failed', error: String(error?.message || error) };
    }
}

module.exports = {
    MAGIC,
    SOURCE_STOP_MARKER,
    IMPORT_MARKER,
    collectTransferFiles,
    createBundle,
    createBundleFromFiles,
    decryptBundle,
    importBundle,
    parseKey,
    writeSourceStopMarker,
    sourceStopActive,
    maybeImportOnStartup,
    existingRegisteredSession,
    runExportOnStartup,
    uploadBundleToTelegram,
    downloadBundleFromEnv,
    deleteTelegramBundleMessage,
    joinBundleParts,
    pairingHoldActive,
    safeRelPath,
    TRANSFER_RESULT_FILE,
};
