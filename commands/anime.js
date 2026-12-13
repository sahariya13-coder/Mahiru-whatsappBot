'use strict';
/**
 * .animu <ধরন> — anime reaction GIF / quote.
 * Types (40): nom, poke, cry, kiss, pat, hug, wink, face-palm, baka, bite, blush, bored, cuddle, dance, feed, happy, highfive, laugh, lurk, nod, nope, pout, run, shoot, shrug, slap, sleep, smile, smug, stare, think, thumbsup, tickle, wave, yawn, yeet, handshake, kick, punch, quote
 *
 * GIFs come from nekos.best (free, no key) with otakugifs.xyz as
 * fallback. The old some-random-api.com endpoint is Cloudflare-blocked
 * (403) for every type, so it is no longer used. Quotes come from
 * api.animechan.io, then dummyjson.com, then a local fallback list,
 * so .animu quote still works when the APIs are down.
 * (Merged 2026-12-13: 7bb15b4 caption/tag/ack version + d77a0fb
 * fallback sources; d77a0fb alone had overwritten the caption/tag,
 * exact-usage and Telegram ack-confirm behavior.)
 */

const SUPPORTED = [
    'nom', 'poke', 'cry', 'kiss', 'pat', 'hug', 'wink', 'face-palm', 'baka', 'bite', 'blush', 'bored', 'cuddle', 'dance',
    'feed', 'happy', 'highfive', 'laugh', 'lurk', 'nod', 'nope', 'pout', 'run', 'shoot',
    'shrug', 'slap', 'sleep', 'smile', 'smug', 'stare', 'think', 'thumbsup', 'tickle', 'wave',
    'yawn', 'yeet', 'handshake', 'kick', 'punch', 'quote'
];
const USAGE = '🎌 ব্যবহার: .animu <ধরন> (মোট 40টা)\nধরনসমূহ:\nnom, poke, cry, kiss, pat, hug, wink, face-palm\nbaka, bite, blush, bored, cuddle, dance, feed, happy\nhighfive, laugh, lurk, nod, nope, pout, run, shoot\nshrug, slap, sleep, smile, smug, stare, think, thumbsup\ntickle, wave, yawn, yeet, handshake, kick, punch, quote';

// nekos.best category names (face-palm is "facepalm" there).
const NEKOS_CATEGORY = {
    nom: 'nom', poke: 'poke', cry: 'cry', kiss: 'kiss', pat: 'pat', hug: 'hug',
    wink: 'wink', 'face-palm': 'facepalm', baka: 'baka', bite: 'bite', blush: 'blush', bored: 'bored',
    cuddle: 'cuddle', dance: 'dance', feed: 'feed', happy: 'happy', highfive: 'highfive', laugh: 'laugh',
    lurk: 'lurk', nod: 'nod', nope: 'nope', pout: 'pout', run: 'run', shoot: 'shoot',
    shrug: 'shrug', slap: 'slap', sleep: 'sleep', smile: 'smile', smug: 'smug', stare: 'stare',
    think: 'think', thumbsup: 'thumbsup', tickle: 'tickle', wave: 'wave', yawn: 'yawn', yeet: 'yeet',
    handshake: 'handshake', kick: 'kick', punch: 'punch'
};

// Bangla caption per type: [with target, without target].
// {sender} / {target} are replaced with @tag mentions (never raw number/LID text
// beyond the mention token WhatsApp renders as the member's name).
const CAPTIONS = {
    nom: ['🍽️ {sender} {target}-কে nom nom করলো!', '🍽️ {sender} nom nom করতেছে!'],
    poke: ['👉 {sender} {target}-কে poke করলো!', '👉 {sender} poke করলো!'],
    cry: ['😭 {sender} {target}-এর জন্য কাঁদতেছে...', '😭 {sender} কাঁদতেছে...'],
    kiss: ['💋 {sender} {target}-কে kiss করলো! 💗', '💋 {sender} kiss পাঠালো! 💗'],
    pat: ['🫳 {sender} {target}-কে মাথায় হাত বুলাইয়া দিলো 🥰', '🫳 {sender} pat pat করলো 🥰'],
    hug: ['🤗 {sender} {target}-কে জড়াইয়া ধরলো! 💗', '🤗 {sender} hug পাঠালো! 💗'],
    wink: ['😉 {sender} {target}-এর দিকে wink করলো!', '😉 {sender} wink করলো!'],
    'face-palm': ['🤦 {sender} {target}-এর কাণ্ড দেখে face-palm করলো!', '🤦 {sender} face-palm করলো!'],
    baka: ['😤 {sender} {target}-কে baka বললো!', '😤 {sender} baka baka করতেছে!'],
    bite: ['🦷 {sender} {target}-কে কামড় দিলো!', '🦷 {sender} কামড় দিতে আসতেছে!'],
    blush: ['😳 {sender} {target}-কে দেখে লজ্জা পাইলো!', '😳 {sender} লজ্জায় লাল হইয়া গেছে!'],
    bored: ['🥱 {sender} {target}-এর সাথে bore হইতেছে...', '🥱 {sender} খুব bore হইতেছে...'],
    cuddle: ['🥰 {sender} {target}-কে cuddle করলো!', '🥰 {sender} cuddle চাইতেছে!'],
    dance: ['💃 {sender} {target}-এর সাথে dance করতেছে!', '💃 {sender} dance করতেছে!'],
    feed: ['🍰 {sender} {target}-কে খাওয়াইয়া দিলো!', '🍰 {sender} খাওয়াইতে চাইতেছে!'],
    happy: ['😊 {sender} {target}-কে পাইয়া খুব happy!', '😊 {sender} খুব happy!'],
    highfive: ['🙌 {sender} {target}-কে high five দিলো!', '🙌 {sender} high five চাইতেছে!'],
    laugh: ['😂 {sender} {target}-কে দেখে হাসতেছে!', '😂 {sender} হাসতে হাসতে শেষ!'],
    lurk: ['👀 {sender} {target}-কে লুকাইয়া দেখতেছে...', '👀 {sender} লুকাইয়া আছে...'],
    nod: ['🙂 {sender} {target}-এর কথায় মাথা নাড়লো।', '🙂 {sender} মাথা নাড়লো।'],
    nope: ['🙅 {sender} {target}-কে nope বললো!', '🙅 {sender} বললো nope!'],
    pout: ['😾 {sender} {target}-এর উপর pout করলো!', '😾 {sender} pout করতেছে!'],
    run: ['🏃 {sender} {target}-এর থাইকা দৌড় দিলো!', '🏃 {sender} দৌড়াইতেছে!'],
    shoot: ['🔫 {sender} {target}-কে shoot করলো!', '🔫 {sender} shoot করলো!'],
    shrug: ['🤷 {sender} {target}-কে shrug করলো।', '🤷 {sender} shrug করলো, জানি না!'],
    slap: ['👋 {sender} {target}-কে slap দিলো!', '👋 {sender} slap দিলো!'],
    sleep: ['😴 {sender} {target}-এর পাশে ঘুমাইয়া পড়লো...', '😴 {sender} ঘুমাইতেছে...'],
    smile: ['☺️ {sender} {target}-এর দিকে হাসলো!', '☺️ {sender} হাসতেছে!'],
    smug: ['😏 {sender} {target}-এর দিকে smug হাসি দিলো!', '😏 {sender} smug হইয়া আছে!'],
    stare: ['👁️ {sender} {target}-এর দিকে তাকাইয়া আছে...', '👁️ {sender} তাকাইয়া আছে...'],
    think: ['🤔 {sender} {target}-কে নিয়া ভাবতেছে...', '🤔 {sender} ভাবতেছে...'],
    thumbsup: ['👍 {sender} {target}-কে thumbs up দিলো!', '👍 {sender} thumbs up দিলো!'],
    tickle: ['🤭 {sender} {target}-কে tickle করলো!', '🤭 {sender} tickle করতেছে!'],
    wave: ['👋 {sender} {target}-কে হাত নাড়লো!', '👋 {sender} হাত নাড়তেছে!'],
    yawn: ['🥱 {sender} {target}-এর সামনে হাই তুললো...', '🥱 {sender} হাই তুলতেছে...'],
    yeet: ['🚀 {sender} {target}-কে yeet কইরা দিলো!', '🚀 {sender} yeet করলো!'],
    handshake: ['🤝 {sender} {target}-এর সাথে handshake করলো!', '🤝 {sender} handshake চাইতেছে!'],
    kick: ['🦵 {sender} {target}-কে kick দিলো!', '🦵 {sender} kick দিলো!'],
    punch: ['👊 {sender} {target}-কে punch দিলো!', '👊 {sender} punch দিলো!']
};

const FALLBACK_QUOTES = [
    { content: 'হাল ছেড়ে দিলে চলবে না — যতক্ষণ লড়াই চলবে, ততক্ষণ আশা আছে।', character: 'Mahiru', anime: 'Mahiru Shiina' },
    { content: 'নিজের উপর বিশ্বাস রাখো, তাহলেই অসম্ভবও সম্ভব হয়।', character: 'Mahiru', anime: 'Mahiru Shiina' },
    { content: 'বন্ধুদের জন্য লড়াই করাই সবচেয়ে বড় শক্তি।', character: 'Mahiru', anime: 'Mahiru Shiina' }
];

let fetchImpl = (...args) => globalThis.fetch(...args);
// Test hook only (scripts/check-animu.js).
function _setFetchForTest(fn) { fetchImpl = fn || ((...args) => globalThis.fetch(...args)); }

function normalizeType(input) {
    const lower = String(input || '').trim().toLowerCase();
    if (lower === 'facepalm' || lower === 'face_palm') return 'face-palm';
    if (lower === 'animu-quote' || lower === 'animuquote') return 'quote';
    if (lower === 'high-five' || lower === 'high_five') return 'highfive';
    if (lower === 'thumbs-up' || lower === 'thumbs_up') return 'thumbsup';
    return lower;
}

async function fetchJson(url, timeoutMs = 12000) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
        const res = await fetchImpl(url, {
            headers: { 'User-Agent': 'MahiruBot/3.0.10 (WhatsApp bot)' },
            ...(ctrl ? { signal: ctrl.signal } : {})
        });
        if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : 'no-response'}`);
        return await res.json();
    } finally {
        if (timer) clearTimeout(timer);
    }
}

function contextInfoOf(message) {
    const m = message?.message || {};
    const inner = m.ephemeralMessage?.message || m.viewOnceMessage?.message || m;
    return inner.extendedTextMessage?.contextInfo
        || inner.imageMessage?.contextInfo
        || inner.videoMessage?.contextInfo
        || {};
}

function senderJidOf(message, chatId) {
    return message?.key?.participant || message?.participant || chatId || '';
}

function targetJidOf(message) {
    const ctx = contextInfoOf(message);
    if (Array.isArray(ctx.mentionedJid) && ctx.mentionedJid.length) return ctx.mentionedJid[0];
    if (ctx.participant) return ctx.participant; // replied-to user
    return '';
}

// Resolve a WhatsApp @tag for a JID via the shared display-name system
// (tag renders as the member's name, never a raw number). Falls back to
// a plain mention token if the helper is unavailable.
async function tagFor(sock, chatId, jid, pushName) {
    if (!jid) return { tag: '', mentions: [] };
    try {
        const { formatUserLabel } = require('../lib/displayName');
        const label = await formatUserLabel(sock, jid, { chatId, pushName: pushName || '' });
        if (label?.tag && label.tag !== 'Unknown') {
            return { tag: label.tag, mentions: label.mentions?.length ? label.mentions : [jid] };
        }
    } catch {}
    return { tag: `@${String(jid).split('@')[0].split(':')[0]}`, mentions: [jid] };
}

async function buildCaption(sock, chatId, message, type) {
    const senderJid = senderJidOf(message, chatId);
    const targetJid = targetJidOf(message);
    const sender = await tagFor(sock, chatId, senderJid, message?.pushName);
    const mentions = [...sender.mentions];
    let caption;
    if (targetJid && targetJid !== senderJid) {
        const target = await tagFor(sock, chatId, targetJid, '');
        mentions.push(...target.mentions);
        caption = CAPTIONS[type][0].replace('{sender}', sender.tag).replace('{target}', target.tag);
    } else {
        caption = CAPTIONS[type][1].replace('{sender}', sender.tag);
    }
    return { caption, mentions: [...new Set(mentions)] };
}

async function fetchReactionUrl(type) {
    const category = NEKOS_CATEGORY[type];
    try {
        const data = await fetchJson(`https://nekos.best/api/v2/${category}`);
        const url = data?.results?.[0]?.url;
        if (url) return url;
    } catch {}
    // Fallback source (from d77a0fb): otakugifs reaction GIFs.
    const data = await fetchJson(`https://api.otakugifs.xyz/gif?reaction=${category}`);
    if (data?.url) return data.url;
    throw new Error('animu: no result url from nekos.best or otakugifs');
}

async function sendReactionGif(sock, chatId, message, type) {
    const url = await fetchReactionUrl(type);
    const { caption, mentions } = await buildCaption(sock, chatId, message, type);
    try {
        const res = await sock.sendMessage(chatId, { video: { url }, gifPlayback: true, caption, mentions }, { quoted: message });
        if (!res?.key) throw new Error('WhatsApp ack key nai');
    } catch {
        // Some clients/hosts reject remote GIF-as-video; image still shows it.
        const res = await sock.sendMessage(chatId, { image: { url }, caption, mentions }, { quoted: message });
        if (!res?.key) throw new Error('WhatsApp ack key nai');
    }
}

async function sendQuote(sock, chatId, message) {
    let quote = null;
    try {
        const data = await fetchJson('https://api.animechan.io/v1/quotes/random');
        const d = data?.data || {};
        if (d.content) {
            quote = {
                content: String(d.content),
                character: String(d.character?.name || ''),
                anime: String(d.anime?.name || '')
            };
        }
    } catch {}
    if (!quote) {
        try {
            const d = await fetchJson('https://dummyjson.com/quotes/random');
            if (d?.quote) quote = { content: String(d.quote), character: String(d.author || ''), anime: '' };
        } catch {}
    }
    if (!quote) quote = FALLBACK_QUOTES[Math.floor(Math.random() * FALLBACK_QUOTES.length)];

    const senderJid = senderJidOf(message, chatId);
    const sender = await tagFor(sock, chatId, senderJid, message?.pushName);
    const lines = [`💬 *Anime Quote*`, '', `“${quote.content}”`];
    if (quote.character || quote.anime) {
        lines.push('', `— ${[quote.character, quote.anime].filter(Boolean).join(' • ')}`);
    }
    if (sender.tag) lines.push('', `🌸 ${sender.tag}-এর জন্য`);
    const res = await sock.sendMessage(chatId, { text: lines.join('\n'), mentions: sender.mentions }, { quoted: message });
    if (!res?.key) throw new Error('WhatsApp ack key nai');
}

async function animeCommand(sock, chatId, message, args) {
    const sub = normalizeType(args && args[0] ? args[0] : '');
    try {
        if (!sub || !SUPPORTED.includes(sub)) {
            await sock.sendMessage(chatId, { text: USAGE }, { quoted: message });
            return false;
        }
        if (sub === 'quote') await sendQuote(sock, chatId, message);
        else await sendReactionGif(sock, chatId, message, sub);
        return true; // WhatsApp send resolved (ack) — Telegram confirm may show
    } catch (err) {
        console.error('Error in animu command:', err?.message || err);
        try {
            await sock.sendMessage(chatId, { text: '❌ অ্যানিমে কনটেন্ট আনতে সমস্যা হয়েছে, একটু পরে আবার চেষ্টা করো।' }, { quoted: message });
        } catch {}
        return false;
    }
}

module.exports = { animeCommand, SUPPORTED, USAGE, normalizeType, _setFetchForTest };
