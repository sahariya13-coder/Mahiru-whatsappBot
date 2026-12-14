'use strict';
/** 4+5+11+17 WhatsApp command (Msk 2026-12-15):
 * .sajano / .logdoctor / .serverstatus / .learn (+ ❌ reaction teach) */
const f = require('../lib/features451117');
const { quotedText } = require('./features2815');

const quotedCtx = (message) => message?.message?.extendedTextMessage?.contextInfo
    || message?.message?.imageMessage?.contextInfo || null;
const slotOf = (sock) => sock?.__mahiruBotKind === 'sub' ? Number(sock.__mahiruSlot) || null : null;

/* 4. .sajano <lekha> / reply .sajano -> Preview, .sajano ok/cancel */
async function sajanoCommand(sock, chatId, message, senderId, arg) {
    const send = (text) => sock.sendMessage(chatId, { text }, { quoted: message });
    const key = chatId + ':' + senderId;
    const a = String(arg || '').trim();
    if (/^(ok|approve|yes|হ্যাঁ)$/i.test(a)) {
        const text = f.takeSajanoPending(key);
        if (!text) return send('✨ Approve করার মতো কোনো Preview নাই। আগে .sajano <লেখা> দাও।');
        return sock.sendMessage(chatId, { text });
    }
    if (/^(cancel|no|না)$/i.test(a)) {
        f.takeSajanoPending(key);
        return send('❌ Post Sajano cancel করা হইছে।');
    }
    const raw = a || quotedText(quotedCtx(message)?.quotedMessage);
    if (!raw) return send('✨ এলোমেলো লেখাটা দাও:\n.sajano <লেখা>\nঅথবা লেখাটায় reply দিয়া .sajano\n\nLink/number বদলাবে না। Preview দেখে .sajano ok দিলে post যাবে।');
    await send('✨ Post সাজাইতাছি...');
    const sajano = await f.sajanoPost(raw);
    f.setSajanoPending(key, sajano);
    return send('✨ *Post Sajano — Preview*\n\n' + sajano
        + '\n\n✅ ঠিক থাকলে: .sajano ok\n❌ বাদ দিতে: .sajano cancel');
}

/* 5. .logdoctor <error> / reply .logdoctor / khali = recent log (main) */
async function logDoctorCommand(sock, chatId, message, arg) {
    const send = (text) => sock.sendMessage(chatId, { text }, { quoted: message });
    let raw = String(arg || '').trim() || quotedText(quotedCtx(message)?.quotedMessage);
    if (!raw) {
        if (slotOf(sock)) return send('🩺 Error-এর লেখাটা দাও:\n.logdoctor <error>\nঅথবা error message-এ reply দিয়া .logdoctor');
        try { raw = (require('../lib/telegramControl').recentLogs || []).slice(-5).join('\n'); } catch {}
        if (!raw) return send('🩺 Recent error/warning নাই ✅\nনির্দিষ্ট error বুঝতে: .logdoctor <error>');
    }
    return send(await f.diagnoseLog(raw));
}

/* 11. .serverstatus [check] — list + live check; add/delete Telegram-e */
async function serverStatusCommand(sock, chatId, message, arg) {
    const send = (text) => sock.sendMessage(chatId, { text }, { quoted: message });
    const servers = f.listServers();
    if (!servers.length)
        return send('🖥️ কোনো server add করা নাই।\nTelegram control → 🖥️ Server Status → ➕ Server Add কইরা নিজের server select করো।');
    if (/^(check|refresh)$/i.test(String(arg || '').trim())) {
        await send('🖥️ Server check করতাছি...');
        await f.tickServers({ force: true,
            notify: async (text) => { try { await require('../lib/telegramControl').sendTelegramNotice(text, null, { sock, force: true }); } catch {} },
            sendGroup: async (jid, text) => sock.sendMessage(jid, { text }) });
    }
    return send('🖥️ *Server Live Status*\n\n'
        + f.listServers().map((s, i) => `${i + 1}. ` + f.serverStatusText(s)).join('\n\n')
        + '\n\n🔄 এখনই check: .serverstatus check');
}

/* 17. .learn <sothik> (bot-er vul reply-te reply diye) / list / del */
async function learnCommand(sock, chatId, message, senderId, arg) {
    const send = (text) => sock.sendMessage(chatId, { text }, { quoted: message });
    const a = String(arg || '').trim();
    if (/^list$/i.test(a)) {
        const list = f.listCorrections();
        if (!list.length) return send('🧠 এখনো কিছু শেখানো হয় নাই।\nBot ভুল reply দিলে ওইটায় ❌ reaction দাও, তারপর সঠিকটা লিখো।');
        return send('🧠 *শেখানো উত্তর* (' + list.length + 'টা)\n\n'
            + list.slice(0, 15).map((c, i) => `${i + 1}. ❓ ${c.question}\n✅ ${c.correct}`).join('\n\n'));
    }
    const del = /^del\s+(\d+)$/i.exec(a);
    if (del) {
        const rec = f.listCorrections()[Number(del[1]) - 1];
        if (!rec) return send('❌ ওই নম্বরের শেখানো উত্তর নাই। .learn list দেখো।');
        f.deleteCorrection(rec.id);
        return send('🗑️ শেখানো উত্তর delete করা হইছে।');
    }
    const ctx = quotedCtx(message);
    if (!a || !ctx?.stanzaId)
        return send('🧠 Bot-এর ভুল reply-টায় reply দিয়া লিখো:\n.learn <সঠিক উত্তর>\n\nঅথবা ভুল reply-তে ❌ reaction দাও, bot জিগাইলে সঠিকটা লিখো।\nList: .learn list');
    const rec = f.findAiReply(ctx.stanzaId);
    const question = rec?.question || quotedText(ctx.quotedMessage);
    if (!question) return send('❌ কোন প্রশ্নের উত্তর শেখাবা বুঝতে পারি নাই। Bot-এর reply-তে reply দিয়া .learn <সঠিক উত্তর> দাও।');
    f.addCorrection(question, a, rec?.answer || quotedText(ctx.quotedMessage));
    return send('🧠 শিখে রাখলাম ✅\nপরেরবার একই প্রশ্নে এই সঠিক উত্তরটাই দিমু, ভুলটা আর না।');
}

/* ❌ reaction on bot AI reply -> sothik shekhano prompt.
 * status: Baileys messages.reaction payload (array ba object). */
async function handleLearnReaction(sock, status, opts = {}) {
    const items = Array.isArray(status) ? status : [status];
    for (const item of items) {
        const reaction = item?.reaction || item;
        const emoji = reaction?.text || item?.text || '';
        const key = reaction?.key || item?.key;
        if (emoji !== '❌' || !key?.id || !key?.remoteJid) continue;
        const rec = f.findAiReply(key.id);
        if (!rec) continue;
        const reactor = key.participant || reaction?.participant || key.remoteJid;
        // Shudhu Bot Owner/sub-owner/sudo shekhaite parbe (poisoning na)
        const allowed = key.fromMe || (opts.isPrivileged ? await opts.isPrivileged(reactor, key.remoteJid) : false);
        if (!allowed) continue;
        f.setTeachPending(key.remoteJid + ':' + reactor,
            { question: rec.question, wrong: rec.answer, chatId: key.remoteJid });
        await sock.sendMessage(key.remoteJid, {
            text: '🧠 বুঝছি, ওই উত্তরটা ভুল ছিল।\nসঠিক উত্তরটা লিখে পাঠাও — মনে রাখমু, পরেরবার ভুলটা আর করমু না।\n(বাদ দিতে: .learn cancel)' });
        return true;
    }
    return false;
}
/* Teach pending thakle porer message-i sothik uttor. main.js gate. */
async function handleTeachMessage(sock, chatId, message, senderId, rawText) {
    const key = chatId + ':' + senderId;
    const pend = f.peekTeachPending(key);
    if (!pend) return false;
    const text = String(rawText || '').trim();
    if (!text) return false;
    f.takeTeachPending(key);
    if (/^\.learn\s+cancel$/i.test(text)) {
        await sock.sendMessage(chatId, { text: '❌ শেখানো cancel করা হইছে।' }, { quoted: message });
        return true;
    }
    if (text.startsWith('.')) return false; // command hole teach na
    f.addCorrection(pend.question, text, pend.wrong);
    await sock.sendMessage(chatId, {
        text: '🧠 শিখে রাখলাম ✅\nপরেরবার একই প্রশ্নে এই সঠিক উত্তরটাই দিমু।' }, { quoted: message });
    return true;
}

module.exports = { sajanoCommand, logDoctorCommand, serverStatusCommand, learnCommand,
    handleLearnReaction, handleTeachMessage };
