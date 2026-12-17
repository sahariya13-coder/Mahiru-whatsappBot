const fs = require('fs');
const path = require('path');
const { downloadContentFromMessage, downloadMediaMessage } = require('@whiskeysockets/baileys');
const isOwnerOrSudo = require('../lib/isOwner');
const { getBotInbox, sendToBotInboxAndOwner } = require('../lib/ownerNotify');
const { formatUserLabel } = require('../lib/displayName');
const { formatDhaka, formatDhakaTime } = require('../lib/timeFormat');

const DATA_DIR = path.join(__dirname, '../data');
// Per-bot isolation: sub-bot-er antidelete config/store/media alada.
const botScope = require('../lib/botScope');
const configPath = () => botScope.scopedDataPath('antidelete.json');
const storePath = () => botScope.scopedDataPath('antidelete-store.json');
const mediaDir = () => botScope.scopedDataDir('antidelete-media');
const antieditConfigPath = () => botScope.scopedDataPath('antiedit.json');
const MAX_STORED_MESSAGES = 500;

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'antidelete-media'), { recursive: true });

const messageStore = new Map();
const pendingMediaDownloads = new Map();

// Prevent duplicate WhatsApp revoke events from sending the same report twice.
const processedRevocations = new Set();
const MAX_PROCESSED_REVOCATIONS = 2000;

function markRevocationProcessed(key) {
    if (processedRevocations.has(key)) return false;
    processedRevocations.add(key);

    if (processedRevocations.size > MAX_PROCESSED_REVOCATIONS) {
        const oldest = processedRevocations.values().next().value;
        processedRevocations.delete(oldest);
    }
    return true;
}

function loadJSON(file, fallback) {
    try {
        if (!fs.existsSync(file)) {
            try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(fallback, null, 2)); } catch {}
            return fallback;
        }
        const raw = fs.readFileSync(file, 'utf8');
        return raw.trim() ? JSON.parse(raw) : fallback;
    } catch {
        return fallback;
    }
}

function saveJSON(file, value) {
    const temp = file + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(value, null, 2));
    fs.renameSync(temp, file);
}

function loadAntideleteConfig() {
    // Antidelete starts enabled on a fresh installation.
    return loadJSON(configPath(), { enabled: true });
}

// Migrate older installations that were created with antidelete disabled.
// This makes the feature ready immediately after the bot restarts.
if (!fs.existsSync(configPath()) || !loadJSON(configPath(), { enabled: false }).enabled) {
    saveAntideleteConfig({ enabled: true });
}

function saveAntideleteConfig(config) {
    try {
        saveJSON(configPath(), config);
    } catch (error) {
        console.error('Antidelete config save error:', error);
    }
}

// Anti-Edit (Msk 2026-12-15): antidelete store reuse — edit হইলে
// আগের text + নতুন text report। Default ON, group-এ report default
// OFF (শুধু Telegram), .antiedit group on দিলে group-এও যাবে।
function loadAntieditConfig() {
    const c = loadJSON(antieditConfigPath(), { enabled: true, group: false });
    return { enabled: c.enabled !== false, group: c.group === true };
}
function saveAntieditConfig(config) {
    try { saveJSON(antieditConfigPath(), config); } catch (e) { console.error('Antiedit config save error:', e); }
}

function messageKey(remoteJid, id) {
    return botScope.scopedKey(remoteJid + ':' + id);
}

function persistMessageStore() {
    try {
        const scope = botScope.currentScope();
        const own = Array.from(messageStore.entries())
            .filter(([k]) => scope === 'main' ? !/^sub:\d+\|/.test(k) : k.startsWith(scope + '|'));
        saveJSON(storePath(), own.slice(-MAX_STORED_MESSAGES));
    } catch (error) {
        console.error('Antidelete store save error:', error);
    }
}

const restoredScopes = new Set();
function restoreMessageStore() {
    const scope = botScope.currentScope();
    if (restoredScopes.has(scope)) return;
    restoredScopes.add(scope);
    const entries = loadJSON(storePath(), []);
    if (!Array.isArray(entries)) return;
    for (const [key, value] of entries) {
        if (value && typeof value === 'object') messageStore.set(key, value);
    }
}
restoreMessageStore();

function getMessageContent(message) {
    let content = message?.message || {};
    for (let i = 0; i < 4; i++) {
        const wrapped = content.ephemeralMessage?.message ||
            content.deviceSentMessage?.message ||
            content.viewOnceMessageV2?.message ||
            content.viewOnceMessageV2Extension?.message ||
            content.viewOnceMessage?.message ||
            content.documentWithCaptionMessage?.message;
        if (!wrapped) break;
        content = wrapped;
    }
    return content;
}

async function streamToBuffer(stream) {
    const chunks = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks);
}

function getMediaInfo(content) {
    if (content.imageMessage) return { type: 'image', message: content.imageMessage, extension: 'jpg' };
    if (content.videoMessage) return { type: 'video', message: content.videoMessage, extension: 'mp4' };
    if (content.audioMessage) {
        const mime = content.audioMessage.mimetype || '';
        const extension = mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : 'mp3';
        return { type: 'audio', message: content.audioMessage, extension };
    }
    if (content.stickerMessage) return { type: 'sticker', message: content.stickerMessage, extension: 'webp' };
    if (content.ptvMessage) return { type: 'video', message: content.ptvMessage, extension: 'mp4' };
    if (content.documentMessage) {
        const name = String(content.documentMessage.fileName || '');
        const ext = (name.match(/\.([A-Za-z0-9]{1,10})$/) || [])[1] || 'bin';
        return { type: 'document', message: content.documentMessage, extension: ext.toLowerCase(), fileName: name };
    }
    return null;
}

// Deleted message-er content report-e obosshoi thakbe (Msk
// 2026-12-15: report ase, kon message delete hoise seta ase na).
// Shudhu conversation/caption na — sob type-er text/kind ber kore.
function extractDeletedText(content) {
    const c = content || {};
    return c.conversation || c.extendedTextMessage?.text ||
        c.imageMessage?.caption || c.videoMessage?.caption ||
        c.ptvMessage?.caption || c.documentMessage?.caption ||
        c.buttonsResponseMessage?.selectedDisplayText ||
        c.listResponseMessage?.title ||
        c.templateButtonReplyMessage?.selectedDisplayText ||
        c.interactiveResponseMessage?.body?.text ||
        c.pollCreationMessage?.name || c.pollCreationMessageV3?.name ||
        c.locationMessage?.name || c.locationMessage?.address ||
        c.liveLocationMessage?.caption ||
        c.contactMessage?.displayName ||
        c.contactsArrayMessage?.contacts?.map(x => x.displayName).filter(Boolean).join(', ') ||
        c.groupInviteMessage?.caption || c.productMessage?.product?.title ||
        c.orderMessage?.orderTitle || '';
}
function deletedKindLabel(content, media) {
    const c = content || {};
    if (media?.type === 'image') return '🖼️ Image';
    if (media?.type === 'video') return '🎬 Video';
    if (media?.type === 'audio') return c.audioMessage?.ptt ? '🎤 Voice Message' : '🎵 Audio';
    if (media?.type === 'sticker') return '🏷️ Sticker';
    if (media?.type === 'document') return '📄 Document' + (media.fileName ? ': ' + media.fileName : '');
    if (c.locationMessage || c.liveLocationMessage) return '📍 Location';
    if (c.contactMessage || c.contactsArrayMessage) return '👤 Contact';
    if (c.pollCreationMessage || c.pollCreationMessageV3) return '📊 Poll';
    if (c.reactionMessage) return '❤️ Reaction: ' + (c.reactionMessage.text || '');
    return '';
}

async function handleAntideleteCommand(sock, chatId, message, match) {
    const senderId = message.key.participant || message.key.remoteJid;
    const isOwner = await isOwnerOrSudo(senderId, sock, chatId);

    if (!message.key.fromMe && !isOwner) {
        return sock.sendMessage(chatId, { text: '*শুধু বটের মালিক এই কমান্ড ব্যবহার করতে পারবেন।*' }, { quoted: message });
    }

    const config = loadAntideleteConfig();
    let action = (match || '').trim().toLowerCase();
    if (action === 'toggle') action = config.enabled ? 'off' : 'on';

    if (!action) {
        return sock.sendMessage(chatId, {
            text: '*ডিলিট হওয়া মেসেজ সংরক্ষণ*\n\nবর্তমান অবস্থা: ' +
                (config.enabled ? '✅ চালু' : '❌ বন্ধ') +
                '\n\n*.antidelete on* - Enable\n*.antidelete off* - Disable'
        }, { quoted: message });
    }

    if (action !== 'on' && action !== 'off') {
        return sock.sendMessage(chatId, {
            text: '*ভুল কমান্ড। .antidelete on অথবা .antidelete off ব্যবহার করুন।*'
        }, { quoted: message });
    }

    config.enabled = action === 'on';
    saveAntideleteConfig(config);

    return sock.sendMessage(chatId, {
        text: config.enabled
            ? '*ডিলিট হওয়া মেসেজ সংরক্ষণ চালু হয়েছে। এখন থেকে নতুন মেসেজ সংরক্ষণ করা হবে।*'
            : '*ডিলিট হওয়া মেসেজ সংরক্ষণ বন্ধ করা হয়েছে।*'
    }, { quoted: message });
}

async function storeMessage(sock, message) {
    try {
        restoreMessageStore(); // ei bot-er scope-er store lazy load
        if (!loadAntideleteConfig().enabled && !loadAntieditConfig().enabled) return;
        const key = message?.key;
        if (!key?.id || !key?.remoteJid) return;

        const content = getMessageContent(message);
        // Revoke/edit protocol message nijei store hole ager record
        // khali content diye overwrite hoye jeto (media/sticker/
        // document-er content '' thakay protection kaj korto na) —
        // report-e deleted message thakto na. Protocol store na.
        if (content.protocolMessage) return;
        // Bot runs on owner's number: his own view-once must be captured
        // too or .vv on it can never find a stored copy. Other own
        // messages stay excluded (antidelete is for other people's).
        const isViewOnce = Boolean(key.isViewOnce ||
            message?.message?.viewOnceMessage || message?.message?.viewOnceMessageV2 ||
            message?.message?.viewOnceMessageV2Extension ||
            message?.message?.ephemeralMessage?.message?.viewOnceMessage ||
            message?.message?.ephemeralMessage?.message?.viewOnceMessageV2 ||
            message?.message?.ephemeralMessage?.message?.viewOnceMessageV2Extension ||
            content.imageMessage?.viewOnce || content.videoMessage?.viewOnce ||
            content.audioMessage?.viewOnce);
        if (key.fromMe && !isViewOnce) return;
        const media = getMediaInfo(content);
        const messageText = extractDeletedText(content);
        const kindLabel = deletedKindLabel(content, media);

        const storeKey = messageKey(key.remoteJid, key.id);
        // An empty shell redelivery (view-once content withheld) must not
        // overwrite a record that already captured text/media.
        const existing = messageStore.get(storeKey);
        // Redelivery/empty shell kokhonoi ager record downgrade
        // korbe na: content/media/kind ja chilo tai thakbe.
        const record = {
            id: key.id,
            remoteJid: key.remoteJid,
            sender: key.participant || key.remoteJid,
            pushName: message.pushName || existing?.pushName || '',
            content: messageText || existing?.content || '',
            kind: kindLabel || existing?.kind || '',
            mediaType: media?.type || existing?.mediaType || '',
            mediaPath: existing?.mediaPath || '',
            fileName: media?.fileName || existing?.fileName || '',
            timestamp: existing?.timestamp || Date.now()
        };

        // Save text and message metadata immediately. Do not wait for media
        // downloads, otherwise a quick delete can arrive before the message
        // has been added to the antidelete store.
        messageStore.set(storeKey, record);

        while (messageStore.size > MAX_STORED_MESSAGES) {
            const oldestKey = messageStore.keys().next().value;
            const oldest = messageStore.get(oldestKey);
            if (oldest?.mediaPath && fs.existsSync(oldest.mediaPath)) {
                try { fs.unlinkSync(oldest.mediaPath); } catch {}
            }
            messageStore.delete(oldestKey);
        }
        persistMessageStore();

        // Download media in the background and update the saved record later.
        // mediaKey khali thakle download hobe na (Baileys 'Cannot derive
        // from empty media key' error dey) — chesta-i bad, record thakbe.
        const mediaKeyEmpty = media && media.message?.mediaKey != null && !media.message.mediaKey.length;
        if (media && !mediaKeyEmpty) {
            const downloadTask = (async () => {
                try {
                    // downloadMediaMessage (not downloadContentFromMessage)
                    // is the one that honours reuploadRequest on 404/410;
                    // the content variant silently ignores it in Baileys 7.
                    let buffer;
                    try {
                        buffer = await downloadMediaMessage(message, 'buffer', {}, {
                            logger: { info() {}, warn() {}, error() {}, debug() {} },
                            reuploadRequest: sock?.updateMediaMessage?.bind(sock)
                        });
                    } catch {
                        buffer = await streamToBuffer(
                            await downloadContentFromMessage(media.message, media.type)
                        );
                    }
                    if (!buffer?.length) throw new Error('Empty media buffer');
                    const filename = Buffer.from(key.id).toString('hex') + '.' + media.extension;
                    const dir = mediaDir();
                    fs.mkdirSync(dir, { recursive: true });
                    const absolutePath = path.join(dir, filename);
                    fs.writeFileSync(absolutePath, buffer);

                    const latest = messageStore.get(storeKey);
                    if (latest) {
                        latest.mediaPath = absolutePath;
                        persistMessageStore();
                        console.log('[antidelete] saved media', key.id, media.type, '->', absolutePath);
                    } else {
                        try { fs.unlinkSync(absolutePath); } catch {}
                    }
                } catch (error) {
                    // Missing folder/file-e error report na, gracefully skip.
                    if (error?.code === 'ENOENT') console.warn('[antidelete] media file/folder missing, skip:', error.message);
                    else console.error('Antidelete media download error:', error.message);
                }
            })();
            pendingMediaDownloads.set(storeKey, downloadTask);
            downloadTask.finally(() => pendingMediaDownloads.delete(storeKey));
        }
    } catch (error) {
        console.error('Antidelete storeMessage error:', error);
    }
}

async function handleMessageRevocation(sock, revocationMessage, forceEnabled) {
    try {
        restoreMessageStore();
        if (!forceEnabled && !loadAntideleteConfig().enabled) return;

        const originalKey = revocationMessage?.message?.protocolMessage?.key;
        if (!originalKey?.id || !originalKey?.remoteJid) return;

        const deletedBy = revocationMessage.key?.participant ||
            revocationMessage.participant ||
            revocationMessage.key?.remoteJid ||
            'অজানা';

        const botJid = getBotInbox(sock);
        if (!botJid) return;
        if (revocationMessage.key?.fromMe || deletedBy === botJid) return;
        // Owner/sudo bad (Msk 2026-12-17): owner nije message delete
        // korle report na. (Onno keu owner-er message delete korle
        // report ager motoi jabe — deletedBy tokhon shei manush.)
        if (await require('../lib/ownerExempt').isAutoModExempt(sock, deletedBy, originalKey.remoteJid, revocationMessage)) return;

        const storeKey = messageKey(originalKey.remoteJid, originalKey.id);

        // Claim this revoke synchronously before any await. WhatsApp/Baileys can
        // emit the same revoke more than once or in overlapping event handlers.
        if (!markRevocationProcessed(storeKey)) {
            console.log('[ANTIDELETE] Duplicate revoke ignored:', storeKey);
            return;
        }

        const pendingMedia = pendingMediaDownloads.get(storeKey);
        if (pendingMedia) await pendingMedia;

        let original = messageStore.get(storeKey);
        let originalStoreKey = storeKey;
        if (!original) {
            // Inbox-e original remoteJid @lid, protocol key
            // @s.whatsapp.net (ba ulta) hote pare — id diye khujo,
            // nijer scope-er moddhei.
            const scope = botScope.currentScope();
            for (const [k, v] of messageStore) {
                if (v?.id !== originalKey.id) continue;
                if (scope === 'main' ? /^sub:\d+\|/.test(k) : !k.startsWith(scope + '|')) continue;
                original = v; originalStoreKey = k; break;
            }
        }
        if (!original) {
            console.log('[ANTIDELETE] original message store-e nai, report hobe na:', originalKey.id);
            return;
        }

        // Consume and persist the saved message immediately so a second event
        // cannot report it again while metadata or message sending is pending.
        messageStore.delete(originalStoreKey);
        persistMessageStore();

        const sender = original.sender || original.remoteJid;
        const senderInfo = await formatUserLabel(sock, sender, { chatId: original.remoteJid, pushName: original.pushName || '' });
        const deleterInfo = await formatUserLabel(sock, deletedBy, { chatId: original.remoteJid });
        const deletedByNumber = deletedBy.split('@')[0].split(':')[0];

        let groupName = '';
        if (original.remoteJid.endsWith('@g.us')) {
            try {
                const metadata = await sock.groupMetadata(original.remoteJid);
                groupName = metadata?.subject || '';
            } catch {}
        }

        const time = formatDhaka(original.timestamp);

        let report = '*🔰 ANTIDELETE REPORT 🔰*\n\n' +
            '*🗑️ যিনি ডিলিট করেছেন:* ' + deleterInfo.label + '\n' +
            '*👤 প্রেরক:* ' + senderInfo.label + '\n' +
            '*🕒 মেসেজের সময়:* ' + time + '\n';

        if (groupName) report += '*👥 গ্রুপ:* ' + groupName + '\n';
        // Deleted message obosshoi: text, na thakle kind (Image/
        // Video/Sticker/Document...), media niche alada jabe.
        const deletedBody = [original.kind, original.content].filter(Boolean).join('\n');
        report += '\n*💬 Deleted Message:*\n' + (deletedBody || '(content pawa jay nai)');

        // Mirror the same report to the bot's own inbox and the owner's personal inbox.
        await sendToBotInboxAndOwner(sock, {
            text: report,
            mentions: [...deleterInfo.mentions, ...senderInfo.mentions]
        });

        // Forward anti-delete report (+media) to Telegram control.
        try {
            const tgExtra = require('../lib/telegramExtra');
            if (tgExtra.getAlerts().antideleteForward) {
                const tg = require('../lib/telegramControl');
                const clean = report.replace(/@\d{8,}/g, '@user');
                if (original.mediaType && original.mediaPath && fs.existsSync(original.mediaPath)) {
                    await tg.sendMediaToTelegram({
                        sock, buffer: fs.readFileSync(original.mediaPath),
                        type: original.mediaType === 'audio' ? 'audio' : original.mediaType,
                        caption: clean, chatId: original.remoteJid, msgId: original.id,
                        participant: original.sender || '', fromMe: false
                    });
                } else {
                    await tg.sendTelegramNotice(clean, null, { sock });
                }
            }
        } catch {}

        if (original.mediaType && original.mediaPath && fs.existsSync(original.mediaPath)) {
            const caption = '*Deleted ' + original.mediaType + '*\nFrom: ' + senderInfo.label;
            try {
                if (original.mediaType === 'image') {
                    await sendToBotInboxAndOwner(sock, { image: { url: original.mediaPath }, caption, mentions: senderInfo.mentions });
                } else if (original.mediaType === 'video') {
                    await sendToBotInboxAndOwner(sock, { video: { url: original.mediaPath }, caption, mentions: senderInfo.mentions });
                } else if (original.mediaType === 'audio') {
                    await sendToBotInboxAndOwner(sock, {
                        audio: { url: original.mediaPath },
                        mimetype: original.mediaPath.endsWith('.ogg') ? 'audio/ogg; codecs=opus' : 'audio/mpeg',
                        ptt: false
                    });
                } else if (original.mediaType === 'sticker') {
                    await sendToBotInboxAndOwner(sock, { sticker: { url: original.mediaPath } });
                } else if (original.mediaType === 'document') {
                    await sendToBotInboxAndOwner(sock, {
                        document: { url: original.mediaPath },
                        fileName: original.fileName || path.basename(original.mediaPath),
                        caption, mentions: senderInfo.mentions
                    });
                }
            } catch (error) {
                await sendToBotInboxAndOwner(sock, { text: '⚠️ ডিলিট হওয়া মিডিয়া পাঠাতে সমস্যা: ' + error.message });
            }
        }

    } catch (error) {
        console.error('Antidelete revocation error:', error);
    }
}


async function handleAntieditCommand(sock, chatId, message, match) {
    const senderId = message.key.participant || message.key.remoteJid;
    const isOwner = await isOwnerOrSudo(senderId, sock, chatId);
    if (!message.key.fromMe && !isOwner) {
        return sock.sendMessage(chatId, { text: '*শুধু বটের মালিক এই কমান্ড ব্যবহার করতে পারবেন।*' }, { quoted: message });
    }
    const config = loadAntieditConfig();
    const arg = (match || '').trim().toLowerCase();
    const status = () => '*✏️ Anti-Edit*\n\nঅবস্থা: ' + (config.enabled ? '✅ ON' : '❌ OFF') +
        '\nGroup report: ' + (config.group ? '✅ ON' : '❌ OFF') +
        '\n\n*.antiedit on/off* — Anti-Edit চালু/বন্ধ\n*.antiedit group on/off* — group-এও report যাবে কিনা';
    if (!arg) return sock.sendMessage(chatId, { text: status() }, { quoted: message });
    if (arg === 'on' || arg === 'off') config.enabled = arg === 'on';
    else if (arg === 'group on' || arg === 'group off') config.group = arg === 'group on';
    else return sock.sendMessage(chatId, { text: status() }, { quoted: message });
    saveAntieditConfig(config);
    return sock.sendMessage(chatId, { text: status() }, { quoted: message });
}

const processedEdits = new Set();
function editedTextOf(content) {
    const c = content || {};
    return c.conversation || c.extendedTextMessage?.text ||
        c.imageMessage?.caption || c.videoMessage?.caption ||
        c.documentMessage?.caption || '';
}

async function handleMessageEdit(sock, editMessage) {
    try {
        restoreMessageStore();
        const config = loadAntieditConfig();
        if (!config.enabled) return;
        const proto = editMessage?.message?.protocolMessage;
        const originalKey = proto?.key;
        if (!originalKey?.id || !originalKey?.remoteJid) return;
        if (editMessage.key?.fromMe) return;
        // Owner/sudo bad (Msk 2026-12-17): owner nije edit korle report na.
        const editorId = editMessage.key?.participant || editMessage.key?.remoteJid;
        if (await require('../lib/ownerExempt').isAutoModExempt(sock, editorId, originalKey.remoteJid, editMessage)) return;
        const newText = editedTextOf(getMessageContent({ message: proto.editedMessage || {} }));
        const storeKey = messageKey(originalKey.remoteJid, originalKey.id);
        const original = messageStore.get(storeKey);
        if (!original) return;
        const oldText = original.content || '';
        if (!oldText && !newText) return;
        if (oldText === newText) return;
        const dedupe = storeKey + '|' + newText;
        if (processedEdits.has(dedupe)) return;
        processedEdits.add(dedupe);
        if (processedEdits.size > 2000) processedEdits.delete(processedEdits.values().next().value);
        // পরের edit-এর "আগের text" এই নতুনটাই হবে।
        original.content = newText;
        messageStore.set(storeKey, original);
        persistMessageStore();

        const sender = original.sender || editMessage.key?.participant || original.remoteJid;
        const senderInfo = await formatUserLabel(sock, sender, { chatId: original.remoteJid, pushName: original.pushName || '' });
        let groupName = '';
        if (original.remoteJid.endsWith('@g.us')) {
            try { groupName = (await sock.groupMetadata(original.remoteJid))?.subject || ''; } catch {}
        }
        let report = '*✏️ ANTI-EDIT REPORT ✏️*\n\n' +
            '*👤 যিনি edit করেছেন:* ' + senderInfo.label + '\n' +
            '*🕒 সময়:* ' + formatDhaka(Date.now()) + '\n';
        if (groupName) report += '*👥 গ্রুপ:* ' + groupName + '\n';
        report += '\n*আগের Message:*\n' + (oldText || '(খালি)') +
            '\n\n*নতুন Message:*\n' + (newText || '(খালি)');

        // Telegram control report (sub হইলে শুধু sub-owner-এর কাছে)।
        try {
            const tg = require('../lib/telegramControl');
            const clean = report.replace(/@\d{8,}/g, '@user');
            await tg.sendTelegramNotice(clean, null, { sock });
        } catch {}
        // Group option ON থাকলে group-এও (tag সহ, number না)।
        if (config.group && original.remoteJid.endsWith('@g.us')) {
            try {
                await sock.sendMessage(original.remoteJid, { text: report, mentions: senderInfo.mentions });
            } catch {}
        }
    } catch (error) {
        console.error('Antiedit edit error:', error);
    }
}

module.exports = { handleAntideleteCommand, handleMessageRevocation, storeMessage, handleAntieditCommand, handleMessageEdit, loadAntieditConfig, saveAntieditConfig, extractDeletedText, deletedKindLabel, _messageStore: messageStore };
