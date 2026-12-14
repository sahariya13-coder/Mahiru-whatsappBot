'use strict';
/**
 * .pairmode status|android|web — owner-only.
 * Shows / sets the pairing device mode (lib/pairingMode.js). Setting the
 * mode here does NOT delete the session and does NOT re-pair; it only
 * takes effect on the next pairing. Actual re-pair (backup + session
 * archive + restart + pairing code) is done from Telegram control:
 * Bots & Backup > 📱 Pairing Mode.
 */
const isOwnerOrSudo = require('../lib/isOwner');
const pairingMode = require('../lib/pairingMode');

async function pairmodeCommand(sock, chatId, message, args) {
    const senderId = message.key.participant || message.key.remoteJid;
    const isOwner = await isOwnerOrSudo(senderId, sock, chatId, message).catch(() => false);
    if (!message.key.fromMe && !isOwner) {
        await sock.sendMessage(chatId, { text: '❌ এই কমান্ডটি শুধু বটের মালিক ব্যবহার করতে পারবেন।' }, { quoted: message });
        return;
    }
    const arg = String(args || '').trim().toLowerCase();
    // Full isolation: sub-bot-e nijer slot-er pairing mode-i.
    const slot = sock?.__mahiruBotKind === 'sub' ? sock.__mahiruSlot : undefined;
    const current = pairingMode.getPairingMode(slot);
    if (!arg || arg === 'status') {
        await sock.sendMessage(chatId, { text: [
            `📱 Pairing Mode: ${pairingMode.modeLabel(current)}`,
            '',
            '🌐 Web mode (Default) — নতুন pair Web-এই হবে, Android set না করলে। Web-এ view-once media আসে না, শুধু notice আসে।',
            '🤖 Android mode-এ view-once ছবি/ভিডিও আসল media সহ আসে।',
            '',
            'Mode বদলাতে: .pairmode android অথবা .pairmode web',
            '⚠️ Mode বদলালেই হবে না — নতুন করে pair করতে হবে। Re-pair Telegram থেকে করো: Bots & Backup > 📱 Pairing Mode (backup + পুরানো session archive সহ)।'
        ].join('\n') }, { quoted: message });
        return;
    }
    const target = pairingMode.normalizeMode(arg);
    if (!target) {
        await sock.sendMessage(chatId, { text: '❌ ব্যবহার: .pairmode status | android | web' }, { quoted: message });
        return;
    }
    if (target === current) {
        await sock.sendMessage(chatId, { text: `✅ Pairing Mode already ${pairingMode.modeLabel(current)} আছে।` }, { quoted: message });
        return;
    }
    pairingMode.setPairingMode(target, slot);
    await sock.sendMessage(chatId, { text: [
        `✅ Pairing Mode save হইলো: ${pairingMode.modeLabel(target)}`,
        '',
        '⚠️ এখনো session delete হয় নাই, bot আগের মতোই চলবে।',
        'নতুন mode কার্যকর করতে re-pair লাগবে — Telegram থেকে করো: Bots & Backup > 📱 Pairing Mode > 🔄 Re-pair Now।',
        'Re-pair-এর সময় bot offline থাকবে, pairing code Telegram-এ আসবে, phone থেকে Linked Devices দিয়ে link করতে হবে।'
    ].join('\n') }, { quoted: message });
}

module.exports = pairmodeCommand;
