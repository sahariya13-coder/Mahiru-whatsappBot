'use strict';
/**
 * Per-sub-bot settings — FULL isolation (Msk 2026-12-14 21:45):
 * "Main bot er sathe sub bot er kono somporko thakbe nh."
 * Sub Mode/Toggle main theke inherit-o hobe na: setting na thakle
 * sub-er nijer default, main-er global value kokhonoi na.
 */
const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, '..', 'data', 'subbot-settings.json');
// Joruri toggle gula-i per-bot: baki system/global toggle (guard,
// owneralert, human, callblock) main owner-er system jinish.
const PER_BOT_TOGGLES = ['anticall', 'pmblocker', 'chatbot', 'antidelete', 'antiedit', 'autoread', 'autotyping', 'autostatus'];
const TOGGLE_DEFAULTS = { anticall: false, pmblocker: false, chatbot: true, antidelete: true, antiedit: true, autoread: false, autotyping: false, autostatus: false, autostatusReact: false };
const MODE_DEFAULTS = { groupMode: 'public', inboxMode: 'public' };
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
function getMode(slot) {
    const m = getSlotSettings(slot).mode || {};
    return { groupMode: m.groupMode || MODE_DEFAULTS.groupMode, inboxMode: m.inboxMode || MODE_DEFAULTS.inboxMode, own: true };
}
function setMode(slot, modes) {
    const all = readAll();
    all[String(slot)] = { ...(all[String(slot)] || {}), mode: { groupMode: modes.groupMode, inboxMode: modes.inboxMode } };
    writeAll(all);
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
    const all = readAll();
    const cur = all[String(slot)] || {};
    cur.toggles = { ...(cur.toggles || {}), [key]: !!enabled };
    all[String(slot)] = cur;
    writeAll(all);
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
    const all = readAll();
    all[String(slot)] = { ...(all[String(slot)] || {}), [key]: value };
    writeAll(all);
    return value;
}
module.exports = { getSlotValue, setSlotValue, PER_BOT_TOGGLES, TOGGLE_DEFAULTS, MODE_DEFAULTS, slotOf, getSlotSettings, getMode, setMode, accessData, toggleState, setToggle, enabledForSock, FILE };
