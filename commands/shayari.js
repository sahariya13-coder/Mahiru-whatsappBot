'use strict';
// 🌹 Shayari — language options (Msk 2026-12-13: Devanagari pora jay na).
// .shayari / .shayari bangla  -> Bangla shayari, Bangla script (default)
// .shayari hindi / hinglish   -> Hindi shayari in HINGLISH (Roman letters)
// NO Devanagari script anywhere (Msk correction 2026-12-13).
// Local collection: old API returned Devanagari-only and was unreliable.

const BANGLA = [
    'তোমার হাসিতে ভোরের আলো,\nমনটা আমার হয়ে যায় ভালো।\nদূরে থাকলেও মনে পড়ে,\nভালোবাসা থাকে হৃদয় জুড়ে।',
    'চাঁদের আলোয় তোমার মুখ,\nদেখলেই মিলে সব সুখ।\nরাত যতই গভীর হোক,\nতোমার কথাই মনে রোক।',
    'বৃষ্টি নামে টিনের চালে,\nতোমার কথা মনে পড়ে কালে কালে।\nভেজা হাওয়ায় গন্ধ তোমার,\nভালোবাসা শুধু আমার।',
    'নদীর ধারে বসে একা,\nতোমার সাথে হলো দেখা।\nঢেউয়ের মতো মনটা দোলে,\nভালোবাসা কথা বলে।',
    'ফুল ফুটেছে বাগান জুড়ে,\nতোমার নামটা হৃদয় পুড়ে।\nগন্ধে ভরে চারিপাশ,\nতুমিই আমার সব আশ্বাস।',
    'তারারা জ্বলে আকাশ পানে,\nতোমার ছবি চোখের কোণে।\nঘুম আসে না রাত জেগে,\nমনটা শুধু তোমায় ডাকে।',
    'হাওয়া বয়ে যায় ধীরে ধীরে,\nতোমার কথা ফিরে ফিরে।\nদূরত্ব যতই বাড়ুক আজ,\nভালোবাসায় নেই কোনো লাজ।',
    'সকাল বেলা শিশির ভেজা,\nতোমার হাসি সবচেয়ে তাজা।\nদিনটা শুরু তোমায় ভেবে,\nমনটা থাকে তোমার কাছে।',
    'মেঘ জমেছে আকাশ কোণে,\nতোমার কথা পড়ছে মনে।\nবৃষ্টি হয়ে ঝরুক প্রেম,\nভিজিয়ে দিক মনের ফ্রেম।',
    'পথ চলেছি একা একা,\nতোমার সাথে চাই যে দেখা।\nহাতটা ধরো শক্ত করে,\nজীবন কাটুক তোমার তরে।',
    'আলো ছড়ায় প্রদীপ শিখা,\nতোমার চোখে প্রেমের লেখা।\nপড়তে পড়তে হারিয়ে যাই,\nতোমার মাঝেই নিজেকে পাই।',
    'সন্ধ্যা নামে পাখির ডাকে,\nমনটা আমার তোমায় ডাকে।\nফিরে এসো তাড়াতাড়ি,\nভালোবাসা দেবো ভারী।'
];

// Hindi shayari in HINGLISH (Roman letters) — NO Devanagari anywhere (Msk 2026-12-13).
const HINDI = [
    'Tere ishq mein hum deewane ho gaye,\nTeri ek jhalak se parwane ho gaye.\nDil ne kaha bas tu hi tu hai,\nHum tere naam ke afsane ho gaye.',
    'Mohabbat mein nahi hai farq jeene aur marne ka,\nUsi ko dekh kar jeete hain jis kafir pe dam nikle.',
    'Tum mere paas hote ho goya,\nJab koi dusra nahi hota.',
    'Dil-e-nadan tujhe hua kya hai,\nAakhir is dard ki dawa kya hai.',
    'Hazaron khwahishen aisi ki har khwahish pe dam nikle,\nBahut nikle mere armaan lekin phir bhi kam nikle.',
    'Ishq ne Ghalib nikamma kar diya,\nWarna hum bhi aadmi the kaam ke.',
    'Teri aankhon ke siwa duniya mein rakha kya hai,\nYe uthe subah chale, ye jhuke shaam dhale.',
    'Mujhse pehli si mohabbat mere mehboob na maang,\nMaine samjha tha ki tu hai to darakhshan hai hayaat.',
    'Aur bhi dukh hain zamane mein mohabbat ke siwa,\nRahaten aur bhi hain vasl ki rahat ke siwa.',
    'Dil dhoondhta hai phir wahi fursat ke raat din,\nBaithe rahen tasavvur-e-jaanan kiye hue.',
    'Koi ummeed bar nahi aati,\nKoi surat nazar nahi aati.\nMaut ka ek din muayyan hai,\nNeend kyun raat bhar nahi aati.',
    'Ranjish hi sahi dil hi dukhane ke liye aa,\nAa phir se mujhe chhod ke jaane ke liye aa.',
    'Dil ki baat labon par aakar ruk gayi,\nTeri yaad aayi aur aankh bhar gayi.'
];




const BANGLISH = [
    'Tomar hasite bhorer alo,\nMonta amar hoye jay bhalo.\nDure thakleo mone pore,\nBhalobasa thake hridoy jure.',
    'Chander aloy tomar mukh,\nDekhlei mile sob sukh.\nRaat jotoi gobhir hok,\nTomar kothai mone rok.',
    'Brishti name tiner chale,\nTomar kotha mone pore kale kale.\nBheja haoyay gondho tomar,\nBhalobasa shudhu amar.',
    'Nodir dhare bose eka,\nTomar sathe holo dekha.\nDheuer moto monta dole,\nBhalobasa kotha bole.',
    'Phool phuteche bagan jure,\nTomar naamta hridoy pure.\nGondhe bhore charipash,\nTumii amar sob ashshash.',
    'Tarara jole akash pane,\nTomar chobi chokher kone.\nGhum ashe na raat jege,\nMonta shudhu tomay dake.',
    'Haoya boye jay dhire dhire,\nTomar kotha phire phire.\nDurotto jotoi baruk aaj,\nBhalobasay nei kono laaj.',
    'Sokal bela shishir bheja,\nTomar hasi sobcheye taja.\nDinta shuru tomay bhebe,\nMonta thake tomar kache.',
    'Megh jomeche akash kone,\nTomar kotha porche mone.\nBrishti hoye jhoruk prem,\nBhijiye dik moner frame.',
    'Poth cholechi eka eka,\nTomar sathe chai je dekha.\nHaatta dhoro shokto kore,\nJibon katuk tomar tore.'
];

const MODES = ['bangla', 'banglish', 'hinglish'];
function normalizeMode(arg) {
    const a = String(arg || '').trim().toLowerCase();
    if (!a || a === 'bangla' || a === 'bn' || a === 'bengali') return 'bangla';
    if (a === 'hindi' || a === 'hi' || a === 'hinglish') return 'hinglish';
    if (a === 'banglish') return 'banglish';
    return null;
}
const USAGE = [
    '🌹 Shayari — ভাষা বেছে নাও:',
    '.shayari — বাংলা শায়রি (বাংলা হরফে)',
    '.shayari bangla — বাংলা শায়রি',
    '.shayari banglish — Bangla shayari Roman হরফে',
    '.shayari hindi / .shayari hinglish — Hindi shayari Hinglish (Roman) হরফে'
].join('\n');

function pickShayari(mode, rand = Math.random) {
    if (mode === 'bangla') return '🌹 বাংলা শায়রি\n\n' + BANGLA[Math.floor(rand() * BANGLA.length)];
    if (mode === 'banglish') return '💬 Banglish Shayari\n\n' + BANGLISH[Math.floor(rand() * BANGLISH.length)];
    return '🎭 Hinglish Shayari\n\n' + HINDI[Math.floor(rand() * HINDI.length)];
}

async function shayariCommand(sock, chatId, message, args = [], opts = {}) {
    const mode = normalizeMode(args[0]);
    let text = mode ? pickShayari(mode, opts.rand) : USAGE;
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
        console.error('Error in shayari command:', e.message);
        if (typeof opts.sendFn === 'function') throw e;
        await sock.sendMessage(chatId, { text: '❌ শায়রি পাঠানো যায়নি। পরে আবার চেষ্টা করো।' }, message ? { quoted: message } : undefined).catch(() => {});
        return false;
    }
}

module.exports = { shayariCommand, pickShayari, normalizeMode, BANGLA, HINDI, BANGLISH, MODES, USAGE };
