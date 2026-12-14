'use strict';
/** 2+8 WhatsApp command (Msk 2026-12-15): .report / .errdoctor. 15 Server Backup bad. */
const f = require('../lib/features2815');
const { formatUserLabel } = require('../lib/displayName');

const quotedCtx = (message) => message?.message?.extendedTextMessage?.contextInfo
    || message?.message?.imageMessage?.contextInfo || null;
function quotedText(q) {
    if (!q) return '';
    return q.conversation || q.extendedTextMessage?.text || q.imageMessage?.caption
        || q.videoMessage?.caption || q.documentMessage?.caption
        || (q.imageMessage ? '(ছবি)' : q.videoMessage ? '(ভিডিও)' : q.stickerMessage ? '(sticker)' : '');
}

/* 2. .report — kharap message-e reply diye */
async function reportCommand(sock, chatId, message, senderId) {
    const send = (text, extra = {}) => sock.sendMessage(chatId, { text, ...extra }, { quoted: message });
    if (!chatId.endsWith('@g.us')) return send('🚨 .report শুধু group-এ চলবে — খারাপ message-টায় reply দিয়া .report লিখো।');
    const ctx = quotedCtx(message);
    if (!ctx?.quotedMessage || !ctx.participant)
        return send('🚨 যেই message-টা খারাপ, ওইটায় reply দিয়া .report লিখো।\nAdmin-এর Telegram-এ card যাবে — Delete/Warn/Kick/Ignore button সহ।');
    let groupName = 'Group';
    try { groupName = (await sock.groupMetadata(chatId))?.subject || groupName; } catch {}
    const [targetInfo, reporterInfo] = await Promise.all([
        formatUserLabel(sock, ctx.participant, { chatId }),
        formatUserLabel(sock, senderId, { chatId, message })]);
    const slot = sock?.__mahiruBotKind === 'sub' ? Number(sock.__mahiruSlot) || null : null;
    const rec = f.createReport({ groupJid: chatId, groupName,
        reporterLabel: reporterInfo.label, targetJid: ctx.participant,
        targetLabel: targetInfo.label, msgId: ctx.stanzaId,
        text: quotedText(ctx.quotedMessage), slot });
    let delivered = false;
    try {
        delivered = await require('../lib/telegramControl')
            .sendTelegramNotice(f.reportCardText(rec), f.reportKeyboard(rec), { sock, force: true });
    } catch {}
    return send(delivered
        ? '🚨 Report Admin-এর কাছে গেছে। Action নিলে এই group-এই দেখবা।'
        : '🚨 Report save হইছে, কিন্তু Telegram-এ পাঠানো যায় নাই — Admin Telegram control check করুক।');
}

/* 8. .errdoctor — error screenshot-e reply / caption-e .errdoctor */
async function errDoctorCommand(sock, chatId, message, note) {
    const send = (text) => sock.sendMessage(chatId, { text }, { quoted: message });
    if (!f.doctorOn()) return send('🩺 Screenshot Error Doctor এখন OFF আছে।');
    const ctx = quotedCtx(message);
    const img = message?.message?.imageMessage || ctx?.quotedMessage?.imageMessage || null;
    if (!img) return send('🩺 Error-এর screenshot পাঠাও, অথবা screenshot-টায় reply দিয়া .errdoctor লিখো।\nসমস্যা কি আর কোন ৩টা setting check করবা, বইলা দিমু।');
    await send('🩺 Screenshot দেখতাছি...');
    try {
        const { downloadMediaMessage } = require('@whiskeysockets/baileys');
        const target = message?.message?.imageMessage ? message
            : { key: { remoteJid: chatId, id: ctx.stanzaId, participant: ctx.participant },
                message: ctx.quotedMessage };
        const buffer = await downloadMediaMessage(target, 'buffer', {},
            { logger: console, reuploadRequest: sock.updateMediaMessage });
        if (!buffer?.length) return send('❌ Screenshot download করা যায় নাই, আবার পাঠাও।');
        return send(await f.diagnoseScreenshot(buffer, img.mimetype, note));
    } catch (e) {
        return send('❌ Screenshot check করা যায় নাই: ' + f.cleanText(e.message, 200) + '\nআবার try করো।');
    }
}

module.exports = { reportCommand, errDoctorCommand, quotedText };
