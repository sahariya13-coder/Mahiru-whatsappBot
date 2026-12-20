'use strict';
/**
 * Update/Restart confirm edit (Msk 2026-12-15): "আপডেট সম্পন্ন। বট
 * রিস্টার্ট হচ্ছে…" message-tai boot-e edit hoye "✅ Restart সম্পন্ন,
 * Bot Connected" hobe — alada connected card na. Process restart-e
 * message_id hariye jeto, tai {chatId, messageId, kind} data/-te
 * persist thake; boot-e WhatsApp open hole oi message edit hoy.
 * Edit fail hole fresh confirm (confirm kokhono harabe na).
 * WhatsApp ar Telegram notice alada key-te: ekta onnotake
 * overwrite/consume korbe na.
 */
const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, '..', 'data', 'restart-notice.json');
const MAX_AGE_MS = 30 * 60 * 1000;

function loadAll() {
    try {
        const n = JSON.parse(fs.readFileSync(FILE, 'utf8'));
        if (!n || typeof n !== 'object') return {};
        if (n.whatsapp || n.telegram) return n;
        // Purano single-notice format
        if (n.at) {
            const ch = n.channel || (n.chatId && String(n.chatId).includes('@') ? 'whatsapp' : 'telegram');
            return { [ch]: n };
        }
        return {};
    } catch { return {}; }
}
function writeAll(all) {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = FILE + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(all));
    fs.renameSync(tmp, FILE);
}
function saveRestartNotice({ chatId = null, messageId = null, kind = 'restart', channel = null } = {}) {
    try {
        const ch = channel === 'whatsapp' || channel === 'telegram' ? channel
            : (chatId && String(chatId).includes('@') ? 'whatsapp' : 'telegram');
        const all = loadAll();
        all[ch] = {
            chatId: chatId ? String(chatId) : null,
            // WhatsApp message id string, Telegram numeric — type preserve
            messageId: messageId == null ? null
                : (typeof messageId === 'number' ? messageId : String(messageId)),
            channel: ch,
            kind: kind === 'update' ? 'update' : 'restart',
            at: Date.now(),
        };
        writeAll(all);
        return true;
    } catch { return false; }
}
function readRestartNotice(now = Date.now(), channel = null) {
    const all = loadAll();
    const pick = (ch) => {
        const n = all[ch];
        if (!n || !n.at || now - n.at > MAX_AGE_MS) return null;
        return { ...n, channel: ch };
    };
    if (channel) return pick(channel);
    return pick('whatsapp') || pick('telegram');
}
function clearRestartNotice(channel = null) {
    try {
        if (!channel) { fs.rmSync(FILE, { force: true }); return; }
        const all = loadAll();
        delete all[channel];
        if (!Object.keys(all).length) fs.rmSync(FILE, { force: true });
        else writeAll(all);
    } catch {}
}
module.exports = { saveRestartNotice, readRestartNotice, clearRestartNotice, FILE, MAX_AGE_MS };
