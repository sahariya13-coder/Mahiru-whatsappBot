'use strict';
const { normalizeFunMode } = require('../lib/funLang');
async function shipCommand(sock, chatId, msg, opts = {}) {
    const mode = opts.mode || normalizeFunMode(opts.args || opts.text || '');
    try {
        const metadata = await sock.groupMetadata(chatId);
        const ps = metadata.participants.map(v => v.id);
        const ctx = msg?.message?.extendedTextMessage?.contextInfo;
        let firstUser = opts.targetJid || ctx?.mentionedJid?.[0] || ps[Math.floor(Math.random() * ps.length)];
        let secondUser = opts.secondJid || ctx?.mentionedJid?.[1] || null;
        if (!secondUser || secondUser === firstUser) {
            do { secondUser = ps[Math.floor(Math.random() * ps.length)]; } while (secondUser === firstUser && ps.length > 1);
        }
        let firstLabel = opts.targetTag || '', secondLabel = opts.secondTag || '';
        try {
            const { formatUserLabel } = require('../lib/displayName');
            const [f, s] = await Promise.all([
                formatUserLabel(sock, firstUser, { chatId, metadata }),
                formatUserLabel(sock, secondUser, { chatId, metadata })]);
            firstLabel = f.label; secondLabel = s.label;
        } catch {
            firstLabel = firstLabel || '@' + String(firstUser).split('@')[0].split(':')[0];
            secondLabel = '@' + String(secondUser).split('@')[0].split(':')[0];
        }
        const pct = 50 + Math.floor(Math.random() * 51);
        const text = mode === 'banglish'
            ? `💘 ${firstLabel} ❤️ ${secondLabel}\nBhalobasar mil: ${pct}%\nObhinondon! 💖`
            : `💘 ${firstLabel} ❤️ ${secondLabel}\nভালোবাসার মিল: ${pct}%\nঅভিনন্দন! 💖`;
        const content = { text, mentions: [...new Set([firstUser, secondUser])] };
        if (typeof opts.sendFn === 'function') await opts.sendFn(sock, chatId, content);
        else await sock.sendMessage(chatId, content);
        return true;
    } catch (e) {
        console.error('Error in ship command:', e.message);
        if (typeof opts.sendFn === 'function') throw e;
        await sock.sendMessage(chatId, { text: '❌ শিপ করা যায়নি! নিশ্চিত করো এটি একটি গ্রুপ।' }).catch(() => {});
        return false;
    }
}
module.exports = shipCommand;
module.exports.shipCommand = shipCommand;
