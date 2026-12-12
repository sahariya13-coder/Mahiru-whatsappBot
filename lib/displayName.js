// Human-readable user label for owner notices and bot messages.
// Never shows a raw LID when a name, username, phone number or wa.me
// link can be resolved instead.
const { lidToMention, findParticipant } = require('./jidHelper');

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
 * label prefers: "Name (+8801…)" / "Name (https://wa.me/8801…)" /
 * "@8801…" / "Name" — raw LID only when nothing else is known.
 */
async function formatUserLabel(sock, jid, options = {}) {
    const { chatId = '', pushName = '', message = null, metadata = null } = options;
    const clean = cleanJid(jid);
    let name = String(pushName || message?.pushName || '').trim();
    let phone = '';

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

    if (chatId && chatId.endsWith('@g.us')) {
        try {
            const meta = metadata || await sock.groupMetadata(chatId);
            const participant = findParticipant(meta?.participants || [], candidates);
            if (participant) {
                if (!name) name = String(participant.name || participant.notify || participant.username || '').trim();
                if (!phone) phone = digits(participant.phoneNumber) || digits(participant.id?.endsWith('@s.whatsapp.net') ? participant.id : '');
            }
        } catch {}
    }

    const phoneJid = phone ? `${phone}@s.whatsapp.net` : '';
    const mentions = [phoneJid || clean].filter(Boolean);
    let label;
    if (name && phone) label = `${name} (+${phone})`;
    else if (name) label = name;
    else if (phone) label = `@${phone}`;
    else label = clean ? `@${clean.split('@')[0]}` : 'Unknown';

    return { name, phone, label, mentions, link: phone ? `https://wa.me/${phone}` : '' };
}

module.exports = { formatUserLabel };
