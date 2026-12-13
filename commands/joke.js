'use strict';
// 😂 Joke — ONLY Bangla jokes, Bangla script (Msk 2026-12-13).
// Old version fetched English dad jokes from icanhazdadjoke.com.

const JOKES = [
    'শিক্ষক: বলো তো, পৃথিবী গোল কেন?\nছাত্র: স্যার, চারকোনা হলে কোণায় ধাক্কা খেয়ে ব্যথা পেতাম!',
    'ডাক্তার: আপনার চোখের সমস্যা আছে।\nরোগী: কী করে বুঝলেন?\nডাক্তার: আপনি দরজা দিয়ে না ঢুকে জানালা দিয়ে ঢুকেছেন!',
    'বাবা: পরীক্ষায় কেমন করলে?\nছেলে: বাবা, প্রশ্নগুলো সব জানা ছিল, শুধু উত্তরগুলোই অজানা ছিল!',
    'এক লোক বাজারে গিয়ে বলল, "এক কেজি আলু দিন।"\nদোকানদার: "ব্যাগ এনেছেন?"\nলোক: "না, আলুগুলোকে হেঁটে বাড়ি যেতে বলুন!"',
    'শিক্ষক: ৫ আর ৫ যোগ করলে কত হয়?\nছাত্র: স্যার, দুই হাতের আঙুল শেষ, পায়ের আঙুল ধরতে হবে!',
    'বন্ধু: তোর মোবাইলের চার্জ এত তাড়াতাড়ি শেষ হয় কেন?\nআমি: কারণ ওটা আমার মতো, সারাদিন খালি খায় আর ঘুমায়!',
    'মা: বাবু, পড়তে বসো।\nবাবু: মা, বইটা আমাকে দেখলেই ঘুম পায়।\nমা: তাহলে বইটাই তোমার ঘুমের ওষুধ!',
    'একটা পিঁপড়া হাতির পিঠে উঠে বলল,\n"দেখেছিস, আমরা দুজনে মিলে ব্রিজটা কেমন কাঁপাচ্ছি!"',
    'শিক্ষক: বলো, সবচেয়ে দ্রুতগামী প্রাণী কোনটি?\nছাত্র: স্যার, পরীক্ষার আগের রাত! চোখের পলকে শেষ হয়ে যায়।',
    'রোগী: ডাক্তার সাহেব, আমি সব ভুলে যাই।\nডাক্তার: কবে থেকে এই সমস্যা?\nরোগী: কোন সমস্যা?',
    'বাবা: টাকা কোথায় খরচ করলে?\nছেলে: বাবা, টাকাটা নিজেই পকেট থেকে পালিয়ে গেছে, আমি শুধু সাক্ষী ছিলাম!',
    'এক লোক আয়নার সামনে দাঁড়িয়ে বলল,\n"তুই এত সুন্দর কেন?"\nআয়না ভেঙে গেল লজ্জায়!',
    'শিক্ষক: হোমওয়ার্ক করোনি কেন?\nছাত্র: স্যার, খাতাটা বাড়িতে ছিল, আমি স্কুলে — দুজনের দেখাই হয়নি!',
    'বন্ধু: তুই এত হাসছিস কেন?\nআমি: মোবাইলে নিজের পুরনো ছবি দেখলাম, তখনকার চুল দেখে হাসি থামছে না!',
    'মা: ফ্রিজ খুলে দাঁড়িয়ে আছো কেন?\nছেলে: মা, খাবারগুলোকে দেখছি, ওরা আমাকে ডাকছে!',
    'একটা মাছ আরেকটা মাছকে বলল,\n"আজ পানিটা বড় ঠান্ডা!"\nঅপরটা বলল, "তাহলে সাঁতার কেটে গরম হয়ে নে!"',
    'শিক্ষক: বলো তো, চাঁদে প্রথম কে গিয়েছিল?\nছাত্র: স্যার, যার টিকিট কাটা ছিল!',
    'বাবা: গাড়ি চালানো শিখলে?\nছেলে: হ্যাঁ বাবা, এখন শুধু থামানো শেখা বাকি!',
    'এক লোক ডাক্তারের কাছে গিয়ে বলল, "আমার পায়ে ব্যথা।"\nডাক্তার: "কোন পায়ে?"\nলোক: "যেটা দিয়ে হাঁটি, সেটায়!"',
    'বন্ধু: তোর ঘড়িটা সবসময় পিছিয়ে থাকে কেন?\nআমি: ওটা আমার মতো, কোথাও সময়মতো পৌঁছাতে পারে না!',
    'শিক্ষক: পরীক্ষায় নকল করা যাবে না।\nছাত্র: স্যার, তাহলে পাশের জনের খাতা দেখার অনুমতি দিন, ওটা তো নকল না, দেখা!',
    'মা: এত রাত জেগে কী করো?\nছেলে: মা, ঘুমটা আসছে না, ওকে খুঁজছি মোবাইলের ভেতরে!',
    'একটা কচ্ছপ খরগোশকে বলল,\n"তুই যতই দ্রুত দৌড়াস, শেষ হাসিটা আমারই!"',
    'বাবা: রেজাল্ট কেমন হলো?\nছেলে: বাবা, স্কুলের সবাই আমার চেয়ে ভালো করেছে, মানে স্কুলটা খুব ভালো!'
];


const BANGLISH_JOKES = [
    'Teacher: Bolo to, prithibi gol keno?\nStudent: Sir, charkona hole konay dhakka kheye betha petam!',
    'Doctor: Apnar chokher somossa ache.\nRogi: Ki kore bujhben?\nDoctor: Apni dorja diye na dhuke janala diye dhukechhen!',
    'Baba: Porikkhay kemon korle?\nChele: Baba, proshnogulo sob jana chilo, shudhu uttorguloi ojana chilo!',
    'Ek lok bajare giye bollo, "Ek kg alu din."\nDokandar: "Bag enechhen?"\nLok: "Na, aluguloke hente bari jete bolun!"',
    'Teacher: 5 aar 5 jog korle koto hoy?\nStudent: Sir, dui haater angul sesh, paayer angul dhorte hobe!',
    'Bondhu: Tor mobile-er charge eto taratari sesh hoy keno?\nAmi: Karon ota amar moto, saradin khali khay aar ghumay!',
    'Maa: Babu, porte boso.\nBabu: Maa, boita amake dekhlei ghum paay.\nMaa: Tahole boitai tomar ghumer oshudh!',
    'Ekta pipra haatir pithe uthe bollo,\n"Dekhechis, amra dujone mile bridge-ta kemon kapachhi!"',
    'Teacher: Bolo, sobcheye drutogami prani konti?\nStudent: Sir, porikkhar ager raat! Chokher poloke sesh hoye jay.',
    'Rogi: Doctor saheb, ami sob bhule jai.\nDoctor: Kobe theke ei somossa?\nRogi: Kon somossa?',
    'Baba: Taka kothay khoroch korle?\nChele: Baba, takata nijei pocket theke paliye geche, ami shudhu sakkhi chilam!',
    'Teacher: Homework koroni keno?\nStudent: Sir, khatata barite chilo, ami school-e, dujoner dekhai hoyni!',
    'Maa: Fridge khule dariye acho keno?\nChele: Maa, khabarguloke dekhchi, ora amake dakche!',
    'Ekta machh arekta machhke bollo,\n"Aaj panita boro thanda!"\nOporta bollo, "Tahole santar kete gorom hoye ne!"',
    'Baba: Gari chalano shikhle?\nChele: Ha baba, ekhon shudhu thamano shekha baki!',
    'Bondhu: Tor ghorita sobsomoy pichiye thake keno?\nAmi: Ota amar moto, kothao somoymoto pouchate pare na!',
    'Maa: Eto raat jege ki koro?\nChele: Maa, ghumta asche na, oke khujchi mobile-er bhetore!',
    'Ekta kochchop khorgoshke bollo,\n"Tui jotoi druto douras, sesh hasita amari!"',
    'Baba: Result kemon holo?\nChele: Baba, school-er sobai amar cheye bhalo koreche, mane school-ta khub bhalo!',
    'Teacher: Porikkhay nokol kora jabe na.\nStudent: Sir, tahole pasher joner khata dekhar onumoti din, ota to nokol na, dekha!'
];

function pickJoke(rand = Math.random, mode = 'bangla') {
    if (mode === 'banglish') return '😂 Banglish Joke\n\n' + BANGLISH_JOKES[Math.floor(rand() * BANGLISH_JOKES.length)];
    return '😂 বাংলা জোকস\n\n' + JOKES[Math.floor(rand() * JOKES.length)];
}

function normalizeJokeMode(arg) {
    const a = String(arg || '').trim().toLowerCase();
    if (!a || a === 'bangla' || a === 'bn') return 'bangla';
    if (a === 'banglish') return 'banglish';
    return null;
}
async function jokeCommand(sock, chatId, message, opts = {}) {
    const mode = normalizeJokeMode(opts.mode ?? (Array.isArray(opts.args) ? opts.args[0] : undefined));
    let text = mode ? pickJoke(opts.rand, mode)
        : '😂 Joke — ভাষা বেছে নাও:\n.joke — বাংলা জোকস\n.joke banglish — Banglish Joke';
    const mentions = opts.targetJid ? [opts.targetJid] : [];
    if (opts.targetJid && opts.targetTag) text = opts.targetTag + '\n' + text;
    try {
        if (typeof opts.sendFn === 'function') await opts.sendFn(sock, chatId, { text, ...(mentions.length ? { mentions } : {}) });
        else {
            const res = await sock.sendMessage(chatId, { text, ...(mentions.length ? { mentions } : {}) }, message ? { quoted: message } : undefined);
            if (!res?.key) throw new Error('WhatsApp confirm পাওয়া যায়নি');
        }
        return true;
    } catch (e) {
        console.error('Error in joke command:', e.message);
        if (typeof opts.sendFn === 'function') throw e;
        await sock.sendMessage(chatId, { text: '❌ জোকস পাঠানো যায়নি। পরে আবার চেষ্টা করো।' }, message ? { quoted: message } : undefined).catch(() => {});
        return false;
    }
}

module.exports = jokeCommand;
module.exports.jokeCommand = jokeCommand;
module.exports.pickJoke = pickJoke;
module.exports.JOKES = JOKES;
module.exports.BANGLISH_JOKES = BANGLISH_JOKES;
module.exports.normalizeJokeMode = normalizeJokeMode;
