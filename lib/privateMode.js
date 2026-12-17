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
        // ROOT-based: Telegram control ROOT/data-te mode lekhe; cwd-relative
        // porle host cwd alada hole inbox public set korleo main private-i dekhto.
        // Sub scope-e sub-er nijer data/sub-N/messageCount.json (count
        // file-i); mode subBotSettings theke accessData override kore,
        // main-er mode/count sub-e pore na.
        const rootFile = file || require('./botScope').scopedDataPath('messageCount.json');
        try { return JSON.parse(fs.readFileSync(rootFile, 'utf8')) || {}; }
        catch {
            const legacy = path.join(process.cwd(), 'data', 'messageCount.json');
            if (!file && !require('./botScope').isSubScope() && legacy !== rootFile) return JSON.parse(fs.readFileSync(legacy, 'utf8')) || {};
            throw new Error('no mode file');
        }
    } catch { return {}; }
}

function isPrivateBlocked({ data, isGroup, fromMe, privileged } = {}) {
    if (fromMe || privileged) return false;
    return modeFromData(data, isGroup) === 'private';
}

const accessFilePath = path.join(__dirname, '..', 'data', 'messageCount.json');
module.exports = { modeFromData, readAccessData, isPrivateBlocked, accessFilePath };
