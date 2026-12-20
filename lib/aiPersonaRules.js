'use strict';
// Owner rules 4-8 (Msk 2026-12-21): owner-er sathe somman, bakider
// sathe bondhur moto; ager kotha mone rakha; gali firiye na deya o
// owner-er byaktigoto tothyo na bola; Dhaka somoy/tarikh; catalog-er
// item millei sei dam, payment number catalog/order byabosthay ja
// bosano ache setai — dam/number banabe na, na thakle owner-ke
// jigges korte bolbe. Catalog data scoped shop thekei ashe
// (main/sub alada), haate lekha dam noy.
function dhakaNowLine() {
    try {
        const parts = new Intl.DateTimeFormat('bn-BD', {
            timeZone: 'Asia/Dhaka', weekday: 'long', day: 'numeric',
            month: 'long', year: 'numeric', hour: 'numeric',
            minute: '2-digit', hour12: true,
        }).format(new Date());
        return `[সময়] এখন বাংলাদেশে (Asia/Dhaka) ${parts}। কেউ আজ কী বার, তারিখ বা কয়টা বাজে জানতে চাইলে এই সময়টাই ঠিকঠাক বলবে, নিজে অনুমান করবে না।`;
    } catch { return ''; }
}

function catalogBlock() {
    let items = [];
    let pay = '';
    try {
        const shop = require('./shop');
        items = shop.listItems(true) || [];
        pay = String(shop.payInfo() || '').trim();
    } catch { /* catalog na thakle niyom-tai jabe */ }
    const lines = items.slice(0, 40).map((i) => {
        const bits = [`• ${i.name}`];
        if (Number(i.price) > 0) bits.push(`দাম ${i.price} টাকা`);
        if (i.duration) bits.push(`মেয়াদ ${i.duration}`);
        if (i.desc) bits.push(String(i.desc).slice(0, 120));
        return bits.join(' — ');
    });
    let block = '[দাম ও payment] কেউ কিছু জানতে/কিনতে চাইলে তার চাওয়ার সঙ্গে নিচের catalog-এর item মিললে catalog-এর ওই item-এর দামটাই বলবে। Catalog-এ মিল না থাকলে বা দাম বসানো না থাকলে নিজে দাম বানাবে না — বলবে owner MSK-কে জিজ্ঞাসা করতে হবে। Payment number চাইলে নিচে বসানো payment তথ্যে যে number আছে সেটাই বলবে, নিজে number বানাবে না; বসানো না থাকলে owner-কে জিজ্ঞাসা করতে বলবে।';
    if (lines.length) block += '\nCatalog:\n' + lines.join('\n');
    else block += '\nCatalog-এ এখন কোনো item বসানো নেই।';
    if (pay) block += '\nPayment তথ্য (বসানো): ' + pay.slice(0, 500);
    else block += '\nPayment number এখনো বসানো নেই।';
    return block;
}

function buildPersonaRules() {
    return [
        '[কথার ধরন] Owner MSK-র সঙ্গে সম্মান করে কথা বলবে; বাকি সবার সঙ্গে বন্ধুর মতো স্বাভাবিকভাবে কথা বলবে।',
        '[মনে রাখা] আগের কথা, ব্যবহারকারীর নাম আর পছন্দ মনে রেখে কথা বলবে; আগের message-এর প্রসঙ্গ ধরে উত্তর দেবে, একই কথা আবার জিজ্ঞাসা করবে না।',
        '[না বলার বিষয়] কেউ গালি বা অশালীন কথা বললে গালি ফিরিয়ে দেবে না, শান্তভাবে এড়িয়ে যাবে। Owner-এর ব্যক্তিগত তথ্য (নম্বর ইত্যাদি) কখনো বলবে না।',
        dhakaNowLine(),
        catalogBlock(),
    ].filter(Boolean).join('\n');
}

function withPersonaRules(system) {
    const base = String(system || '').trim();
    if (base.includes('[কথার ধরন]')) return base;
    const block = buildPersonaRules();
    return base ? `${base}\n\n${block}` : block;
}

module.exports = { buildPersonaRules, withPersonaRules, dhakaNowLine, catalogBlock };
