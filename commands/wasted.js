const axios = require('axios');
const { startLoading } = require('../lib/loadingCard');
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

    let loading = null;
    try {
        loading = await startLoading(sock, chatId, { kind: 'Wasted Image', icon: '🎨', quoted: message });
        await loading.set(20);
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
        const targetInfo = await formatUserLabel(sock, userToWaste, { chatId });

        await loading.complete();
        await sock.sendMessage(chatId, {
            image: Buffer.from(wastedResponse.data),
            caption: `⚰️ *Wasted* : ${targetInfo ? targetInfo.tag : '@user'} 💀\n\nচিরশান্তিতে থাকুন!`,
            mentions: targetInfo?.mentions?.length ? targetInfo.mentions : [userToWaste],
            ...channelInfo
        });
        await loading.remove();
    } catch (error) {
        console.error('Error in wasted command:', error);
        if (loading && await loading.fail('Wasted ছবি তৈরি করা যায়নি! পরে আবার চেষ্টা করুন।')) return;
        await sock.sendMessage(chatId, { 
            text: 'Wasted ছবি তৈরি করা যায়নি! পরে আবার চেষ্টা করুন।',
            ...channelInfo 
        }, { quoted: message });
    }
}

module.exports = wastedCommand; 