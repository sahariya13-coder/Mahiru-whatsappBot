/**
 * Owner rule: backup folder/file hosting-e thakbe na.
 * Backup Telegram/WhatsApp-e pathano hoy; local copy delete.
 * Live session/ + data/ kokhono touch hoy na. .mahiru-backup-e shudhu
 * chhoto state file (telegram-state.json, last-backup.json) thake.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const KEEP_IN_BACKUP_DIR = new Set(['telegram-state.json', 'last-backup.json']);
const ROOT_BACKUP_FILE = /^(prepull-|backup|.*-backup|archive\.tar\.gz$|Mahiru-.*\.tar\.gz$|backup-verify)/i;
const ROOT_BACKUP_DIR = /^(backup|backups|backup-.*|\.mahiru-session-backups)$/i;

function rm(target) {
    try { fs.rmSync(target, { recursive: true, force: true }); return true; }
    catch (_) { return false; }
}

function cleanupLocalBackups(root = ROOT) {
    const removed = [];
    const del = (full) => { if (rm(full)) removed.push(path.relative(root, full)); };
    try {
        for (const e of fs.readdirSync(root, { withFileTypes: true })) {
            if (e.name === 'session' || e.name === 'data' || e.name.startsWith('session-sub')) continue;
            const full = path.join(root, e.name);
            if (e.isDirectory() && ROOT_BACKUP_DIR.test(e.name)) del(full);
            else if (e.isFile() && (ROOT_BACKUP_FILE.test(e.name) && /\.(tar\.gz|json\.gz|zip|txt)$/i.test(e.name))) del(full);
        }
    } catch (_) {}
    // data/backups subfolder
    del(path.join(root, 'data', 'backups'));
    // .mahiru-backup: archives, session archives, snapshot copy delete;
    // shudhu state file thakbe.
    const backupDir = path.join(root, '.mahiru-backup');
    try {
        for (const e of fs.readdirSync(backupDir, { withFileTypes: true })) {
            if (KEEP_IN_BACKUP_DIR.has(e.name)) continue;
            del(path.join(backupDir, e.name));
        }
    } catch (_) {}
    if (removed.length) console.log('[BACKUP CLEANUP] Local backup delete:', removed.join(', '));
    return removed;
}

let timer = null;
function startBackupCleanup(root = ROOT) {
    cleanupLocalBackups(root);
    if (timer) return;
    timer = setInterval(() => cleanupLocalBackups(root), 60 * 60 * 1000);
    if (typeof timer.unref === 'function') timer.unref();
}

// Backup buffer Telegram owner chat-e pathao. Success hole true.
async function sendBackupToTelegram(buffer, fileName, caption, env = process.env, fetchImpl = fetch) {
    const token = String(env.BACKUP_TG_BOT_TOKEN || env.TELEGRAM_BOT_TOKEN || '').trim();
    const chatId = String(env.BACKUP_TG_CHAT_ID || env.TELEGRAM_CHAT_ID || '').trim();
    if (!token || !chatId) return false;
    const form = new FormData();
    form.append('chat_id', chatId);
    if (caption) form.append('caption', caption);
    form.append('document', new Blob([buffer], { type: 'application/gzip' }), fileName);
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendDocument`, { method: 'POST', body: form });
    if (!res.ok) throw new Error('Telegram backup send failed: ' + res.status);
    return true;
}

module.exports = { cleanupLocalBackups, startBackupCleanup, sendBackupToTelegram };
