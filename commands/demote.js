const isAdmin = require('../lib/isAdmin');
const { formatUserLabel } = require('../lib/displayName');

async function demoteCommand(sock, chatId, mentionedJids, message) {
    try {
        // First check if it's a group
        if (!chatId.endsWith('@g.us')) {
            await sock.sendMessage(chatId, { 
                text: 'এই কমান্ডটি শুধু গ্রুপে ব্যবহার করা যাবে!'
            });
            return;
        }

        // Check admin status first, before any other operations
        try {
            const adminStatus = await isAdmin(sock, chatId, message.key.participant || message.key.remoteJid);
            
            if (!adminStatus.isBotAdmin) {
                await sock.sendMessage(chatId, { 
                    text: '❌ এই কমান্ড ব্যবহারের আগে বটকে গ্রুপ অ্যাডমিন করুন।'
                });
                return;
            }

            if (!adminStatus.isSenderAdmin) {
                await sock.sendMessage(chatId, { 
                    text: '❌ শুধু গ্রুপ অ্যাডমিনরা demote কমান্ড ব্যবহার করতে পারবেন।'
                });
                return;
            }
        } catch (adminError) {
            console.error('Error checking admin status:', adminError);
            await sock.sendMessage(chatId, { 
                text: '❌ নিশ্চিত করুন যে বট এই গ্রুপের অ্যাডমিন।'
            });
            return;
        }

        let userToDemote = [];
        
        // Check for mentioned users
        if (mentionedJids && mentionedJids.length > 0) {
            userToDemote = mentionedJids;
        }
        // Check for replied message
        else if (message.message?.extendedTextMessage?.contextInfo?.participant) {
            userToDemote = [message.message.extendedTextMessage.contextInfo.participant];
        }
        
        // If no user found through either method
        if (userToDemote.length === 0) {
            await sock.sendMessage(chatId, { 
                text: '❌ যাকে অ্যাডমিন পদ থেকে সরাতে চান তাকে মেনশন করুন অথবা তার মেসেজে রিপ্লাই দিন!'
            });
            return;
        }

        // Add delay to avoid rate limiting
        await new Promise(resolve => setTimeout(resolve, 1000));

        await sock.groupParticipantsUpdate(chatId, userToDemote, "demote");
        
        // Get usernames for each demoted user
        const demoted = await Promise.all(userToDemote.map(jid => formatUserLabel(sock, jid, { chatId })));
        const usernames = demoted.map(user => user.label);
        const demotedByUser = await formatUserLabel(sock, message.key.participant || message.key.remoteJid, { chatId, message });

        // Add delay to avoid rate limiting
        await new Promise(resolve => setTimeout(resolve, 1000));

        const demotionMessage = `*『 GROUP DEMOTION 』*\n\n` +
            `👤 *Demoted User${userToDemote.length > 1 ? 's' : ''}:*\n` +
            `${usernames.map(name => `• ${name}`).join('\n')}\n\n` +
            `👑 *Demoted By:* ${demotedByUser.label}\n\n` +
            `📅 *Date:* ${new Date().toLocaleString()}`;
        
        await sock.sendMessage(chatId, { 
            text: demotionMessage,
            mentions: [...userToDemote, message.key.participant || message.key.remoteJid]
        });
    } catch (error) {
        console.error('Error in demote command:', error);
        if (error.data === 429) {
            await new Promise(resolve => setTimeout(resolve, 2000));
            try {
                await sock.sendMessage(chatId, { 
                    text: '❌ অনুরোধের সীমা অতিক্রম করেছে। কয়েক সেকেন্ড পর আবার চেষ্টা করুন।'
                });
            } catch (retryError) {
                console.error('Error sending retry message:', retryError);
            }
        } else {
            try {
                await sock.sendMessage(chatId, { 
                    text: '❌ ব্যবহারকারীকে অ্যাডমিন পদ থেকে সরানো যায়নি। বট অ্যাডমিন কি না এবং প্রয়োজনীয় অনুমতি আছে কি না দেখুন।'
                });
            } catch (sendError) {
                console.error('Error sending error message:', sendError);
            }
        }
    }
}

// Function to handle automatic demotion detection
async function handleDemotionEvent(sock, groupId, participants, author) {
    try {
        // Safety check for participants
        if (!Array.isArray(participants) || participants.length === 0) {
            return;
        }

        // Add delay to avoid rate limiting
        await new Promise(resolve => setTimeout(resolve, 1000));

        // Get usernames for demoted participants
        const demoted = await Promise.all(participants.map(jid => {
            // Handle case where jid might be an object or not a string
            const jidString = typeof jid === 'string' ? jid : (jid.id || jid.toString());
            return formatUserLabel(sock, jidString, { chatId: groupId });
        }));
        const demotedUsernames = demoted.map(user => user.label);

        let demotedBy;
        let mentionList = participants.map(jid => {
            // Ensure all mentions are proper JID strings
            return typeof jid === 'string' ? jid : (jid.id || jid.toString());
        });

        if (author && author.length > 0) {
            // Ensure author has the correct format
            const authorJid = typeof author === 'string' ? author : (author.id || author.toString());
            const cleanJid = (jid) => `${String(jid).split('@')[0].split(':')[0]}@${String(jid).split('@')[1] || ''}`;
            const isBotAuthor = [sock.user?.id, sock.user?.lid].filter(Boolean).some(id => cleanJid(id) === cleanJid(authorJid));
            if (isBotAuthor) {
                demotedBy = `@${authorJid.split('@')[0]}`;
                mentionList.push(authorJid);
            } else {
                const authorUser = await formatUserLabel(sock, authorJid, { chatId: groupId });
                demotedBy = authorUser.label;
                mentionList.push(authorJid);
            }
        } else {
            demotedBy = 'System';
        }

        // Add delay to avoid rate limiting
        await new Promise(resolve => setTimeout(resolve, 1000));

        const demotionMessage = `*『 GROUP DEMOTION 』*\n\n` +
            `👤 *Demoted User${participants.length > 1 ? 's' : ''}:*\n` +
            `${demotedUsernames.map(name => `• ${name}`).join('\n')}\n\n` +
            `👑 *Demoted By:* ${demotedBy}\n\n` +
            `📅 *Date:* ${new Date().toLocaleString()}`;
        
        await sock.sendMessage(groupId, {
            text: demotionMessage,
            mentions: mentionList
        });
    } catch (error) {
        console.error('Error handling demotion event:', error);
        if (error.data === 429) {
            await new Promise(resolve => setTimeout(resolve, 2000));
        }
    }
}

module.exports = { demoteCommand, handleDemotionEvent };
