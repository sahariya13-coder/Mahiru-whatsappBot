'use strict';
// Telegram rejects inline button text that is not valid UTF-8. JS strings
// are UTF-16: truncating with slice() can split an emoji surrogate pair and
// leave a lone surrogate, which JSON.stringify emits raw and Telegram
// rejects ("inline keyboard button text must be encoded in UTF-8").
// Every outbound Telegram payload passes through here so no surface can
// send a lone surrogate again.
function stripLoneSurrogates(value) {
    const s = String(value ?? '');
    if (typeof s.toWellFormed === 'function') return s.toWellFormed();
    return s.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '�');
}
// Grapheme-safe truncation: never splits emoji, ZWJ sequences, flags or
// combining marks. Falls back to code points when Intl.Segmenter is absent.
function truncateGraphemes(value, max) {
    const s = stripLoneSurrogates(value);
    const limit = Math.max(0, Number(max) || 0);
    if (!limit) return '';
    let parts;
    try {
        parts = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s)].map(p => p.segment);
    } catch { parts = [...s]; }
    return parts.length <= limit ? s : parts.slice(0, limit).join('');
}
const sanitizeButtonText = (value, max = 64) => truncateGraphemes(value, max).trim() || '•';
function sanitizeKeyboard(keyboard) {
    if (!keyboard || !Array.isArray(keyboard.inline_keyboard)) return keyboard;
    return {
        ...keyboard,
        inline_keyboard: keyboard.inline_keyboard.map(row => (Array.isArray(row) ? row : [row]).map(btn => {
            if (!btn || typeof btn !== 'object') return btn;
            const out = { ...btn };
            if (typeof out.text === 'string') out.text = sanitizeButtonText(out.text);
            if (out.copy_text && typeof out.copy_text.text === 'string')
                out.copy_text = { ...out.copy_text, text: stripLoneSurrogates(out.copy_text.text) };
            return out;
        }))
    };
}
// Sanitize every user-visible string field of a Bot API JSON body.
function sanitizeTelegramBody(body) {
    if (!body || typeof body !== 'object') return body;
    const out = { ...body };
    for (const key of ['text', 'caption', 'title', 'description', 'message_text'])
        if (typeof out[key] === 'string') out[key] = stripLoneSurrogates(out[key]);
    if (out.rich_message && typeof out.rich_message.html === 'string')
        out.rich_message = { ...out.rich_message, html: stripLoneSurrogates(out.rich_message.html) };
    if (out.reply_markup) out.reply_markup = sanitizeKeyboard(out.reply_markup);
    return out;
}
// Same for multipart FormData bodies (caption / reply_markup JSON strings).
function sanitizeTelegramForm(form) {
    if (!form || typeof form.entries !== 'function') return form;
    const out = new FormData();
    for (const [key, value] of form.entries()) {
        if (typeof value !== 'string') { out.append(key, value); continue; }
        if (key === 'reply_markup') {
            try { out.append(key, JSON.stringify(sanitizeKeyboard(JSON.parse(value)))); continue; } catch {}
        }
        out.append(key, stripLoneSurrogates(value));
    }
    return out;
}
module.exports = { stripLoneSurrogates, truncateGraphemes, sanitizeButtonText, sanitizeKeyboard, sanitizeTelegramBody, sanitizeTelegramForm };
