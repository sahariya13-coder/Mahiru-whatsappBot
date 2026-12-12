// Group rules shown by the welcome Rules button / .rules command.
async function rulesCommand(sock, chatId, message) {
    let groupName = 'Group';
    let description = '';
    if (chatId.endsWith('@g.us')) {
        try {
            const metadata = await sock.groupMetadata(chatId);
            groupName = metadata.subject || groupName;
            description = String(metadata.desc || '').trim();
        } catch {}
    }
    const text = description
        ? `📜 *${groupName} — Rules*\n\n${description}`
        : `📜 *${groupName} — Rules*\n\n🌸 সবাইকে সম্মান করবে।\n🚫 কোনো Spam বা অশালীন আচরণ করা যাবে না।\n⚠️ Group-এর Rules মেনে চলবে।`;
    return sock.sendMessage(chatId, { text }, { quoted: message });
}

module.exports = { rulesCommand };
