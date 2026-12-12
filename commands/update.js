const { exec } = require('child_process');
const fs = require('fs');
const path = require('path');
const https = require('https');
const settings = require('../settings');
const isOwnerOrSudo = require('../lib/isOwner');

function run(cmd) {
    return new Promise((resolve, reject) => {
        exec(cmd, { windowsHide: true }, (err, stdout, stderr) => {
            if (err) return reject(new Error((stderr || stdout || err.message || '').toString()));
            resolve((stdout || '').toString());
        });
    });
}

async function hasGitRepo() {
    const gitDir = path.join(process.cwd(), '.git');
    if (!fs.existsSync(gitDir)) return false;
    try {
        await run('git --version');
        return true;
    } catch {
        return false;
    }
}

async function updateViaGit() {
    const oldRev = (await run('git rev-parse HEAD')).trim();
    const branch = (await run('git branch --show-current')).trim();

    if (!branch) {
        throw new Error('বর্তমান Git branch শনাক্ত হয়নি। Hosting Panel থেকে সঠিক branch deploy করুন; updater কোনো branch অনুমান করে নেবে না।');
    }
    if (!/^[A-Za-z0-9._/-]+$/.test(branch) || branch.startsWith('-') || branch.includes('..')) {
        throw new Error('নিরাপত্তার জন্য Git branch name যাচাই করা যায়নি।');
    }

    // Never discard local edits or untracked runtime data during an update.
    const localChanges = (await run('git status --porcelain --untracked-files=no')).trim();
    if (localChanges) {
        throw new Error('Local tracked file পরিবর্তিত আছে। আগে পরিবর্তন commit/backup করুন; updater কোনো local change মুছবে না।');
    }

    await run(`git fetch origin +refs/heads/${branch}:refs/remotes/origin/${branch}`);
    const newRev = (await run(`git rev-parse refs/remotes/origin/${branch}`)).trim();
    const alreadyUpToDate = oldRev === newRev;
    if (alreadyUpToDate) {
        return { oldRev, newRev, alreadyUpToDate: true, commits: '', files: '', branch };
    }

    const mergeBase = (await run(`git merge-base ${oldRev} ${newRev}`)).trim();
    if (mergeBase !== oldRev) {
        throw new Error('Local branch ও remote branch সরাসরি fast-forward করা যাচ্ছে না। নিরাপদে আপডেট করতে Hosting Panel থেকে branch sync করুন।');
    }

    const commits = await run(`git log --pretty=format:"%h %s (%an)" ${oldRev}..${newRev}`).catch(() => '');
    const files = await run(`git diff --name-status ${oldRev} ${newRev}`).catch(() => '');
    await run(`git merge --ff-only ${newRev}`);
    return { oldRev, newRev, alreadyUpToDate: false, commits, files, branch };
}

function downloadFile(url, dest, visited = new Set()) {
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
                    'Accept': '*/*'
                }
            }, res => {
                // Handle redirects
                if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
                    const location = res.headers.location;
                    if (!location) return reject(new Error(`HTTP ${res.statusCode} without Location`));
                    const nextUrl = new URL(location, url).toString();
                    res.resume();
                    return downloadFile(nextUrl, dest, visited).then(resolve).catch(reject);
                }

                if (res.statusCode !== 200) {
                    return reject(new Error(`HTTP ${res.statusCode}`));
                }

                const file = fs.createWriteStream(dest);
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
    throw new Error("No system unzip tool found (unzip/7z/busybox). Git mode is recommended on this panel.");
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

async function updateViaZip(sock, chatId, message, zipOverride) {
    const zipUrl = (zipOverride || settings.updateZipUrl || process.env.UPDATE_ZIP_URL || '').trim();
    if (!zipUrl) {
        throw new Error('No ZIP URL configured. Set settings.updateZipUrl or UPDATE_ZIP_URL env.');
    }
    const tmpDir = path.join(process.cwd(), 'tmp');
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
    const zipPath = path.join(tmpDir, 'update.zip');
    await downloadFile(zipUrl, zipPath);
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
    copyRecursive(srcRoot, process.cwd(), ignore, '', copied);
    if (preservedOwner) {
        try {
            const settingsPath = path.join(process.cwd(), 'settings.js');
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
    try {
        await sock.sendMessage(chatId, { text: '✅ আপডেট সম্পন্ন! বট রিস্টার্ট হচ্ছে…' }, { quoted: message });
    } catch {}
    try {
        // Preferred: PM2
        await run('pm2 restart all');
        return;
    } catch {}
    // Panels usually auto-restart when the process exits.
    // Exit after a short delay to allow the above message to flush.
    setTimeout(() => {
        process.exit(0);
    }, 500);
}

/**
 * Safety gate: create a full backup and send it to Telegram BEFORE any
 * update is applied. Throws (aborting the update) if backup creation or
 * Telegram delivery fails, or if Telegram backup env is not configured.
 */
async function backupBeforeUpdate(fetchImpl = fetch) {
    const token = String(process.env.BACKUP_TG_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '').trim();
    const tgChatId = String(process.env.BACKUP_TG_CHAT_ID || process.env.TELEGRAM_CHAT_ID || '').trim();
    if (!token || !tgChatId) {
        throw new Error('Update-er age backup pathano jayni: BACKUP_TG_BOT_TOKEN / BACKUP_TG_CHAT_ID set nai. Update abort kora holo.');
    }
    let buffer, fileName;
    try {
        ({ buffer, fileName } = await require('./backup').createTelegramBackup());
    } catch (e) {
        throw new Error('Update-er age backup toiri failed: ' + e.message + ' — Update abort kora holo.');
    }
    if (!buffer || !buffer.length) {
        throw new Error('Update-er age backup empty asche. Update abort kora holo.');
    }
    const form = new FormData();
    form.append('chat_id', tgChatId);
    form.append('caption', '🛡️ Pre-Update Backup (update-er age auto backup)\n📁 ' + fileName +
        '\n🕒 ' + new Date().toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka' }) +
        '\nUpdate-e problem hole ei file diye Restore korte parba.');
    form.append('document', new Blob([buffer], { type: 'application/gzip' }), fileName);
    let res;
    try {
        res = await fetchImpl(`https://api.telegram.org/bot${token}/sendDocument`, {
            method: 'POST', body: form, signal: AbortSignal.timeout(120000)
        });
    } catch (e) {
        throw new Error('Pre-update backup Telegram-e pathano failed: ' + e.message + ' — Update abort kora holo.');
    }
    let payload = null;
    try { payload = await res.json(); } catch {}
    if (!res.ok || payload?.ok !== true) {
        throw new Error('Pre-update backup Telegram-e pathano failed: ' +
            (payload?.description || ('Telegram HTTP ' + res.status)) + ' — Update abort kora holo.');
    }
    return { fileName, size: buffer.length };
}

async function updateCommand(sock, chatId, message, zipOverride) {
    const senderId = message.key.participant || message.key.remoteJid;
    const isOwner = await isOwnerOrSudo(senderId, sock, chatId);
    
    if (!message.key.fromMe && !isOwner) {
        await sock.sendMessage(chatId, { text: 'শুধু বটের মালিক অথবা Sudo .update ব্যবহার করতে পারবেন।' }, { quoted: message });
        return;
    }
    try {
        // Minimal UX
        await sock.sendMessage(chatId, { text: '💾 Update-er age backup niye Telegram-e pathano hocche…' }, { quoted: message });
        const preBackup = await backupBeforeUpdate();
        await sock.sendMessage(chatId, { text: `✅ Pre-update backup Telegram-e pathano hoise (${preBackup.fileName})। 🔄 বট আপডেট হচ্ছে, অপেক্ষা করুন…` }, { quoted: message });
        if (await hasGitRepo()) {
            // silent
            const { oldRev, newRev, alreadyUpToDate, commits, files } = await updateViaGit();
            // Short message only: version info
            const summary = alreadyUpToDate ? `✅ Already up to date: ${newRev}` : `✅ Updated to ${newRev}`;
            console.log('[update] summary generated');
            // silent
            await run('npm install --no-audit --no-fund');
        } else {
            const { copiedFiles } = await updateViaZip(sock, chatId, message, zipOverride);
            // silent
        }
        try {
            const v = require('../settings').version || '';
            await sock.sendMessage(chatId, { text: `✅ আপডেট সম্পন্ন। বট রিস্টার্ট হচ্ছে…` }, { quoted: message });
        } catch {
            await sock.sendMessage(chatId, { text: '✅ সফলভাবে রিস্টার্ট হয়েছে।\nনতুন সংস্করণ দেখতে .ping লিখুন।' }, { quoted: message });
        }
        await restartProcess(sock, chatId, message);
    } catch (err) {
        console.error('Update failed:', err);
        await sock.sendMessage(chatId, { text: `❌ আপডেট ব্যর্থ হয়েছে:\n${String(err.message || err)}` }, { quoted: message });
    }
}

module.exports = updateCommand;
module.exports.backupBeforeUpdate = backupBeforeUpdate;


