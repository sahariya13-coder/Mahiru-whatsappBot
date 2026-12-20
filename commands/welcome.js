const { handleWelcome } = require('../lib/welcome');
const { sendInteractiveCard } = require('../lib/buttonEngine');
const settings = require('../settings');
const { isWelcomeOn, getWelcome } = require('../lib/index');
const { groupCardImage } = require('../lib/ownThumbnail');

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

    if (matchText.trim().toLowerCase() === 'test') return testWelcomeCommand(sock, chatId, message);
    await handleWelcome(sock, chatId, message, matchText);
}

// Remove the device part from Baileys JIDs before using them as mentions.
function normalizeJid(jid) {
    let raw = String(jid || '').trim().toLowerCase().replace(/:\d+(?=@)/, '');
    // Bare phone number (some LID-mapping payloads) -> PN JID.
    if (raw && !raw.includes('@')) {
        const digits = raw.replace(/\D/g, '');
        if (digits.length >= 8) raw = digits + '@s.whatsapp.net';
    }
    return raw;
}

// Welcome-e number THAKBE NA (Msk 2026-12-14): custom template-e
// {number} placeholder / Number line / member-er number thakleo
// render-e strip — shudhu tag, Name, ID, Member thakbe.
function stripWelcomeNumber(text, memberNumber) {
    let out = String(text || '');
    if (memberNumber) out = out.split(memberNumber).join('');
    out = out.replace(/\{number\}/gi, '');
    out = out.split('\n').filter(line => {
        const t = line.trim();
        if (/^(?:📱\s*)?Number\s*[:：]?\s*\+?[\d\s-]*$/i.test(t)) return false;
        return true;
    }).join('\n').replace(/\n{3,}/g, '\n\n');
    return out;
}

// Baileys v7 group-participants.update may carry LIDMapping objects
// ({ lid, pn }) with NO id/jid field (same shape isBotInParticipantUpdate
// and goodbye already handle). Reading only participant.id/jid here made
// every such joiner "a participant with no JID" -> silently skipped, so
// the welcome never came (Msk 2026-12-13 09:00). Resolve every shape.
function resolveParticipantJids(participant) {
    const raw = typeof participant === 'string' || typeof participant === 'number'
        ? [participant]
        : [participant?.id, participant?.jid, participant?.lid, participant?.participantLid,
           participant?.pn, participant?.phoneNumber, participant?.phone_number, participant?.participantPn];
    const jids = [...new Set(raw.map(normalizeJid).filter(j => j.includes('@')))];
    const mentionJid = jids.find(j => j.endsWith('@lid')) || jids[0] || '';
    const phoneJid = jids.find(j => j.endsWith('@s.whatsapp.net')) || '';
    return { mentionJid, phoneJid, jids };
}

// One welcome per joiner per group. A community join can arrive
// THREE ways at once (group-participants.update + groups.upsert
// snapshot diff + join stub message), all handled concurrently.
// The old check-then-mark-AFTER-send let every concurrent copy pass
// the check before any of them marked, so the same member got the
// welcome two/three times (Msk live 2026-12-16, two LM groups).
// Claim synchronously BEFORE sending; release only if the send
// ultimately fails, so a later event can retry. A real re-join
// after the dedupe window still gets welcomed again.
const welcomedRecently = new Map();
const WELCOME_DEDUPE_MS = 10 * 60 * 1000;
function claimWelcome(groupId, jids) {
    const now = Date.now();
    for (const [k, t] of welcomedRecently) if (now - t > WELCOME_DEDUPE_MS) welcomedRecently.delete(k);
    if (jids.some(j => welcomedRecently.has(groupId + '|' + j))) return false;
    for (const j of jids) welcomedRecently.set(groupId + '|' + j, now);
    return true;
}
function releaseWelcome(groupId, jids) {
    for (const j of jids) welcomedRecently.delete(groupId + '|' + j);
}


// Asol welcome lekha render — join event o .testwelcome preview
// duitai ek-i function use kore, tai preview = join-e ja asbe tai.
function renderWelcomeMessage({ customMessage, groupName, groupDesc, participant, groupMetadata, mentionJid, participantPhoneJid }) {
            const mentionToken = `@${mentionJid.split('@')[0].split(':')[0]}`;

            // New member's own name / username / ID for the welcome (number na).
            const metaParticipant = (groupMetadata.participants || []).find(p =>
                normalizeJid(p.id) === mentionJid ||
                normalizeJid(p.lid) === mentionJid ||
                normalizeJid(p.phoneNumber) === mentionJid
            ) || {};
            const memberName = participant?.name || participant?.notify || participant?.username
                || metaParticipant.name || metaParticipant.notify || metaParticipant.username || '';
            const phoneJid = [participantPhoneJid, participant?.phoneNumber, participant?.pn,
                metaParticipant.phoneNumber,
                mentionJid.endsWith('@s.whatsapp.net') ? mentionJid : '']
                .map(normalizeJid).find(j => j.endsWith('@s.whatsapp.net')) || '';
            const memberNumber = phoneJid ? `+${phoneJid.split('@')[0]}` : '';
            const memberId = mentionJid;
            // ID line LID-only: PN-only joiner-er number ID diyeo leak na.
            const displayId = memberId.endsWith('@lid') ? memberId : '';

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
                .replace(/{id}/gi, displayId || mentionToken)
                .replace(/{member}/gi, String((groupMetadata.participants || []).length))
                .replace(/{count}/gi, String((groupMetadata.participants || []).length));

            finalMessage = stripWelcomeNumber(finalMessage, memberNumber);
            // Always show the new member's own name/ID/Member with the
            // welcome (number kokhonoi na), unless already included.
            if (!displayId || !finalMessage.includes(displayId)) {
                const infoLines = [];
                if (memberName) infoLines.push(`👤 Name: ${memberName}`);
                if (displayId) infoLines.push(`🆔 ID: ${displayId}`);
                infoLines.push(`👥 Member: #${(groupMetadata.participants || []).length}`);
                // Name/ID go right under the স্বাগতম line; rest unchanged.
                const lines = finalMessage.split('\n');
                let insertAt = lines.findIndex(line => line.includes('স্বাগতম') || line.includes(mentionToken));
                insertAt = insertAt >= 0 ? insertAt + 1 : lines.length;
                lines.splice(insertAt, 0, '', ...infoLines);
                finalMessage = lines.join('\n');
            }
    return { finalMessage, mentions: [mentionJid].filter(Boolean), memberName };
}

async function handleJoinEvent(sock, id, participants) {
    try {
        if (!id.endsWith('@g.us')) return;

        const enabled = await isWelcomeOn(id);
        console.log(`[WELCOME] join event in ${id}, participants=${participants?.length || 0}, enabled=${enabled}`);
        if (!enabled) {
            console.log(`[WELCOME] skipped for ${id}: welcome is OFF for this group (.welcome on to enable)`);
            return;
        }

        const customMessage = await getWelcome(id);
        // groupMetadata can throw 'forbidden' right after a join (join
        // propagation lag — same failure the new-group notice hit).
        // Retry, then welcome anyway with the cached group name: a
        // metadata read must never kill the welcome itself.
        let groupMetadata = null;
        for (let attempt = 1; attempt <= 3 && !groupMetadata; attempt++) {
            try { groupMetadata = await sock.groupMetadata(id); }
            catch (e) {
                console.warn(`[WELCOME] groupMetadata failed (attempt ${attempt}/3) for ${id}:`, e?.message || e);
                if (attempt < 3) await new Promise(r => setTimeout(r, attempt * 1200));
            }
        }
        if (!groupMetadata) {
            console.warn(`[WELCOME] metadata unavailable for ${id}; welcoming with cached name`);
            groupMetadata = { subject: sock.store?.chats?.[id]?.name || sock.store?.chats?.[id]?.subject || '', desc: '', participants: [] };
        }

        const groupName = groupMetadata.subject || 'Our Group';
        const groupDesc = groupMetadata.desc || 'No description available';

        for (const participant of participants || []) {
            const { mentionJid, phoneJid: participantPhoneJid, jids: participantJids } =
                resolveParticipantJids(participant);

            if (!mentionJid) {
                console.log('[WELCOME] skipped a participant with no JID:', participant);
                continue;
            }
            // Never send a Welcome Message to the bot itself when Mahiru is added.
            const botJids = [sock?.user?.id, sock?.user?.lid]
                .filter(Boolean)
                .map(normalizeJid);
            if (participantJids.some(j => botJids.includes(j))) {
                console.log(`[WELCOME] skipped self-join (${mentionJid} is the bot/owner account) in ${id}`);
                continue;
            }
            // Identity forms differ per join source: the stub may carry
            // only the PN JID while the participant event carries only
            // the LID (or the reverse) — dedupe keys then never overlap
            // and both copies welcome. Enrich from group metadata (the
            // roster entry matching ANY form carries both), then claim
            // atomically before any send await.
            const rosterEntry = (groupMetadata.participants || []).find(p =>
                resolveParticipantJids(p).jids.some(j => participantJids.includes(j)));
            const claimJids = [...new Set([
                ...participantJids,
                ...(rosterEntry ? resolveParticipantJids(rosterEntry).jids : [])
            ])];
            if (!claimWelcome(id, claimJids)) {
                console.log(`[WELCOME] duplicate join event for ${mentionJid} in ${id}; already welcomed, skipping`);
                continue;
            }
            const { finalMessage, mentions } = renderWelcomeMessage({ customMessage, groupName, groupDesc, participant, groupMetadata, mentionJid, participantPhoneJid });

            // Welcome = native-flow interactive card (proven to render on
            // current WhatsApp) with a RULES quick-reply button every
            // member can tap. Do NOT use classic listMessage here: the
            // server accepts it but current Android WhatsApp does not
            // render it, so the welcome silently never appears and no
            // error/fallback ever triggers. mentions makes the স্বাগতম
            // @<lid> token render as a real name tag.
            // phone JID mention na — number render hote pare
            try {
                const imageBuffer = await welcomeImageBuffer(sock, id).catch(() => null);
                const sent = await sendInteractiveCard(sock, id, {
                    body: finalMessage,
                    mentions,
                    headerType: imageBuffer ? 'image' : 'none',
                    imageBuffer,
                    buttons: [{ text: '📜 Group Rules', id: '.rules', type: 'quick_reply' }],
                });
                console.log(`[WELCOME] sent to ${id} for ${mentionJid} via ${sent?.mode || 'interactive'}`);
            } catch (buttonError) {
                console.error('[WELCOME] card failed, plain-text fallback:', buttonError?.message || buttonError);
                try {
                    const sent = await sock.sendMessage(id, {
                        text: finalMessage,
                        mentions
                    });
                    console.log(`[WELCOME] sent to ${id} for ${mentionJid} via plain-text fallback, id=${sent?.key?.id || 'unknown'}`);
                } catch (plainError) {
                    // Announcement-only group + bot not admin: WhatsApp
                    // rejects every send. Never silent (Msk 2026-12-16
                    // invite-link join, shudhu manual prompt): Telegram-e
                    // karon jao, jate admin kore dile bujha jay.
                    // Both sends failed: release the claim so a later
                    // join event (or re-join) can welcome again.
                    releaseWelcome(id, claimJids);
                    console.error('[WELCOME] send failed (announcement group / bot admin na?):', plainError?.message || plainError);
                    try {
                        await require('../lib/telegramControl').sendTelegramNotice(
                            '⚠️ Welcome পাঠানো যায় নাই\n• Group: ' + groupName +
                            '\n• কারণ: ' + String(plainError?.message || plainError).slice(0, 200) +
                            '\nGroup announcement-only হইলে Bot-কে admin করলে welcome যাবে।',
                            null, { sock, force: true });
                    } catch {}
                }
            }
        }
    } catch (error) {
        console.error('Welcome Join Event Error:', error);
    }
}


// .testwelcome / .twelc (Msk 2026-12-20): group-e dile asol welcome
// message-er preview — sender-ke notun member dhore tag/mention,
// group-er chhobi (na thakle bot logo) image header, welcome lekha.
// Rules-er puro lekha card-e KHOLA asbe na (Msk 2026-12-20:
// "Rule ai jagay kn") — shudhu 📜 Group Rules button thakbe,
// button chaplei rules card asbe. Join welcome-eo eki niyom.
// Welcome OFF thakleo preview asbe (status note soho), jate on
// korar agei dekha jay. Data: getWelcome botScope/localData diye
// main/sub/prottek sub-bot-er alada file theke pore.
async function welcomeImageBuffer(sock, chatId) {
    try {
        const img = await groupCardImage(sock, chatId);
        if (Buffer.isBuffer(img)) return img;
        if (img && img.url && typeof fetch === 'function') {
            const res = await fetch(img.url, { signal: AbortSignal.timeout(8000) });
            if (res.ok) return Buffer.from(await res.arrayBuffer());
        }
    } catch (e) {
        console.warn('[WELCOME] preview image failed, logo fallback:', e?.message || e);
    }
    try { return require('fs').readFileSync(require('path').join(__dirname, '..', 'assets', 'bot_image.jpg')); }
    catch { return null; }
}

async function testWelcomeCommand(sock, chatId, message) {
    if (!String(chatId || '').endsWith('@g.us')) {
        return sock.sendMessage(chatId, {
            text: '❌ .testwelcome শুধু গ্রুপে ব্যবহার করা যাবে — গ্রুপে দিলে welcome preview আসবে।',
            quoted: message
        });
    }
    const enabled = await isWelcomeOn(chatId);
    const customMessage = await getWelcome(chatId);
    let groupMetadata = null;
    try { groupMetadata = await sock.groupMetadata(chatId); } catch {}
    if (!groupMetadata) {
        groupMetadata = { subject: sock.store?.chats?.[chatId]?.name || sock.store?.chats?.[chatId]?.subject || '', desc: '', participants: [] };
    }
    const groupName = groupMetadata.subject || 'Our Group';
    const groupDesc = groupMetadata.desc || 'No description available';
    // Sender-i preview-r "notun member": tar tag/mention asbe.
    const key = message?.key || {};
    const participant = {
        id: key.participant || '',
        lid: key.participantLid || '',
        pn: key.participantPn || key.participantAlt || '',
        name: message?.pushName || ''
    };
    let { mentionJid, phoneJid: participantPhoneJid } = resolveParticipantJids(participant);
    if (!mentionJid) {
        // fromMe / self-chat style: bot-owner account-i member.
        const self = resolveParticipantJids({ lid: sock?.user?.lid, pn: sock?.user?.id });
        mentionJid = self.mentionJid;
        participantPhoneJid = self.phoneJid;
    }
    if (!mentionJid) {
        return sock.sendMessage(chatId, { text: '❌ Welcome preview বানানো যায়নি — আবার চেষ্টা করুন।', quoted: message });
    }
    const { finalMessage, mentions } = renderWelcomeMessage({
        customMessage, groupName, groupDesc, participant, groupMetadata, mentionJid, participantPhoneJid
    });
    const body = [
        '🧪 *Welcome Preview* (.testwelcome)',
        enabled ? '' : '⚠️ Welcome এখন OFF — join-এ আসবে না। চালু করতে: .welcome on',
        '',
        finalMessage
    ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
    const imageBuffer = await welcomeImageBuffer(sock, chatId);
    try {
        const sent = await sendInteractiveCard(sock, chatId, {
            body,
            mentions,
            headerType: imageBuffer ? 'image' : 'none',
            imageBuffer,
            buttons: [{ text: '📜 Group Rules', id: '.rules', type: 'quick_reply' }],
            quoted: message
        });
        console.log(`[WELCOME] preview sent to ${chatId} via ${sent?.mode || 'interactive'}`);
        return sent;
    } catch (e) {
        console.error('[WELCOME] preview card failed, fallback:', e?.message || e);
        if (imageBuffer) {
            return sock.sendMessage(chatId, { image: imageBuffer, caption: body, mentions }, { quoted: message });
        }
        return sock.sendMessage(chatId, { text: body, mentions }, { quoted: message });
    }
}

module.exports = {
    welcomeCommand,
    testWelcomeCommand,
    renderWelcomeMessage,
    handleJoinEvent,
    resolveParticipantJids,
    stripWelcomeNumber
};
