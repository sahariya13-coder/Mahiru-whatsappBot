'use strict';
/**
 * Per-sub-bot sudo (Msk 2026-12-14 21:10 +06): sub-bot owner nijer
 * bot-er jonno ALADA sudo add/remove/list korte parbe. Sub sudo
 * shudhu oi slot-er bot-ei privilege pabe — main bot-e na, onno
 * sub-bot-eo na. Main bot-er global sudo list-e sub owner hat dite
 * parbe na; main Bot Owner sob slot-er sudo dekhte/muchte parbe.
 * System command (.update/.restart/.eval...) sub-e bondhoi thakbe,
 * sub sudo diyeo cholbe na (lib/systemCommands gate).
 * Storage: data/sub-<slot>/subbot-sudo.json [jid, ...] (legacy
 * shared data/subbot-sudo.json { "<slot>": [...] } read-fallback).
 */
const fs = require('fs');
const path = require('path');

const file = () => process.env.MAHIRU_SUB_SUDO_FILE
    || path.join(__dirname, '..', 'data', 'subbot-sudo.json');

const slotOf = (sockOrSlot) => {
    const n = typeof sockOrSlot === 'object' && sockOrSlot !== null
        ? Number(sockOrSlot.__mahiruSlot) : Number(sockOrSlot);
    return Number.isInteger(n) && n >= 1 ? n : null;
};
const isSubSock = (sock) => sock?.__mahiruBotKind === 'sub' && !!slotOf(sock);

// Identity compare PN/LID duitai: digits@domain akare normalize.
function cleanJid(value) {
    const raw = String(value || '').trim().toLowerCase();
    const [user, domain] = raw.split('@');
    if (!user || !domain) return '';
    const digits = user.split(':')[0].replace(/\D/g, '');
    return digits ? digits + '@' + domain : '';
}
const digitsOf = (value) => String(value || '').split(':')[0].split('@')[0].replace(/\D/g, '');

function readJson(f) {
    try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; }
}
function readAll() {
    const data = readJson(file());
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
}
const fileForSlot = (slot) => require('./botScope').siblingScopedPath(file(), slot);
function writeSlot(slot, list) {
    const f = fileForSlot(slot);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const tmp = f + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(list, null, 2));
    fs.renameSync(tmp, f);
}

function listSubSudo(slot) {
    const s = slotOf(slot);
    if (!s) return [];
    const scoped = readJson(fileForSlot(s));
    const list = Array.isArray(scoped) ? scoped : readAll()[String(s)];
    return Array.isArray(list) ? list.map(cleanJid).filter(Boolean) : [];
}
function addSubSudo(slot, jid) {
    const s = slotOf(slot);
    const clean = cleanJid(jid);
    if (!s || !clean) return false;
    const list = listSubSudo(s);
    if (!list.includes(clean)) list.push(clean);
    writeSlot(s, list);
    return true;
}
function removeSubSudo(slot, jid) {
    const s = slotOf(slot);
    const clean = cleanJid(jid);
    if (!s || !clean) return false;
    const before = listSubSudo(s);
    const after = before.filter(id => id !== clean);
    if (after.length === before.length) return false;
    writeSlot(s, after);
    return true;
}
// Slot remove hole sudo list-o clear — notun owner purano sudo pabe na.
function clearSubSudo(slot) {
    const s = slotOf(slot);
    if (!s) return false;
    if (!listSubSudo(s).length && !fs.existsSync(fileForSlot(s))) return false;
    writeSlot(s, []);
    return true;
}
function isSubSudo(slot, ...userIds) {
    const stored = new Set(listSubSudo(slot));
    if (!stored.size) return false;
    return userIds.flat(Infinity).some(id => stored.has(cleanJid(id)));
}

// Sub-bot owner = paired number nijei (fromMe, ba sender-i bot-er
// nijer number/LID). Sudo/normal na.
function isSubBotOwnerSender(sock, message, senderId) {
    if (!isSubSock(sock)) return false;
    if (message?.key?.fromMe) return true;
    const ownDigits = digitsOf(sock?.user?.id);
    const ownLid = String(sock?.user?.lid || '').split(':')[0].toLowerCase();
    const cands = [
        senderId,
        message?.key?.participant, message?.key?.participantAlt,
        message?.key?.remoteJid, message?.key?.remoteJidAlt,
        message?.key?.senderPn, message?.key?.participantPn,
        message?.key?.senderLid, message?.key?.participantLid,
    ].filter(Boolean);
    return cands.some(c =>
        (ownDigits && !String(c).toLowerCase().includes('@lid') && digitsOf(c) === ownDigits) ||
        (ownLid && String(c).split(':')[0].toLowerCase() === ownLid));
}

// Socket onujayi sudo check: main-e global list, sub-e shudhu oi
// slot-er alada list (global sudo sub-e cholbe na, sub sudo
// main/onno sub-e cholbe na).
async function isSudoForSock(sock, ...userIds) {
    if (isSubSock(sock)) return isSubSudo(slotOf(sock), ...userIds);
    return require('./index').isSudo(...userIds);
}

module.exports = {
    slotOf, isSubSock, cleanJid, listSubSudo, addSubSudo,
    removeSubSudo, clearSubSudo, isSubSudo, isSubBotOwnerSender, isSudoForSock, fileForSlot,
};
