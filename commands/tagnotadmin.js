const isAdmin = require('../lib/isAdmin');
const { formatUserLabel } = require('../lib/displayName');

async function tagNotAdminCommand(sock, chatId, senderId, message) {
    try {
        const { isSenderAdmin, isBotAdmin } = await isAdmin(sock, chatId, senderId);

        if (!isBotAdmin) {
            await sock.sendMessage(chatId, { text: 'আগে বটকে গ্রুপ অ্যাডমিন করুন।' }, { quoted: message });
            return;
        }

        if (!isSenderAdmin) {
            await sock.sendMessage(chatId, { text: 'শুধু গ্রুপ অ্যাডমিনরা .tagnotadmin কমান্ড ব্যবহার করতে পারবেন।' }, { quoted: message });
            return;
        }

        const groupMetadata = await sock.groupMetadata(chatId);
        const participants = groupMetadata.participants || [];

        const nonAdmins = participants.filter(p => !p.admin).map(p => p.id);
        if (nonAdmins.length === 0) {
            await sock.sendMessage(chatId, { text: 'ট্যাগ করার মতো অ্যাডমিন নন এমন কোনো সদস্য নেই।' }, { quoted: message });
            return;
        }

        const labels = await Promise.all(nonAdmins.map(jid =>
            formatUserLabel(sock, jid, { chatId, metadata: groupMetadata })
        ));
        let text = '🔊 *Hello Everyone:*\n\n';
        labels.forEach(u => {
            text += `${u.label}\n`;
        });

        await sock.sendMessage(chatId, { text, mentions: [...new Set(labels.flatMap(u => u.mentions))] }, { quoted: message });
    } catch (error) {
        console.error('Error in tagnotadmin command:', error);
        await sock.sendMessage(chatId, { text: 'অ্যাডমিন নন এমন সদস্যদের ট্যাগ করা যায়নি।' }, { quoted: message });
    }
}

module.exports = tagNotAdminCommand;


