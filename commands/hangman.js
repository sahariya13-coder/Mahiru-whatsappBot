'use strict';
// 🎯 Hangman — per-chat word guessing game (group + inbox).
// WhatsApp: .hangman start | .guess <letter|word> | .hangman hint/stop/status
// Telegram control reuses the same game state (synced with WhatsApp guesses).

const WORDS = [
    ['javascript', 'একটা programming language'], ['whatsapp', 'chat app-এর নাম'],
    ['hangman', 'এই game-এরই নাম'], ['nodejs', 'JavaScript runtime'],
    ['computer', 'যন্ত্রটা দিয়ে coding করো'], ['internet', 'সারা দুনিয়া জোড়া network'],
    ['telegram', 'আরেকটা chat app'], ['mahiru', 'bot-এর নাম'],
    ['bangladesh', 'আমাদের দেশ'], ['dhaka', 'বাংলাদেশের রাজধানী'],
    ['cricket', 'বাংলাদেশের প্রিয় খেলা'], ['football', 'পায়ে খেলা হয়'],
    ['python', 'সাপের নামেও language'], ['android', 'phone-এর operating system'],
    ['keyboard', 'type করার জিনিস'], ['monitor', 'screen দেখার জিনিস'],
    ['elephant', 'সবচেয়ে বড় স্থলপ্রাণী'], ['rainbow', 'বৃষ্টির পর আকাশে ওঠে'],
    ['mountain', 'উঁচু পাহাড়'], ['river', 'নদী'], ['school', 'পড়াশোনার জায়গা'],
    ['library', 'বইয়ের ঘর'], ['hospital', 'চিকিৎসার জায়গা'], ['bicycle', 'দুই চাকার বাহন'],
    ['airplane', 'আকাশে ওড়ে'], ['chocolate', 'মিষ্টি খাবার'], ['birthday', 'জন্মদিন'],
    ['friendship', 'বন্ধুত্ব'], ['adventure', 'রোমাঞ্চকর যাত্রা'], ['treasure', 'গুপ্তধন']
];

// Gallows drawing, stage = wrong guesses (0..6).
const STAGES = [
`  +---+
  |   |
      |
      |
      |
      |
=========`,
`  +---+
  |   |
  O   |
      |
      |
      |
=========`,
`  +---+
  |   |
  O   |
  |   |
      |
      |
=========`,
`  +---+
  |   |
  O   |
 /|   |
      |
      |
=========`,
`  +---+
  |   |
  O   |
 /|\\  |
      |
      |
=========`,
`  +---+
  |   |
  O   |
 /|\\  |
 /    |
      |
=========`,
`  +---+
  |   |
  O   |
 /|\\  |
 / \\  |
      |
=========`];

const MAX_WRONG = 6;
const games = new Map(); // chatId -> game

function masked(game) {
    return game.word.split('').map(c => game.guessed.includes(c) ? c.toUpperCase() : '_').join(' ');
}
function formatGame(game, title) {
    const wrong = game.guessed.filter(c => !game.word.includes(c));
    if (game.mode === 'banglish') return [
        title,
        '```' + STAGES[Math.min(game.wrong, MAX_WRONG)] + '```',
        `🔤 Shobdo: ${masked(game)} (${game.word.length} okkhor)`,
        `❌ Bhul: ${wrong.length ? wrong.map(c => c.toUpperCase()).join(', ') : 'nai'} | Baki cheshta: ${MAX_WRONG - game.wrong}`,
        game.hintUsed ? `💡 Hint: ${game.hint}` : '💡 Hint pete: .hangman hint',
        'Onuman: .guess <okkhor> ba pura shobdo .guess <shobdo>'
    ].filter(Boolean).join('\n');
    return [
        title,
        '```' + STAGES[Math.min(game.wrong, MAX_WRONG)] + '```',
        `🔤 শব্দ: ${masked(game)} (${game.word.length} অক্ষর)`,
        `❌ ভুল: ${wrong.length ? wrong.map(c => c.toUpperCase()).join(', ') : 'নাই'} | বাকি চেষ্টা: ${MAX_WRONG - game.wrong}`,
        game.hintUsed ? `💡 Hint: ${game.hint}` : '💡 Hint পেতে: .hangman hint',
        'অনুমান: .guess <অক্ষর> বা পুরা শব্দ .guess <শব্দ>'
    ].filter(Boolean).join('\n');
}

async function deliver(sock, chatId, text, opts = {}) {
    const content = { text };
    if (opts.mentions?.length) content.mentions = opts.mentions;
    if (typeof opts.sendFn === 'function') return opts.sendFn(sock, chatId, content);
    const res = await sock.sendMessage(chatId, content, opts.quoted ? { quoted: opts.quoted } : undefined);
    if (!res?.key) throw new Error('WhatsApp confirm পাওয়া যায়নি');
    return res;
}
function tagOf(opts) {
    // Tag-not-number: proper mention only when caller supplies sender JID.
    if (!opts.senderJid) return { text: '', mentions: [] };
    return { text: ` @${String(opts.senderJid).split('@')[0].split(':')[0]}`, mentions: [opts.senderJid] };
}

async function startHangman(sock, chatId, opts = {}) {
    const pick = opts.word
        ? (WORDS.find(([w]) => w === String(opts.word).toLowerCase()) || [String(opts.word).toLowerCase(), opts.hint || 'কোনো hint নাই'])
        : WORDS[Math.floor(Math.random() * WORDS.length)];
    const game = { word: pick[0], hint: pick[1], guessed: [], wrong: 0, hintUsed: false, startedAt: Date.now(), mode: opts.mode === 'banglish' ? 'banglish' : 'bangla' };
    games.set(chatId, game);
    const tag = tagOf(opts);
    const text = formatGame(game, game.mode === 'banglish' ? `🎯 Hangman game shuru hoiche!${tag.text}` : `🎯 Hangman game শুরু হইছে!${tag.text}`);
    await deliver(sock, chatId, text, { ...opts, mentions: tag.mentions });
    return { ok: true, state: 'playing', text, game };
}

async function guessLetter(sock, chatId, input, opts = {}) {
    const game = games.get(chatId);
    const tag = tagOf(opts);
    if (!game) {
        const text = 'এখন কোনো Hangman game চলছে না। .hangman দিয়ে নতুন game শুরু করো।';
        await deliver(sock, chatId, text, opts);
        return { ok: false, state: 'none', text };
    }
    const guess = String(input || '').trim().toLowerCase();
    if (!/^[a-z]+$/.test(guess)) {
        const text = 'শুধু English অক্ষর দাও। যেমন: .guess a বা পুরা শব্দ .guess dhaka';
        await deliver(sock, chatId, text, opts);
        return { ok: false, state: 'playing', text, game };
    }
    // Whole-word guess
    if (guess.length > 1) {
        if (guess === game.word) {
            games.delete(chatId);
            const text = `🎉 অভিনন্দন!${tag.text} পুরা শব্দটাই ঠিক ধরছো: *${game.word.toUpperCase()}*\nআবার খেলতে: .hangman`;
            await deliver(sock, chatId, text, { ...opts, mentions: tag.mentions });
            return { ok: true, state: 'won', text };
        }
        game.wrong += 1;
        if (game.wrong >= MAX_WRONG) return lose(sock, chatId, game, opts);
        const text = formatGame(game, `❌ "${guess}" পুরা শব্দটা ভুল!${tag.text}`);
        await deliver(sock, chatId, text, { ...opts, mentions: tag.mentions });
        return { ok: true, state: 'playing', text, game };
    }
    if (game.guessed.includes(guess)) {
        const text = formatGame(game, `⚠️ "${guess.toUpperCase()}" আগেই অনুমান করা হইছে, অন্য অক্ষর দাও।`);
        await deliver(sock, chatId, text, opts);
        return { ok: false, state: 'playing', text, game };
    }
    game.guessed.push(guess);
    if (game.word.includes(guess)) {
        if (game.word.split('').every(c => game.guessed.includes(c))) {
            games.delete(chatId);
            const text = `🎉 অভিনন্দন!${tag.text} শব্দটা ধরে ফেলছো: *${game.word.toUpperCase()}* (ভুল: ${game.wrong}বার)\nআবার খেলতে: .hangman`;
            await deliver(sock, chatId, text, { ...opts, mentions: tag.mentions });
            return { ok: true, state: 'won', text };
        }
        const text = formatGame(game, `✅ সঠিক অনুমান "${guess.toUpperCase()}"!${tag.text}`);
        await deliver(sock, chatId, text, { ...opts, mentions: tag.mentions });
        return { ok: true, state: 'playing', text, game };
    }
    game.wrong += 1;
    if (game.wrong >= MAX_WRONG) return lose(sock, chatId, game, opts);
    const text = formatGame(game, `❌ ভুল অনুমান "${guess.toUpperCase()}"!${tag.text}`);
    await deliver(sock, chatId, text, { ...opts, mentions: tag.mentions });
    return { ok: true, state: 'playing', text, game };
}

async function lose(sock, chatId, game, opts) {
    games.delete(chatId);
    const text = '```' + STAGES[MAX_WRONG] + '```\n' +
        `💀 Game শেষ! সঠিক শব্দটা ছিল: *${game.word.toUpperCase()}*\nআবার খেলতে: .hangman`;
    await deliver(sock, chatId, text, opts);
    return { ok: true, state: 'lost', text };
}

async function hangmanHint(sock, chatId, opts = {}) {
    const game = games.get(chatId);
    if (!game) {
        const text = 'এখন কোনো Hangman game চলছে না। .hangman দিয়ে শুরু করো।';
        await deliver(sock, chatId, text, opts);
        return { ok: false, state: 'none', text };
    }
    game.hintUsed = true;
    const text = formatGame(game, '💡 Hint দেওয়া হইলো:');
    await deliver(sock, chatId, text, opts);
    return { ok: true, state: 'playing', text, game };
}

async function stopHangman(sock, chatId, opts = {}) {
    const game = games.get(chatId);
    if (!game) {
        const text = 'এখন কোনো Hangman game চলছে না।';
        await deliver(sock, chatId, text, opts);
        return { ok: false, state: 'none', text };
    }
    games.delete(chatId);
    const text = `🛑 Hangman game বন্ধ করা হইলো। শব্দটা ছিল: *${game.word.toUpperCase()}*\nআবার খেলতে: .hangman`;
    await deliver(sock, chatId, text, opts);
    return { ok: true, state: 'stopped', text };
}

async function hangmanStatus(sock, chatId, opts = {}) {
    const game = games.get(chatId);
    if (!game) {
        const text = 'এখন কোনো Hangman game চলছে না। .hangman দিয়ে শুরু করো।';
        await deliver(sock, chatId, text, opts);
        return { ok: false, state: 'none', text };
    }
    const text = formatGame(game, '🎯 Hangman চলছে:');
    await deliver(sock, chatId, text, opts);
    return { ok: true, state: 'playing', text, game };
}

// .hangman [start|hint|stop|status|<letter|word>]
async function hangmanCommand(sock, chatId, args = [], opts = {}) {
    const a = String(args[0] || '').trim().toLowerCase();
    if (a === 'banglish') return startHangman(sock, chatId, { ...opts, mode: 'banglish' });
    if (!a || a === 'start' || a === 'new') return startHangman(sock, chatId, opts);
    if (a === 'hint') return hangmanHint(sock, chatId, opts);
    if (a === 'stop' || a === 'quit' || a === 'end') return stopHangman(sock, chatId, opts);
    if (a === 'status') return hangmanStatus(sock, chatId, opts);
    return guessLetter(sock, chatId, a, opts);
}

module.exports = {
    startHangman, guessLetter, hangmanCommand, hangmanHint, stopHangman, hangmanStatus,
    getGame: (chatId) => games.get(chatId) || null,
    formatGame, WORDS, STAGES, MAX_WRONG,
    _clearForTest: () => games.clear()
};
