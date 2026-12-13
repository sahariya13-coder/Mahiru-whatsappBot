'use strict';
const { normalizeFunMode, pickFun, sendFunText } = require('../lib/funLang');
const games = new Map();
async function startTrivia(sock, chatId, opts = {}) {
    const mode = opts.mode || normalizeFunMode(opts.args || opts.text || '');
    if (games.has(chatId)) {
        const text = mode === 'banglish' ? '🧠 Ekta quiz game age thekei cholche! Uttor dao: .answer <uttor>' : '🧠 একটি কুইজ গেম আগে থেকেই চলছে! উত্তর দাও: .answer <উত্তর>';
        return sendFunText(sock, chatId, opts.message || null, text, opts);
    }
    const item = pickFun('trivia', mode, opts.rand);
    const options = [...item.options].sort(() => (opts.rand ? opts.rand() - 0.5 : Math.random() - 0.5));
    games.set(chatId, { ...item, options, mode });
    const text = mode === 'banglish'
        ? `🧠 Quiz-er somoy!\n\nProshno: ${item.q}\nBikolpo:\n${options.map((o,i)=>`${i+1}. ${o}`).join('\n')}\n\nUttor dao: .answer <uttor>`
        : `🧠 কুইজের সময়!\n\nপ্রশ্ন: ${item.q}\nবিকল্পসমূহ:\n${options.map((o,i)=>`${i+1}. ${o}`).join('\n')}\n\nউত্তর দাও: .answer <উত্তর>`;
    return sendFunText(sock, chatId, opts.message || null, text, opts);
}
async function answerTrivia(sock, chatId, answer, opts = {}) {
    const game = games.get(chatId);
    if (!game) {
        return sendFunText(sock, chatId, opts.message || null, '🧠 এখন কোনো কুইজ গেম চলছে না। .trivia দিয়ে শুরু করো।', opts);
    }
    games.delete(chatId);
    const ok = String(answer || '').trim().toLowerCase() === game.a.toLowerCase()
        || String(answer || '').trim() === String((game.options || []).indexOf(game.a) + 1);
    let pointsLine = '';
    if (ok && (opts.senderJid || opts.senderKey)) {
        try {
            const user = require('../lib/telegramExtra').addPoints(opts.senderJid || opts.senderKey, opts.senderName || '', { points: 10, coins: 5 });
            pointsLine = game.mode === 'banglish' ? `\n🏆 +10 point (mot ${user.points}) | 🪙 +5 coin` : `\n🏆 +১০ পয়েন্ট (মোট ${user.points}) | 🪙 +5 কয়েন`;
        } catch {}
    }
    const text = game.mode === 'banglish'
        ? (ok ? `✅ Shothik uttor! Uttorta holo ${game.a}` + pointsLine : `❌ Bhul uttor! Shothik uttor chilo ${game.a}`)
        : (ok ? `✅ সঠিক উত্তর! উত্তরটি হলো ${game.a}` + pointsLine : `❌ ভুল উত্তর! সঠিক উত্তর ছিল ${game.a}`);
    return sendFunText(sock, chatId, opts.message || null, text, opts);
}
module.exports = { startTrivia, answerTrivia, _games: games, _clearForTest: () => games.clear() };
