const { loadingText } = require('../lib/loadingCard');

async function pairCommand(sock, chatId) {
    try {
        await sock.sendMessage(chatId, {
            text: "🔑 *Bot Pairing*\n\nOwner private chat-এ লিখো: .pair <number> (যেমন: .pair 8801XXXXXXXXX)\nPairing Code এই chat-এই আসবে — WhatsApp → Linked Devices → Link a Device → Link with phone number-এ code দাও।\n\n.pair resend — নতুন code\n.pair cancel — pending pairing cancel\n.pair list — Bot list\n\nTelegram control থেকেও pair করা যাবে (Pair button)। Group-এ বা অন্য কেউ দিলে code আসবে না।",
            contextInfo: {
                forwardingScore: 1,
                isForwarded: true
            }
        });
    } catch (error) {
        console.error('[PAIR COMMAND] Failed to send instructions:', error);
    }
}

// Pair loading (Msk 2026-12-17): code generate-er dhap onujayi
// 1-100 edit loading; code asle loading sore giye code sposto.
function pairLoadingText(pct, label) {
    return loadingText('Pair', pct, '🔑', label || 'pairing code তৈরি হচ্ছে...');
}
module.exports = pairCommand;
module.exports.pairLoadingText = pairLoadingText;
