const { formatUserLabel } = require('../lib/displayName');
const { groupCardImage } = require('../lib/ownThumbnail');

async function staffCommand(sock, chatId, msg) {
    try {
        // Get group metadata
        const groupMetadata = await sock.groupMetadata(chatId);
        
        // Group picture, else Mahiru's own thumbnail/logo
        const pp = await groupCardImage(sock, chatId);

        // Get admins from participants
        const participants = groupMetadata.participants;
        const groupAdmins = participants.filter(p => p.admin);
        const adminLabels = await Promise.all(groupAdmins.map(v =>
            formatUserLabel(sock, v.id, { chatId, metadata: groupMetadata })
        ));
        const listAdmin = adminLabels.map((u, i) => `${i + 1}. ${u.label}`).join('\n▢ ');
        
        // Get group owner
        const owner = groupMetadata.owner || groupAdmins.find(p => p.admin === 'superadmin')?.id || chatId.split('-')[0] + '@s.whatsapp.net';

        // Create staff text
        const text = `
≡ *GROUP ADMINS* _${groupMetadata.subject}_

┌─⊷ *ADMINS*
▢ ${listAdmin}
└───────────
`.trim();

        // Send the message with image and mentions
        await sock.sendMessage(chatId, {
            image: pp,
            caption: text,
            mentions: [...new Set(adminLabels.flatMap(u => u.mentions))]
        });

    } catch (error) {
        console.error('Error in staff command:', error);
        await sock.sendMessage(chatId, { text: 'অ্যাডমিনদের তালিকা আনা যায়নি!' });
    }
}

module.exports = staffCommand; 