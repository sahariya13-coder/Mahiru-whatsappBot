/**
 * Mahiru Full Backup (Msk 2026-12-14): manual, owner-only, Telegram button.
 *
 * Normal backup (commands/backup.js) = data/ + settings.js + config.js +
 * .env, NO WhatsApp session. Daily/scheduled auto backup is ALWAYS Normal.
 *
 * Full backup = main session + sub-bot sessions (session-subN) + ALL data/
 * (incl. Group Toggles) + settings.js/config.js/baileys_store.json,
 * AES-256-GCM encrypted with the same bundle format as lib/sessionTransfer.
 * Excluded: cache/tmp/node_modules, backup folders (.mahiru-backup,
 * .mahiru-session-backups, data/backups...), transfer markers, and .env
 * (.env moves panel-to-panel / stays on host — secrets never ride along,
 * not even encrypted, so a leaked bundle+key cannot spread API keys).
 *
 * The random key is delivered ONLY to the owner's WhatsApp inbox (same
 * separate-channel pattern as .transfer export); the encrypted file goes
 * to Telegram. Session plaintext never goes to Telegram/chat/GitHub/logs.
 */
const transfer = require('./sessionTransfer');

const MAX_FULL_BYTES = 19 * 1024 * 1024; // Telegram bot send/download limit

function createFullBackup({ root } = {}) {
    const { bundle, key, header } = transfer.createBundle({
        ...(root ? { root } : {}),
        includeSession: true,
        allData: true,
        includeBackupDirs: false,
        kind: 'full-backup',
    });
    if (bundle.length > MAX_FULL_BYTES) {
        throw new Error('Full backup ' + (bundle.length / 1024 / 1024).toFixed(1) +
            ' MB — Telegram 20 MB limit cross korbe, pathano jabe na');
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    return {
        buffer: bundle,
        key: key.toString('base64'),
        header,
        fileName: 'Mahiru-FullBackup-' + stamp + '.bin',
        size: bundle.length,
        fileCount: header.fileCount,
    };
}

// Validate + decrypt without writing (confirm screen / wrong-key check).
function inspectFullBackup(buffer, keyText) {
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('Empty full backup file');
    const key = transfer.parseKey(keyText);
    const { header, payload } = transfer.decryptBundle(buffer, key);
    if (payload.kind !== 'full-backup' && payload.kind !== 'session') {
        throw new Error('Ei file full backup na (kind: ' + (payload.kind || 'unknown') + ')');
    }
    return { header, createdAt: payload.createdAt || header.createdAt || null, fileCount: header.fileCount };
}

// Restore over the current host state. Caller takes a Normal safety backup
// first and restarts after. force=true: replacing a live registered session
// is the whole point of a full restore; the old session dir is archived by
// importBundle under .mahiru-session-backups, never deleted outright.
function restoreFullBackup(buffer, keyText, { root } = {}) {
    const info = inspectFullBackup(buffer, keyText);
    const key = transfer.parseKey(keyText);
    const result = transfer.importBundle(buffer, { ...(root ? { root } : {}), key, force: true });
    return { ...result, createdAt: info.createdAt };
}

module.exports = { createFullBackup, inspectFullBackup, restoreFullBackup, MAX_FULL_BYTES };
