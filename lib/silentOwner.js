'use strict';
// Silent mode owner exception (Msk 2026-12-14 clarification): Silent-e
// normal user/sudo-r jonno complete silence, kintu bot OWNER nijer
// command use korte parbe. Main-e Bot Owner, sub-e sub-bot-er owner
// (paired number nijer-i). Full OFF-e karo-i na. Telegram theke ON
// korar system ager motoi.
function messageText(message) {
    const m = message?.message?.ephemeralMessage?.message || message?.message || {};
    return String(
        m.conversation || m.extendedTextMessage?.text ||
        m.imageMessage?.caption || m.videoMessage?.caption ||
        m.buttonsResponseMessage?.selectedDisplayText ||
        m.buttonsResponseMessage?.selectedButtonId ||
        m.listResponseMessage?.title ||
        m.listResponseMessage?.singleSelectReply?.selectedRowId ||
        m.templateButtonReplyMessage?.selectedDisplayText ||
        m.templateButtonReplyMessage?.selectedId ||
        // Group-add notice button tap (gnotice:active/deactive/
        // delete) interactive response-e ashe, text-e na.
        (() => { try { return require('./buttonEngine').extractInteractiveCommand(message) || ''; } catch { return ''; } })()
    ).trim();
}
const looksLikeCommand = (message) => {
    const t = messageText(message);
    return t.startsWith('.') || t.startsWith('gnotice:') ||
        /^(active|activate|deactive|deactivate|inactive|delete)$/i.test(t);
};

const digits = (v) => String(v || '').split(':')[0].split('@')[0].replace(/\D/g, '');
async function isSilentOwnerCommand(sock, message) {
    try {
        if (require('./botMode').modeForSock(sock) !== 'silent') return false;
        // Step-by-step flow-er answer command na (plain text) — owner-er
        // pending step thakle Silent-eo cholbe, normal user-er na.
        if (!looksLikeCommand(message)
            && !require('./stepFlow').hasPendingForMessage(sock, message)) return false;
        // Bot runs on owner's own number (main + sub): fromMe = owner.
        if (message?.key?.fromMe) return true;
        const senderCands = [
            message?.key?.participant, message?.key?.participantAlt,
            message?.key?.remoteJid, message?.key?.remoteJidAlt
        ].filter(Boolean);
        if (sock?.__mahiruBotKind === 'sub') {
            // Sub owner = paired number nijei. Sudo/normal na.
            const ownDigits = digits(sock?.user?.id);
            const ownLid = String(sock?.user?.lid || '').split(':')[0];
            if (senderCands.some(c =>
                (ownDigits && digits(c) === ownDigits && !String(c).includes('@lid')) ||
                (ownLid && String(c).split(':')[0] === ownLid))) return true;
            // Bot Owner (Msk) main number theke sub-bot-e command dileo
            // cholbe (2026-12-14 21:20 report: sub bot reply dey na —
            // bot Silent ON chilo, Bot Owner-er command-o silence-e
            // atke jeto). Normal/sudo-r jonno silence ager motoi.
            return await require('./isOwner').isBotOwner(
                senderCands[0] || '', sock, message?.key?.remoteJid, message);
        }
        // Main: shudhu configured Bot Owner (sudo na).
        const senderId = senderCands[0] || '';
        return await require('./isOwner').isBotOwner(
            senderId, sock, message?.key?.remoteJid, message);
    } catch { return false; }
}
module.exports = { messageText, looksLikeCommand, isSilentOwnerCommand };
