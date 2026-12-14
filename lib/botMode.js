'use strict';
/**
 * Bot power mode (Msk 2026-12-14): every bot (main + each sub-bot)
 * has THREE modes, set only from Telegram control:
 *  - 'on'     normal: connected, responds to commands/everything.
 *  - 'silent' connected/online but responds to NOTHING on WhatsApp:
 *             no commands, replies, reactions, typing, notices,
 *             welcome/rules/chatbot/fun — for anyone, owner/sudo too.
 *             Only Telegram control turns it back to 'on'.
 *  - 'off'    fully off: socket disconnected, session preserved,
 *             ON reconnects without re-pair.
 * Persisted per bot (main: data/main-bot-power.local.json via
 * lib/mainBotPower; sub: data/subbots.json registry `mode` field).
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const MODES = ['on', 'silent', 'off'];

function normalizeMode(raw, fallback = 'on') {
    const m = String(raw || '').trim().toLowerCase();
    if (MODES.includes(m)) return m;
    if (m === 'full-off' || m === 'fulloff') return 'off';
    if (m === 'silence' || m === 'quiet') return 'silent';
    return MODES.includes(fallback) ? fallback : 'on';
}
function modeLabel(mode) {
    return { on: 'ON ✅', silent: 'Silent ON 🔇', off: 'Full OFF 🔴' }[normalizeMode(mode)];
}
function modeLine(name, mode) {
    const m = normalizeMode(mode);
    if (m === 'silent') return `🔇 ${name}: Silent ON (normal user/sudo-র জন্য silence, owner command চলবে)`;
    if (m === 'off') return `🔴 ${name}: Full OFF (session preserve আছে)`;
    return `🟢 ${name}: ON`;
}
// Sub-bot mode straight from the registry file (no require cycle with
// lib/subBots, which itself uses this module).
function subBotMode(slot) {
    try {
        const reg = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'subbots.json'), 'utf8')) || {};
        const saved = reg[slot] || reg[String(slot)] || null;
        if (!saved) return 'on';
        if (saved.mode) return normalizeMode(saved.mode);
        return saved.enabled === false ? 'off' : 'on'; // legacy registry
    } catch { return 'on'; }
}
function mainBotMode() {
    try { return require('./mainBotPower').getMode(); } catch { return 'on'; }
}
// Mode of the bot behind a WhatsApp socket. Untagged legacy = main.
function modeForSock(sock) {
    if (sock?.__mahiruBotKind === 'sub' && sock?.__mahiruSlot) return subBotMode(sock.__mahiruSlot);
    return mainBotMode();
}
const isSilentSock = (sock) => modeForSock(sock) === 'silent';
const isOffSock = (sock) => modeForSock(sock) === 'off';
// WhatsApp-side silence check: silent OR off both send/respond nothing.
const isWhatsAppSilentSock = (sock) => modeForSock(sock) !== 'on';

module.exports = { MODES, normalizeMode, modeLabel, modeLine, subBotMode, mainBotMode, modeForSock, isSilentSock, isOffSock, isWhatsAppSilentSock };
