'use strict';
// Private-mode gate (Msk 2026-12-13): private mode-e sub-bot/main bot
// normal user-der KONO answer dibe na — pura chup. No error, notice,
// reaction, typing, auto-reply. Owner/sudo/fromMe only.
const fs = require('fs');
const path = require('path');

function modeFromData(data, isGroup) {
    const d = data || {};
    const legacy = d.isPublic === false ? 'private' : 'public';
    return (isGroup ? (d.groupMode || legacy) : (d.inboxMode || legacy)) === 'private'
        ? 'private' : 'public';
}

function readAccessData(file) {
    try {
        return JSON.parse(fs.readFileSync(file || path.join(process.cwd(), 'data', 'messageCount.json'), 'utf8')) || {};
    } catch { return {}; }
}

function isPrivateBlocked({ data, isGroup, fromMe, privileged } = {}) {
    if (fromMe || privileged) return false;
    return modeFromData(data, isGroup) === 'private';
}

module.exports = { modeFromData, readAccessData, isPrivateBlocked };
