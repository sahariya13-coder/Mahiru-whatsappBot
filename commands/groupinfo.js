const { formatUserLabel } = require('../lib/displayName');

async function groupInfoCommand(sock, chatId, msg) {
    try {
        // Get group metadata
        const groupMetadata = await sock.groupMetadata(chatId);
        
        // Get group profile picture
        let pp;
        try {
            pp = await sock.profilePictureUrl(chatId, 'image');
        } catch {
            pp = 'https://i.imgur.com/2wzGhpF.jpeg'; // Default image
        }

        // Get admins from participants
        const participants = groupMetadata.participants;
        const groupAdmins = participants.filter(p => p.admin);

        // Get group owner
        const owner = groupMetadata.owner || groupAdmins.find(p => p.admin === 'superadmin')?.id || chatId.split('-')[0] + '@s.whatsapp.net';

        const [adminLabels, ownerLabel] = await Promise.all([
            Promise.all(groupAdmins.map(v => formatUserLabel(sock, v.lid || v.id, { chatId, metadata: groupMetadata, participant: v }))),
            formatUserLabel(sock, owner, { chatId, metadata: groupMetadata, participant: participants.find(v => v.id === owner || v.lid === owner) })
        ]);
        const listAdmin = adminLabels.map((user, i) => `${i + 1}. ${user.label}`).join('\n');

        // Create info text
        const text = `
┌──「 *INFO GROUP* 」
▢ *🔖NAME* : 
• ${groupMetadata.subject}
▢ *♻️ID:*
   • ${groupMetadata.id}
▢ *👥Members* :
• ${participants.length}
▢ *🤿Group Owner:*
• ${ownerLabel.label}
▢ *🕵🏻‍♂️Admins:*
${listAdmin}

▢ *📌Description* :
   • ${groupMetadata.desc?.toString() || 'No description'}
`.trim();

        // Send the message with image and mentions
        await sock.sendMessage(chatId, {
            image: { url: pp },
            caption: text,
            mentions: [...new Set([...adminLabels.flatMap(u => u.mentions), ...ownerLabel.mentions])]
        });

    } catch (error) {
        console.error('Error in groupinfo command:', error);
        await sock.sendMessage(chatId, { text: 'গ্রুপের তথ্য আনা যায়নি!' });
    }
}

module.exports = groupInfoCommand; 