const fs = require('fs');
const path = require('path');
const { channelInfo } = require('../lib/messageConfig');
const isAdmin = require('../lib/isAdmin');
const { isSudo } = require('../lib/index');
const { formatUserLabel } = require('../lib/displayName');

async function unbanCommand(sock, chatId, message) {
    // Restrict in groups to admins; in private to owner/sudo
    const isGroup = chatId.endsWith('@g.us');
    if (isGroup) {
        const senderId = message.key.participant || message.key.remoteJid;
        const { isSenderAdmin, isBotAdmin } = await isAdmin(sock, chatId, senderId);
        if (!isBotAdmin) {
            await sock.sendMessage(chatId, { text: ' .unban ব্যবহার করতে বটকে গ্রুপ অ্যাডমিন করুন।', ...channelInfo }, { quoted: message });
            return;
        }
        if (!isSenderAdmin && !message.key.fromMe) {
            await sock.sendMessage(chatId, { text: 'শুধু গ্রুপ অ্যাডমিনরা .unban ব্যবহার করতে পারবেন।', ...channelInfo }, { quoted: message });
            return;
        }
    } else {
        const senderId = message.key.participant || message.key.remoteJid;
        const senderIsSudo = await require('../lib/subSudo').isSudoForSock(sock, senderId, message.key?.participantAlt, message.key?.remoteJidAlt);
        if (!message.key.fromMe && !senderIsSudo) {
            await sock.sendMessage(chatId, { text: 'শুধু Owner/Sudo ব্যক্তিগত চ্যাটে .unban ব্যবহার করতে পারবেন।', ...channelInfo }, { quoted: message });
            return;
        }
    }
    let userToUnban;
    
    // Check for mentioned users
    if (message.message?.extendedTextMessage?.contextInfo?.mentionedJid?.length > 0) {
        userToUnban = message.message.extendedTextMessage.contextInfo.mentionedJid[0];
    }
    // Check for replied message
    else if (message.message?.extendedTextMessage?.contextInfo?.participant) {
        userToUnban = message.message.extendedTextMessage.contextInfo.participant;
    }
    
    if (!userToUnban) {
        await sock.sendMessage(chatId, { 
            text: 'যাকে নিষেধাজ্ঞা থেকে মুক্ত করতে চান তাকে মেনশন করুন অথবা তার মেসেজে রিপ্লাই দিন!', 
            ...channelInfo 
        }, { quoted: message });
        return;
    }

    try {
        const bannedUsers = JSON.parse(fs.readFileSync(require('../lib/botScope').scopedDataPath('banned.json')));
        const index = bannedUsers.indexOf(userToUnban);
        // Group members only: resolve LID to a readable label in groups;
        // private-chat flow keeps its original display.
        const targetInfo = await formatUserLabel(sock, userToUnban, { chatId });
        const targetLabel = targetInfo.tag;
        if (index > -1) {
            bannedUsers.splice(index, 1);
            fs.writeFileSync(require('../lib/botScope').scopedDataPath('banned.json'), JSON.stringify(bannedUsers, null, 2));
            
            await sock.sendMessage(chatId, { 
                text: `${targetLabel}-এর নিষেধাজ্ঞা তুলে নেওয়া হয়েছে!`,
                mentions: targetInfo.mentions.length ? targetInfo.mentions : [userToUnban],
                ...channelInfo 
            });
        } else {
            await sock.sendMessage(chatId, { 
                text: `${targetLabel} নিষিদ্ধ নন!`,
                mentions: targetInfo.mentions.length ? targetInfo.mentions : [userToUnban],
                ...channelInfo 
            });
        }
    } catch (error) {
        console.error('Error in unban command:', error);
        await sock.sendMessage(chatId, { text: 'ব্যবহারকারীর নিষেধাজ্ঞা তোলা যায়নি!', ...channelInfo }, { quoted: message });
    }
}

module.exports = unbanCommand; 