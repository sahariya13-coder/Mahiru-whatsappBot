'use strict';
/**
 * Per-sub-bot settings (Msk 2026-12-14 main/sub parity): main bot-e
 * ja ja joruri feature ache sub-bot-eo thakbe, kintu sub owner-er
 * Mode/Toggle change main bot-er global setting bodlabe na.
 * Tai sub-bot-er nijer Mode + essential toggle ekhane slot onujayi
 * save hoy (data/subbot-settings.json). Setting na thakle global
 * (main) value-i inherit hobe — ager behaviour bodlabe na jotokkhon
 * sub owner nije change na kore.
 */
const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, '..', 'data', 'subbot-settings.json');
// Joruri toggle gula-i per-bot: baki system/global toggle (guard,
// owneralert, human, callblock) main owner-er system jinish.
const PER_BOT_TOGGLES = ['anticall', 'pmblocker', 'chatbot', 'antidelete', 'autoread', 'autotyping', 'autostatus'];
function readAll() { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch { return {}; } }
function writeAll(data) {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = FILE + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, FILE);
}
const slotOf = (sockOrSlot) => {
    const n = typeof sockOrSlot === 'object' && sockOrSlot !== null
        ? Number(sockOrSlot.__mahiruSlot) : Number(sockOrSlot);
    return Number.isInteger(n) && n >= 1 ? n : null;
};
function getSlotSettings(slot) { return readAll()[String(slot)] || {}; }
function getMode(slot, globalModes) {
    const m = getSlotSettings(slot).mode || {};
    return {
        groupMode: m.groupMode || globalModes?.groupMode || 'public',
        inboxMode: m.inboxMode || globalModes?.inboxMode || 'public',
        own: !!(m.groupMode || m.inboxMode),
    };
}
function setMode(slot, modes) {
    const all = readAll();
    all[String(slot)] = { ...(all[String(slot)] || {}), mode: { groupMode: modes.groupMode, inboxMode: modes.inboxMode } };
    writeAll(all);
    return getMode(slot, modes);
}
// Access data shape privateMode.modeFromData bujhe: sub setting
// thakle seta, na thakle global data-i.
function accessData(sock, globalData) {
    const slot = slotOf(sock);
    if (!slot || sock?.__mahiruBotKind !== 'sub') return globalData;
    const m = getSlotSettings(slot).mode;
    if (!m?.groupMode && !m?.inboxMode) return globalData;
    const fallback = globalData?.isPublic === false ? 'private' : 'public';
    return {
        ...(globalData || {}),
        groupMode: m.groupMode || globalData?.groupMode || fallback,
        inboxMode: m.inboxMode || globalData?.inboxMode || fallback,
    };
}
function toggleState(slot, key, globalValue) {
    const t = getSlotSettings(slot).toggles || {};
    return typeof t[key] === 'boolean' ? t[key] : !!globalValue;
}
function setToggle(slot, key, enabled) {
    if (!PER_BOT_TOGGLES.includes(key)) throw new Error('Ei toggle per-bot na: ' + key);
    const all = readAll();
    const cur = all[String(slot)] || {};
    cur.toggles = { ...(cur.toggles || {}), [key]: !!enabled };
    all[String(slot)] = cur;
    writeAll(all);
    return !!enabled;
}
// Handler gate: sub socket hole nijer toggle, main hole global value.
function enabledForSock(sock, key, globalValue) {
    const slot = slotOf(sock);
    if (!slot || sock?.__mahiruBotKind !== 'sub') return !!globalValue;
    return toggleState(slot, key, globalValue);
}
module.exports = { PER_BOT_TOGGLES, slotOf, getSlotSettings, getMode, setMode, accessData, toggleState, setToggle, enabledForSock, FILE };
