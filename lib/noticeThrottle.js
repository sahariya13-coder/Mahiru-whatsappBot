'use strict';
// Same-notice dedupe/throttle (Msk 2026-12-13: session-nai notice flood).
// Key = normalized text (time/numbers stripped). Within window, repeat
// sends are suppressed; caller may edit the stored message instead.
// State change = different key, so it passes immediately.
const WINDOW_MS = 10 * 60 * 1000;
const seen = new Map(); // key -> {at, messageId, chatId}
function noticeKey(text) {
    return String(text || '')
        .replace(/\d{1,2}:\d{2}(:\d{2})?\s*(AM|PM)?/gi, '')
        .replace(/\d{4}-\d{2}-\d{2}/g, '')
        .replace(/\s+/g, ' ').trim().slice(0, 300);
}
function shouldSend(text, now = Date.now(), windowMs = WINDOW_MS) {
    const k = noticeKey(text);
    if (!k) return false;
    const prev = seen.get(k);
    if (prev && now - prev.at < windowMs) return false;
    seen.set(k, { at: now, messageId: prev?.messageId || null, chatId: prev?.chatId || null });
    if (seen.size > 200) { for (const [key, v] of seen) if (now - v.at >= windowMs) seen.delete(key); }
    return true;
}
function recordMessage(text, chatId, messageId) {
    const k = noticeKey(text); const prev = seen.get(k) || { at: Date.now() };
    seen.set(k, { ...prev, chatId, messageId });
}
function existingMessage(text) {
    const v = seen.get(noticeKey(text));
    return v?.messageId ? { chatId: v.chatId, messageId: v.messageId } : null;
}
function reset() { seen.clear(); }
module.exports = { WINDOW_MS, noticeKey, shouldSend, recordMessage, existingMessage, reset };
