async function pairCommand(sock, chatId) {
    try {
        await sock.sendMessage(chatId, {
            text: "WhatsApp Pairing Code এখন Mahiru-এর built-in Baileys system থেকে তৈরি হয়।\n\nHosting Console থেকে Bot Restart করুন।\nযখন \"Please type your WhatsApp number\" দেখাবে, তখন country code-সহ নম্বর লিখুন (যেমন: 8801XXXXXXXXX)।\n\nএরপর Console-এ দেখানো Pairing Code WhatsApp → Linked Devices → Link a Device → Link with phone number দিয়ে যুক্ত করুন।\n\nনোট: Bot connected থাকা অবস্থায় .pair দিয়ে অন্য নম্বরের জন্য নতুন session তৈরি করা যায় না।",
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
