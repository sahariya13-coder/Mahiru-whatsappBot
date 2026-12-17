'use strict';
/**
 * Per-sub-bot settings — FULL isolation (Msk 2026-12-14 21:45):
 * "Main bot er sathe sub bot er kono somporko thakbe nh."
 * Sub Mode/Toggle main theke inherit-o hobe na: setting na thakle
 * sub-er nijer default, main-er global value kokhonoi na.
 */
const fs = require('fs');
const path = require('path');
// Legacy shared file { "<slot>": {...} } — ekhon prottek slot-er
// nijer data/sub-<slot>/subbot-settings.json (shudhu oi slot-er
// object). Legacy file move/delete hoy na: scoped file na thakle
// legacy[slot] read-fallback, prothom write-e scoped file toiri.
const FILE = path.join(__dirname, '..', 'data', 'subbot-settings.json');
const fileForSlot = (slot) => require('./botScope').siblingScopedPath(FILE, slot);
// Joruri toggle gula-i per-bot: baki system/global toggle (guard,
// owneralert, human, callblock) main owner-er system jinish.
const PER_BOT_TOGGLES = ['anticall', 'pmblocker', 'chatbot', 'antidelete', 'antiedit', 'autoread', 'autotyping', 'autostatus'];
const TOGGLE_DEFAULTS = { anticall: false, pmblocker: false, chatbot: true, antidelete: true, antiedit: true, autoread: false, autotyping: false, autostatus: false, autostatusReact: false };
const MODE_DEFAULTS = { groupMode: 'public', inboxMode: 'public' };
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { return null; } }
function readAll() { return readJson(FILE) || {}; }
function writeSlot(slot, data) {
    const file = fileForSlot(slot);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file);
}
const slotOf = (sockOrSlot) => {
    const n = typeof sockOrSlot === 'object' && sockOrSlot !== null
        ? Number(sockOrSlot.__mahiruSlot) : Number(sockOrSlot);
    return Number.isInteger(n) && n >= 1 ? n : null;
};
function getSlotSettings(slot) {
    const scoped = readJson(fileForSlot(slot));
    if (scoped && typeof scoped === 'object' && !Array.isArray(scoped)) return scoped;
    return readAll()[String(slot)] || {};
}
function getMode(slot) {
    const m = getSlotSettings(slot).mode || {};
    return { groupMode: m.groupMode || MODE_DEFAULTS.groupMode, inboxMode: m.inboxMode || MODE_DEFAULTS.inboxMode, own: true };
}
function setMode(slot, modes) {
    writeSlot(slot, { ...getSlotSettings(slot), mode: { groupMode: modes.groupMode, inboxMode: modes.inboxMode } });
    return getMode(slot);
}
// Sub hole shudhu nijer mode (global data-r kichui na); main global-i.
function accessData(sock, globalData) {
    const slot = slotOf(sock);
    if (!slot || sock?.__mahiruBotKind !== 'sub') return globalData;
    const m = getMode(slot);
    return { groupMode: m.groupMode, inboxMode: m.inboxMode, isPublic: m.groupMode !== 'private' && m.inboxMode !== 'private' };
}
function toggleState(slot, key) {
    const t = getSlotSettings(slot).toggles || {};
    return typeof t[key] === 'boolean' ? t[key] : !!TOGGLE_DEFAULTS[key];
}
function setToggle(slot, key, enabled) {
    if (!PER_BOT_TOGGLES.includes(key) && key !== 'autostatusReact') throw new Error('Ei toggle per-bot na: ' + key);
    const cur = { ...getSlotSettings(slot) };
    cur.toggles = { ...(cur.toggles || {}), [key]: !!enabled };
    writeSlot(slot, cur);
    return !!enabled;
}
// Sub hole shudhu nijer toggle/default (globalValue ignore); main global.
function enabledForSock(sock, key, globalValue) {
    const slot = slotOf(sock);
    if (!slot || sock?.__mahiruBotKind !== 'sub') return !!globalValue;
    return toggleState(slot, key);
}
function getSlotValue(slot, key) { return getSlotSettings(slot)[key]; }
function setSlotValue(slot, key, value) {
    writeSlot(slot, { ...getSlotSettings(slot), [key]: value });
    return value;
}
module.exports = { getSlotValue, setSlotValue, PER_BOT_TOGGLES, TOGGLE_DEFAULTS, MODE_DEFAULTS, slotOf, getSlotSettings, getMode, setMode, accessData, toggleState, setToggle, enabledForSock, FILE, fileForSlot };
