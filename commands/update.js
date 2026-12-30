const { exec } = require('child_process');
const fs = require('fs');
const path = require('path');
const https = require('https');
const settings = require('../settings');
const isOwnerOrSudo = require('../lib/isOwner');
const { formatDhaka, formatDhakaTime } = require('../lib/timeFormat');
const { loadingText } = require('../lib/loadingCard');
// Root cause (2026-12-14 21:48): update CODE_ROOT-te copy korto.
// Host-e cwd running code tree theke alada hole (archive subfolder)
// notun code onno jaygay jeto, stale index.js-i cholto ->
// "formatDhakaTime is not defined" bar bar. Ekhon sobsomoy ei file-er
// repo root-ei (running code tree) update hobe, cwd jai hok.
const CODE_ROOT = path.resolve(__dirname, '..');
// Two-tree host (archive subfolder): running entry (index.js) ek
// jaygay, commands/ onno jaygay thakte pare. Update shudhu
// CODE_ROOT-e gele entry tree-r index.js stale theke jay ->
// mixed overlay ("formatDhakaTime is not defined" 22:05).
// Tai entry root alada hole duita tree-tei copy+verify hobe.
function entryRoot(argv1 = process.argv[1]) {
    try {
        if (!argv1 || !/\.js$/i.test(argv1)) return null;
        const dir = path.dirname(path.resolve(argv1));
        return fs.existsSync(path.join(dir, 'index.js')) ? dir : null;
    } catch { return null; }
}
function updateRoots() {
    const roots = [CODE_ROOT];
    const er = entryRoot();
    if (er && path.resolve(er) !== path.resolve(CODE_ROOT)) roots.push(er);
    return roots;
}

function run(cmd) {
    return new Promise((resolve, reject) => {
        exec(cmd, { cwd: CODE_ROOT, windowsHide: true, maxBuffer: 20 * 1024 * 1024 }, (err, stdout, stderr) => {
            if (err) return reject(new Error((stderr || stdout || err.message || '').toString()));
            resolve((stdout || '').toString());
        });
    });
}

// Expected, user-facing guard failures (local changes, non-fast-forward,
// backup gate, missing config). These are explained to the owner in chat;
// they must NOT go through console.error, which index.js turns into a
// MAHIRU ERROR REPORT.
function expectedError(message) {
    const err = new Error(message);
    err.expected = true;
    return err;
}

function parsePorcelain(text) {
    return String(text || '').split('\n').map(line => line.trimEnd()).filter(Boolean).map(line => {
        const status = line.slice(0, 2);
        let file = line.slice(3).trim();
        if (file.includes(' -> ')) file = file.split(' -> ').pop().trim();
        if (file.startsWith('"') && file.endsWith('"')) {
            try { file = JSON.parse(file); } catch { file = file.slice(1, -1); }
        }
        return { status, file };
    }).filter(entry => entry.file);
}

// Manual panel deploys (uploading changed code files) leave tracked files
// modified vs the container's git HEAD. Instead of hard-failing, copy every
// locally-changed tracked file into a timestamped backup under the
// gitignored .mahiru-backup/ folder (plus a patch), so nothing is ever
// silently deleted, then let the update proceed.
async function backupLocalChanges(changes) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupDir = path.join(CODE_ROOT, '.mahiru-backup', `update-local-${stamp}`);
    fs.mkdirSync(backupDir, { recursive: true });
    const saved = [];
    for (const { status, file } of changes) {
        const src = path.join(CODE_ROOT, file);
        if (fs.existsSync(src) && fs.lstatSync(src).isFile()) {
            const dest = path.join(backupDir, file);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.copyFileSync(src, dest);
            saved.push(file);
        } else {
            saved.push(`${file} (locally deleted, status ${status.trim() || status})`);
        }
    }
    const patch = await run('git diff HEAD --binary').catch(() => '');
    fs.writeFileSync(path.join(backupDir, 'local-changes.patch'), patch || '');
    fs.writeFileSync(path.join(backupDir, 'CHANGED-FILES.txt'),
        changes.map(c => `${c.status} ${c.file}`).join('\n') + '\n');
    return { dir: path.relative(CODE_ROOT, backupDir).replace(/\\/g, '/'), files: saved };
}

function readSettingsIdentity() {
    try {
        const text = fs.readFileSync(path.join(CODE_ROOT, 'settings.js'), 'utf8');
        const pick = key => {
            const m = text.match(new RegExp(key + ":\\s*'([^']*)'"));
            return m && m[1] ? m[1] : null;
        };
        return { ownerNumber: pick('ownerNumber'), botOwner: pick('botOwner') };
    } catch { return { ownerNumber: null, botOwner: null }; }
}

function reapplySettingsIdentity(identity) {
    if (!identity || (!identity.ownerNumber && !identity.botOwner)) return;
    try {
        const settingsPath = path.join(CODE_ROOT, 'settings.js');
        let text = fs.readFileSync(settingsPath, 'utf8');
        const before = text;
        if (identity.ownerNumber) text = text.replace(/ownerNumber:\s*'[^']*'/, `ownerNumber: '${identity.ownerNumber}'`);
        if (identity.botOwner) text = text.replace(/botOwner:\s*'[^']*'/, `botOwner: '${identity.botOwner}'`);
        if (text !== before) fs.writeFileSync(settingsPath, text);
    } catch {}
}

async function hasGitRepo() {
    const gitDir = path.join(CODE_ROOT, '.git');
    if (!fs.existsSync(gitDir)) return false;
    try {
        await run('git --version');
        return true;
    } catch {
        return false;
    }
}

async function updateViaGit(onStage = null) {
    const oldRev = (await run('git rev-parse HEAD')).trim();
    const branch = (await run('git branch --show-current')).trim();

    if (!branch) {
        throw expectedError('বর্তমান Git branch শনাক্ত হয়নি। Hosting Panel থেকে সঠিক branch deploy করুন; updater কোনো branch অনুমান করে নেবে না।');
    }
    if (!/^[A-Za-z0-9._/-]+$/.test(branch) || branch.startsWith('-') || branch.includes('..')) {
        throw expectedError('নিরাপত্তার জন্য Git branch name যাচাই করা যায়নি।');
    }

    // Local tracked changes usually come from manual panel deploys.
    // Back them up first (never silently delete), then reset tracked files
    // so the fast-forward can proceed. Untracked runtime state — session/,
    // data/, .env — is never touched by this.
    const changes = parsePorcelain(await run('git status --porcelain --untracked-files=no'));
    let localBackup = null;
    let identity = null;
    if (changes.length) {
        identity = readSettingsIdentity();
        try {
            localBackup = await backupLocalChanges(changes);
        } catch (e) {
            throw expectedError(
                'Local tracked file পরিবর্তিত আছে, কিন্তু auto-backup করা যায়নি (' + e.message + ')। ' +
                'Update বন্ধ রাখা হলো, কোনো file মোছা হয়নি। পরিবর্তিত file:\n' +
                changes.map(c => '• ' + c.file).join('\n'));
        }
        await run('git reset --hard HEAD');
    }

    onStage?.(30, 'নতুন code আনা হচ্ছে...');
    await run(`git fetch origin +refs/heads/${branch}:refs/remotes/origin/${branch}`);
    const newRev = (await run(`git rev-parse refs/remotes/origin/${branch}`)).trim();
    const alreadyUpToDate = oldRev === newRev;
    if (alreadyUpToDate) {
        reapplySettingsIdentity(identity);
        return { oldRev, newRev, alreadyUpToDate: true, commits: '', files: '', branch, localBackup };
    }

    const mergeBase = (await run(`git merge-base ${oldRev} ${newRev}`)).trim();
    if (mergeBase !== oldRev) {
        reapplySettingsIdentity(identity);
        throw expectedError('Local branch ও remote branch সরাসরি fast-forward করা যাচ্ছে না। নিরাপদে আপডেট করতে Hosting Panel থেকে branch sync করুন।' +
            (localBackup ? `\nLocal পরিবর্তনের backup রাখা আছে: ${localBackup.dir}` : ''));
    }

    const commits = await run(`git log --pretty=format:"%h %s (%an)" ${oldRev}..${newRev}`).catch(() => '');
    const files = await run(`git diff --name-status ${oldRev} ${newRev}`).catch(() => '');
    onStage?.(75, 'নতুন code বসানো হচ্ছে...');
    await run(`git merge --ff-only ${newRev}`);
    reapplySettingsIdentity(identity);
    return { oldRev, newRev, alreadyUpToDate: false, commits, files, branch, localBackup };
}

function downloadFile(url, dest, visited = new Set(), extraHeaders = {}, onProgress = null) {
    return new Promise((resolve, reject) => {
        try {
            // Avoid infinite redirect loops
            if (visited.has(url) || visited.size > 5) {
                return reject(new Error('Too many redirects'));
            }
            visited.add(url);

            const useHttps = url.startsWith('https://');
            const client = useHttps ? require('https') : require('http');
            const req = client.get(url, {
                headers: {
                    'User-Agent': 'Mahiru Shiina-Updater/1.0',
                    'Accept': '*/*',
                    ...extraHeaders
                }
            }, res => {
                // Handle redirects
                if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
                    const location = res.headers.location;
                    if (!location) return reject(new Error(`HTTP ${res.statusCode} without Location`));
                    const nextUrl = new URL(location, url).toString();
                    res.resume();
                    return downloadFile(nextUrl, dest, visited, {}, onProgress).then(resolve).catch(reject);
                }

                if (res.statusCode !== 200) {
                    return reject(new Error(`HTTP ${res.statusCode}`));
                }

                const file = fs.createWriteStream(dest);
                // Asol download byte progress (Msk 2026-12-17)
                const total = Number(res.headers['content-length']) || 0;
                let got = 0;
                res.on('data', chunk => { got += chunk.length; try { onProgress?.(got, total); } catch {} });
                res.pipe(file);
                file.on('finish', () => file.close(resolve));
                file.on('error', err => {
                    try { file.close(() => {}); } catch {}
                    fs.unlink(dest, () => reject(err));
                });
            });
            req.on('error', err => {
                fs.unlink(dest, () => reject(err));
            });
        } catch (e) {
            reject(e);
        }
    });
}

async function extractZip(zipPath, outDir) {
    // Try to use platform tools; no extra npm modules required
    if (process.platform === 'win32') {
        const cmd = `powershell -NoProfile -Command "Expand-Archive -Path '${zipPath}' -DestinationPath '${outDir.replace(/\\/g, '/')}' -Force"`;
        await run(cmd);
        return;
    }
    // Linux/mac: try unzip, else 7z, else busybox unzip
    try {
        await run('command -v unzip');
        await run(`unzip -o '${zipPath}' -d '${outDir}'`);
        return;
    } catch {}
    try {
        await run('command -v 7z');
        await run(`7z x -y '${zipPath}' -o'${outDir}'`);
        return;
    } catch {}
    try {
        await run('busybox unzip -h');
        await run(`busybox unzip -o '${zipPath}' -d '${outDir}'`);
        return;
    } catch {}
    throw expectedError("No system unzip tool found (unzip/7z/busybox). Git mode is recommended on this panel.");
}

function copyRecursive(src, dest, ignore = [], relative = '', outList = []) {
    if (!fs.existsSync(dest)) fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
        if (ignore.includes(entry)) continue;
        const s = path.join(src, entry);
        const d = path.join(dest, entry);
        const stat = fs.lstatSync(s);
        if (stat.isDirectory()) {
            copyRecursive(s, d, ignore, path.join(relative, entry), outList);
        } else {
            fs.copyFileSync(s, d);
            if (outList) outList.push(path.join(relative, entry).replace(/\\/g, '/'));
        }
    }
}

// Zip overlay only overwrites files present in the zip; a file deleted
// or renamed in the repo stayed on the host forever and could still be
// loaded (stale code -> e.g. "formatDhakaTime is not defined" from an
// old file while repo imports are correct). After copying, archive
// stale .js files in code dirs that the new zip no longer contains
// (rename into .mahiru-backup/, never hard-delete; runtime dirs and
// settings.js untouched).
function pruneStaleCodeFiles(srcRoot, destRoot = CODE_ROOT) {
    const codeDirs = ['lib', 'commands', 'scripts'];
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const archiveRoot = path.join(destRoot, '.mahiru-backup', `update-stale-${stamp}`);
    const pruned = [];
    const walk = (rel) => {
        const destDir = path.join(destRoot, rel);
        if (!fs.existsSync(destDir)) return;
        for (const entry of fs.readdirSync(destDir, { withFileTypes: true })) {
            const relPath = path.join(rel, entry.name);
            if (entry.isDirectory()) { walk(relPath); continue; }
            if (!entry.name.endsWith('.js')) continue;
            if (fs.existsSync(path.join(srcRoot, relPath))) continue;
            const dest = path.join(archiveRoot, relPath);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.renameSync(path.join(destRoot, relPath), dest);
            pruned.push(relPath.replace(/\\/g, '/'));
        }
    };
    for (const dir of codeDirs) walk(dir);
    // Root stale .js (purano index.js/main.js overlay) — zip-e na thakle
    // archive, settings.js runtime identity tai kokhono na.
    for (const entry of fs.readdirSync(destRoot, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith('.js') || entry.name === 'settings.js') continue;
        if (fs.existsSync(path.join(srcRoot, entry.name))) continue;
        const dest = path.join(archiveRoot, entry.name);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.renameSync(path.join(destRoot, entry.name), dest);
        pruned.push(entry.name);
    }
    return pruned;
}

// Mixed overlay self-heal (Msk 2026-12-14 19:13): live host-e purano
// index.js theke "formatDhakaTime is not defined" asto, repo import thik
// thakleo. Update-er por code file scan kore formatDhaka/formatDhakaTime
// use kintu import na thakle sothik relative import inject kore dey.
function ensureTimeFormatImports(destRoot = CODE_ROOT) {
    const fixed = [];
    const skip = new Set(['node_modules', '.git', '.mahiru-backup', 'tmp', 'temp', 'session', 'data']);
    const walk = (rel) => {
        const dir = path.join(destRoot, rel);
        if (!fs.existsSync(dir)) return;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            if (skip.has(entry.name) || entry.name.startsWith('session-')) continue;
            const relPath = path.join(rel, entry.name);
            if (entry.isDirectory()) { walk(relPath); continue; }
            if (!entry.name.endsWith('.js') || entry.name === 'settings.js') continue;
            const file = path.join(destRoot, relPath);
            let src = fs.readFileSync(file, 'utf8');
            const missing = ['formatDhakaTime', 'formatDhaka'].filter(fn =>
                new RegExp('\\b' + fn + '\\s*\\(').test(src) &&
                !new RegExp('\\b' + fn + '\\b[^\\n]*require\\([^)]*timeFormat').test(src) &&
                !new RegExp('require\\([^)]*timeFormat[^)]*\\)[^\\n]*\\b' + fn + '\\b').test(src) &&
                !src.includes('const ' + fn + ' =') && !src.includes('function ' + fn));
            if (!missing.length) continue;
            let relReq = path.relative(path.dirname(file), path.join(destRoot, 'lib', 'timeFormat')).replace(/\\/g, '/');
            if (!relReq.startsWith('.')) relReq = './' + relReq;
            src = `const { ${missing.join(', ')} } = require('${relReq}');\n` + src;
            fs.writeFileSync(file, src);
            fixed.push(relPath.replace(/\\/g, '/'));
        }
    };
    walk('');
    return fixed;
}

const PRIVATE_ZIP_URL = 'https://api.github.com/repos/sahariya13-coder/Mahiru-whatsappBot-private/zipball/main';
async function updateViaZip(sock, chatId, message, zipOverride, onStage = null) {
    // Private repo theke update (Msk 2026-12-17): control bot-e
    // Private button / .update private. Token Altare env-e thake
    // (PRIVATE_REPO_TOKEN), repo-te na.
    const isPrivate = zipOverride === 'private' || !zipOverride; // default private repo (Msk 2026-12-17), public shudhu .update public dile
    const zipUrl = (isPrivate ? PRIVATE_ZIP_URL : (zipOverride || settings.updateZipUrl || process.env.UPDATE_ZIP_URL || '')).trim();
    const privateToken = String(process.env.PRIVATE_REPO_TOKEN || '').trim();
    if (isPrivate && !privateToken) {
        throw expectedError('Private update hobe na: Altare env-e PRIVATE_REPO_TOKEN set nai.');
    }
    if (!zipUrl) {
        throw expectedError('No ZIP URL configured. Set settings.updateZipUrl or UPDATE_ZIP_URL env.');
    }
    const tmpDir = path.join(CODE_ROOT, 'tmp');
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
    const zipPath = path.join(tmpDir, 'update.zip');
    // GitHub archive CDN purano zip cache kore rakhte pare —
    // cache-bust kore fresh main.zip-i ana hobe.
    const bustUrl = zipUrl + (zipUrl.includes('?') ? '&' : '?') + 'mahiru_t=' + Date.now();
    const authHeaders = isPrivate ? { Authorization: `Bearer ${privateToken}`, Accept: 'application/vnd.github+json' } : {};
    // Download byte asol shotangsho 20-60% (total na janle byte
    // barar sathe egobe, 60 par hobe na)
    let lastDlPct = 0;
    let dlSample = null;
    const dlProgress = (got, total) => {
        const pct = total > 0 ? 20 + 40 * Math.min(1, got / total)
            : Math.min(55, 20 + Math.log10(1 + got / 1048576) * 15);
        if (pct - lastDlPct >= 5) {
            lastDlPct = pct;
            // Size/Speed/ETA asol download byte theke (central format)
            const now = Date.now();
            if (!dlSample || got < dlSample.got) dlSample = { at: now, got };
            const elapsed = (now - dlSample.at) / 1000;
            const speedBps = elapsed >= 0.3 && got > dlSample.got
                ? (got - dlSample.got) / elapsed : 0;
            onStage?.(pct, 'নতুন code download হচ্ছে...', {
                bytes: got, totalBytes: total > 0 ? total : undefined,
                speedBps: speedBps || undefined,
                etaSec: speedBps > 0 && total > got ? (total - got) / speedBps : undefined,
            });
        }
    };
    onStage?.(20, 'নতুন code download হচ্ছে...');
    await downloadFile(isPrivate ? zipUrl : bustUrl, zipPath, new Set(), authHeaders, dlProgress)
        .catch(() => downloadFile(zipUrl, zipPath, new Set(), authHeaders, dlProgress));
    onStage?.(65, 'Download শেষ, file খোলা হচ্ছে...');
    const extractTo = path.join(tmpDir, 'update_extract');
    if (fs.existsSync(extractTo)) fs.rmSync(extractTo, { recursive: true, force: true });
    await extractZip(zipPath, extractTo);

    // Find the top-level extracted folder (GitHub zips create REPO-branch folder)
    const [root] = fs.readdirSync(extractTo).map(n => path.join(extractTo, n));
    const srcRoot = fs.existsSync(root) && fs.lstatSync(root).isDirectory() ? root : extractTo;

    // Copy over while preserving runtime dirs/files
    const ignore = ['node_modules', '.git', 'session', 'session-sub1', 'session-sub2', 'tmp', 'tmp/', 'temp', 'data', 'baileys_store.json', '.env'];
    const copied = [];
    // Preserve ownerNumber from existing settings.js if present
    let preservedOwner = null;
    let preservedBotOwner = null;
    try {
        const currentSettings = require('../settings');
        preservedOwner = currentSettings && currentSettings.ownerNumber ? String(currentSettings.ownerNumber) : null;
        preservedBotOwner = currentSettings && currentSettings.botOwner ? String(currentSettings.botOwner) : null;
    } catch {}
    onStage?.(80, 'নতুন code বসানো ও যাচাই হচ্ছে...');
    const roots = updateRoots();
    for (const root of roots) {
        const rootCopied = [];
        copyRecursive(srcRoot, root, ignore, '', rootCopied);
        if (root === CODE_ROOT) copied.push(...rootCopied);
        // Verify: SOB copied file zip-er sathe byte-equal hotei hobe
        // (age shudhu 3 file check hoto, baki stale theke jeto ->
        // mixed overlay). Na hole update fail, chupchap purano
        // code-e restart hobe na.
        const bad = [];
        for (const rel of rootCopied) {
            const srcFile = path.join(srcRoot, rel);
            const destFile = path.join(root, rel);
            try {
                if (!fs.readFileSync(srcFile).equals(fs.readFileSync(destFile))) bad.push(rel);
            } catch { bad.push(rel); }
        }
        if (bad.length) {
            throw expectedError('Update verify failed: ' + bad.slice(0, 5).join(', ') +
                (bad.length > 5 ? ' shoho ' + bad.length + ' file' : '') +
                ' notun code diye replace hoy nai (stale overlay). Panel theke code folder check koro.');
        }
        const prunedStale = pruneStaleCodeFiles(srcRoot, root);
        if (prunedStale.length) console.log('[update] stale code file archived:', prunedStale.join(', '));
        const fixedImports = ensureTimeFormatImports(root);
        if (fixedImports.length) console.log('[update] timeFormat import injected:', fixedImports.join(', '));
    }
    if (preservedOwner) {
        try {
            const settingsPath = path.join(CODE_ROOT, 'settings.js');
            if (fs.existsSync(settingsPath)) {
                let text = fs.readFileSync(settingsPath, 'utf8');
                text = text.replace(/ownerNumber:\s*'[^']*'/, `ownerNumber: '${preservedOwner}'`);
                if (preservedBotOwner) {
                    text = text.replace(/botOwner:\s*'[^']*'/, `botOwner: '${preservedBotOwner}'`);
                }
                fs.writeFileSync(settingsPath, text);
            }
        } catch {}
    }
    // Cleanup extracted directory
    try { fs.rmSync(extractTo, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(zipPath, { force: true }); } catch {}
    return { copiedFiles: copied };
}

async function restartProcess(sock, chatId, message) {
    // No notice here: updateCommand already sent the single
    // update-complete message before calling this (double notice fix).
    if (process.env.pm_id !== undefined) {
        try {
            // Under PM2, PM2 owns the process lifecycle.
            await run('pm2 restart all');
            return;
        } catch {}
    }
    // Hosts do NOT auto-restart a clean exit (bot-hosting/Altare read it
    // as Stopped), so spawn our own replacement process first, then exit.
    // The child waits ~4s (lib/selfRestart) so lock/session/polling of
    // this process are fully released before it connects.
    require('../lib/selfRestart').selfRestart({ reason: 'update' });
}

/**
 * Safety gate: create a full backup and send it to Telegram BEFORE any
 * update is applied. Throws (aborting the update) if backup creation or
 * Telegram delivery fails, or if Telegram backup env is not configured.
 */
async function backupBeforeUpdate(fetchImpl = fetch) {
    // Automatic backup file dine ekbar (Msk 2026-12-14 20:39): aaj
    // already ekta automatic backup file gele update-e abar pathabe
    // na, update themeo thakbe na. Manual Backup button-e gate nai.
    const gate = require('../lib/autoBackupGate');
    if (gate.autoBackupAlreadySentToday('main')) {
        return { skipped: true, fileName: 'আজকের automatic backup আগেই পাঠানো হয়েছে' };
    }
    const token = String(process.env.BACKUP_TG_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '').trim();
    const tgChatId = require('../lib/mainTransfer').effectiveOwnerChatId(process.env.BACKUP_TG_CHAT_ID || process.env.TELEGRAM_CHAT_ID);
    if (!token || !tgChatId) {
        throw expectedError('Update-এর আগে backup পাঠানো যায়নি: BACKUP_TG_BOT_TOKEN / BACKUP_TG_CHAT_ID বসানো নেই। Update বন্ধ করা হলো।');
    }
    let buffer, fileName;
    try {
        ({ buffer, fileName } = await require('./backup').createTelegramBackup());
    } catch (e) {
        throw expectedError('Update-এর আগে backup তৈরি হয়নি: ' + e.message + ' — Update বন্ধ করা হলো।');
    }
    if (!buffer || !buffer.length) {
        throw expectedError('Update-এর আগে backup খালি এসেছে। Update বন্ধ করা হলো।');
    }
    try {
        await require('../lib/backupCard').sendBackupCard(fetchImpl, token, tgChatId,
            { buffer, fileName, title: '🛡️ Pre-Update Backup' });
    } catch (e) {
        throw expectedError('Pre-update backup Telegram-এ পাঠানো যায়নি: ' + e.message + ' — Update বন্ধ করা হলো।');
    }
    gate.markAutoBackupSent('main', 'update');
    return { fileName, size: buffer.length };
}

async function updateCommand(sock, chatId, message, zipOverride) {
    const senderId = message.key.participant || message.key.remoteJid;
    const isOwner = await isOwnerOrSudo(senderId, sock, chatId);
    
    if (!message.key.fromMe && !isOwner) {
        await sock.sendMessage(chatId, { text: 'শুধু বটের মালিক অথবা Sudo .update ব্যবহার করতে পারবেন।' }, { quoted: message });
        return;
    }
    // Ekta message-ei sob stage edit (Msk 2026-12-16 screenshot):
    // backup check -> backup result/updating -> local backup notice ->
    // complete/error, prottekta alada message na. Prothom stage quoted
    // send, tar key dhore baki sob { text, edit: key }. Edit fail hole
    // shudhu tokhoni fresh message (final/error kokhono harabe na),
    // ar setai notun status message hoye jay.
    let statusKey = null;
    let statusStarted = false;
    // Stage edit serial: progress callback await na holeo purano
    // shotangsho notun stage-er upor bosbe na.
    let stageChain = Promise.resolve();
    const stage = (text, pct = null, label = null, stats = null) => {
        const runStage = async () => {
            if (pct != null) text = text + '\n\n' + loadingText('Update', pct, '🔄', label || 'হচ্ছে...', stats);
            if (statusStarted && statusKey?.id) {
                try {
                    const edited = await sock.sendMessage(chatId,
                        { text, edit: statusKey });
                    if (edited?.key) statusKey = edited.key;
                    return edited;
                } catch {
                    // Edit fail: purano loading delete kore fresh,
                    // naile 2ta loading card roye jay.
                    try {
                        await sock.sendMessage(chatId, { delete: { remoteJid: chatId, fromMe: true, id: statusKey.id } });
                    } catch {}
                }
            }
            const sent = await sock.sendMessage(chatId, { text }, { quoted: message });
            statusStarted = true;
            statusKey = sent?.key || statusKey;
            return sent;
        };
        stageChain = stageChain.then(runStage, runStage);
        return stageChain;
    };
    try {
        await stage('💾 Update-এর আগে backup check হচ্ছে (automatic backup file দিনে একবারই আসে)…', 5, 'backup check হচ্ছে...');
        const preBackup = await backupBeforeUpdate();
        const coreBefore = require('../lib/hotReload').snapshotCore();
        await stage(preBackup.skipped
            ? '✅ আজকের automatic backup file আগেই পাঠানো হয়েছে — আবার পাঠানো হলো না। 🔄 বট আপডেট হচ্ছে…'
            : `✅ Pre-update backup Telegram-এ পাঠানো হইছে (${preBackup.fileName})। 🔄 বট আপডেট হচ্ছে…`, 15, 'update শুরু হচ্ছে...');
        if (zipOverride === 'public' && await hasGitRepo()) {
            const { oldRev, newRev, alreadyUpToDate, commits, files, localBackup } = await updateViaGit((pct, label, stats) => stage('🔄 বট আপডেট হচ্ছে…', pct, label, stats).catch(() => {}));
            if (localBackup) {
                await stage(
                    '🛡️ Local পরিবর্তিত file auto-backup করা হয়েছে, তারপর update চলছে।\n' +
                    '📁 Backup: ' + localBackup.dir + '\n' +
                    localBackup.files.map(f => '• ' + f).join('\n') +
                    '\nSession/data/.env-এ হাত দেওয়া হয়নি।').catch(() => {});
            }
            const summary = alreadyUpToDate ? `✅ Already up to date: ${newRev}` : `✅ Updated to ${newRev}`;
            console.log('[update] summary generated');
            await stage(summary + '\n📦 নতুন package install হচ্ছে…', 90, 'package install হচ্ছে...');
            await run('npm install --legacy-peer-deps --no-audit --no-fund');
        } else {
            const { copiedFiles } = await updateViaZip(sock, chatId, message, zipOverride, (pct, label, stats) => stage('🔄 বট আপডেট হচ্ছে…', pct, label, stats).catch(() => {}));
            // ZIP update-eo npm install lagbe: package bodlaile
            // install na hoile restart-e require fail koira crash.
            await stage('📦 নতুন package install হচ্ছে…', 90, 'package install হচ্ছে...');
            await run('npm install --legacy-peer-deps --no-audit --no-fund');
        }
        // Restart chara update (Msk 2026-12-30): core file na bodlaile
        // socket connected rekhe handler hot reload, restart na.
        const hot = require('../lib/hotReload');
        const coreChanged = hot.changedCore(coreBefore);
        if (!coreChanged.length) {
            try {
                const { cleared } = hot.reloadHandlers();
                await stage('✅ আপডেট সম্পন্ন। Restart ছাড়াই নতুন code চালু হয়েছে, WhatsApp connected আছে।\n• Reload হয়েছে: ' + cleared + 'টি file\nনতুন সংস্করণ দেখতে .ping লিখুন।', 100, 'সম্পন্ন, restart লাগেনি');
                return;
            } catch (e) {
                console.error('[update] hot reload fail, restart-e jachhi:', e?.message || e);
            }
        }
        try {
            await stage('✅ আপডেট সম্পন্ন। মূল অংশ বদলেছে (' + (coreChanged.join(', ') || 'hot reload হয়নি') + '), তাই বট রিস্টার্ট হচ্ছে…', 100, 'সম্পন্ন, restart হচ্ছে...');
            try { require('../lib/restartNotice').saveRestartNotice({ chatId, messageId: statusKey?.id || null, kind: 'update', channel: 'whatsapp' }); } catch {}
            await new Promise(r => setTimeout(r, 3000));
        } catch {
            await stage('✅ সফলভাবে রিস্টার্ট হয়েছে।\nনতুন সংস্করণ দেখতে .ping লিখুন।');
        }
        await restartProcess(sock, chatId, message);
    } catch (err) {
        if (err && err.expected) console.warn('[update]', err.message);
        else console.error('Update failed:', err);
        await stage(`❌ আপডেট ব্যর্থ হয়েছে:\n${String(err.message || err)}`);
    }
}
module.exports = updateCommand;
module.exports.backupBeforeUpdate = backupBeforeUpdate;
module.exports.restartProcess = restartProcess;
module.exports.pruneStaleCodeFiles = pruneStaleCodeFiles;
module.exports.ensureTimeFormatImports = ensureTimeFormatImports;
module.exports.updateViaGit = updateViaGit;
module.exports.parsePorcelain = parsePorcelain;
module.exports.pruneStaleCodeFiles = pruneStaleCodeFiles;
module.exports.expectedError = expectedError;
module.exports.CODE_ROOT = CODE_ROOT;
module.exports.entryRoot = entryRoot;
module.exports.updateRoots = updateRoots;


