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
// Sub-bot error slot: error report SHUDHU Bot Owner-er Telegram-e
// jabe (Msk final 2026-12-14 22:02), sub-owner pabe na. Slot shudhu
// report-e label + throttle alada korar jonno.
// Slot context (botScope ALS) na thakle log/source prefix theke dhora
// hoy — sub socket event handler scope-er baire console.error kore
// '[SUBBOT N] ...' / source 'Sub-Bot N Message Handler Error'.
function slotFromError(detail, source) {
    const text = String(source || '') + ' ' + String(detail || '');
    const m = text.match(/\[SUBBOT\s+(\d+)\]/i) || text.match(/\bSub-Bot\s+(\d+)\b/i);
    const slot = m ? Number(m[1]) : null;
    return Number.isInteger(slot) && slot >= 1 ? slot : null;
}
// Telegram recipients for an error report: ONLY Bot Owner chats —
// sub-owner/admin keu na (main hok ba sub hok).
function errorRecipients({ ownerChatIds } = {}) {
    return [...new Set((ownerChatIds || []).map(v => String(v || '').trim()).filter(Boolean))];
}
// Sadharon user bhul (bhul backup file/key/kind) error report na
// (Msk 2026-12-26): sohoj card-i jabe, MAHIRU ERROR REPORT na.
const USER_BACKUP_ERROR_RE = /full backup না|তোমার Bot-এর backup না|backup file ঠিক|Decrypt fail|key-এর format ঠিক নেই|kind: [a-z-]+|এই backup অন্য কারো|Empty (full )?backup file/i;
function isUserBackupError(detail) {
    return USER_BACKUP_ERROR_RE.test(String(detail || ''));
}
module.exports = { isTelegramError, errorRoute, slotFromError, errorRecipients, isUserBackupError };
