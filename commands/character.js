'use strict';
const { normalizeFunMode, pickFun, targetFromMessage } = require('../lib/funLang');
async function characterCommand(sock, chatId, message, opts = {}) {
    const mode = opts.mode || normalizeFunMode(opts.args || opts.text || '');
    const targetJid = targetFromMessage(message, opts);
    if (!targetJid && !opts.allowNoTarget) {
        const text = mode === 'banglish'
            ? 'Karor choritro bishleshon korte take mention koro othoba tar message-e reply dao!'
            : 'কারও চরিত্র বিশ্লেষণ করতে তাকে মেনশন করো অথবা তার মেসেজে রিপ্লাই দাও!';
        if (typeof opts.sendFn === 'function') await opts.sendFn(sock, chatId, { text });
        else await sock.sendMessage(chatId, { text });
        return false;
    }
    const traits = [];
    while (traits.length < 4) {
        const t = pickFun('character', mode, opts.rand);
        if (!traits.includes(t)) traits.push(t);
    }
    let tag = opts.targetTag || '';
    if (targetJid && !tag) {
        try { const { formatUserLabel } = require('../lib/displayName');
            tag = (await formatUserLabel(sock, targetJid, { chatId })).tag;
        } catch { tag = '@' + String(targetJid).split('@')[0].split(':')[0]; }
    }
    const lines = traits.map(t => `${t}: ${60 + Math.floor(Math.random() * 41)}%`);
    const rating = 80 + Math.floor(Math.random() * 21);
    const text = mode === 'banglish'
        ? `🔮 *Choritro Bishleshon* 🔮\n\n👤 ${tag}\n\n✨ *Bishesh Gun:*\n${lines.join('\n')}\n\n🎯 *Mot Rating:* ${rating}%\n\nNote: Eta moja kore kora, seriously nio na!`
        : `🔮 *চরিত্র বিশ্লেষণ* 🔮\n\n👤 ${tag}\n\n✨ *বিশেষ গুণ:*\n${lines.join('\n')}\n\n🎯 *মোট রেটিং:* ${rating}%\n\nনোট: এটা মজা করে করা, সিরিয়াসলি নিও না!`;
    const content = { text, ...(targetJid ? { mentions: [targetJid] } : {}) };
    try {
        if (typeof opts.sendFn === 'function') await opts.sendFn(sock, chatId, content);
        else {
            let pic = null;
            try { pic = targetJid ? await sock.profilePictureUrl(targetJid, 'image') : null; } catch {}
            if (pic) await sock.sendMessage(chatId, { image: { url: pic }, caption: text, mentions: content.mentions });
            else await sock.sendMessage(chatId, content);
        }
        return true;
    } catch (e) {
        console.error('Error in character command:', e.message);
        if (typeof opts.sendFn === 'function') throw e;
        await sock.sendMessage(chatId, { text: '❌ চরিত্র বিশ্লেষণ করা যায়নি। পরে আবার চেষ্টা করো।' }).catch(() => {});
        return false;
    }
}
module.exports = characterCommand;
module.exports.characterCommand = characterCommand;
