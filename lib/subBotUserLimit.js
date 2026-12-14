// Per-user Sub-Bot add limit (Msk 2026-12-14): other Telegram users may
// add sub-bots up to a limit — global default 1, owner can change the
// default for everyone and/or set a per-user override (higher or lower).
// Pure logic only; persistence lives in telegram-state.json via
// telegramControl readState/writeState. RAM slot limit applies on top.
const MAX_LIMIT = 20;
const clampLimit = (n, fallback = 1) => {
    const v = Number(n);
    if (!Number.isFinite(v)) return fallback;
    return Math.max(0, Math.min(MAX_LIMIT, Math.trunc(v)));
};
function normalizeSettings(raw) {
    const s = (raw && typeof raw === 'object') ? raw : {};
    const overrides = {};
    for (const [id, v] of Object.entries(s.overrides || {})) {
        if (/^\d{5,15}$/.test(String(id))) overrides[String(id)] = clampLimit(v);
    }
    return { default: clampLimit(s.default, 1), overrides };
}
const limitForUser = (settings, userId) => {
    const s = normalizeSettings(settings);
    const id = String(userId || '');
    return Object.prototype.hasOwnProperty.call(s.overrides, id) ? s.overrides[id] : s.default;
};
const hasOverride = (settings, userId) =>
    Object.prototype.hasOwnProperty.call(normalizeSettings(settings).overrides, String(userId || ''));
function setDefaultLimit(settings, value) {
    const s = normalizeSettings(settings);
    s.default = clampLimit(value, s.default);
    return s;
}
function setUserLimit(settings, userId, value) {
    const s = normalizeSettings(settings);
    if (/^\d{5,15}$/.test(String(userId))) s.overrides[String(userId)] = clampLimit(value);
    return s;
}
function clearUserLimit(settings, userId) {
    const s = normalizeSettings(settings);
    delete s.overrides[String(userId || '')];
    return s;
}
// used = sub-bots this user already owns. Decreasing below used never
// deletes existing bots — it only blocks new adds (used >= limit).
function evaluateUserLimit({ settings, userId, used = 0, isMain = false } = {}) {
    const limit = limitForUser(settings, userId);
    const count = Math.max(0, Math.trunc(Number(used) || 0));
    if (isMain) return { limit, used: count, canAdd: true, atLimit: false, override: hasOverride(settings, userId) };
    return { limit, used: count, canAdd: count < limit, atLimit: count >= limit, override: hasOverride(settings, userId) };
}
// Normal users must not see a main-vs-sub distinction (Msk 2026-12-14):
// their bot is simply 'Amar Bot' / 'Bot'.
function guestSafeText(text) {
    return String(text ?? '')
        .replace(/Amar Sub-Bots/g, 'আমার Bot List')
        .replace(/Sub-Bots/g, 'Bot List')
        .replace(/sub-bots/g, 'bot list')
        .replace(/Main Bot Menu/g, 'Menu')
        .replace(/Sub-Bot \d+/g, 'Bot')
        .replace(/Sub-Bot/g, 'Bot')
        .replace(/\bBot \d+\b/g, 'Bot')
        .replace(/sub-bot/g, 'bot')
        .replace(/Main Bot/g, 'Bot')
        .replace(/main bot/g, 'bot')
        .replace(/Main\+Sub/g, 'Bot');
}
module.exports = { guestSafeText, MAX_LIMIT, clampLimit, normalizeSettings, limitForUser, hasOverride, setDefaultLimit, setUserLimit, clearUserLimit, evaluateUserLimit };
