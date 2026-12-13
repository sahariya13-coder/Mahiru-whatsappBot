/**
 * WhatsApp sub-bot pairing/management (owner, 2026-12-13 17:29 +06).
 * Works via whichever bot socket received the message — main when
 * connected, or a connected sub-bot while main is disconnected —
 * because main.js routes every bot socket through the same handler
 * and this is intercepted before mode/activation/session gates.
 * Private owner chat only: never in groups, code only in that chat.
 */
const { formatBotNumber } = require('./waAuth');

const RE = /^\.subbot(?:\s|$)/i;
function isSubPairCommand(text) { return RE.test(String(text || '').trim()); }

function usage() {
    return '🤖 *Sub-Bot Pairing (WhatsApp)*\n' +
        '.subbot add <number> — notun sub-bot add + pairing code\n' +
        '.subbot resend [slot] — notun code\n' +
        '.subbot cancel [slot] — pending pairing cancel\n' +
        '.subbot list — list (connected number/status)\n' +
        '.subbot on|off|delete <slot>';
}
function pendingSlot(list) {
    const p = list.filter(b => b.status === 'pairing' || b.pairingCode);
    return p.length ? p[p.length - 1].slot : null;
}
function listText(subBots) {
    const info = subBots.ramInfo();
    const list = subBots.listSubBots().filter(b => b.status !== 'empty');
    const lines = list.length ? list.map(b => {
        const num = b.connected && b.connectedNumber ? formatBotNumber(b.connectedNumber)
            : (b.number ? formatBotNumber(b.number) : 'number nai');
        return `${b.slot}. ${b.name ? b.name + ' — ' : ''}${num} — ${b.connected ? 'Connected ✅' : b.status}`;
    }) : ['Kono sub-bot nai. .subbot add <number> diye add koro.'];
    return `🤖 *SUB-BOTS* (RAM ${info.usedMb}MB/${info.limitMb}MB, limit ${info.maxSubBots}ta, aro ${info.canAdd}ta add kora jabe)\n\n${lines.join('\n')}\n\n${usage()}`;
}

async function handleSubPairCommand({ sock, chatId, message, rawText, isGroup, isOwner, subBots }) {
    if (!isSubPairCommand(rawText)) return false;
    const send = (text) => sock.sendMessage(chatId, { text }, { quoted: message });
    if (isGroup) { await send('🔒 Sub-bot pairing shudhu owner-er private chat-e hobe, group-e na.'); return true; }
    if (!isOwner) { await send('🔒 Ei command shudhu Bot Owner use korte parbe.'); return true; }
    const parts = String(rawText).trim().split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const arg = (parts[1] || '').toLowerCase();
    try {
        if (cmd === '.subbot' && (!arg || arg === 'list')) {
            await send(listText(subBots));
        } else if (cmd === '.subbot' && arg === 'resend') {
            const slot = parts[2] || pendingSlot(subBots.listSubBots());
            if (!slot) throw new Error('Pending pairing nai. Age .subbot add <number> dao.');
            const r = await subBots.resendSubBotCode(slot);
            const b = subBots.listSubBots().find(x => x.slot === r.slot);
            await send(`🔑 Sub-Bot ${r.slot} Notun Pairing Code: ${r.code}\n📱 Number: ${formatBotNumber(b?.number) || 'unknown'}\nEi number-er WhatsApp > Linked Devices > Link a Device > code-ta dao. Code karo sathe share koro na! Resend: .subbot resend ${r.slot} | Cancel: .subbot cancel ${r.slot}`);
        } else if (cmd === '.subbot' && arg === 'cancel') {
            const slot = parts[2] || pendingSlot(subBots.listSubBots());
            if (!slot) throw new Error('Pending pairing nai, cancel korar kichu nai.');
            const r = await subBots.cancelSubBotPairing(slot);
            await send(`✅ Sub-Bot ${r.slot} pending pairing cancel hoise.`);
        } else if (cmd === '.subbot' && arg === 'add' && parts[2]) {
            await send('🤖 Sub-bot pairing code generate hocche...');
            const r = await subBots.addSubBot(parts[2]);
            const b = subBots.listSubBots().find(x => x.slot === r.slot);
            await send(`🔑 Sub-Bot ${r.slot} Pairing Code: ${r.code}\n📱 Number: ${formatBotNumber(b?.number || parts[2])}\nEi number-er WhatsApp > Linked Devices > Link a Device > code-ta dao. Code karo sathe share koro na! Resend: .subbot resend ${r.slot} | Cancel: .subbot cancel ${r.slot}`);
        } else if (cmd === '.subbot' && (arg === 'remove' || arg === 'delete') && parts[2]) {
            await subBots.removeSubBot(parts[2]);
            await send(`✅ Sub-Bot ${parts[2]} delete hoise (session shoho).`);
        } else if (cmd === '.subbot' && (arg === 'on' || arg === 'off') && parts[2]) {
            const r = await subBots.setSubBotEnabled(parts[2], arg === 'on');
            await send(`${arg === 'on' ? '🟢' : '⏸️'} Sub-Bot ${r.slot} ${arg.toUpperCase()} hoise${arg === 'off' ? ' (session preserve ache)' : ''}.`);
        } else {
            await send(usage());
        }
    } catch (e) {
        await send(`❌ Sub-bot: ${e.message}`);
    }
    return true;
}
module.exports = { isSubPairCommand, handleSubPairCommand, usage, listText, pendingSlot };
