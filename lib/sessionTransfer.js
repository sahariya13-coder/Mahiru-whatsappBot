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

function collectTransferFiles(root = ROOT) {
    const files = {};
    // Main WhatsApp session (all files, Baileys multi-file auth state).
    Object.assign(files, collectDir(path.join(root, 'session'), 'session'));
    // Sub-bot sessions if present on this host.
    for (const name of fs.existsSync(root) ? fs.readdirSync(root) : []) {
        if (/^session-sub\d+$/.test(name)) {
            Object.assign(files, collectDir(path.join(root, name), name));
        }
    }
    // Persistent app data (same policy as commands/backup.js).
    Object.assign(files, collectDir(path.join(root, 'data'), 'data', {
        dir: (name) => !EXCLUDED_DATA_DIRS.has(name.toLowerCase()),
        file: (name) => DATA_EXTENSIONS.has(path.extname(name).toLowerCase()) && !EXCLUDED_DATA_FILES.has(name),
    }));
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
    if (!raw) throw new Error('session/creds.json bundle-e nai — export abort');
    let creds;
    try { creds = JSON.parse(Buffer.from(raw, 'base64').toString('utf8')); }
    catch { throw new Error('session/creds.json parse fail — export/import abort'); }
    if (!creds || creds.registered !== true) {
        throw new Error('Session registered na (pairing incomplete) — transfer abort');
    }
    return true;
}

function createBundle({ root = ROOT, key = crypto.randomBytes(32) } = {}) {
    const files = collectTransferFiles(root);
    assertRegisteredSession(files);
    const payload = {
        app: 'Mahiru WhatsApp Bot',
        format: 1,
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
    if (!text) throw new Error('MAHIRU_TRANSFER_KEY set nai');
    const key = Buffer.from(text, 'base64');
    if (key.length !== 32) throw new Error('MAHIRU_TRANSFER_KEY 32-byte base64 hote hobe');
    return key;
}

function decryptBundle(bundle, key) {
    const nl = bundle.indexOf(0x0a);
    if (nl < 0) throw new Error('Bundle header nai — corrupt');
    let header;
    try { header = JSON.parse(bundle.slice(0, nl).toString('utf8')); }
    catch { throw new Error('Bundle header parse fail — corrupt'); }
    if (header.magic !== MAGIC) throw new Error('Bundle magic mismatch — Mahiru transfer file na');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(header.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(header.tag, 'base64'));
    let plain;
    try {
        plain = Buffer.concat([decipher.update(bundle.slice(nl + 1)), decipher.final()]);
    } catch {
        throw new Error('Decrypt fail — key bhul ba bundle corrupt, import abort');
    }
    if (sha256(plain) !== header.plainSha256) throw new Error('Bundle hash mismatch — import abort');
    let payload;
    try { payload = JSON.parse(zlib.gunzipSync(plain).toString('utf8')); }
    catch { throw new Error('Bundle payload corrupt — import abort'); }
    if (!payload || payload.format !== 1 || !payload.files) throw new Error('Bundle format bhul — import abort');
    if (payload.bundleId !== header.bundleId) throw new Error('Bundle id mismatch — import abort');
    assertRegisteredSession(payload.files);
    return { header, payload };
}

function safeRelPath(rel) {
    const normalized = path.posix.normalize(String(rel || ''));
    if (!normalized || normalized.startsWith('../') || normalized.startsWith('/') || normalized.includes('\0')) return null;
    const allowed = /^(session|session-sub\d+|data)\//.test(normalized)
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
        throw new Error('Ei host-e already registered session ache — import abort (MAHIRU_TRANSFER_FORCE=1 dilei override)');
    }
    // Validate every path before writing anything.
    const entries = Object.entries(payload.files).map(([rel, b64]) => {
        const safe = safeRelPath(rel);
        if (!safe) throw new Error('Bundle-e unsafe path ache — import abort');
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
    fs.mkdirSync(path.dirname(markerPath), { recursive: true });
    fs.writeFileSync(markerPath, JSON.stringify({
        bundleId: header.bundleId, importedAt: new Date().toISOString(), fileCount: entries.length,
    }, null, 2));
    return { status: 'imported', bundleId: header.bundleId, fileCount: entries.length };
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

async function downloadBundleFromEnv(env = process.env) {
    const url = String(env.MAHIRU_TRANSFER_URL || '').trim();
    if (url) {
        if (!/^https:\/\//i.test(url)) throw new Error('MAHIRU_TRANSFER_URL https hote hobe');
        const res = await fetch(url);
        if (!res.ok) throw new Error('Transfer bundle download fail: HTTP ' + res.status);
        return { bundle: Buffer.from(await res.arrayBuffer()), source: 'url' };
    }
    const fileId = String(env.MAHIRU_TRANSFER_TG_FILE_ID || '').trim();
    if (fileId) {
        const token = String(env.BACKUP_TG_BOT_TOKEN || env.TELEGRAM_BOT_TOKEN || '').trim();
        if (!token) throw new Error('Telegram token env nai — bundle download hobe na');
        const metaRes = await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`);
        const meta = await metaRes.json().catch(() => null);
        const filePath = meta?.result?.file_path;
        if (!metaRes.ok || !filePath) throw new Error('Telegram getFile fail — file_id bhul ba expired');
        const fileRes = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`);
        if (!fileRes.ok) throw new Error('Telegram bundle download fail: HTTP ' + fileRes.status);
        return { bundle: Buffer.from(await fileRes.arrayBuffer()), source: 'telegram' };
    }
    return null;
}

async function deleteTelegramBundleMessage(env = process.env) {
    const chatId = String(env.MAHIRU_TRANSFER_TG_CHAT_ID || env.BACKUP_TG_CHAT_ID || env.TELEGRAM_CHAT_ID || '').trim();
    const messageId = String(env.MAHIRU_TRANSFER_TG_MESSAGE_ID || '').trim();
    const token = String(env.BACKUP_TG_BOT_TOKEN || env.TELEGRAM_BOT_TOKEN || '').trim();
    if (!chatId || !messageId || !token) return false;
    try {
        const res = await fetch(`https://api.telegram.org/bot${token}/deleteMessage`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ chat_id: chatId, message_id: Number(messageId) }),
        });
        return res.ok;
    } catch { return false; }
}

/**
 * Startup hook. Returns {status}:
 *  - 'none'            no transfer configured, normal boot
 *  - 'source-stopped'  this host exported its session; do not connect WA
 *  - 'imported' / 'already-imported'
 *  - 'failed'          transfer configured but failed; caller must NOT fall
 *                      through to fresh pairing
 */
async function maybeImportOnStartup({ root = ROOT, env = process.env, log = console.log } = {}) {
    if (sourceStopActive(root)) {
        log('[TRANSFER] Source-stop marker ache — ei host theke WhatsApp connect bondho (session onno host-e transfer hoise). Rollback: data/.transfer-source-stopped.json delete ba MAHIRU_TRANSFER_ALLOW_START=1.');
        return { status: 'source-stopped' };
    }
    const configured = String(env.MAHIRU_TRANSFER_URL || env.MAHIRU_TRANSFER_TG_FILE_ID || '').trim();
    if (!configured) return { status: 'none' };
    try {
        const key = parseKey(env.MAHIRU_TRANSFER_KEY);
        const downloaded = await downloadBundleFromEnv(env);
        if (!downloaded) return { status: 'none' };
        const result = importBundle(downloaded.bundle, {
            root, key, force: String(env.MAHIRU_TRANSFER_FORCE || '') === '1',
        });
        log(`[TRANSFER] Session import ${result.status}: ${result.fileCount} files (bundle ${String(result.bundleId).slice(0, 8)}…).`);
        if (result.status === 'imported' && downloaded.source === 'telegram') {
            const deleted = await deleteTelegramBundleMessage(env);
            log('[TRANSFER] Telegram bundle message delete: ' + (deleted ? 'done' : 'skipped/failed — manually delete kore dio'));
        }
        return result;
    } catch (error) {
        log('[TRANSFER] Import FAILED: ' + (error?.message || error) + ' — fresh pairing-e jawa hobe na, env/key check koro.');
        return { status: 'failed', error: String(error?.message || error) };
    }
}

module.exports = {
    MAGIC,
    SOURCE_STOP_MARKER,
    IMPORT_MARKER,
    collectTransferFiles,
    createBundle,
    decryptBundle,
    importBundle,
    parseKey,
    writeSourceStopMarker,
    sourceStopActive,
    maybeImportOnStartup,
    existingRegisteredSession,
};
