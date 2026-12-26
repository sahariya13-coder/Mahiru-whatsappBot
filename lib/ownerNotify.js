const settings = require('../settings');
const { isTelegramError, slotFromError } = require('./errorRouting');
// Error report Telegram delivery: sub-bot error oi sub owner +
// Bot Owner (onno admin/user na), main error ager main list-e.
async function sendErrorToTelegram(sock, text) {
    const slot = Number(sock?.__mahiruSlot) >= 1 ? Number(sock.__mahiruSlot) : slotFromError(text);
    return require('./telegramControl').sendErrorReportNotice(text, { slot });
}

function normalizeJid(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (raw.includes('@')) return raw.split(':')[0];
    const digits = raw.replace(/\D/g, '');
    return digits ? digits + '@s.whatsapp.net' : '';
}

function getBotInbox(sock) {
    const raw = String(sock?.user?.id || sock?.user?.jid || '').trim();
    if (!raw) return '';
    const normalized = raw.split(':')[0];
    return normalized.includes('@') ? normalized : normalizeJid(normalized);
}

function getOwnerInbox() {
    // Owner notices must use the owner's stable WhatsApp LID, not a phone JID.
    const ownerLid = String(settings.botOwnerLid || settings.ownerLid || '').trim().toLowerCase();
    if (ownerLid.endsWith('@lid')) return ownerLid.split(':')[0];

    console.error('[NOTICE MIRROR] Owner LID could not be resolved. Configure botOwnerLid/ownerLid in settings.');
    return '';
}

// Error-report routing (Msk 2026-12-14): sub-bot notices go to that
// sub-bot's own WhatsApp inbox like the main bot, EXCEPT error reports.
// An error report must NEVER reach the sub-bot user's WhatsApp — not in
// their inbox, and not as an outgoing message in their chat history
// either, so it is never sent through a sub-bot socket at all. Error
// reports go to Telegram (SHUDHU Bot Owner, Msk final
// 2026-12-14 22:02 — sub-owner pabe na) + Msk's own WhatsApp (main socket only).
const isErrorReport = (text) => /MAHIRU ERROR REPORT/i.test(String(text || ''));
const botKind = (sock) => sock?.__mahiruBotKind || 'main'; // untagged legacy = main

async function sendToBotInboxAndOwner(sock, content, options = {}) {
    // Silent ON / Full OFF: bot sends NOTHING on WhatsApp. Error reports
    // still reach Msk on Telegram only (never sub-bot user).
    try {
        if (require('./botMode').isWhatsAppSilentSock(sock)) {
            // Silent: WhatsApp notice na, Telegram jabe — error shudhu
            // Bot Owner-ke, onno report sub-owner-ke (main hole owner-ke).
            if (content?.text) {
                try {
                    if (isErrorReport(content.text)) await sendErrorToTelegram(sock, content.text);
                    else await require('./telegramControl').sendTelegramNotice(content.text, null, { sock });
                } catch {}
            }
            return { sent: [], failed: [{ target: 'bot-silent', error: 'silent-mode' }], blocked: true };
        }
    } catch {}
    if (botKind(sock) === 'sub' && isErrorReport(content?.text)) {
        console.warn('[NOTICE MIRROR] Error report blocked from sub-bot socket (owner-only).');
        return { sent: [], failed: [{ target: 'error-report-owner-only', error: 'blocked-sub-bot' }], blocked: true };
    }
    const botInbox = getBotInbox(sock);
    // Sub report WhatsApp-e shudhu nijer bot inbox-e; Bot Owner-er
    // inbox-e na (main/sub kono somporko na). Main ager motoi dutai.
    const targets = botKind(sock) === 'sub'
        ? [botInbox].filter(Boolean)
        : [...new Set([botInbox, getOwnerInbox()].filter(Boolean))];

    if (!targets.length) {
        const error = 'Bot and owner LID inboxes could not be resolved. Check bot session and owner LID settings.';
        console.error('[NOTICE MIRROR]', error);
        return { sent: [], failed: [{ target: 'inbox-resolution', error }] };
    }

    const sent = [];
    const sentDetails = [];
    const failed = [];
    for (const target of targets) {
        try {
            const res = await sock.sendMessage(target, content, options);
            sent.push(target);
            sentDetails.push({ target, key: res?.key || null });
        } catch (error) {
            failed.push({ target, error: error?.message || String(error) });
            console.error('[NOTICE MIRROR] Could not send to', target, error?.message || error);
        }
    }
    return { sent, sentDetails, failed };
}

async function notifyOwner(sock, text, extra = {}) {
    // Telegram bot errors: Telegram only, never a WhatsApp notice.
    if (isTelegramError(text)) {
        try { return await require('./telegramControl').sendTelegramNotice(text, null, { errorReport: true }); } catch (_) { return false; }
    }
    // Error report on a sub-bot socket: Telegram (Msk) only — never the
    // sub-bot user's WhatsApp. Msk's WhatsApp copy rides the main socket
    // error path in index.js notifyOwnerError.
    if (botKind(sock) === 'sub' && isErrorReport(text)) {
        try { return await sendErrorToTelegram(sock, text); } catch (_) { return false; }
    }
    const result = await sendToBotInboxAndOwner(sock, { text, ...extra });
    // Mirror report to Telegram: sub hole sub-owner, main hole owner.
    // Silent-e sendToBotInboxAndOwner-i Telegram path niyeche, double na.
    let silent = false;
    try { silent = require('./botMode').isWhatsAppSilentSock(sock); } catch {}
    try { if (!silent && !/DISCONNECTED|CONNECTED \/ LOGIN|RECONNECTED/.test(String(text))) require('./telegramControl').sendTelegramNotice(text, null, { sock }).catch(() => {}); } catch (_) {}
    return result.sent.length > 0;
}

// MAHIRU SYSTEM connection card — ONE builder for main + sub-bots so a
// sub-bot connect/reconnect notice in its own WhatsApp inbox looks
// exactly like the main bot's (Msk 2026-12-14).
function connectionCardText({ connectionLabel, loginNumber, ramMb, time, extraLines = [] } = {}) {
    const { formatDhaka } = require('./timeFormat');
    return [
        '╭━━━━━━━━━━━━━━━━━━━╮',
        '┃  🤖 *MAHIRU SYSTEM*  ┃',
        '╰━━━━━━━━━━━━━━━━━━━╯',
        '',
        `🔔 *নোটিশ:* BOT ${connectionLabel}`,
        `👑 *Bot Owner:* ${settings.ownerDisplayName || settings.botOwner || 'MSK'}`,
        `📱 *Login Number:* ${require('./waAuth').formatBotNumber(loginNumber) || 'Unknown'}`,
        `⚙️ *Version:* ${settings.version || 'Unknown'}`,
        `🧠 *RAM Usage:* ${ramMb ?? Math.round(process.memoryUsage().rss / 1024 / 1024)} MB`,
        `🕒 *সময়:* ${time || formatDhaka()}`,
        ...extraLines,
        '',
        '✅ *Status:* Online and Ready!',
        '━━━━━━━━━━━━━━━━━━━'
    ].join('\n');
}

async function notifyBothInboxes(sock, text, extra = {}) {
    const result = await sendToBotInboxAndOwner(sock, { text, ...extra });
    return result.sent.length > 0;
}

module.exports = {
    normalizeJid,
    getBotInbox,
    getOwnerInbox,
    sendToBotInboxAndOwner,
    notifyOwner,
    notifyBothInboxes,
    isErrorReport,
    botKind,
    connectionCardText
};
