'use strict';
// Fun-15 pack (Msk 2026-12-13): WYR, Guess, Slot, Fortune, Pickup,
// Quiz points, Birthday, Leaderboard, VoiceFun, TruthOrDare.
// Reply Bangla/Banglish only. Persistent points/coins/birthdays live in
// data/telegramExtra.json (preserved on pull); game state is per-chat RAM.
const fs = require('fs');
const path = require('path');
const { normalizeFunMode, sendFunText, targetFromMessage } = require('../lib/funLang');
const extra = require('../lib/telegramExtra');

const WYR = {
    bangla: [
        ['সারাজীবন শুধু ভাত খাওয়া', 'সারাজীবন শুধু রুটি খাওয়া'],
        ['উড়তে পারা', 'অদৃশ্য হতে পারা'],
        ['সবসময় সত্যি বলা', 'কখনো মিথ্যা ধরতে না পারা'],
        ['পাহাড়ে ঘোরা', 'সমুদ্রে ঘোরা'],
        ['একদিন রাজা হওয়া', 'একদিন সুপারহিরো হওয়া'],
        ['ফোন ছাড়া এক সপ্তাহ', 'বন্ধু ছাড়া এক সপ্তাহ'],
        ['সব ভাষা বুঝতে পারা', 'সব বাদ্যযন্ত্র বাজাতে পারা'],
        ['অতীতে যাওয়া', 'ভবিষ্যতে যাওয়া'],
        ['সারাজীবন গ্রামে থাকা', 'সারাজীবন শহরে থাকা'],
        ['বৃষ্টিতে ভেজা', 'রোদে ঘোরা']],
    banglish: [
        ['Sarajibon shudhu bhaat khawa', 'Sarajibon shudhu ruti khawa'],
        ['Urte para', 'Odrishyo hote para'],
        ['Sobsomoy shotti bola', 'Kokhono mittha dhorte na para'],
        ['Pahare ghora', 'Shomudre ghora'],
        ['Ekdin raja howa', 'Ekdin superhero howa'],
        ['Phone chara ek soptaho', 'Bondhu chara ek soptaho'],
        ['Sob bhasha bujhte para', 'Sob badyojontro bajate para'],
        ['Otite jawa', 'Bhobisshote jawa'],
        ['Sarajibon grame thaka', 'Sarajibon shohore thaka'],
        ['Brishtite bheja', 'Rode ghora']]
};
const PICKUP = {
    bangla: [
        '💘 তুমি কি মানচিত্র? কারণ তোমার মাঝেই আমি পথ হারিয়ে ফেলেছি।',
        '💘 তুমি কি চা? কারণ তুমি ছাড়া আমার সকাল জমে না।',
        '💘 তোমার হাসি দেখলে মনে হয়, আজকের দিনটা সার্থক।',
        '💘 তুমি কি বই? কারণ তোমাকে পড়তে পড়তে শেষ করতে ইচ্ছে করে না।',
        '💘 তুমি পাশে থাকলে সাধারণ দিনও উৎসব মনে হয়।',
        '💘 তুমি কি তারা? কারণ অন্ধকারেও তুমিই আলো।',
        '💘 তোমার নামটা শুনলেই মুখে হাসি চলে আসে।',
        '💘 তুমি কি বৃষ্টি? কারণ তুমি এলেই মনটা ঠান্ডা হয়ে যায়।'],
    banglish: [
        '💘 Tumi ki manchitro? Karon tomar majhei ami poth hariye felechi.',
        '💘 Tumi ki cha? Karon tumi chara amar shokal jome na.',
        '💘 Tomar hasi dekhle mone hoy, aajker dinta sharthok.',
        '💘 Tumi ki boi? Karon tomake porte porte shesh korte ichhe kore na.',
        '💘 Tumi pashe thakle shadharon dino utshob mone hoy.',
        '💘 Tumi ki tara? Karon ondhokareo tumii alo.',
        '💘 Tomar naamta shunlei mukhe hasi chole ashe.',
        '💘 Tumi ki brishti? Karon tumi elei monta thanda hoye jay.']
};
const FORTUNE = {
    bangla: [
        'আজ তোমার জন্য সুখবর আসতে পারে, মন খোলা রাখো।',
        'আজ বন্ধুর সাহায্যে একটা কাজ সহজ হয়ে যাবে।',
        'আজ ধৈর্য ধরলেই ভালো ফল পাবে।',
        'আজ হাসিমুখে থাকো, দিনটা তোমার পক্ষে যাবে।',
        'আজ নতুন কিছু শেখার সুযোগ আসবে।',
        'আজ টাকা-পয়সায় সাবধানে চলো, লাভের সম্ভাবনা আছে।',
        'আজ পুরনো বন্ধুর সাথে দেখা হতে পারে।',
        'আজ তোমার পরিশ্রমের ফল মিলতে শুরু করবে।',
        'আজ মনটা শান্ত রাখো, সব ঠিক হয়ে যাবে।',
        'আজ ভাগ্য তোমার দিকে হাসছে, সাহস করে এগিয়ে যাও।'],
    banglish: [
        'Aaj tomar jonno shukhobor ashte pare, mon khola rakho.',
        'Aaj bondhur shahajye ekta kaj shohoj hoye jabe.',
        'Aaj dhoirjo dhorlei bhalo fol pabe.',
        'Aaj hasimukhe thako, dinta tomar pokkhe jabe.',
        'Aaj notun kichu shekhar shujog ashbe.',
        'Aaj taka-poyshay shabdhane cholo, labher sombhabona ache.',
        'Aaj purono bondhur sathe dekha hote pare.',
        'Aaj tomar porishromer fol milte shuru korbe.',
        'Aaj monta shanto rakho, sob thik hoye jabe.',
        'Aaj bhaggo tomar dike hasche, shahosh kore egiye jao.']
};
const GUESS_WORDS = [
    { w: 'mango', hint: 'একটা ফল, গ্রীষ্মে পাওয়া যায়', hintBl: 'Ekta fol, grishshe pawa jay' },
    { w: 'dhaka', hint: 'বাংলাদেশের রাজধানী', hintBl: 'Bangladesh-er rajdhani' },
    { w: 'tiger', hint: 'বাংলাদেশের জাতীয় পশু', hintBl: 'Bangladesh-er jatiyo poshu' },
    { w: 'river', hint: 'পানি বয়ে যায় যেখানে', hintBl: 'Pani boye jay jekhane' },
    { w: 'school', hint: 'পড়াশোনার জায়গা', hintBl: 'Porashonar jayga' },
    { w: 'cricket', hint: 'বাংলাদেশের প্রিয় খেলা', hintBl: 'Bangladesh-er priyo khela' },
    { w: 'banana', hint: 'হলুদ রঙের ফল', hintBl: 'Holud ronger fol' },
    { w: 'moon', hint: 'রাতে আকাশে ওঠে', hintBl: 'Raate akashe othe' }];

const wyrGames = new Map();   // chatId -> {pair, mode, votes:{key:1|2}}
const guessGames = new Map(); // chatId -> {type, answer, hint, tries, mode}
const pick = (list, rand = Math.random) => list[Math.floor(rand() * list.length)];
const modeOf = (opts = {}) => opts.mode || normalizeFunMode(opts.args || opts.text || '');
const senderKey = (message, opts = {}) => String(opts.senderJid || message?.key?.participant || message?.key?.remoteJid || 'unknown');
const senderName = (message, opts = {}) => opts.senderName || message?.pushName || '';

async function send(sock, chatId, message, text, opts = {}) {
    const targetJid = targetFromMessage(message, opts);
    return sendFunText(sock, chatId, message, text, { ...opts, targetJid });
}

// --- 5. Would You Rather ---
function wyrText(game) {
    const a = [...game.votes.values()].filter(v => v === 1).length;
    const b = [...game.votes.values()].filter(v => v === 2).length;
    const total = a + b;
    const pa = total ? Math.round(a / total * 100) : 0;
    const pb = total ? 100 - pa : 0;
    return game.mode === 'banglish'
        ? `🤔 Konta beche nibe?\n\n1️⃣ ${game.pair[0]}\n2️⃣ ${game.pair[1]}\n\nVote dao: .wyr 1 ba .wyr 2\n📊 Ekhon porjonto: 1️⃣ ${pa}% (${a}) | 2️⃣ ${pb}% (${b})`
        : `🤔 কোনটা বেছে নেবে?\n\n1️⃣ ${game.pair[0]}\n2️⃣ ${game.pair[1]}\n\nভোট দাও: .wyr 1 বা .wyr 2\n📊 এখন পর্যন্ত: 1️⃣ ${pa}% (${a}) | 2️⃣ ${pb}% (${b})`;
}
async function startWyr(sock, chatId, opts = {}) {
    const mode = modeOf(opts);
    const game = { pair: pick(WYR[mode], opts.rand), mode, votes: new Map() };
    wyrGames.set(chatId, game);
    await send(sock, chatId, opts.message || null, wyrText(game), opts);
    return game;
}
async function voteWyr(sock, chatId, choice, opts = {}) {
    const game = wyrGames.get(chatId);
    if (!game) return startWyr(sock, chatId, opts);
    const c = Number(choice) === 2 ? 2 : 1;
    game.votes.set(senderKey(opts.message, opts), c);
    await send(sock, chatId, opts.message || null, wyrText(game), opts);
    return game;
}
async function wyrCommand(sock, chatId, message, opts = {}) {
    const arg = (opts.args || []).find(a => a === '1' || a === '2');
    if (arg && wyrGames.has(chatId)) return voteWyr(sock, chatId, arg, { ...opts, message });
    return startWyr(sock, chatId, { ...opts, message });
}

// --- 6. Guess Number / Word ---
async function startGuess(sock, chatId, type = 'number', opts = {}) {
    const mode = modeOf(opts);
    const rand = opts.rand || Math.random;
    let game;
    if (type === 'word') {
        const item = pick(GUESS_WORDS, rand);
        game = { type, answer: item.w, hint: mode === 'banglish' ? item.hintBl : item.hint, tries: 0, mode };
    } else {
        game = { type: 'number', answer: 1 + Math.floor(rand() * 100), tries: 0, mode };
    }
    guessGames.set(chatId, game);
    const text = game.type === 'word'
        ? (mode === 'banglish'
            ? `🔤 Shobdo guess koro! (${game.answer.length} letter)\n💡 Hint: ${game.hint}\nUttor dao: .gword <shobdo>`
            : `🔤 শব্দ অনুমান করো! (${game.answer.length} অক্ষর)\n💡 ইঙ্গিত: ${game.hint}\nউত্তর দাও: .gword <শব্দ>`)
        : (mode === 'banglish'
            ? '🔢 1 theke 100-er moddhe ekta number bhebechi!\nGuess koro: .gnum <number>'
            : '🔢 ১ থেকে ১০০-এর মধ্যে একটা সংখ্যা ভেবেছি!\nঅনুমান করো: .gnum <সংখ্যা>');
    await send(sock, chatId, opts.message || null, text, opts);
    return game;
}
async function guessTry(sock, chatId, value, opts = {}) {
    const game = guessGames.get(chatId);
    const mode = game?.mode || modeOf(opts);
    if (!game) {
        await send(sock, chatId, opts.message || null,
            mode === 'banglish' ? '🎮 Ekhon guess game cholche na. .guessgame number ba .guessgame word diye shuru koro.'
                : '🎮 এখন অনুমান গেম চলছে না। .guessgame number বা .guessgame word দিয়ে শুরু করো।', opts);
        return null;
    }
    game.tries++;
    const key = senderKey(opts.message, opts);
    let text, won = false;
    if (game.type === 'number') {
        const n = Number(value);
        if (!Number.isFinite(n)) text = mode === 'banglish' ? '🔢 Number dao: .gnum <number>' : '🔢 সংখ্যা দাও: .gnum <সংখ্যা>';
        else if (n === game.answer) { won = true; }
        else text = mode === 'banglish'
            ? (n < game.answer ? `⬆️ Aro boro number! (${game.tries} try)` : `⬇️ Aro chhoto number! (${game.tries} try)`)
            : (n < game.answer ? `⬆️ আরো বড় সংখ্যা! (${game.tries} বার চেষ্টা)` : `⬇️ আরো ছোট সংখ্যা! (${game.tries} বার চেষ্টা)`);
    } else {
        const w = String(value || '').trim().toLowerCase();
        if (w === game.answer) won = true;
        else text = mode === 'banglish'
            ? `❌ Hoy nai! Hint: ${game.hint} (${game.tries} try)`
            : `❌ হয়নি! ইঙ্গিত: ${game.hint} (${game.tries} বার চেষ্টা)`;
    }
    if (won) {
        guessGames.delete(chatId);
        const pts = Math.max(5, 30 - game.tries * 3);
        const user = extra.addPoints(key, senderName(opts.message, opts), { points: pts, coins: 5 });
        text = mode === 'banglish'
            ? `🎉 Shothik! Uttor chilo: ${game.answer}\n🏆 +${pts} point (mot ${user.points}) | 🪙 +5 coin`
            : `🎉 সঠিক! উত্তর ছিল: ${game.answer}\n🏆 +${pts} পয়েন্ট (মোট ${user.points}) | 🪙 +5 কয়েন`;
    }
    await send(sock, chatId, opts.message || null, text, opts);
    return { won, game };
}

// --- 8. Slot / Spin ---
const SLOT_SYMBOLS = ['🍒', '🍋', '🔔', '⭐', '💎', '7️⃣'];
async function spinSlot(sock, chatId, message, opts = {}) {
    const mode = modeOf(opts);
    const key = senderKey(message, opts);
    const bet = Math.max(1, Math.min(100, Number((opts.args || []).find(a => /^\d+$/.test(a))) || 10));
    let user = extra.getXpUser(key);
    if (!user) user = extra.addPoints(key, senderName(message, opts), {});
    if ((user.coins || 0) < bet) {
        user = extra.addPoints(key, senderName(message, opts), { coins: 50 });
    }
    const rand = opts.rand || Math.random;
    const reels = [0, 1, 2].map(() => SLOT_SYMBOLS[Math.floor(rand() * SLOT_SYMBOLS.length)]);
    let win = 0;
    if (reels[0] === reels[1] && reels[1] === reels[2]) win = bet * (reels[0] === '7️⃣' ? 20 : reels[0] === '💎' ? 15 : 10);
    else if (reels[0] === reels[1] || reels[1] === reels[2] || reels[0] === reels[2]) win = bet * 2;
    user = extra.addPoints(key, senderName(message, opts), { coins: win - bet, points: win ? 5 : 0 });
    const text = mode === 'banglish'
        ? `🎰 Slot Spin (bet ${bet} coin)\n[ ${reels.join(' | ')} ]\n${win ? `🎉 Jitle ${win} coin!` : '😢 Harle, abar try koro!'}\n🪙 Balance: ${user.coins} coin`
        : `🎰 স্লট স্পিন (বাজি ${bet} কয়েন)\n[ ${reels.join(' | ')} ]\n${win ? `🎉 জিতলে ${win} কয়েন!` : '😢 হারলে, আবার চেষ্টা করো!'}\n🪙 ব্যালেন্স: ${user.coins} কয়েন`;
    await send(sock, chatId, message, text, opts);
    return { reels, win, balance: user.coins };
}

// --- 9. Daily Fortune (stable per user per Dhaka day) ---
function fortuneFor(key, dateStr, mode = 'bangla') {
    let h = 0;
    const s = String(key) + '|' + dateStr;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    const list = FORTUNE[mode === 'banglish' ? 'banglish' : 'bangla'];
    return { text: list[h % list.length], luck: 40 + (h % 61) };
}
async function fortuneCommand(sock, chatId, message, opts = {}) {
    const mode = modeOf(opts);
    const f = fortuneFor(senderKey(message, opts), extra.dhakaDate(opts.now || new Date()), mode);
    const text = mode === 'banglish'
        ? `🔮 Aajker bhaggo\n${f.text}\n🍀 Bhaggo meter: ${f.luck}%`
        : `🔮 আজকের ভাগ্য\n${f.text}\n🍀 ভাগ্য মিটার: ${f.luck}%`;
    await send(sock, chatId, message, text, opts);
    return f;
}

// --- 10. Pickup Line ---
async function pickupCommand(sock, chatId, message, opts = {}) {
    const mode = modeOf(opts);
    const line = pick(PICKUP[mode], opts.rand);
    await send(sock, chatId, message, line, opts);
    return line;
}

// --- 1. Truth or Dare combined ---
async function truthDareCommand(sock, chatId, message, opts = {}) {
    const args = (opts.args || []).map(a => String(a).toLowerCase());
    const which = args.includes('truth') ? 'truth' : args.includes('dare') ? 'dare'
        : ((opts.rand || Math.random)() < 0.5 ? 'truth' : 'dare');
    if (which === 'truth') return require('./truth').truthCommand(sock, chatId, message, opts);
    return require('./dare').dareCommand(sock, chatId, message, opts);
}

// --- 13. Voice Note Fun ---
async function voiceFunCommand(sock, chatId, message, opts = {}) {
    const mode = modeOf(opts);
    const text = String(opts.text || (opts.args || []).filter(a => a !== 'banglish').join(' ')).trim()
        || pick(PICKUP[mode], opts.rand).replace(/[💘]/g, '').trim();
    const tts = opts.ttsModule || require('./tts');
    await tts(sock, chatId, text, message, mode === 'banglish' ? 'en' : 'bn');
    return text;
}

// --- 14. Birthday (member add/list/del; auto wish in scheduler) ---
async function birthdayCommand(sock, chatId, message, opts = {}) {
    const mode = modeOf(opts);
    const args = (opts.args || []).map(String);
    const sub = (args[0] || 'list').toLowerCase();
    const targetJid = targetFromMessage(message, opts);
    if (sub === 'add') {
        const date = args.find(a => /^\d{1,2}-\d{1,2}$/.test(a));
        if (!date) {
            await send(sock, chatId, message, mode === 'banglish'
                ? '🎂 Format: .birthday add @mention MM-DD\nJemon: .birthday add @Rahim 05-20'
                : '🎂 নিয়ম: .birthday add @mention MM-DD\nযেমন: .birthday add @Rahim 05-20', opts);
            return null;
        }
        const [mm, dd] = date.split('-').map(n => String(Number(n)).padStart(2, '0'));
        let name = args.filter(a => a !== 'add' && a !== date && !a.startsWith('@')).join(' ').trim();
        if (!name && targetJid) {
            try {
                const { formatUserLabel } = require('../lib/displayName');
                name = (await formatUserLabel(sock, targetJid, { chatId })).label.replace(/^@/, '');
            } catch { name = 'Bondhu'; }
        }
        const item = extra.addBirthday(name || 'Bondhu', `${mm}-${dd}`, { chatId, jid: targetJid || '' });
        await send(sock, chatId, message, mode === 'banglish'
            ? `🎂 Birthday save hoise: ${item.name} (${item.date})\nOi din auto wish jabe! 🎉`
            : `🎂 জন্মদিন সেভ হয়েছে: ${item.name} (${item.date})\nওই দিন অটো শুভেচ্ছা যাবে! 🎉`,
            { ...opts, targetJid });
        return item;
    }
    if (sub === 'del' || sub === 'delete' || sub === 'remove') {
        const n = Number(args[1]);
        const list = extra.listBirthdays();
        const item = list[n - 1];
        if (item) extra.removeBirthday(item.id);
        await send(sock, chatId, message, item
            ? (mode === 'banglish' ? `🗑️ Birthday delete hoise: ${item.name}` : `🗑️ জন্মদিন মুছে ফেলা হয়েছে: ${item.name}`)
            : (mode === 'banglish' ? '🎂 Delete korar moto birthday nai. .birthday list dekho.' : '🎂 মোছার মতো জন্মদিন নেই। .birthday list দেখো।'), opts);
        return item || null;
    }
    const list = extra.listBirthdays();
    const text = !list.length
        ? (mode === 'banglish' ? '🎂 Ekhono karo birthday save nai.\nAdd koro: .birthday add @mention MM-DD'
            : '🎂 এখনো কারো জন্মদিন সেভ নেই।\nযোগ করো: .birthday add @mention MM-DD')
        : (mode === 'banglish' ? '🎂 Birthday List:\n' : '🎂 জন্মদিনের তালিকা:\n') +
          list.map((b, i) => `${i + 1}. ${b.name} — ${b.date}`).join('\n');
    await send(sock, chatId, message, text, opts);
    return list;
}

// --- 15. Group Leaderboard (active messages + game points/coins) ---
async function leaderboardCommand(sock, chatId, message, opts = {}) {
    const mode = modeOf(opts);
    let counts = {};
    try { counts = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'messageCount.json'), 'utf8'))[chatId] || {}; } catch {}
    const xp = Object.fromEntries(extra.listXp().map(u => [u.key, u]));
    const keys = [...new Set([...Object.keys(counts), ...Object.keys(xp)])];
    const rows = keys.map(k => ({
        key: k, msgs: counts[k] || 0,
        points: xp[k]?.points || 0, coins: xp[k]?.coins || 0, name: xp[k]?.name || ''
    })).sort((a, b) => (b.msgs + b.points) - (a.msgs + a.points)).slice(0, 10);
    if (!rows.length) {
        await send(sock, chatId, message, mode === 'banglish'
            ? '🏆 Ekhono leaderboard-e keu nai. Game khelo, point jomao!'
            : '🏆 এখনো লিডারবোর্ডে কেউ নেই। গেম খেলো, পয়েন্ট জমাও!', opts);
        return rows;
    }
    let metadata = null;
    try { metadata = await sock.groupMetadata(chatId); } catch {}
    const { formatUserLabel } = require('../lib/displayName');
    const labels = await Promise.all(rows.map(async r => {
        if (r.name && !String(r.key).includes('@')) return { label: r.name, mentions: [] };
        try { return await formatUserLabel(sock, r.key, { chatId, metadata }); }
        catch { return { label: r.name || 'Bondhu', mentions: [] }; }
    }));
    const head = mode === 'banglish' ? '🏆 Group Leaderboard (active + game point)' : '🏆 গ্রুপ লিডারবোর্ড (সক্রিয়তা + গেম পয়েন্ট)';
    const lines = rows.map((r, i) => mode === 'banglish'
        ? `${i + 1}. ${labels[i].label} — 💬 ${r.msgs} | 🏆 ${r.points} point | 🪙 ${r.coins}`
        : `${i + 1}. ${labels[i].label} — 💬 ${r.msgs} | 🏆 ${r.points} পয়েন্ট | 🪙 ${r.coins}`);
    const content = { text: head + '\n\n' + lines.join('\n'),
        mentions: [...new Set(labels.flatMap(l => l.mentions || []))] };
    if (typeof opts.sendFn === 'function') await opts.sendFn(sock, chatId, content);
    else {
        const res = await sock.sendMessage(chatId, content, message ? { quoted: message } : undefined);
        if (!res?.key) throw new Error('WhatsApp confirm pawa jayni');
    }
    return rows;
}

module.exports = {
    WYR, PICKUP, FORTUNE, GUESS_WORDS,
    startWyr, voteWyr, wyrCommand, wyrText,
    startGuess, guessTry, spinSlot, fortuneFor, fortuneCommand,
    pickupCommand, truthDareCommand, voiceFunCommand,
    birthdayCommand, leaderboardCommand,
    _clearForTest: () => { wyrGames.clear(); guessGames.clear(); },
    _games: { wyrGames, guessGames }
};
