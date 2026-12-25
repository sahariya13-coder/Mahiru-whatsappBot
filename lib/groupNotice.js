'use strict';
/**
 * Group-add notice card (Msk 2026-12-25): notun group-e add hole
 * owner-er chat-e (ar group-eo) card ashe card-er bhitore asol
 * row button shoho — Active, Deactive, Delete. Button chaple
 * ek-i message edit hoye fol dekhabe, ager pochondo tag hishebe
 * thakbe. Quote kore Active/Deactive/Delete likhleo eki kaj.
 *
 * Bug chilo tinta:
 * 1) Group name ".." asto — event/metadata subject placeholder
 *    hole code setakei asol name dhore theme jeto, abar fetch
 *    korto na. Ekhon placeholder chinhe metadata abar abar
 *    fetch kore asol name boshe; ".." kokhono jabe na.
 * 2) Quote kore "Deactive"/"Delete" likhle sara dito na —
 *    handler-er word list-e "deactive" ar "delete"-i chilo na
 *    (chilo shudhu deactivate/inactive/active/activate).
 * 3) Card-e button-i chilo na.
 */
const settings = require('../settings');
const { sendInteractiveCard, buildNativeFlowButtons, toSmallCaps } = require('./buttonEngine');

const ACTIONS = {
    active: { label: '✅ Active', tag: '✅ Active' },
    deactive: { label: '⏸️ Deactive', tag: '⏸️ Deactive' },
    delete: { label: '🗑️ Delete', tag: '🗑️ Delete' },
};

// Placeholder name: shudhu chinho/dot, ba generic lekha. Egulo
// asol group name na — metadata theke abar ante hobe.
const PLACEHOLDER_NAMES = new Set([
    'group', 'new group', 'notun group', 'নতুন group', 'unknown group',
    'unknown', 'নাম পাওয়া যায়নি', 'নাম পাওয়া যায়নি', 'no name', 'unnamed',
]);

function isRealGroupName(name) {
    const s = String(name || '').trim();
    if (!s) return false;
    if (!/[\p{L}\p{N}]/u.test(s)) return false; // "..", "---", "•••"
    if (PLACEHOLDER_NAMES.has(s.toLowerCase())) return false;
    return true;
}

function cleanGroupName(name, fallback = 'নাম পাওয়া যায়নি') {
    return isRealGroupName(name) ? String(name).trim() : fallback;
}

/**
 * Asol group name khuje ana: event subject placeholder hole
 * groupMetadata barbar (join propagation lag-e prothome
 * forbidden/placeholder ashte pare), sheshe
 * groupFetchAllParticipating. Member count-o ekhan thekei.
 */
async function resolveGroupName(sock, groupId, eventName = '', opts = {}) {
    const attempts = opts.attempts || 6;
    const wait = opts.wait || (ms => new Promise(r => setTimeout(r, ms)));
    let name = isRealGroupName(eventName) ? String(eventName).trim() : '';
    let memberCount = 0;
    for (let attempt = 1; attempt <= attempts; attempt++) {
        try {
            const metadata = await sock.groupMetadata(groupId);
            if (Array.isArray(metadata?.participants)) memberCount = metadata.participants.length;
            if (isRealGroupName(metadata?.subject)) {
                return { name: String(metadata.subject).trim(), memberCount, source: 'metadata' };
            }
            // Metadata elo kintu subject placeholder — theme jawa
            // jabe na, abar fetch korte hobe (ager bug etai).
            if (attempt < attempts) await wait(Math.min(attempt * 1200, 4000));
        } catch (error) {
            if (opts.onError) opts.onError(error, attempt);
            if (attempt < attempts) await wait(Math.min(attempt * 1200, 4000));
        }
    }
    if (!name && typeof sock?.groupFetchAllParticipating === 'function') {
        try {
            const all = await sock.groupFetchAllParticipating();
            const entry = all?.[groupId];
            if (isRealGroupName(entry?.subject)) name = String(entry.subject).trim();
            if (!memberCount && Array.isArray(entry?.participants)) memberCount = entry.participants.length;
            if (name) return { name, memberCount, source: 'participating' };
        } catch (error) {
            if (opts.onError) opts.onError(error, attempts + 1);
        }
    }
    return { name: name || 'নাম পাওয়া যায়নি', memberCount, source: name ? 'event' : 'fallback' };
}

// Quote/typed word -> action. Owner "Deactive" lekhen — setao
// cholbe, "Delete"-o. Bangla rup-o.
function parseActionWord(text) {
    const s = String(text || '').trim().toLowerCase()
        .replace(/^[^\p{L}\p{N}]+/u, '').replace(/[^\p{L}\p{N}]+$/u, '').trim();
    if (['active', 'activate', 'অ্যাক্টিভ', 'একটিভ', 'চালু'].includes(s)) return 'active';
    if (['deactive', 'deactivate', 'inactive', 'ডিঅ্যাক্টিভ', 'ডিএকটিভ', 'বন্ধ'].includes(s)) return 'deactive';
    if (['delete', 'leave', 'remove', 'ডিলিট', 'মুছে ফেলো'].includes(s)) return 'delete';
    return '';
}

function buttonId(action, groupId) {
    return `gnotice:${action}:${groupId}`;
}

function parseButtonId(id) {
    const m = /^gnotice:(active|deactive|delete):(\S+@g\.us)$/.exec(String(id || '').trim());
    return m ? { action: m[1], groupId: m[2] } : null;
}

function noticeButtons(groupId, selected = '') {
    return Object.keys(ACTIONS).map(action => ({
        text: ACTIONS[action].label + (selected === action ? ' ✓' : ''),
        id: buttonId(action, groupId),
        type: 'quick_reply',
    }));
}

function statusLine(active, decided) {
    if (active) return '🟢 Active';
    return decided ? '⏸️ Deactive' : '⏳ Pending — এখনো Active নয়';
}

function buildNoticeBody(info = {}) {
    const lines = [];
    if (info.choiceTag) lines.push(`🏷️ ${info.choiceTag}`, '');
    lines.push(
        '🟢 *MAHIRU BOT নতুন GROUP-এ ADD হয়েছে*',
        '',
        `📛 *Group Name:* ${cleanGroupName(info.groupName)}`,
    );
    if (info.adderTag) lines.push(`👤 *যিনি Add করেছেন:* ${info.adderTag}`);
    lines.push(`📌 *Status:* ${statusLine(info.active, info.decided)}`);
    if (info.ownerTag) lines.push(`👑 *Bot Owner:* ${info.ownerTag}`);
    if (info.timeText) lines.push(`⏰ *সময়:* ${info.timeText}`);
    if (info.resultLine) lines.push('', info.resultLine);
    else if (!info.active && !info.decided) lines.push('', '🔒 গ্রুপটি Active করতে হলে Bot Owner-এর সাথে যোগাযোগ করুন।');
    return lines.join('\n');
}

async function sendGroupNoticeCard(sock, chatId, info = {}) {
    return sendInteractiveCard(sock, chatId, {
        body: buildNoticeBody(info),
        headerTitle: `${toSmallCaps(settings.botName || 'Mahiru Shiina')} • মাহিরু v${settings.version || '3.0.11'}`,
        buttons: noticeButtons(info.groupId, info.selected || ''),
        mentions: info.mentions || [],
    });
}

function normalizeOwnJid(jid) {
    return String(jid || '').replace(/:\d+(?=@)/, '');
}

/**
 * Button chaple ek-i card edit: interactiveMessage protocol
 * edit (type 14) + biz node — channel button edit-er proven
 * poth. Group-e key-te participant lagbei, na hole client
 * edit melate pare na (rules delete-e eki shikkha).
 */
async function editGroupNoticeCard(sock, chatId, key, info = {}) {
    if (!key?.id) throw new Error('notice message key nai');
    const body = buildNoticeBody(info);
    const nativeButtons = buildNativeFlowButtons(noticeButtons(info.groupId, info.selected || ''));
    let proto = null;
    for (const mod of ['@whiskeysockets/baileys', 'baileys', '@adiwajshing/baileys']) {
        try { proto = require(mod)?.proto || null; } catch {}
        if (proto) break;
    }
    const editKey = { remoteJid: chatId, fromMe: true, id: key.id };
    if (String(chatId).endsWith('@g.us')) {
        let participant = normalizeOwnJid(info.participant || key.participant || '');
        if (!participant) {
            try {
                participant = normalizeOwnJid(await require('./channelToWhatsApp')
                    .groupParticipant(sock, {}, editKey, chatId));
            } catch {}
        }
        participant = participant || normalizeOwnJid(sock?.user?.lid) || normalizeOwnJid(sock?.user?.id);
        if (participant) editKey.participant = participant;
    }
    if (proto?.Message?.InteractiveMessage?.create && typeof sock?.relayMessage === 'function') {
        const IM = proto.Message.InteractiveMessage;
        const contextInfo = {};
        if (Array.isArray(info.mentions) && info.mentions.length) contextInfo.mentionedJid = info.mentions;
        const interactive = IM.create({
            header: IM.Header.create({
                title: `${toSmallCaps(settings.botName || 'Mahiru Shiina')} • মাহিরু v${settings.version || '3.0.11'}`,
                subtitle: `👑 ${settings.ownerDisplayName || settings.botOwner || 'MSK'}`,
                hasMediaAttachment: false,
            }),
            body: IM.Body.create({ text: body }),
            footer: IM.Footer.create({ text: settings.mahiru?.ui?.footerText || `Powered By MSK • মাহিরু v${settings.version || '3.0.11'}` }),
            nativeFlowMessage: IM.NativeFlowMessage.create({ buttons: nativeButtons }),
            ...(Object.keys(contextInfo).length ? { contextInfo } : {}),
        });
        await sock.relayMessage(chatId, {
            protocolMessage: { key: editKey, type: 14, editedMessage: { interactiveMessage: interactive }, timestampMs: Date.now() },
        }, {
            additionalNodes: [{ tag: 'biz', attrs: {}, content: [{ tag: 'interactive',
                attrs: { type: 'native_flow', v: '1' },
                content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }] }] }],
        });
        return { ok: true, mode: 'interactive-edit', key: editKey };
    }
    // Relay na thakle plain text edit try (fallback).
    await sock.sendMessage(chatId, { text: body, edit: editKey });
    return { ok: true, mode: 'text-edit', key: editKey };
}

module.exports = {
    ACTIONS,
    isRealGroupName,
    cleanGroupName,
    resolveGroupName,
    parseActionWord,
    buttonId,
    parseButtonId,
    noticeButtons,
    statusLine,
    buildNoticeBody,
    sendGroupNoticeCard,
    editGroupNoticeCard,
};
