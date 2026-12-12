const { handleWelcome } = require('../lib/welcome');
const { sendInteractiveCard } = require('../lib/buttonEngine');
const { sendRulesList } = require('./rules');
const settings = require('../settings');
const { isWelcomeOn, getWelcome } = require('../lib/index');

async function welcomeCommand(sock, chatId, message, match) {
    if (!chatId.endsWith('@g.us')) {
        return sock.sendMessage(chatId, {
            text: '❌ এই কমান্ডটি শুধু গ্রুপে ব্যবহার করা যাবে।',
            quoted: message
        });
    }

    const text =
        message.message?.conversation ||
        message.message?.extendedTextMessage?.text ||
        '';

    const matchText = text.trim().split(/\s+/).slice(1).join(' ');

    await handleWelcome(sock, chatId, message, matchText);
}

// Remove the device part from Baileys JIDs before using them as mentions.
function normalizeJid(jid) {
    return String(jid || '').replace(/:\d+(?=@)/, '');
}

async function handleJoinEvent(sock, id, participants) {
    try {
        if (!id.endsWith('@g.us')) return;

        const enabled = await isWelcomeOn(id);
        if (!enabled) return;

        const customMessage = await getWelcome(id);
        const groupMetadata = await sock.groupMetadata(id);

        const groupName = groupMetadata.subject || 'Our Group';
        const groupDesc = groupMetadata.desc || 'No description available';

        for (const participant of participants) {
            const jid = typeof participant === 'string'
                ? participant
                : participant?.id || participant?.jid;

            if (!jid) continue;

            const mentionJid = normalizeJid(jid);
            // Never send a Welcome Message to the bot itself when Mahiru is added.
            const botJids = [sock?.user?.id, sock?.user?.lid]
                .filter(Boolean)
                .map(normalizeJid);
            if (botJids.includes(mentionJid)) continue;
            const mentionToken = `@${mentionJid.split('@')[0].split(':')[0]}`;

            // New member's own name / username / number / ID for the welcome.
            const metaParticipant = (groupMetadata.participants || []).find(p =>
                normalizeJid(p.id) === mentionJid ||
                normalizeJid(p.lid) === mentionJid ||
                normalizeJid(p.phoneNumber) === mentionJid
            ) || {};
            const memberName = participant?.name || participant?.notify || participant?.username
                || metaParticipant.name || metaParticipant.notify || metaParticipant.username || '';
            const phoneJid = [participant?.phoneNumber, metaParticipant.phoneNumber,
                mentionJid.endsWith('@s.whatsapp.net') ? mentionJid : '']
                .map(normalizeJid).find(j => j.endsWith('@s.whatsapp.net')) || '';
            const memberNumber = phoneJid ? `+${phoneJid.split('@')[0]}` : '';
            const memberId = mentionJid;

            let finalMessage = String(customMessage || '');

            // {user} is the recommended placeholder. Older custom messages
            // may contain a fixed @Name instead, which is not a real mention.
            if (/{user}/i.test(finalMessage)) {
                finalMessage = finalMessage.replace(/{user}/gi, mentionToken);
            } else if (/@[\w.-]+/.test(finalMessage)) {
                // Turn the first existing @Name into a real mention of the joiner.
                finalMessage = finalMessage.replace(/@[\w.-]+/, mentionToken);
            } else if (/স্বাগতম/i.test(finalMessage)) {
                finalMessage = finalMessage.replace(/(স্বাগতম\s*)/i, `$1${mentionToken}!`);
            } else {
                finalMessage += `\n\n🌸 স্বাগতম ${mentionToken}!`;
            }

            finalMessage = finalMessage
                .replace(/{group}/gi, groupName)
                .replace(/{description}/gi, groupDesc)
                .replace(/{name}/gi, memberName || mentionToken)
                .replace(/{username}/gi, memberName || mentionToken)
                .replace(/{number}/gi, memberNumber || mentionToken)
                .replace(/{id}/gi, memberId)
                .replace(/{member}/gi, String((groupMetadata.participants || []).length))
                .replace(/{count}/gi, String((groupMetadata.participants || []).length));

            // Always show the new member's own name/number/ID with the
            // welcome, unless the custom message already includes them.
            if (!finalMessage.includes(memberId)) {
                const infoLines = [];
                if (memberName) infoLines.push(`👤 Name: ${memberName}`);
                if (memberNumber) infoLines.push(`📱 Number: ${memberNumber}`);
                infoLines.push(`🆔 ID: ${memberId}`);
                infoLines.push(`👥 Member: #${(groupMetadata.participants || []).length}`);
                // Name/ID go right under the স্বাগতম line; rest unchanged.
                const lines = finalMessage.split('\n');
                let insertAt = lines.findIndex(line => line.includes('স্বাগতম') || line.includes(mentionToken));
                insertAt = insertAt >= 0 ? insertAt + 1 : lines.length;
                lines.splice(insertAt, 0, '', ...infoLines);
                finalMessage = lines.join('\n');
            }

            // Welcome text + RULES list button. mentions makes the
            // স্বাগতম @<lid> token render as a real name tag, and the
            // classic list sheet shows the rules with no Select button.
            const mentions = [...new Set([mentionJid, phoneJid].filter(Boolean))];
            try {
                await sendRulesList(sock, id, {
                    body: finalMessage,
                    title: `${settings.botName || 'Mahiru Shiina'} • মাহিরু v${settings.version || '3.0.10'}`,
                    mentions
                });
            } catch (buttonError) {
                console.error('Welcome button error:', buttonError?.message || buttonError);
                try {
                    await sendInteractiveCard(sock, id, {
                        body: finalMessage,
                        mentions,
                        buttons: [{ text: 'RULES 📜', id: '.rules', type: 'quick_reply' }],
                    });
                } catch {
                    await sock.sendMessage(id, {
                        text: finalMessage,
                        mentions
                    });
                }
            }
        }
    } catch (error) {
        console.error('Welcome Join Event Error:', error);
    }
}

module.exports = {
    welcomeCommand,
    handleJoinEvent
};
