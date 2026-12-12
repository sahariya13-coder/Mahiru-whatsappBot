const { formatUserLabel } = require('../lib/displayName');

async function shipCommand(sock, chatId, msg, groupMetadata) {
    try {
        // Get all participants from the group
        const participants = await sock.groupMetadata(chatId);
        const ps = participants.participants.map(v => v.id);
        
        // Get two random participants
        let firstUser, secondUser;
        
        // Select first random user
        firstUser = ps[Math.floor(Math.random() * ps.length)];
        
        // Select second random user (different from first)
        do {
            secondUser = ps[Math.floor(Math.random() * ps.length)];
        } while (secondUser === firstUser);

        const [first, second] = await Promise.all([
            formatUserLabel(sock, firstUser, { chatId, metadata: participants }),
            formatUserLabel(sock, secondUser, { chatId, metadata: participants })
        ]);

        // Create and send the ship message
        await sock.sendMessage(chatId, {
            text: `${first.label} ❤️ ${second.label}\nঅভিনন্দন 💖🍻`,
            mentions: [...new Set([...first.mentions, ...second.mentions])]
        });

    } catch (error) {
        console.error('Error in ship command:', error);
        await sock.sendMessage(chatId, { text: '❌ শিপ করা যায়নি! নিশ্চিত করুন এটি একটি গ্রুপ।' });
    }
}

module.exports = shipCommand; 