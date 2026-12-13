'use strict';
// Fun commands language: default Bangla script, 'banglish' = Roman.
// NO English replies, NO Devanagari (shayari Hinglish is the only exception).
function normalizeFunMode(input) {
    const t = Array.isArray(input) ? input.join(' ') : String(input || '');
    return /\bbanglish\b/i.test(t) ? 'banglish' : 'bangla';
}
function stripModeWord(text) {
    return String(text || '').replace(/\bbanglish\b/gi, '').replace(/\s+/g, ' ').trim();
}
const COLLECTIONS = {
    quote: {
        bangla: [
            '💬 "হাল ছেড়ো না, ধীরে হলেও এগিয়ে যাও — পৌঁছানোই আসল কথা।"',
            '💬 "নিজের উপর বিশ্বাস রাখো, অসম্ভবও সম্ভব হয়।"',
            '💬 "সময় সবচেয়ে বড় শিক্ষক, ধৈর্যই সবচেয়ে বড় শক্তি।"',
            '💬 "ভালো কাজের ফল সবসময় ভালোই হয়।"',
            '💬 "হাসিমুখে থাকো, দুঃখ নিজেই পালিয়ে যাবে।"',
            '💬 "যে চেষ্টা করে, সে কখনো পুরোপুরি হারে না।"',
            '💬 "স্বপ্ন দেখো বড়, পরিশ্রম করো তার চেয়েও বড়।"',
            '💬 "বন্ধুত্ব হলো জীবনের সবচেয়ে সুন্দর উপহার।"',
            '💬 "আজকের কষ্টই আগামী দিনের শক্তি।"',
            '💬 "মন ভালো থাকলে সবকিছুই সুন্দর লাগে।"'],
        banglish: [
            '💬 "Haal chhero na, dhire holeo egiye jao — pouchanoi asol kotha."',
            '💬 "Nijer upor bishshash rakho, osombhob-o sombhob hoy."',
            '💬 "Somoy sobcheye boro shikkhok, dhoirjoi sobcheye boro shokti."',
            '💬 "Bhalo kajer fol sobsomoy bhaloi hoy."',
            '💬 "Hasimukhe thako, dukkho nijei paliye jabe."',
            '💬 "Je cheshta kore, se kokhono puropuri hare na."',
            '💬 "Shopno dekho boro, porishrom koro tar cheyeo boro."',
            '💬 "Bondhutto holo jiboner sobcheye sundor upohar."',
            '💬 "Aajker koshtoi agami diner shokti."',
            '💬 "Mon bhalo thakle sobkichui sundor lage."']
    },
    truth: {
        bangla: [
            '🤔 সত্যি বলো: তোমার সবচেয়ে বড় ভয় কী?',
            '🤔 সত্যি বলো: শেষবার কবে মিথ্যা বলেছিলে?',
            '🤔 সত্যি বলো: তোমার সবচেয়ে লজ্জার মুহূর্ত কোনটা?',
            '🤔 সত্যি বলো: কাকে সবচেয়ে বেশি মিস করো?',
            '🤔 সত্যি বলো: তোমার গোপন প্রতিভা কী?',
            '🤔 সত্যি বলো: টাকা পেলে প্রথমে কী কিনবে?',
            '🤔 সত্যি বলো: তোমার সবচেয়ে বড় স্বপ্ন কী?',
            '🤔 সত্যি বলো: কার সাথে একদিনের জন্য জায়গা বদলাতে চাও?'],
        banglish: [
            '🤔 Shotti bolo: tomar sobcheye boro bhoy ki?',
            '🤔 Shotti bolo: sheshbar kobe mittha bolechile?',
            '🤔 Shotti bolo: tomar sobcheye lojjar muhurto konta?',
            '🤔 Shotti bolo: kake sobcheye beshi miss koro?',
            '🤔 Shotti bolo: tomar gopon protibha ki?',
            '🤔 Shotti bolo: taka pele prothome ki kinbe?',
            '🤔 Shotti bolo: tomar sobcheye boro shopno ki?',
            '🤔 Shotti bolo: kar sathe ekdiner jonno jayga bodlate chao?']
    },
    dare: {
        bangla: [
            '😈 ডেয়ার: এখনই একটা মজার মুখভঙ্গি করে ছবি পাঠাও!',
            '😈 ডেয়ার: পরের পাঁচটা মেসেজ শুধু ইমোজি দিয়ে লেখো!',
            '😈 ডেয়ার: নিজের প্রিয় গানের দুই লাইন গেয়ে ভয়েস পাঠাও!',
            '😈 ডেয়ার: গ্রুপের সবাইকে একটা করে প্রশংসা করো!',
            '😈 ডেয়ার: উল্টো করে নিজের নাম লিখে পাঠাও!',
            '😈 ডেয়ার: এক মিনিট ধরে শুধু "হা হা" লিখে যাও!',
            '😈 ডেয়ার: তোমার সবচেয়ে পুরনো ছবিটা গ্রুপে দাও!',
            '😈 ডেয়ার: পরের মেসেজটা চোখ বন্ধ করে লেখো!'],
        banglish: [
            '😈 Dare: ekhoni ekta mojar mukhbhongi kore chobi pathao!',
            '😈 Dare: porer panchta message shudhu emoji diye lekho!',
            '😈 Dare: nijer priyo gaaner dui line geye voice pathao!',
            '😈 Dare: group-er sobaike ekta kore proshongsha koro!',
            '😈 Dare: ulto kore nijer naam likhe pathao!',
            '😈 Dare: ek minute dhore shudhu "ha ha" likhe jao!',
            '😈 Dare: tomar sobcheye purono chobita group-e dao!',
            '😈 Dare: porer message-ta chokh bondho kore lekho!']
    },
    goodnight: {
        bangla: [
            '🌙 শুভরাত্রি! মিষ্টি স্বপ্ন দেখো, কাল আবার কথা হবে। 💤',
            '🌙 চাঁদের আলোয় ঘুমিয়ে পড়ো, মনটা থাকুক শান্ত। শুভরাত্রি!',
            '🌙 আজকের সব ক্লান্তি দূর হোক, ঘুম হোক গভীর। শুভরাত্রি! 💗',
            '🌙 তারারা তোমার জন্য জ্বলছে, এবার চোখ বন্ধ করো। শুভরাত্রি!',
            '🌙 স্বপ্নে দেখা হবে! শুভরাত্রি, ভালো থেকো। 🌸'],
        banglish: [
            '🌙 Shubho raatri! Mishti shopno dekho, kaal abar kotha hobe. 💤',
            '🌙 Chander aloy ghumiye poro, monta thakuk shanto. Shubho raatri!',
            '🌙 Aajker sob klanti dur hok, ghum hok gobhir. Shubho raatri! 💗',
            '🌙 Tarara tomar jonno jolche, ebar chokh bondho koro. Shubho raatri!',
            '🌙 Shopne dekha hobe! Shubho raatri, bhalo theko. 🌸']
    },
    flirt: {
        bangla: [
            '💘 তুমি কি চাঁদ? কারণ তোমাকে দেখলেই মনটা আলোকিত হয়ে যায়।',
            '💘 তোমার হাসি দেখলে মনে হয়, বসন্ত এসে গেছে।',
            '💘 তুমি পাশে থাকলে সময়টা যেন থেমে যায়।',
            '💘 তোমার চোখে তাকালে সব কথা ভুলে যাই।',
            '💘 তুমি আমার প্রিয় গানের মতো, বারবার শুনতে ইচ্ছে করে।'],
        banglish: [
            '💘 Tumi ki chand? Karon tomake dekhlei monta alokito hoye jay.',
            '💘 Tomar hasi dekhle mone hoy, boshonto eshe geche.',
            '💘 Tumi pashe thakle somoyta jeno theme jay.',
            '💘 Tomar chokhe takale sob kotha bhule jai.',
            '💘 Tumi amar priyo gaaner moto, barbar shunte ichhe kore.']
    },
    eightball: {
        bangla: ['🎱 হ্যাঁ, অবশ্যই!','🎱 না, একদমই না!','🎱 পরে আবার জিজ্ঞেস করো।','🎱 নিশ্চিতভাবেই হ্যাঁ।',
            '🎱 সম্ভাবনা খুবই কম।','🎱 কোনো সন্দেহ নেই, হ্যাঁ!','🎱 আমার উত্তর: না।','🎱 লক্ষণ বলছে, হ্যাঁ হবে!'],
        banglish: ['🎱 Ha, obosshoi!','🎱 Na, ekdomi na!','🎱 Pore abar jiggesh koro.','🎱 Nishchitbhabei ha.',
            '🎱 Sombhabona khubi kom.','🎱 Kono sondeho nei, ha!','🎱 Amar uttor: na.','🎱 Lokkhon bolche, ha hobe!']
    },
    insult: {
        bangla: [
            'তোমার বুদ্ধি দেখে মনে হয়, ওটা ছুটিতে গেছে!',
            'তুমি এত ধীরে ভাবো যে, কচ্ছপও তোমাকে ওভারটেক করে!',
            'তোমার মাথায় বুদ্ধি কম, কিন্তু আত্মবিশ্বাস আকাশছোঁয়া!',
            'তুমি কথা বললে মনে হয়, রেডিওতে ভুল স্টেশন ধরেছে!',
            'তোমার পরিকল্পনা শুনলে মনে হয়, মানচিত্র ছাড়াই মরুভূমিতে নামছো!',
            'তুমি এত ভুলে যাও যে, নিজের নামটাও মাঝে মাঝে মনে করিয়ে দিতে হয়!',
            'তোমার হাসি শুনলে পাশের বাড়ির কুকুরও চুপ হয়ে যায়!',
            'তুমি কাজ শুরু করলেই মনে হয়, আজ আবার কিছু একটা ভাঙবে!'],
        banglish: [
            'Tomar buddhi dekhe mone hoy, ota chhutite geche!',
            'Tumi eto dhire bhabo je, kochchopo tomake overtake kore!',
            'Tomar mathay buddhi kom, kintu attobishshash akashchhoya!',
            'Tumi kotha bolle mone hoy, radio-te bhul station dhoreche!',
            'Tomar porikolpona shunle mone hoy, manchitro charai morubhumite namcho!',
            'Tumi eto bhule jao je, nijer naamtao majhe majhe mone koriye dite hoy!',
            'Tomar hasi shunle pasher barir kukuro chup hoye jay!',
            'Tumi kaj shuru korlei mone hoy, aaj abar kichu ekta bhangbe!']
    },
    character: {
        bangla: ['বুদ্ধিমান','সৃজনশীল','দৃঢ়প্রতিজ্ঞ','যত্নশীল','আত্মবিশ্বাসী','বন্ধুসুলভ','উদার','সৎ','মজার মানুষ','দয়ালু','বিশ্বস্ত','আশাবাদী','ধৈর্যশীল','দায়িত্বশীল','জ্ঞানী'],
        banglish: ['Buddhiman','Srijonshil','Driroprotiggo','Jotnoshil','Attobishshashi','Bondhusulobh','Udar','Shot','Mojar manush','Doyalu','Bishshosto','Ashabadi','Dhoirjoshil','Dayittoshil','Gyani']
    },
    trivia: {
        bangla: [
            { q: 'বাংলাদেশের রাজধানী কোনটি?', options: ['ঢাকা','চট্টগ্রাম','খুলনা','রাজশাহী'], a: 'ঢাকা' },
            { q: 'সূর্য কোন দিকে ওঠে?', options: ['পূর্ব','পশ্চিম','উত্তর','দক্ষিণ'], a: 'পূর্ব' },
            { q: 'পানির রাসায়নিক সংকেত কোনটি?', options: ['H2O','CO2','O2','NaCl'], a: 'H2O' },
            { q: 'বাংলাদেশের জাতীয় ফুল কোনটি?', options: ['শাপলা','গোলাপ','জবা','সূর্যমুখী'], a: 'শাপলা' },
            { q: 'এক সপ্তাহে কয়দিন থাকে?', options: ['৭','৫','৬','৮'], a: '৭' },
            { q: 'পৃথিবীর সবচেয়ে বড় মহাসাগর কোনটি?', options: ['প্রশান্ত','আটলান্টিক','ভারত','আর্কটিক'], a: 'প্রশান্ত' },
            { q: 'মানুষের শরীরে কয়টি হৃদপিণ্ড আছে?', options: ['১','২','৩','৪'], a: '১' },
            { q: 'বাংলা বর্ণমালায় স্বরবর্ণ কয়টি?', options: ['১১','১০','১২','৯'], a: '১১' }],
        banglish: [
            { q: 'Bangladesh-er rajdhani konti?', options: ['Dhaka','Chattogram','Khulna','Rajshahi'], a: 'Dhaka' },
            { q: 'Surjo kon dike othe?', options: ['Purbo','Poshchim','Uttor','Dokkhin'], a: 'Purbo' },
            { q: 'Panir rashayonik songket konti?', options: ['H2O','CO2','O2','NaCl'], a: 'H2O' },
            { q: 'Bangladesh-er jatiyo phool konti?', options: ['Shapla','Golap','Joba','Surjomukhi'], a: 'Shapla' },
            { q: 'Ek soptahe koydin thake?', options: ['7','5','6','8'], a: '7' },
            { q: 'Prithibir sobcheye boro mohasagor konti?', options: ['Proshanto','Atlantic','Bharot','Arctic'], a: 'Proshanto' },
            { q: 'Manusher shorire koyti hridpindo ache?', options: ['1','2','3','4'], a: '1' },
            { q: 'Bangla bornomalay shoroborno koyti?', options: ['11','10','12','9'], a: '11' }]
    }
};
function pickFun(kind, mode = 'bangla', rand = Math.random) {
    const list = COLLECTIONS[kind]?.[mode === 'banglish' ? 'banglish' : 'bangla'] || [];
    return list[Math.floor(rand() * list.length)];
}
// Generic sender for simple text fun commands, with optional @tag target.
async function sendFunText(sock, chatId, message, text, opts = {}) {
    const mentions = opts.targetJid ? [opts.targetJid] : [];
    if (opts.targetJid && opts.targetTag) text = opts.targetTag + '\n' + text;
    const content = { text, ...(mentions.length ? { mentions } : {}) };
    if (typeof opts.sendFn === 'function') { await opts.sendFn(sock, chatId, content); return true; }
    const res = await sock.sendMessage(chatId, content, message ? { quoted: message } : undefined);
    if (!res?.key) throw new Error('WhatsApp confirm pawa jayni');
    return true;
}
function targetFromMessage(message, opts = {}) {
    if (opts.targetJid) return opts.targetJid;
    const ctx = message?.message?.extendedTextMessage?.contextInfo;
    return ctx?.mentionedJid?.[0] || ctx?.participant || null;
}
module.exports = { normalizeFunMode, stripModeWord, COLLECTIONS, pickFun, sendFunText, targetFromMessage };
