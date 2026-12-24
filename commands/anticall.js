const fs = require('fs');
const path = require('path');

const ANTICALL_PATH = path.join(__dirname, '..', 'data', 'anticall.json');

// Anticall ar Smart Call Blocker duita alada system chilo: Anticall
// off korleo Call Blocker on thakle call ketey jeto, card-e off
// dekhato (Msk 2026-12-24). Ekhon off mane duitai off, status-o
// duita miliye asol obostha. On korle ager motoi shudhu Anticall on.
function readState() {
    try {
        if (!fs.existsSync(ANTICALL_PATH)) return { enabled: false };
        const raw = fs.readFileSync(ANTICALL_PATH, 'utf8');
        const data = JSON.parse(raw || '{}');
        return { enabled: !!data.enabled };
    } catch {
        return { enabled: false };
    }
}

function writeState(enabled) {
    try {
        fs.mkdirSync(path.dirname(ANTICALL_PATH), { recursive: true });
        fs.writeFileSync(ANTICALL_PATH, JSON.stringify({ enabled: !!enabled }, null, 2));
    } catch {}
}

function slotOfSock(sock) {
    const slot = Number(sock?.__mahiruSlot);
    return sock?.__mahiruBotKind === 'sub' && Number.isInteger(slot) && slot >= 1 ? slot : null;
}

function callBlockOn(sock) {
    try {
        const scope = require('../lib/botScope');
        return scope.runWithSock(sock, () => !!require('../lib/callBlocker').getCallBlockState().enabled);
    } catch { return false; }
}

// Ei bot-er asol call-reject obostha: Anticall ba Call Blocker,
// jekono ekta on thaklei call katbe.
function effectiveEnabled(sock) {
    const slot = slotOfSock(sock);
    const anticallOn = slot
        ? require('../lib/subBotSettings').toggleState(slot, 'anticall')
        : readState().enabled;
    return anticallOn || callBlockOn(sock);
}

function setAnticall(sock, enable) {
    const slot = slotOfSock(sock);
    if (slot) require('../lib/subBotSettings').setToggle(slot, 'anticall', enable);
    else writeState(enable);
    if (!enable) {
        // Off mane sotti-i off: ei bot-er Call Blocker-o bondho.
        try {
            const scope = require('../lib/botScope');
            scope.runWithSock(sock, () => require('../lib/callBlocker').setCallBlocker(false));
        } catch {}
    }
    return effectiveEnabled(sock);
}

async function anticallCommand(sock, chatId, message, args) {
    const enabled = effectiveEnabled(sock);
    let sub = (args || '').trim().toLowerCase();
    if (sub === 'toggle') sub = enabled ? 'off' : 'on';

    if (!sub || (sub !== 'on' && sub !== 'off' && sub !== 'status')) {
        await sock.sendMessage(chatId, { text: '*কল নিয়ন্ত্রণ*\n\n.anticall on — আসা কল স্বয়ংক্রিয়ভাবে কেটে দেবে\n.anticall off — কল নিয়ন্ত্রণ বন্ধ করবে\n.anticall status — বর্তমান অবস্থা দেখাবে' }, { quoted: message });
        return;
    }

    if (sub === 'status') {
        await sock.sendMessage(chatId, { text: `কল নিয়ন্ত্রণ বর্তমানে *${enabled ? 'চালু' : 'বন্ধ'}*।` }, { quoted: message });
        return;
    }

    const enable = sub === 'on';
    setAnticall(sock, enable);
    await sock.sendMessage(chatId, { text: `কল নিয়ন্ত্রণ *${enable ? 'চালু' : 'বন্ধ'}* করা হয়েছে।` }, { quoted: message });
}

module.exports = { anticallCommand, readState, writeState, effectiveEnabled, setAnticall };
