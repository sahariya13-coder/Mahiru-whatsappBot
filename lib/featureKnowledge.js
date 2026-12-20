'use strict';
// Owner rule (Msk 2026-12-21): AI bot-er sob feature nije nije
// janbe — haate lekha talika noy, menu/help-er asol data
// (commands/help.js MENU_CATEGORIES) theke toiri. Notun command
// menu-te jog hole talika nijei halnagad hobe.
let cached = null;

function commandNames(entry) {
    return String(entry?.cmd || '')
        .split('/')
        .map((part) => part.trim().split(/[\s<(]/)[0].replace(/[^a-z0-9_-]/gi, ''))
        .filter((name) => /^[a-z][a-z0-9_-]*$/i.test(name));
}

function buildFeatureKnowledge() {
    if (cached) return cached;
    let categories = {};
    try {
        categories = require('../commands/help').MENU_CATEGORIES || {};
    } catch {
        categories = {};
    }
    const lines = [];
    for (const cat of Object.values(categories)) {
        if (cat?.id === 'owner') { lines.push('• Owner-এর জন্য আলাদা control command আছে, সেগুলো শুধু owner-ই ব্যবহার করতে পারে'); continue; }
        if (!Array.isArray(cat?.commands) || !cat.commands.length) continue;
        const items = [];
        const seen = new Set();
        for (const entry of cat.commands) {
            const names = [...new Set(commandNames(entry))].slice(0, 3).filter((n) => !seen.has(n));
            if (!names.length) continue;
            names.forEach((n) => seen.add(n));
            items.push(names.join('/'));
        }
        if (items.length) lines.push(`• ${cat.subtitle || cat.title}: ${items.join('; ')}`);
    }
    cached = lines.length
        ? '[আমার কাজের তালিকা] কেউ জানতে চাইলে মানুষের মতো করে বলবে তুমি কী কী করতে পারো — নিচের তালিকাই তোমার আসল কাজ, এর বাইরে কিছু পারার দাবি করবে না। তালিকায় নেই এমন কিছু চাইলে স্বাভাবিকভাবে বলবে ওটা তুমি পারো না, কাছাকাছি কাজ থাকলে সেই command-টা জানিয়ে দেবে (command-এর আগে . বসিয়ে, যেমন .menu)। পুরো তালিকা একবারে ঢেলে দেবে না, যেটুকু জানতে চেয়েছে সেটুকুই বলবে।\n' + lines.join('\n')
        : '';
    return cached;
}

function withFeatureKnowledge(system) {
    const base = String(system || '').trim();
    if (base.includes('[আমার কাজের তালিকা]')) return base;
    const block = buildFeatureKnowledge();
    if (!block) return base;
    return base ? `${base}\n\n${block}` : block;
}

module.exports = { buildFeatureKnowledge, withFeatureKnowledge };
