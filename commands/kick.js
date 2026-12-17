const isAdmin = require('../lib/isAdmin');
const { formatUserLabel } = require('../lib/displayName');

async function kickCommand(sock, chatId, senderId, mentionedJids, message) {
    const isOwner = message.key.fromMe;
    if (!isOwner) {
        const { isSenderAdmin, isBotAdmin } = await isAdmin(sock, chatId, senderId);

        if (!isBotAdmin) {
            await sock.sendMessage(chatId, { text: 'আগে বটকে গ্রুপ অ্যাডমিন করুন।' }, { quoted: message });
            return;
        }

        if (!isSenderAdmin) {
            await sock.sendMessage(chatId, { text: 'শুধু গ্রুপ অ্যাডমিনরা kick কমান্ড ব্যবহার করতে পারবেন।' }, { quoted: message });
            return;
        }
    }

    let usersToKick = [];
    
    if (mentionedJids && mentionedJids.length > 0) {
        usersToKick = mentionedJids;
    }
    else if (message.message?.extendedTextMessage?.contextInfo?.participant) {
        usersToKick = [message.message.extendedTextMessage.contextInfo.participant];
    }
    
    if (usersToKick.length === 0) {
        await sock.sendMessage(chatId, { 
            text: 'যাকে গ্রুপ থেকে বের করতে চান তাকে মেনশন করুন অথবা তার মেসেজে রিপ্লাই দিন!'
        }, { quoted: message });
        return;
    }

    const botId = sock.user?.id || '';
    const botLid = sock.user?.lid || '';
    const botPhoneNumber = botId.includes(':') ? botId.split(':')[0] : (botId.includes('@') ? botId.split('@')[0] : botId);
    const botIdFormatted = botPhoneNumber + '@s.whatsapp.net';
    
    // Extract numeric part from bot LID (remove session identifier like :4)
    const botLidNumeric = botLid.includes(':') ? botLid.split(':')[0] : (botLid.includes('@') ? botLid.split('@')[0] : botLid);
    const botLidWithoutSuffix = botLid.includes('@') ? botLid.split('@')[0] : botLid;

    const metadata = await sock.groupMetadata(chatId);
    const participants = metadata.participants || [];

    const isTryingToKickBot = usersToKick.some(userId => {
        const userPhoneNumber = userId.includes(':') ? userId.split(':')[0] : (userId.includes('@') ? userId.split('@')[0] : userId);
        const userLidNumeric = userId.includes('@lid') ? userId.split('@')[0].split(':')[0] : '';
        
        // Direct match checks
        const directMatch = (
            userId === botId ||
            userId === botLid ||
            userId === botIdFormatted ||
            userPhoneNumber === botPhoneNumber ||
            (userLidNumeric && botLidNumeric && userLidNumeric === botLidNumeric)
        );
        
        if (directMatch) {
            return true;
        }
        
        // Check against participants
        const participantMatch = participants.some(p => {
            const pPhoneNumber = p.phoneNumber ? p.phoneNumber.split('@')[0] : '';
            const pId = p.id ? p.id.split('@')[0] : '';
            const pLid = p.lid ? p.lid.split('@')[0] : '';
            const pFullId = p.id || '';
            const pFullLid = p.lid || '';
            
            // Extract numeric part from participant LID
            const pLidNumeric = pLid.includes(':') ? pLid.split(':')[0] : pLid;
            
            // Check if this participant is the bot
            const isThisParticipantBot = (
                pFullId === botId ||
                pFullLid === botLid ||
                pLidNumeric === botLidNumeric ||
                pPhoneNumber === botPhoneNumber ||
                pId === botPhoneNumber ||
                p.phoneNumber === botIdFormatted ||
                (botLid && pLid && botLidWithoutSuffix === pLid)
            );
            
            if (isThisParticipantBot) {
                // Check if the userId matches this bot participant
                return (
                    userId === pFullId ||
                    userId === pFullLid ||
                    userPhoneNumber === pPhoneNumber ||
                    userPhoneNumber === pId ||
                    userId === p.phoneNumber ||
                    (pLid && userLidNumeric && userLidNumeric === pLidNumeric) ||
                    (userLidNumeric && pLidNumeric && userLidNumeric === pLidNumeric)
                );
            }
            return false;
        });
        
        return participantMatch;
    });

    if (isTryingToKickBot) {
        await sock.sendMessage(chatId, { 
            text: "আমি নিজেকে গ্রুপ থেকে বের করতে পারি না 🤖"
        }, { quoted: message });
        return;
    }

    // Owner/sudo bad (Msk 2026-12-17): list theke baad, baki
    // target thakle tader kick ager motoi hobe.
    const exemptCheck = require('../lib/ownerExempt');
    const allowedKick = [];
    for (const u of usersToKick) {
        const part = participants.find(p => [p.id, p.lid, p.phoneNumber].filter(Boolean)
            .some(id => String(id).split(':')[0] === String(u).split(':')[0]));
        const extra = part ? [part.id, part.lid, part.phoneNumber].filter(Boolean) : [];
        if (!(await exemptCheck.isExemptTarget(sock, u, chatId, extra))) allowedKick.push(u);
    }
    if (!allowedKick.length) {
        await sock.sendMessage(chatId, { text: '👑 Owner/Sudo-কে kick করা যাবে না।' }, { quoted: message });
        return;
    }
    usersToKick = allowedKick;

    try {
        await sock.groupParticipantsUpdate(chatId, usersToKick, "remove");
        
        const kicked = await Promise.all(usersToKick.map(jid =>
            formatUserLabel(sock, jid, { chatId, metadata })
        ));
        const usernames = kicked.map(u => u.label);
        
        await sock.sendMessage(chatId, { 
            text: `${usernames.join(', ')} -কে সফলভাবে গ্রুপ থেকে বের করা হয়েছে!`,
            mentions: [...new Set([...usersToKick, ...kicked.flatMap(u => u.mentions)])]
        });
    } catch (error) {
        console.error('Error in kick command:', error);
        await sock.sendMessage(chatId, { 
            text: 'ব্যবহারকারীকে গ্রুপ থেকে বের করা যায়নি!'
        });
    }
}

module.exports = kickCommand;
