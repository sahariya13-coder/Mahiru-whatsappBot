const fs = require('fs');
const path = require('path');
const settings = require('../settings');
const { isSudo } = require('./index');
const dynamicOwners = require('./dynamicOwners');
const { formatDhakaTime } = require('./timeFormat');

const OWNER_IDENTITY_FILE = path.join(__dirname, '../data/ownerIdentity.json');

function cleanNumber(value) {
    if (!value || typeof value !== 'string') return '';
    return value.split(':')[0].split('@')[0].replace(/\D/g, '');
}

function readOwnerIdentity() {
    try {
        if (!fs.existsSync(OWNER_IDENTITY_FILE)) return { ownerLids: [] };
        const data = JSON.parse(fs.readFileSync(OWNER_IDENTITY_FILE, 'utf8'));
        if (!Array.isArray(data.ownerLids)) data.ownerLids = [];
        return data;
    } catch (error) {
        console.error('[Owner ID] Read error:', error.message);
        return { ownerLids: [] };
    }
}

function saveVerifiedOwnerLid(lid) {
    if (!lid || !lid.endsWith('@lid')) return;
    try {
        const data = readOwnerIdentity();
        if (!data.ownerLids.includes(lid)) data.ownerLids.push(lid);
        fs.mkdirSync(path.dirname(OWNER_IDENTITY_FILE), { recursive: true });
        fs.writeFileSync(OWNER_IDENTITY_FILE, JSON.stringify(data, null, 2));
        console.log('[Owner ID] Verified Owner LID saved.');
    } catch (error) {
        console.error('[Owner ID] Save error:', error.message);
    }
}

async function resolvePhoneFromLid(sock, jid) {
    if (!jid || !jid.endsWith('@lid')) return '';
    try {
        const resolver = sock?.signalRepository?.lidMapping?.getPNForLID;
        if (typeof resolver !== 'function') return '';
        const pn = await resolver.call(sock.signalRepository.lidMapping, jid);
        return cleanNumber(pn || '');
    } catch (error) {
        console.log('[Owner ID] LID lookup unavailable:', error.message);
        return '';
    }
}

async function isBotOwner(senderId, sock = null, chatId = null, message = null) {
    // Resolve only the immutable/configured Bot Owner identity. Include plural
    // aliases because Baileys may expose either the PN or LID on private messages.
    const ownerNumbers = new Set([
        settings.botOwnerNumber,
        settings.ownerNumber,
        ...(Array.isArray(settings.botOwnerNumbers) ? settings.botOwnerNumbers : [])
    ].map(value => cleanNumber(String(value || ''))).filter(Boolean));
    const ownerNumber = cleanNumber(String(settings.botOwnerNumber || settings.ownerNumber || ''));
    const configuredLids = [
        settings.botOwnerLid,
        settings.ownerLid,
        ...(Array.isArray(settings.ownerLids) ? settings.ownerLids : [])
    ].flatMap(value => String(value || '').split(/[;,\s]+/))
        .map(value => value.trim()).filter(value => value.toLowerCase().includes('@lid'));
    if (!ownerNumbers.size && !configuredLids.length) return false;

    // Baileys versions may expose the same sender identity under different
    // key aliases. Collect sender fields only (never quoted-message participants).
    const identitySources = [
        senderId,
        message?.key?.participant,
        message?.key?.participantAlt,
        message?.key?.remoteJid,
        message?.key?.remoteJidAlt,
        message?.key?.senderPn,
        message?.key?.participantPn,
        message?.key?.senderLid,
        message?.key?.participantLid,
        message?.key?.remoteJidLid,
        message?.key?.senderJid,
        message?.senderId,
        message?.sender,
        message?.senderLid,
        message?.participantLid,
        message?.lid,
        message?.participant,
        message?.participantAlt,
        message?.senderPn
    ];
    const candidates = [...new Set(identitySources
        .flatMap(value => {
            if (typeof value === 'string') return [value];
            if (value && typeof value === 'object') {
                return [value.id, value.jid, value.lid, value.pn, value.phoneNumber];
            }
            return [];
        })
        .filter(value => typeof value === 'string' && value.trim()))];

    const normalizeOwnerLid = (value) => {
        const raw = String(value || '').trim().toLowerCase();
        if (!raw.includes('@lid')) return '';
        const digits = raw.split('@')[0].split(':')[0].replace(/\D/g, '');
        return digits ? `${digits}@lid` : '';
    };
    const configuredLidSet = new Set(configuredLids.map(normalizeOwnerLid).filter(Boolean));
    const saved = readOwnerIdentity();
    const savedLids = new Set([...(saved.ownerLids || []), ...configuredLids].map(normalizeOwnerLid).filter(Boolean));

    // A configured Bot Owner LID is a complete identity by itself.
    // Do not require a phone number or Baileys PN↔LID mapping for this match.
    if (candidates.some(value => configuredLidSet.has(normalizeOwnerLid(value)))) {
        return true;
    }

    if (candidates.some(value =>
        typeof settings.isBotOwnerJid === 'function' && settings.isBotOwnerJid(value)
    )) return true;

    const directPhone = Boolean(ownerNumber) && candidates.some(value =>
        !normalizeOwnerLid(value) && ownerNumbers.has(cleanNumber(value))
    );
    if (directPhone) {
        for (const candidate of candidates) {
            if (candidate.endsWith('@lid')) saveVerifiedOwnerLid(candidate);
        }
        return true;
    }

    // Check a previously verified Owner LID.
    if (candidates.some(value => savedLids.has(normalizeOwnerLid(value)))) {
        return true;
    }

    // Ask Baileys' internal PN/LID mapping store to resolve the sender.
    for (const candidate of candidates) {
        const candidateLid = normalizeOwnerLid(candidate);
        if (!candidateLid) continue;
        const resolvedNumber = await resolvePhoneFromLid(sock, candidateLid);
        if (resolvedNumber && ownerNumbers.has(resolvedNumber)) {
            saveVerifiedOwnerLid(candidateLid);
            return true;
        }
    }

    // Group metadata can expose both PN and LID for the same participant.
    if (sock && chatId && chatId.endsWith('@g.us')) {
        try {
            const metadata = await sock.groupMetadata(chatId);
            const candidateLids = candidates.filter(value => value.endsWith('@lid'));
            // Never infer that the current sender is Owner merely because the
            // configured Owner is present in the same group. Only sender IDs
            // may match the configured Owner identity.
            const participant = (metadata.participants || []).find(p => {
                const ids = [p.id, p.lid, p.phoneNumber, p.phone_number].filter(Boolean);
                return ids.some(id => candidates.includes(id)) ||
                    ids.some(id => id.endsWith('@lid') && candidateLids.includes(id));
            });
            if (participant) {
                const participantIds = [
                    participant.id,
                    participant.phoneNumber,
                    participant.phone_number
                ].filter(Boolean);
                if (participantIds.some(id => !id.endsWith('@lid') && ownerNumbers.has(cleanNumber(id)))) {
                    const lid = [participant.lid, ...candidateLids].find(id => id && id.endsWith('@lid'));
                    if (lid) saveVerifiedOwnerLid(lid);
                    return true;
                }
            }
        } catch (error) {
            console.error('[Owner ID] Group lookup error:', error.message);
        }
    }

    return false;
}

async function isOwnerOrSudo(senderId, sock = null, chatId = null, message = null) {
    if (await isBotOwner(senderId, sock, chatId, message)) return true;
    // Per-sub-bot sudo (Msk 2026-12-14 21:10): sub socket-e privilege
    // shudhu sub owner (paired number) + oi slot-er alada sudo list.
    // Main-er global sudo/dynamic owner sub-e cholbe na, sub sudo
    // main/onno sub-eo cholbe na. System command gate alada ache.
    const subSudo = require('./subSudo');
    // Temporary Admin (Msk 2026-12-15): sudo privilege nirdishto
    // somoyer jonno — meyad thakle sudo-r motoi, shesh hole auto nai.
    // Scope alada: main temp admin sub-e na, sub temp admin main/onno
    // sub-e na. Group admin banano hoy na, shudhu bot-er admin.
    const tempIds = [senderId,
        message?.key?.participant, message?.key?.participantAlt,
        message?.key?.remoteJid, message?.key?.remoteJidAlt,
        message?.key?.senderPn, message?.key?.participantPn,
        message?.key?.senderLid, message?.key?.participantLid];
    try {
        const tempAdmin = require('./tempAdmin');
        if (tempAdmin.isTempAdmin(tempAdmin.scopeOf(sock), ...tempIds)) return true;
    } catch (error) {
        console.error('[isOwner] Temp admin check failed:', error.message);
    }
    if (subSudo.isSubSock(sock)) {
        if (subSudo.isSubBotOwnerSender(sock, message, senderId)) return true;
        return subSudo.isSubSudo(subSudo.slotOf(sock), senderId,
            message?.key?.participant, message?.key?.participantAlt,
            message?.key?.remoteJid, message?.key?.remoteJidAlt,
            message?.key?.senderPn, message?.key?.participantPn,
            message?.key?.senderLid, message?.key?.participantLid);
    }
    try {
        if (dynamicOwners.isDynamicOwner(
            senderId,
            message?.key?.participant,
            message?.key?.participantAlt,
            message?.key?.remoteJidAlt,
            message?.key?.senderPn
        )) return true;
    } catch (error) {
        console.error('[isOwner] Dynamic owner check failed:', error.message);
    }

    try {
        return await isSudo(senderId,
            message?.key?.participant, message?.key?.participantAlt,
            message?.key?.remoteJid, message?.key?.remoteJidAlt,
            message?.key?.senderPn, message?.key?.participantPn,
            message?.key?.senderLid, message?.key?.participantLid);
    } catch (error) {
        console.error('❌ [isOwner] Error checking sudo:', error);
        return false;
    }
}


const unauthorizedNoticeCooldown = new Map();
const ALERT_COOLDOWN_MS = 30 * 60 * 1000;
const MAX_ALERT_CACHE = 100;

async function reportUnauthorizedAttempt(sock, { senderId = '', chatId = '', command = '', pushName = '', reason = '' } = {}) {
    try {
        if (!sock || settings.mahiru?.security?.alertOwnerOnUnauthorizedCommand === false || !dynamicOwners.isOwnerAlertEnabled()) return false;

        const cleanSender = String(senderId || 'unknown').split(':')[0];
        const dedupeKey = cleanSender + ':' + String(command || '').toLowerCase();
        const now = Date.now();
        const lastAlert = unauthorizedNoticeCooldown.get(dedupeKey) || 0;
        if (now - lastAlert < ALERT_COOLDOWN_MS) return false;
        unauthorizedNoticeCooldown.set(dedupeKey, now);

        if (unauthorizedNoticeCooldown.size > MAX_ALERT_CACHE) {
            for (const [key, timestamp] of unauthorizedNoticeCooldown) {
                if (now - timestamp > ALERT_COOLDOWN_MS * 2) unauthorizedNoticeCooldown.delete(key);
            }
            while (unauthorizedNoticeCooldown.size > MAX_ALERT_CACHE) {
                unauthorizedNoticeCooldown.delete(unauthorizedNoticeCooldown.keys().next().value);
            }
        }

        const resolvedPhone = String(senderId).includes('@lid')
            ? await resolvePhoneFromLid(sock, senderId)
            : cleanNumber(senderId);
        const isGroup = String(chatId || '').endsWith('@g.us');
        const timeStr = formatDhakaTime();

        const { formatUserLabel } = require('./displayName');
        const person = await formatUserLabel(sock, senderId, { chatId, pushName }).catch(() => null);
        const alertText = [
            '🛡️ *MAHIRU • সিকিউরিটি ফায়ারওয়াল অ্যালার্ট*',
            '━━━━━━━━━━━━━━━━━━',
            '• *ধরন:* অননুমোদিত কমান্ড ব্লকড',
            `• *কমান্ড:* \`${command || 'unknown'}\``,
            `• *ব্যক্তি:* ${person ? person.tag : (pushName || 'Unknown')}`,
            '• *স্থান:* ' + (isGroup ? 'গ্রুপ' : 'প্রাইভেট ইনবক্স'),
            reason ? `• *কারণ:* ${reason}` : '',
            `• *সময়:* ${timeStr}`
        ].filter(Boolean).join('\n');

        const { notifyOwner } = require('./ownerNotify');
        await notifyOwner(sock, alertText, person ? { mentions: person.mentions } : {});
        return true;
    } catch (error) {
        console.error('[SECURITY NOTICE] Could not notify owner:', error?.message || error);
        return false;
    }
}
module.exports = isOwnerOrSudo;
module.exports.isBotOwner = isBotOwner;
module.exports.isConfiguredOwner = isBotOwner; // backward-compatible alias
module.exports.reportUnauthorizedAttempt = reportUnauthorizedAttempt;
