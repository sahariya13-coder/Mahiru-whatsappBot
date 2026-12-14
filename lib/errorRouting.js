'use strict';
// Owner rule (2026-12-14): Telegram bot errors go ONLY to the Telegram
// control bot, never as a WhatsApp notice. WhatsApp errors DO come to the
// Telegram bot (and keep the WhatsApp owner notice as before).
const TELEGRAM_ERROR_RE = /\[TG CONTROL\]|\[TG\]|api\.telegram\.org|telegram (?:bot|control|api)|callback failed|inline keyboard|bot was blocked by the user|chat not found|message is not modified|message to edit not found|query is too old/i;
function isTelegramError(detail, source) {
    return TELEGRAM_ERROR_RE.test(String(source || '')) || TELEGRAM_ERROR_RE.test(String(detail || ''));
}
// Returns { telegram: bool, whatsapp: bool } delivery plan for an error.
function errorRoute(detail, source) {
    return isTelegramError(detail, source)
        ? { telegram: true, whatsapp: false }
        : { telegram: true, whatsapp: true };
}
// Sub-bot error slot (Msk 2026-12-14 21:58): sub-bot-er error report
// oi sub-bot owner-er Telegram-e jabe, Bot Owner-er Telegram-eo.
// Slot context (botScope ALS) na thakle log/source prefix theke dhora
// hoy — sub socket event handler scope-er baire console.error kore
// '[SUBBOT N] ...' / source 'Sub-Bot N Message Handler Error'.
function slotFromError(detail, source) {
    const text = String(source || '') + ' ' + String(detail || '');
    const m = text.match(/\[SUBBOT\s+(\d+)\]/i) || text.match(/\bSub-Bot\s+(\d+)\b/i);
    const slot = m ? Number(m[1]) : null;
    return Number.isInteger(slot) && slot >= 1 ? slot : null;
}
// Telegram recipients for an error report. Sub-bot error: ONLY the
// Bot Owner chats + that sub-bot's own owner — onno user/admin (Bot
// Admin, Sub-Bot Admin, onno sub owner) onner sub error pabe na.
// Main/other error: ager main notice list-i.
function errorRecipients({ slot, subOwnerId, ownerChatIds, mainNoticeIds } = {}) {
    const clean = (ids) => [...new Set((ids || []).map(v => String(v || '').trim()).filter(Boolean))];
    if (slot) return clean([...(ownerChatIds || []), subOwnerId]);
    return clean(mainNoticeIds);
}
module.exports = { isTelegramError, errorRoute, slotFromError, errorRecipients };
