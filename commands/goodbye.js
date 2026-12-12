const fs = require('fs');
const path = require('path');
const { handleGoodbye } = require('../lib/welcome');
const { isGoodByeOn, getGoodbye } = require('../lib/index');
const { lidToMention } = require('../lib/jidHelper');
const { formatUserLabel } = require('../lib/displayName');
const fetch = require('node-fetch');

// Default goodbye message — matches the Bekar VPN screenshot format.
// {user} = leaving member mention, {group} = group name,
// {date} = DD/MM/YYYY, {time} = HH:MM:SS, both in Asia/Dhaka time.
const DEFAULT_GOODBYE_MESSAGE = `GoodBye!! {user}\nSee You Soon...... 🙂\n\nDate and Time\n----------------\n{date} | {time}`;

function getDhakaDateTime() {
    const now = new Date();
    const date = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Dhaka',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
    }).format(now);
    const time = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Dhaka',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
    }).format(now);
    return { date, time };
}

function formatGoodbyeMessage(message, mentionTag, groupName, date, time) {
    return String(message || DEFAULT_GOODBYE_MESSAGE)
        .replace(/{user}/g, mentionTag)
        .replace(/{group}/g, groupName)
        .replace(/{date}/g, date)
        .replace(/{time}/g, time)
        .replace(/{datetime}/g, `${date} | ${time}`);
}

async function goodbyeCommand(sock, chatId, message, match) {
    if (!chatId.endsWith('@g.us')) {
        await sock.sendMessage(chatId, { text: 'এই কমান্ডটি শুধু গ্রুপে ব্যবহার করা যাবে।' });
        return;
    }

    const text = message.message?.conversation ||
                message.message?.extendedTextMessage?.text || '';
    const matchText = text.split(' ').slice(1).join(' ');

    await handleGoodbye(sock, chatId, message, matchText);
}

function resolveParticipantIds(participant) {
    if (typeof participant === 'string') {
        return [participant];
    }
    if (!participant || typeof participant !== 'object') {
        return [String(participant)];
    }
    return [
        participant.phoneNumber,
        participant.jid,
        participant.id,
        participant.lid,
    ].filter(Boolean);
}

async function handleLeaveEvent(sock, id, participants) {
    const isGoodbyeEnabled = await isGoodByeOn(id);
    console.log(`[GOODBYE] leave event in ${id}, participants=${participants?.length || 0}, enabled=${isGoodbyeEnabled}`);
    if (!isGoodbyeEnabled) {
        console.log(`[GOODBYE] skipped for ${id}: goodbye is OFF for this group (.goodbye on to enable)`);
        return;
    }

    const customMessage = await getGoodbye(id);
    const groupMetadata = await sock.groupMetadata(id);
    const groupName = groupMetadata.subject;
    const { date, time } = getDhakaDateTime();

    for (const participant of participants) {
        try {
            const ids = resolveParticipantIds(participant);
            const mention = lidToMention([
                typeof participant === 'object' ? participant?.phoneNumber : null,
                ...ids,
            ]);
            const mentionJid = mention.jid || ids[0];
            const leaving = await formatUserLabel(sock, mentionJid, {
                chatId: id,
                metadata: groupMetadata,
                pushName: typeof participant === 'object' ? (participant?.name || participant?.notify || participant?.username || '') : ''
            });
            const displayName = leaving.name || leaving.phone || (mentionJid ? mentionJid.split('@')[0] : 'user');
            const mentionTag = leaving.label;
            const mentions = mention.mentions.length ? mention.mentions : (mentionJid ? [mentionJid] : []);

            const finalMessage = formatGoodbyeMessage(
                customMessage, mentionTag, groupName, date, time
            );

            // 1. Local BYE image (assets/goodbye.jpg) with the message as caption.
            try {
                const localImage = path.join(__dirname, '../assets/goodbye.jpg');
                if (fs.existsSync(localImage)) {
                    await sock.sendMessage(id, {
                        image: fs.readFileSync(localImage),
                        caption: finalMessage,
                        mentions
                    });
                    continue;
                }
            } catch {
                console.log('Local goodbye image failed, trying generated card');
            }

            // 2. Generated leave card (old behaviour).
            try {
                let profilePicUrl = `https://img.pyrocdn.com/dbKUgahg.png`;
                try {
                    const profilePic = await sock.profilePictureUrl(mentionJid, 'image');
                    if (profilePic) profilePicUrl = profilePic;
                } catch {
                    console.log('Could not fetch profile picture, using default');
                }

                const apiUrl = `https://api.some-random-api.com/welcome/img/2/gaming1?type=leave&textcolor=red&username=${encodeURIComponent(displayName)}&guildName=${encodeURIComponent(groupName)}&memberCount=${groupMetadata.participants.length}&avatar=${encodeURIComponent(profilePicUrl)}`;

                const response = await fetch(apiUrl);
                if (response.ok) {
                    const imageBuffer = await response.buffer();
                    await sock.sendMessage(id, {
                        image: imageBuffer,
                        caption: finalMessage,
                        mentions
                    });
                    continue;
                }
            } catch {
                console.log('Image generation failed, falling back to text');
            }

            await sock.sendMessage(id, {
                text: finalMessage,
                mentions
            });
        } catch (error) {
            console.error('Error sending goodbye message:', error);
            const ids = resolveParticipantIds(participant);
            const mention = lidToMention(ids);
            const mentionJid = mention.jid || ids[0];
            const leaving = await formatUserLabel(sock, mentionJid, {
                chatId: id,
                metadata: groupMetadata,
                pushName: typeof participant === 'object' ? (participant?.name || participant?.notify || participant?.username || '') : ''
            });
            const mentions = mention.mentions.length ? mention.mentions : (mentionJid ? [mentionJid] : []);

            const fallbackMessage = formatGoodbyeMessage(
                customMessage, leaving.label, groupName, date, time
            );

            await sock.sendMessage(id, {
                text: fallbackMessage,
                mentions
            });
        }
    }
}

module.exports = { goodbyeCommand, handleLeaveEvent, DEFAULT_GOODBYE_MESSAGE, formatGoodbyeMessage, getDhakaDateTime };
