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
module.exports = { isTelegramError, errorRoute };
