/**
 * WhatsApp sub-bot pairing/management (owner, 2026-12-13 17:29 +06).
 * Works via whichever bot socket received the message — main when
 * connected, or a connected sub-bot while main is disconnected —
 * because main.js routes every bot socket through the same handler
 * and this is intercepted before mode/activation/session gates.
 * Private owner chat only: never in groups, code only in that chat.
 */
const { formatBotNumber } = require('./waAuth');
const { sendButtons } = require('./waPairSystem');

// Pairing code card (Msk 2026-12-15): code boro/sposto alada line-e,
// 📋 Copy Code raw button (cta_copy, ek tap-e copy); button fail
// hole sendButtons code-ta alada message-e fallback pathay.
async function sendCodeCard(sock, chatId, message, slot, code, number) {
    const body = `🔑 *Sub-Bot ${slot} Pairing Code*\n\n*${code}*\n\n` +
        `📱 Number: ${formatBotNumber(number) || 'unknown'}\n` +
        `📋 নিচের *Copy Code* button-এ tap করলেই code copy হইবো।\n\n` +
        `এই number-এর WhatsApp > Linked Devices > Link a Device > ` +
        `Link with phone number-এ code-টা দাও. Code কারো সাথে share করো না!`;
    return sendButtons(sock, chatId, body, [
        { text: '📋 Copy Code', copyCode: String(code) },
        { text: '🔁 Resend Code', id: `.subbot resend ${slot}` },
        { text: '❌ Cancel', id: `.subbot cancel ${slot}` }], message);
}

// .pair (Msk 2026-12-14): WhatsApp-e .pair <number> kaj korto na —
// purano commands/pair.js shudhu console instruction dito, number
// ignore korto. Ekhon .pair eki asol pairing flow: owner private
// chat-e .pair <number> = notun bot add + pairing code edit-in-place.

// Connect loading watcher (Msk 2026-12-17 23:04): code-er por connect
// howa porjonto eki message edit-e 70 -> 85 -> 100, code sposto thake.
function watchConnectLoading(sock, chatId, genKey, codeBody, slot, subBots) {
    const started = Date.now(); let last = 70;
    const iv = setInterval(async () => {
        let b = null; try { b = subBots.listSubBots().find(x => x.slot === slot); } catch {}
        const pct = b?.connected ? 100 : (b?.status === 'connecting' ? 85 : 70);
        if (pct !== last || b?.connected) { last = pct;
            try { await sock.sendMessage(chatId, { text: require('../commands/pair').pairConnectText(codeBody, pct, b?.connected ? 'connected হয়েছে ✅' : pct === 85 ? 'connect হচ্ছে, session তৈরি হচ্ছে...' : 'code দেওয়ার অপেক্ষা...'), edit: genKey }); } catch {} }
        if (b?.connected || Date.now() - started > 180000) { clearInterval(iv);
            if (!b?.connected) try { await sock.sendMessage(chatId, { text: require('../commands/pair').pairConnectText(codeBody, 70, '❌ সময় শেষ, আবার pair করো'), edit: genKey }); } catch {} }
    }, 3000); iv.unref?.();
}

const RE = /^\.(?:subbot|pair)(?:\s|$)/i;
function isSubPairCommand(text) { return RE.test(String(text || '').trim()); }

function usage() {
    return '🤖 *Bot Pairing (WhatsApp)*\n' +
        '.pair <number> — নতুন Bot add + pairing code\n' +
        '.subbot add <number> — নতুন sub-bot add + pairing code\n' +
        '.subbot resend [slot] — নতুন code\n' +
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
            : (b.number ? formatBotNumber(b.number) : 'number নাই');
        return `${b.slot}. ${b.name ? b.name + ' — ' : ''}${num} — ${b.connected ? 'Connected ✅' : (b.status === 'connected' ? 'pairing' : b.status)}`;
    }) : ['কোনো sub-bot নাই. .subbot add <number> দিয়ে add করো.'];
    return `🤖 *SUB-BOTS* (RAM ${info.usedMb}MB/${info.limitMb}MB, ভরা ${info.current}/${info.maxSubBots}, খালি ${info.freeSlots}টা, আরো ${info.canAdd}টা add করা যাবে)\n\n${lines.join('\n')}\n\n${usage()}`;
}

async function handleSubPairCommand({ sock, chatId, message, rawText, isGroup, isOwner, subBots }) {
    if (!isSubPairCommand(rawText)) return false;
    const send = (text) => sock.sendMessage(chatId, { text }, { quoted: message });
    if (isGroup) { await send('🔒 Pairing শুধু Bot Owner-এর private chat-এ হবে, group-এ না.'); return true; }
    if (!isOwner) { await send('🔒 এই command শুধু Bot Owner use করতে পারবে.'); return true; }
    const parts = String(rawText).trim().split(/\s+/);
    const cmd = parts[0].toLowerCase();
    let arg = (parts[1] || '').toLowerCase();
    if (cmd === '.pair' && arg && !['resend','cancel','list','add'].includes(arg)) {
        parts.splice(1, 0, 'add'); arg = 'add';
    }
    let genMsg = null;
    try {
        if ((cmd === '.subbot' || cmd === '.pair') && (!arg || arg === 'list')) {
            await send(listText(subBots));
        } else if ((cmd === '.subbot' || cmd === '.pair') && arg === 'resend') {
            const slot = parts[2] || pendingSlot(subBots.listSubBots());
            if (!slot) throw new Error('Pending pairing নাই. আগে .subbot add <number> দাও.');
            genMsg = await send(require('../commands/pair').pairLoadingText(20, 'নতুন pairing code তৈরি হচ্ছে...'));
            const r = await subBots.resendSubBotCode(slot);
            const b = subBots.listSubBots().find(x => x.slot === r.slot);
            const body = `🔑 *Sub-Bot ${r.slot} Pairing Code*\n\n*${r.code}*`;
            try { await sock.sendMessage(chatId, { text: require('../commands/pair').pairConnectText(body, 70), edit: genMsg.key }); } catch {}
            await sendCodeCard(sock, chatId, message, r.slot, r.code, b?.number);
            watchConnectLoading(sock, chatId, genMsg.key, body, r.slot, subBots);
        } else if ((cmd === '.subbot' || cmd === '.pair') && arg === 'cancel') {
            const slot = parts[2] || pendingSlot(subBots.listSubBots());
            if (!slot) throw new Error('Pending pairing নাই, cancel করার কিছু নাই.');
            const r = await subBots.cancelSubBotPairing(slot);
            await send(`✅ Sub-Bot ${r.slot} pending pairing cancel হইছে.`);
        } else if ((cmd === '.subbot' || cmd === '.pair') && arg === 'add' && parts[2]) {
            genMsg = await send(require('../commands/pair').pairLoadingText(20));
            const r = await subBots.addSubBot(parts[2]);
            const b = subBots.listSubBots().find(x => x.slot === r.slot);
            const codeText = `🔑 *Sub-Bot ${r.slot} Pairing Code*\n\n*${r.code}*\n\n📱 Number: ${formatBotNumber(b?.number || parts[2])}`;
            // Code edits the generate message itself (Msk 2026-12-14),
            // tarpor Copy Code button shoho code card.
            try { await sock.sendMessage(chatId, { text: require('../commands/pair').pairConnectText(codeText, 70), edit: genMsg.key }); } catch {}
            await sendCodeCard(sock, chatId, message, r.slot, r.code, b?.number || parts[2]);
            watchConnectLoading(sock, chatId, genMsg.key, codeText, r.slot, subBots);
        } else if ((cmd === '.subbot' || cmd === '.pair') && (arg === 'remove' || arg === 'delete') && parts[2]) {
            await subBots.removeSubBot(parts[2]);
            await send(`✅ Sub-Bot ${parts[2]} delete হইছে (session shoho).`);
        } else if ((cmd === '.subbot' || cmd === '.pair') && (arg === 'on' || arg === 'off') && parts[2]) {
            const r = await subBots.setSubBotEnabled(parts[2], arg === 'on');
            await send(`${arg === 'on' ? '🟢' : '⏸️'} Sub-Bot ${r.slot} ${arg.toUpperCase()} হইছে${arg === 'off' ? ' (session সংরক্ষিত আছে)' : ''}.`);
        } else {
            await send(usage());
        }
    } catch (e) {
        // Loading message roye jabe na: oitai edit kore error
        let shown = false;
        if (genMsg?.key) {
            try { await sock.sendMessage(chatId, { text: `❌ Sub-bot: ${e.message}`, edit: genMsg.key }); shown = true; } catch {}
        }
        if (!shown) await send(`❌ Sub-bot: ${e.message}`);
    }
    return true;
}
module.exports = { isSubPairCommand, handleSubPairCommand, usage, listText, pendingSlot, sendCodeCard };
