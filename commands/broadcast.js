'use strict';
/**
 * .broadcast <message> — WhatsApp group broadcast (Chunk B,
 * 2026-12-17). Main bot-e main-er group, sub-bot-e shudhu oi
 * sub-bot-er nijer group (sock.groupFetchAllParticipating —
 * socket jekhane member, sekhanei jabe; onno bot-er group-e
 * jaoar poth nai). Shudhu Bot Owner / oi bot-er owner / sudo:
 * isOwnerOrSudo socket-aware (sub-e sub owner + oi slot-er sudo,
 * main-er global sudo sub-e cholbe na).
 *
 * Quoted message-e reply diye .broadcast dile quoted text/media
 * (image/video/document/audio/sticker) sob group-e jabe, sathe
 * chaile notun caption/text-o deoa jabe: .broadcast <caption>
 */
const isOwnerOrSudo = (() => {
    try { return require('../lib/isOwner'); } catch { return async () => false; }
})();

const MAX_BROADCAST_CHARS = 3500;
const DEFAULT_DELAY_MS = 1000;

function unwrapQuoted(message) {
    let m = message?.message || {};
    for (let depth = 0; depth < 5; depth++) {
        const nested = m?.ephemeralMessage?.message ||
            m?.viewOnceMessage?.message ||
            m?.viewOnceMessageV2?.message ||
            m?.viewOnceMessageV2Extension?.message;
        if (!nested) break;
        m = nested;
    }
    const ctx = m?.extendedTextMessage?.contextInfo ||
        m?.imageMessage?.contextInfo ||
        m?.videoMessage?.contextInfo ||
        m?.documentMessage?.contextInfo ||
        m?.audioMessage?.contextInfo ||
        m?.stickerMessage?.contextInfo || {};
    return { ctx, quoted: ctx.quotedMessage || null };
}

function quotedTextOf(quoted) {
    if (!quoted) return '';
    return String(
        quoted.conversation ||
        quoted.extendedTextMessage?.text ||
        quoted.imageMessage?.caption ||
        quoted.videoMessage?.caption ||
        quoted.documentMessage?.caption || ''
    ).trim();
}

function quotedMediaKind(quoted) {
    if (!quoted) return '';
    if (quoted.imageMessage) return 'image';
    if (quoted.videoMessage) return 'video';
    if (quoted.documentMessage) return 'document';
    if (quoted.audioMessage) return 'audio';
    if (quoted.stickerMessage) return 'sticker';
    return '';
}

async function downloadQuotedMedia(sock, chatId, message, quoted, deps) {
    const download = deps.downloadMediaMessage || (() => {
        try { return require('@whiskeysockets/baileys').downloadMediaMessage; } catch { return null; }
    })();
    if (typeof download !== 'function') return null;
    const { ctx } = unwrapQuoted(message);
    const fakeMsg = {
        key: {
            remoteJid: chatId,
            id: ctx.stanzaId || message?.key?.id || '',
            participant: ctx.participant || undefined,
            fromMe: false,
        },
        message: quoted,
    };
    const buffer = await download(fakeMsg, 'buffer', {}, {
        logger: { info() {}, error() {}, warn() {}, debug() {}, trace() {}, child() { return this; } },
        reuploadRequest: sock?.updateMediaMessage,
    });
    return buffer && buffer.length ? buffer : null;
}

async function handleBroadcastCommand(sock, chatId, message, rawArgs = '', deps = {}) {
    const senderId = message?.key?.participant || message?.key?.remoteJid || chatId || '';
    const authorized = Boolean(message?.key?.fromMe) ||
        await isOwnerOrSudo(senderId, sock, chatId, message).catch(() => false);
    if (!authorized) {
        await sock.sendMessage(chatId, {
            text: '🔒 Broadcast শুধু Bot-এর মালিক বা Sudo ব্যবহার করতে পারবে।'
        }, { quoted: message });
        return { ok: false, reason: 'unauthorized', sent: 0, failed: 0, groups: 0 };
    }

    const argText = String(rawArgs || '').trim().slice(0, MAX_BROADCAST_CHARS);
    const { quoted } = unwrapQuoted(message);
    const mediaKind = quotedMediaKind(quoted);
    const text = argText || quotedTextOf(quoted).slice(0, MAX_BROADCAST_CHARS);

    if (!text && !mediaKind) {
        await sock.sendMessage(chatId, {
            text: '📢 *Broadcast ব্যবহার:*\n• `.broadcast <বার্তা>` — নিজের সব গ্রুপে যাবে\n• কোনো message/media-তে reply দিয়ে `.broadcast` — ওইটাই সব গ্রুপে যাবে'
        }, { quoted: message });
        return { ok: false, reason: 'empty', sent: 0, failed: 0, groups: 0 };
    }

    if (typeof sock?.groupFetchAllParticipating !== 'function') {
        await sock.sendMessage(chatId, { text: '❌ WhatsApp connected না — broadcast করা যায়নি।' }, { quoted: message });
        return { ok: false, reason: 'not-connected', sent: 0, failed: 0, groups: 0 };
    }

    let participating = {};
    try {
        participating = await sock.groupFetchAllParticipating() || {};
    } catch (e) {
        await sock.sendMessage(chatId, {
            text: '❌ Group list আনা যায়নি — broadcast করা যায়নি।'
        }, { quoted: message });
        return { ok: false, reason: 'group-fetch-failed', sent: 0, failed: 0, groups: 0 };
    }
    // Own groups only: ei socket jeshob group-e member, shudhu shegulai.
    const groupJids = Object.keys(participating).filter(jid => String(jid).endsWith('@g.us'));
    if (!groupJids.length) {
        await sock.sendMessage(chatId, { text: '📢 এই Bot কোনো গ্রুপে নাই — broadcast পাঠানোর জায়গা নাই।' }, { quoted: message });
        return { ok: false, reason: 'no-groups', sent: 0, failed: 0, groups: 0 };
    }

    let content = { text };
    if (mediaKind) {
        let buffer = null;
        try { buffer = await downloadQuotedMedia(sock, chatId, message, quoted, deps); } catch {}
        if (!buffer) {
            await sock.sendMessage(chatId, {
                text: '❌ Quoted media download করা যায়নি — broadcast বাতিল। আবার media পাঠিয়ে try করো।'
            }, { quoted: message });
            return { ok: false, reason: 'media-download-failed', sent: 0, failed: 0, groups: groupJids.length };
        }
        const src = quoted[mediaKind + 'Message'] || {};
        if (mediaKind === 'image') content = { image: buffer, ...(text ? { caption: text } : {}) };
        else if (mediaKind === 'video') content = { video: buffer, ...(text ? { caption: text } : {}), ...(src.gifPlayback ? { gifPlayback: true } : {}) };
        else if (mediaKind === 'document') content = { document: buffer, mimetype: src.mimetype || 'application/octet-stream', fileName: src.fileName || 'file', ...(text ? { caption: text } : {}) };
        else if (mediaKind === 'audio') content = { audio: buffer, mimetype: src.mimetype || 'audio/ogg; codecs=opus', ptt: Boolean(src.ptt) };
        else if (mediaKind === 'sticker') content = { sticker: buffer };
    }

    const delayMs = Number.isFinite(deps.delayMs) ? Math.max(0, deps.delayMs) : DEFAULT_DELAY_MS;
    let sent = 0;
    const failedNames = [];
    for (let i = 0; i < groupJids.length; i++) {
        const jid = groupJids[i];
        try {
            await sock.sendMessage(jid, content);
            sent++;
        } catch {
            failedNames.push(String(participating[jid]?.subject || 'একটি গ্রুপ').slice(0, 60));
        }
        if (delayMs && i < groupJids.length - 1) {
            await new Promise(r => setTimeout(r, delayMs));
        }
    }

    const failNote = failedNames.length
        ? `\n⚠️ যায় নাই (${failedNames.length}টা): ${failedNames.slice(0, 10).join(', ')}`
        : '';
    await sock.sendMessage(chatId, {
        text: `📢 *Broadcast সম্পন্ন:* ${sent}/${groupJids.length} গ্রুপে গেছে।${failNote}`
    }, { quoted: message });
    return { ok: sent > 0, sent, failed: failedNames.length, groups: groupJids.length };
}

module.exports = { handleBroadcastCommand, unwrapQuoted, quotedMediaKind, quotedTextOf };
