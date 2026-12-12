const axios = require('axios');
const { channelInfo } = require('../lib/messageConfig');
const { formatUserLabel } = require('../lib/displayName');

async function wastedCommand(sock, chatId, message) {
    let userToWaste;
    
    // Check for mentioned users
    if (message.message?.extendedTextMessage?.contextInfo?.mentionedJid?.length > 0) {
        userToWaste = message.message.extendedTextMessage.contextInfo.mentionedJid[0];
    }
    // Check for replied message
    else if (message.message?.extendedTextMessage?.contextInfo?.participant) {
        userToWaste = message.message.extendedTextMessage.contextInfo.participant;
    }
    
    if (!userToWaste) {
        await sock.sendMessage(chatId, { 
            text: 'যাকে মজা করে Wasted দেখাতে চান তাকে মেনশন করুন অথবা তার মেসেজে রিপ্লাই দিন!', 
            ...channelInfo 
        }, { quoted: message });
        return;
    }

    try {
        // Get user's profile picture
        let profilePic;
        try {
            profilePic = await sock.profilePictureUrl(userToWaste, 'image');
        } catch {
            profilePic = 'https://i.imgur.com/2wzGhpF.jpeg'; // Default image if no profile pic
        }

        // Get the wasted effect image
        const wastedResponse = await axios.get(
            `https://some-random-api.com/canvas/overlay/wasted?avatar=${encodeURIComponent(profilePic)}`,
            { responseType: 'arraybuffer' }
        );

        // Group members only: resolve LID to a readable label in groups;
        // private-chat flow keeps its original display.
        const targetInfo = chatId.endsWith('@g.us')
            ? await formatUserLabel(sock, userToWaste, { chatId })
            : null;

        // Send the wasted image
        await sock.sendMessage(chatId, {
            image: Buffer.from(wastedResponse.data),
            caption: `⚰️ *Wasted* : ${targetInfo ? targetInfo.label : userToWaste.split('@')[0]} 💀\n\nচিরশান্তিতে থাকুন!`,
            mentions: [userToWaste],
            ...channelInfo
        });

    } catch (error) {
        console.error('Error in wasted command:', error);
        await sock.sendMessage(chatId, { 
            text: 'Wasted ছবি তৈরি করা যায়নি! পরে আবার চেষ্টা করুন।',
            ...channelInfo 
        }, { quoted: message });
    }
}

module.exports = wastedCommand; 