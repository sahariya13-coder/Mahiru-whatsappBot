'use strict';
/**
 * .animu <ধরন> — anime reaction GIF / quote.
 * Types: nom, poke, cry, kiss, pat, hug, wink, face-palm, quote
 *
 * GIFs come from nekos.best (free, no key). The old some-random-api.com
 * endpoint is Cloudflare-blocked (403) for every type, so it is no
 * longer used. Quotes come from api.animechan.io with a local fallback
 * list, so .animu quote still works when the API is down.
 */

const SUPPORTED = ['nom', 'poke', 'cry', 'kiss', 'pat', 'hug', 'wink', 'face-palm', 'quote'];
const USAGE = 'ব্যবহার: .animu <ধরন>\nধরনসমূহ: nom, poke, cry, kiss, pat, hug, wink, face-palm, quote';

// nekos.best category names (face-palm is "facepalm" there).
const NEKOS_CATEGORY = {
    nom: 'nom', poke: 'poke', cry: 'cry', kiss: 'kiss', pat: 'pat',
    hug: 'hug', wink: 'wink', 'face-palm': 'facepalm'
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
    'face-palm': ['🤦 {sender} {target}-এর কাণ্ড দেখে face-palm করলো!', '🤦 {sender} face-palm করলো!']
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

async function sendReactionGif(sock, chatId, message, type) {
    const data = await fetchJson(`https://nekos.best/api/v2/${NEKOS_CATEGORY[type]}`);
    const url = data?.results?.[0]?.url;
    if (!url) throw new Error('nekos.best: no result url');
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
