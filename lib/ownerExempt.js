'use strict';
/**
 * Owner-exempt rule (Msk 2026-12-17): auto-moderation / punishment
 * (antibot, antilink, antitag, antibadword, antiabuse/guard,
 * antispam, anticall/callblock, pmblocker, antidelete/antiedit
 * report, warn, kick, ban, federation ban, shadow/report approve)
 * kokhonoi Bot Owner / sudo-r upor cholbe na — delete, warn, kick,
 * block, ban, reject, report kichui na. Sub-bot-e sub-owner +
 * oi slot-er sudo-o bad (isOwnerOrSudo scope onujayi check kore),
 * main Bot Owner sob bot-ei bad.
 *
 * NOTUN auto-moderation command/feature banaleo action-er age
 * ekhane theke isAutoModExempt() / isExemptTarget() check korte
 * hobe — rule-ta sthayi (scripts/check-owner-automod-exempt.js).
 * LID + PN dui rup-ei mile: isOwnerOrSudo message-er sob identity
 * field (participant/participantAlt/remoteJidAlt/senderPn/
 * participantLid...) dekhe, group metadata diyeo milay.
 */
const isOwnerOrSudo = require('./isOwner');

const digitsOf = (v) => String(v || '').split(':')[0].split('@')[0].replace(/\D/g, '');
const cleanJid = (v) => {
    const raw = String(v || '').trim().toLowerCase();
    const [user, domain] = raw.split('@');
    const digits = (user || '').split(':')[0].replace(/\D/g, '');
    return digits && domain ? digits + '@' + domain : '';
};

// Bot nijei (paired number/LID) — nijer upor action na.
function isBotSelf(sock, ...ids) {
    const own = [sock?.user?.id, sock?.user?.lid,
        sock?.authState?.creds?.me?.id, sock?.authState?.creds?.me?.lid]
        .map(cleanJid).filter(Boolean);
    if (!own.length) return false;
    return ids.flat(Infinity).some(id => own.includes(cleanJid(id)));
}

/**
 * Message pathano manushta auto-moderation theke bad kina.
 * message dile tar sob identity field check hoy (LID+PN).
 */
async function isAutoModExempt(sock, senderId, chatId = null, message = null) {
    try {
        if (message?.key?.fromMe) return true;
        const ids = [senderId,
            message?.key?.participant, message?.key?.participantAlt,
            message?.key?.remoteJid, message?.key?.remoteJidAlt,
            message?.key?.senderPn, message?.key?.participantPn,
            message?.key?.senderLid, message?.key?.participantLid];
        if (isBotSelf(sock, ids)) return true;
        return await isOwnerOrSudo(senderId, sock, chatId, message);
    } catch {
        return false;
    }
}

/**
 * Punishment-er target (warn/kick/ban/fban/block...) owner/sudo
 * kina. extraIds-e target-er onno rup (LID/PN) thakle diye dao —
 * message akare sajiye isOwnerOrSudo-r identity check-e pathano hoy.
 */
async function isExemptTarget(sock, targetJid, chatId = null, extraIds = []) {
    try {
        const ids = [targetJid, ...(Array.isArray(extraIds) ? extraIds : [extraIds])].filter(Boolean);
        if (!ids.length) return false;
        if (isBotSelf(sock, ids)) return true;
        const pseudo = { key: {
            participant: ids[0],
            participantAlt: ids[1] || '',
            senderPn: ids.find(id => String(id).endsWith('@s.whatsapp.net')) || '',
            participantLid: ids.find(id => String(id).toLowerCase().endsWith('@lid')) || '',
        } };
        return await isOwnerOrSudo(ids[0], sock, chatId, pseudo);
    } catch {
        return false;
    }
}

module.exports = { isAutoModExempt, isExemptTarget, isBotSelf, digitsOf, cleanJid };
