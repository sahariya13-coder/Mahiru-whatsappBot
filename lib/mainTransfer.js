'use strict';
/**
 * Main bot Full Transfer ownership (Msk 2026-12-17).
 * Owner menu theke transfer korle notun Telegram user-i main
 * owner (sob control/report/subbot), purono owner ID normal
 * user — owner menu/control kichui pabe na.
 * Record alada local file-e: data/main-owner-transfer.json
 * (audit soho). Env (TELEGRAM_ADMIN_ID/BACKUP_TG_CHAT_ID)
 * bodlay na; effective owner hisebe ei override-i kaj kore.
 * Recovery (vul ID hole): host-e ei file delete kore bot
 * restart dile env owner abar fire asbe — tai file-ta
 * backup-e rakha joruri, ar transfer confirm double.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const transferFile = () => process.env.MAHIRU_MAIN_TRANSFER_FILE
    || path.join(ROOT, 'data', 'main-owner-transfer.json');
function readTransfer() {
    try {
        const d = JSON.parse(fs.readFileSync(transferFile(), 'utf8'));
        if (d && /^\d{5,15}$/.test(String(d.telegramId || ''))) return d;
    } catch {}
    return null;
}
function setTransfer(telegramId, fromId) {
    const prev = readTransfer();
    const rec = {
        telegramId: String(telegramId),
        fromId: String(fromId || ''),
        at: Date.now(),
        audit: [...(Array.isArray(prev?.audit) ? prev.audit : []),
            { fromId: String(fromId || ''), toId: String(telegramId), at: Date.now() }].slice(-20),
    };
    const file = transferFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(rec, null, 2));
    fs.renameSync(tmp, file);
    return rec;
}
function clearTransfer() { try { fs.unlinkSync(transferFile()); } catch {} }
const transferredOwnerId = () => readTransfer()?.telegramId || null;
// Notice/backup destination: transfer hole notun owner-er DM,
// na hole env chat jemon chilo temon.
const effectiveOwnerChatId = (envChatId) => transferredOwnerId() || String(envChatId || '').trim();
module.exports = { transferFile, readTransfer, setTransfer, clearTransfer, transferredOwnerId, effectiveOwnerChatId };
