const fs = require('fs');
const path = require('path');
const isAdmin = require('../lib/isAdmin');
const { formatUserLabel } = require('../lib/displayName');
const { formatDhaka, formatDhakaTime } = require('../lib/timeFormat');

// Define paths
const databaseDir = path.join(process.cwd(), 'data');
const warningsFile = () => require('../lib/botScope').scopedDataPath('warnings.json');

// Initialize warnings file if it doesn't exist
function initializeWarningsFile() {
    // Create database directory if it doesn't exist
    if (!fs.existsSync(databaseDir)) {
        fs.mkdirSync(databaseDir, { recursive: true });
    }
    
    // Create warnings.json if it doesn't exist
    if (!fs.existsSync(warningsFile())) {
        fs.writeFileSync(warningsFile(), JSON.stringify({}), 'utf8');
    }
}

async function warnCommand(sock, chatId, senderId, mentionedJids, message) {
    try {
        // Initialize files first
        initializeWarningsFile();

        // First check if it's a group
        if (!chatId.endsWith('@g.us')) {
            await sock.sendMessage(chatId, { 
                text: 'এই কমান্ডটি শুধু গ্রুপে ব্যবহার করা যাবে!'
            });
            return;
        }

        // Check admin status first
        try {
            const { isSenderAdmin, isBotAdmin } = await isAdmin(sock, chatId, senderId);
            
            if (!isBotAdmin) {
                await sock.sendMessage(chatId, { 
                    text: '❌ এই কমান্ড ব্যবহারের আগে বটকে গ্রুপ অ্যাডমিন করুন।'
                });
                return;
            }

            if (!isSenderAdmin) {
                await sock.sendMessage(chatId, { 
                    text: '❌ শুধু গ্রুপ অ্যাডমিনরা warn কমান্ড ব্যবহার করতে পারবেন।'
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

        let userToWarn;
        
        // Check for mentioned users
        if (mentionedJids && mentionedJids.length > 0) {
            userToWarn = mentionedJids[0];
        }
        // Check for replied message
        else if (message.message?.extendedTextMessage?.contextInfo?.participant) {
            userToWarn = message.message.extendedTextMessage.contextInfo.participant;
        }
        
        if (!userToWarn) {
            await sock.sendMessage(chatId, { 
                text: '❌ যাকে সতর্ক করতে চান তাকে মেনশন করুন অথবা তার মেসেজে রিপ্লাই দিন!'
            });
            return;
        }

        // Owner/sudo bad (Msk 2026-12-17): warn diye 3 bare kick
        // porjonto jay, owner-ke warn-i dewa jabe na.
        if (await require('../lib/ownerExempt').isExemptTarget(sock, userToWarn, chatId)) {
            await sock.sendMessage(chatId, { text: '👑 Owner/Sudo-কে warn দেওয়া যাবে না।' }, { quoted: message });
            return;
        }

        // Add delay to avoid rate limiting
        await new Promise(resolve => setTimeout(resolve, 1000));

        try {
            // Read warnings, create empty object if file is empty
            let warnings = require('../lib/botScope').readScopedJson('warnings.json', {});
            if (!warnings || typeof warnings !== 'object' || Array.isArray(warnings)) warnings = {};

            // Initialize nested objects if they don't exist
            if (!warnings[chatId]) warnings[chatId] = {};
            if (!warnings[chatId][userToWarn]) warnings[chatId][userToWarn] = 0;
            
            warnings[chatId][userToWarn]++;
            fs.writeFileSync(warningsFile(), JSON.stringify(warnings, null, 2));

            let metadata = null;
            try {
                metadata = await sock.groupMetadata(chatId);
            } catch {}
            const [warnedInfo, senderInfo] = await Promise.all([
                formatUserLabel(sock, userToWarn, { chatId, metadata }),
                formatUserLabel(sock, senderId, { chatId, metadata, message })
            ]);

            const warningMessage = `*『 WARNING ALERT 』*\n\n` +
                `👤 *Warned User:* ${warnedInfo.label}\n` +
                `⚠️ *Warning Count:* ${warnings[chatId][userToWarn]}/3\n` +
                `👑 *Warned By:* ${senderInfo.label}\n\n` +
                `📅 *Date:* ${formatDhaka()}`;

            await sock.sendMessage(chatId, { 
                text: warningMessage,
                mentions: [...new Set([...warnedInfo.mentions, ...senderInfo.mentions])]
            });

            // Auto-kick after 3 warnings
            if (warnings[chatId][userToWarn] >= 3) {
                // Add delay to avoid rate limiting
                await new Promise(resolve => setTimeout(resolve, 1000));

                await sock.groupParticipantsUpdate(chatId, [userToWarn], "remove");
                delete warnings[chatId][userToWarn];
                fs.writeFileSync(warningsFile(), JSON.stringify(warnings, null, 2));
                
                const kickMessage = `*『 AUTO-KICK 』*\n\n` +
                    `${warnedInfo.label} has been removed from the group after receiving 3 warnings! ⚠️`;

                await sock.sendMessage(chatId, { 
                    text: kickMessage,
                    mentions: warnedInfo.mentions.length ? warnedInfo.mentions : [userToWarn]
                });
            }
        } catch (error) {
            console.error('Error in warn command:', error);
            await sock.sendMessage(chatId, { 
                text: '❌ ব্যবহারকারীকে সতর্ক করা যায়নি!'
            });
        }
    } catch (error) {
        console.error('Error in warn command:', error);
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
                    text: '❌ ব্যবহারকারীকে সতর্ক করা যায়নি। বটের অ্যাডমিন অনুমতি পরীক্ষা করুন।'
                });
            } catch (sendError) {
                console.error('Error sending error message:', sendError);
            }
        }
    }
}

module.exports = warnCommand;
