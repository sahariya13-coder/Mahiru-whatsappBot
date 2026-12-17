'use strict';
/**
 * Update/Restart confirm edit (Msk 2026-12-15): "আপডেট সম্পন্ন। বট
 * রিস্টার্ট হচ্ছে…" message-tai boot-e edit hoye "✅ Restart সম্পন্ন,
 * Bot Connected" hobe — alada connected card na. Process restart-e
 * message_id hariye jeto, tai {chatId, messageId, kind} data/-te
 * persist thake; boot-e WhatsApp open hole oi message edit hoy.
 * Edit fail hole fresh confirm (confirm kokhono harabe na).
 */
const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, '..', 'data', 'restart-notice.json');
const MAX_AGE_MS = 30 * 60 * 1000;
function saveRestartNotice({ chatId = null, messageId = null, kind = 'restart' } = {}) {
    try {
        fs.mkdirSync(path.dirname(FILE), { recursive: true });
        const tmp = FILE + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, JSON.stringify({
            chatId: chatId ? String(chatId) : null,
            messageId: messageId ? String(messageId) : null,
            kind: kind === 'update' ? 'update' : 'restart',
            at: Date.now(),
        }));
        fs.renameSync(tmp, FILE);
        return true;
    } catch { return false; }
}
function readRestartNotice(now = Date.now()) {
    try {
        const n = JSON.parse(fs.readFileSync(FILE, 'utf8'));
        if (!n || !n.at || now - n.at > MAX_AGE_MS) return null;
        return n;
    } catch { return null; }
}
function clearRestartNotice() {
    try { fs.rmSync(FILE, { force: true }); } catch {}
}
module.exports = { saveRestartNotice, readRestartNotice, clearRestartNotice, FILE, MAX_AGE_MS };
