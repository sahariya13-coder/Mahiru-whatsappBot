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
const ROOT_BACKUP_DIR = /^(backup|backups|backup-.*)$/i;
// Archived WhatsApp sessions (401 logout / re-pair archive) are NEVER
// auto-deleted: rollback/re-pair recovery depends on them and the owner
// asked how long they stay (2026-12-21) — answer: until owner removes
// them. Only backup tarballs/snapshots are cleaned here.
const SESSION_ARCHIVE_DIR = /^(session-|session-sub\d+-archive-|session-archive-|session-unusable-)/;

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
    // .mahiru-backup: snapshot copy delete; state file + session
    // archive thakbe (archive auto-delete na, upore dekho).
    const backupDir = path.join(root, '.mahiru-backup');
    try {
        for (const e of fs.readdirSync(backupDir, { withFileTypes: true })) {
            if (KEEP_IN_BACKUP_DIR.has(e.name)) continue;
            if (e.isDirectory() && SESSION_ARCHIVE_DIR.test(e.name)) continue;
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
    const chatId = require('./mainTransfer').effectiveOwnerChatId(env.BACKUP_TG_CHAT_ID || env.TELEGRAM_CHAT_ID);
    if (!token || !chatId) return false;
    const title = String(caption || '🛡️ Mahiru Backup').split('\n')[0];
    // Boro backup part-e (Msk 2026-12-25): prottek part download
    // joggo, restore-e sob part jora hobe. Daily/manual duitai.
    const fp = require('./fileParts');
    if (buffer.length > fp.BACKUP_PART_BYTES) {
        const mt = await require('./mtprotoSend').sendDocumentMtproto({ token, chatId, buffer, fileName,
            caption: require('./backupCard').backupCaption(title, buffer) });
        if (mt.ok) return true;
        console.warn('[BACKUP] MTProto fail, part fallback:', mt.error);
    }
    for (const part of fp.splitBuffer(buffer, fileName, { maxPartBytes: fp.BACKUP_PART_BYTES })) {
        await require('./backupCard').sendBackupCard(fetchImpl, token, chatId,
            { buffer: part.buffer, fileName: part.fileName, title,
              extra: part.total > 1 ? '📦 Part ' + part.index + '/' + part.total + ' — Restore-এর সময় সব part একসাথে পাঠাও' : undefined });
    }
    return true;
}

module.exports = { cleanupLocalBackups, startBackupCleanup, sendBackupToTelegram };
