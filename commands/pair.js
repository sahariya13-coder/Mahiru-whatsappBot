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

module.exports = pairCommand;
