// Human-readable user label for owner notices and bot messages.
// Never shows a raw LID when a name, username, phone number or wa.me
// link can be resolved instead.
const { lidToMention, findParticipant, getLidMappingValue } = require('./jidHelper');

function cleanJid(value) {
    const raw = String(value || '').trim();
    if (!raw.includes('@')) return '';
    const [user, server] = raw.split('@');
    return `${user.split(':')[0]}@${server}`;
}

function digits(value) {
    const num = String(value || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    return num.length >= 8 && num.length <= 15 ? num : '';
}

async function lidFromPhone(sock, phone) {
    if (!phone) return '';
    try {
        const resolver = sock?.signalRepository?.lidMapping?.getLIDForPN;
        if (typeof resolver === 'function') {
            const lid = await resolver.call(sock.signalRepository.lidMapping, `${phone}@s.whatsapp.net`);
            const raw = typeof lid === 'string' ? lid : (lid?.lid || '');
            if (String(raw).includes('@lid')) return cleanJid(raw);
            const user = String(raw || '').split('@')[0].split(':')[0].replace(/\D/g, '');
            if (user) return `${user}@lid`;
        }
    } catch {}
    try {
        const mapped = getLidMappingValue(phone, 'pnToLid');
        const raw = typeof mapped === 'string' ? mapped : (mapped?.lid || '');
        if (String(raw).includes('@lid')) return cleanJid(raw);
        const user = String(raw || '').split('@')[0].split(':')[0].replace(/\D/g, '');
        if (user) return `${user}@lid`;
    } catch {}
    return '';
}

async function phoneFromLid(sock, jid) {
    try {
        const resolver = sock?.signalRepository?.lidMapping?.getPNForLID;
        if (typeof resolver !== 'function') return '';
        const pn = await resolver.call(sock.signalRepository.lidMapping, jid);
        return digits(pn);
    } catch {
        return '';
    }
}

/**
 * Resolve { name, phone, label, mentions } for a user JID.
 * label === tag: an @mention token rendered by WhatsApp as the member's
 * name. Never a phone number or raw LID in displayed text.
 */
async function formatUserLabel(sock, jid, options = {}) {
    const { chatId = '', pushName = '', message = null, metadata = null, participant: givenParticipant = null } = options;
    const clean = cleanJid(jid);
    let name = String(pushName || message?.pushName || '').trim();
    let phone = '';
    let lidJid = clean.endsWith('@lid') ? clean : '';

    const candidates = [
        clean,
        message?.key?.participantAlt,
        message?.key?.remoteJidAlt,
        message?.key?.participantPn,
        message?.key?.senderPn
    ].filter(Boolean);

    for (const candidate of candidates) {
        const mention = lidToMention(candidate);
        if (!mention.isLid && mention.number) { phone = mention.number; break; }
    }
    if (!phone && clean.endsWith('@lid')) phone = await phoneFromLid(sock, clean);
    if (!phone && clean.endsWith('@s.whatsapp.net')) phone = digits(clean);

    if (givenParticipant) {
        if (!name) name = String(givenParticipant.name || givenParticipant.notify || givenParticipant.username || '').trim();
        if (!phone) phone = digits(givenParticipant.phoneNumber) || digits(givenParticipant.phone_number) || digits(givenParticipant.pn) || digits(String(givenParticipant.id || '').endsWith('@s.whatsapp.net') ? givenParticipant.id : '');
        if (!lidJid) lidJid = cleanJid(givenParticipant.lid) || (String(givenParticipant.id || '').endsWith('@lid') ? cleanJid(givenParticipant.id) : '');
    }

    if (chatId && chatId.endsWith('@g.us')) {
        try {
            const meta = metadata || await sock.groupMetadata(chatId);
            const participant = findParticipant(meta?.participants || [], candidates);
            if (participant) {
                if (!name) name = String(participant.name || participant.notify || participant.username || '').trim();
                if (!phone) phone = digits(participant.phoneNumber) || digits(participant.phone_number) || digits(participant.pn) || digits(participant.id?.endsWith('@s.whatsapp.net') ? participant.id : '');
                if (!lidJid) lidJid = cleanJid(participant.lid) || (String(participant.id || '').endsWith('@lid') ? cleanJid(participant.id) : '');
            }
        } catch {}
    }

    // A phone-JID mention token renders as the raw number for anyone
    // not saved in contacts. Resolve the LID so the tag renders as
    // the member's name instead (tag everywhere, never a number).
    if (!lidJid && phone) lidJid = await lidFromPhone(sock, phone);

    const phoneJid = phone ? `${phone}@s.whatsapp.net` : '';
    // Mention both forms (LID + phone JID) like the welcome tag, so the
    // @token in `tag` always matches a mentioned JID and WhatsApp renders
    // the member's name instead of a raw number/LID.
    const mentions = [...new Set([clean, lidJid, phoneJid].filter(Boolean))];
    // Prefer the LID as tag token so no phone number appears even in the
    // raw text; WhatsApp renders it as the member's name tag.
    const tagJid = lidJid || clean;
    const tag = tagJid ? `@${tagJid.split('@')[0]}` : 'Unknown';
    // User rule: member display is ALWAYS the name tag — never a phone
    // number or raw LID in message text. `label` therefore equals `tag`;
    // name/phone/link stay available for internal use only.
    // Last resort: no LID resolvable but a name/username is known —
    // show the name, never the raw phone number. Mention JIDs are
    // still attached above.
    const label = (!lidJid && phone && name && tag === `@${phone}`) ? `@${name}` : tag;

    const link = phone ? `https://wa.me/${phone}` : '';
    // Telegram cannot render WhatsApp @mentions: show the display name
    // (+ wa.me link when the number is known), never a raw LID/ID.
    // Unknown name falls back to a generic label, not the raw ID.
    const telegram = name ? name : 'একজন member'; // number/wa.me link kokhono na (2026-12-26)
    return { name, phone, label, tag, mentions, link, telegram };
}

/**
 * Bot Owner mention for WhatsApp messages: proper @mention token +
 * mentions array, so tapping the tag opens the owner's profile.
 * Visible text is the tag only (WhatsApp renders the owner's name).
 */
async function ownerMentionTag(sock, options = {}) {
    let settings = {};
    try { settings = require('../settings'); } catch {}
    const username = String(settings.ownerUsername || 'MSKBro0').replace(/^@+/, '');
    const ownerJid = String(settings.botOwnerLid || '').trim()
        || (String(settings.ownerNumber || '').replace(/\D/g, '')
            ? String(settings.ownerNumber).replace(/\D/g, '') + '@s.whatsapp.net' : '');
    if (!ownerJid) return { tag: username ? '@' + username : 'Bot Owner', mentions: [] };
    const label = await formatUserLabel(sock, ownerJid, {
        chatId: options.chatId || '',
        pushName: settings.ownerDisplayName || settings.botOwner || 'MSK'
    }).catch(() => null);
    if (label?.tag && label.tag !== 'Unknown') return { tag: label.tag, mentions: label.mentions || [ownerJid] };
    return { tag: '@' + ownerJid.split('@')[0], mentions: [ownerJid] };
}

module.exports = { formatUserLabel, phoneFromLid, lidFromPhone, ownerMentionTag };
