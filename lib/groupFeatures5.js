'use strict';
/** 5 group features (Msk 2026-12-15): Duplicate, Poll, Anti-Spam,
 * Auto Watermark, Giveaway. Per-group config + data scoped per bot
 * (main data/, sub data/sub-<slot>/) — main/sub isolation thake. */
const crypto = require('crypto');
const { readScopedJson, writeScopedJson, scopedKey } = require('./botScope');
const FILE = 'groupFeatures5.json';
const DEF = () => ({
    dup: { on: false, action: 'delete', windowH: 24 },
    spam: { on: false, limit: 5, windowSec: 10, slowSec: 0, muteMin: 5, kick: false },
    wm: { on: false, text: 'MSK', chan: false },
    poll: null, giveaway: null,
});
function load() { const d = readScopedJson(FILE, { groups: {}, hashes: {} });
    if (!d.groups) d.groups = {}; if (!d.hashes) d.hashes = {}; return d; }
function save(d) { writeScopedJson(FILE, d); return d; }
function cfg(d, chatId) { if (!d.groups[chatId]) d.groups[chatId] = DEF();
    const c = d.groups[chatId], def = DEF();
    for (const k of ['dup','spam','wm']) c[k] = { ...def[k], ...(c[k] || {}) };
    return c; }
function getCfg(chatId) { return cfg(load(), chatId); }
function setCfg(chatId, fn) { const d = load(), c = cfg(d, chatId); fn(c); save(d); return c; }

const hashOf = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 32);
function normText(t) { return String(t || '').toLowerCase().replace(/\s+/g, ' ').trim(); }
// Returns true if duplicate (and records new hash otherwise).
function checkDuplicate(chatId, contentKey, senderId, now = Date.now()) {
    const d = load(), c = cfg(d, chatId);
    if (!c.dup.on || !contentKey) return false;
    const h = hashOf(contentKey), win = (c.dup.windowH || 24) * 3600e3;
    const list = (d.hashes[chatId] || []).filter(e => now - e.at < win);
    const dup = list.some(e => e.h === h);
    if (!dup) list.push({ h, at: now, by: String(senderId || '') });
    d.hashes[chatId] = list.slice(-500); save(d);
    return dup;
}
// Channel forward duplicate: same store, key prefix chan|
function channelDuplicate(groupJid, caption, mediaKey) {
    const key = 'chan|' + normText(caption) + '|' + (mediaKey || '');
    if (normText(caption).length < 10 && !mediaKey) return false;
    return checkDuplicate(groupJid, key, 'channel');
}

// ---- Anti-spam in-memory state (scoped keys, process-local) ----
const hits = new Map(), muted = new Map(), strikes = new Map(), lastMsg = new Map();
function spamCheck(chatId, senderId, c, now = Date.now()) {
    const k = scopedKey(chatId + '|' + senderId);
    if ((muted.get(k) || 0) > now) return { action: 'muted', until: muted.get(k) };
    if (c.spam.slowSec > 0 && now - (lastMsg.get(k) || 0) < c.spam.slowSec * 1000)
        return { action: 'slow' };
    lastMsg.set(k, now);
    const win = (c.spam.windowSec || 10) * 1000;
    const arr = (hits.get(k) || []).filter(t => now - t < win);
    arr.push(now); hits.set(k, arr);
    if (arr.length > (c.spam.limit || 5)) {
        hits.set(k, []);
        const s = (strikes.get(k) || 0) + 1; strikes.set(k, s);
        if (s === 1) return { action: 'warn', strikes: s };
        if (s >= 4 && c.spam.kick) { strikes.set(k, 0); muted.delete(k); return { action: 'kick', strikes: s }; }
        const mins = (c.spam.muteMin || 5) * Math.pow(2, s - 2);
        muted.set(k, now + mins * 60e3);
        return { action: 'mute', strikes: s, mins };
    }
    return { action: 'ok' };
}

// ---- Watermark (sharp SVG composite, bottom-right) ----
async function applyWatermark(buffer, text) {
    const sharp = require('sharp');
    const img = sharp(buffer); const meta = await img.metadata();
    const w = meta.width || 800, h = meta.height || 800;
    const fs2 = Math.max(18, Math.round(w * 0.045));
    const label = String(text || 'MSK').slice(0, 40)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const svg = `<svg width="${w}" height="${h}"><text x="${w - 14}" y="${h - 14}" ` +
        `font-family="sans-serif" font-size="${fs2}" font-weight="bold" fill="white" ` +
        `fill-opacity="0.85" stroke="black" stroke-opacity="0.45" stroke-width="1" ` +
        `text-anchor="end">${label}</text></svg>`;
    return img.composite([{ input: Buffer.from(svg), top: 0, left: 0 }]).jpeg().toBuffer();
}

// ---- Poll / Giveaway pure logic ----
function pollCreate(c, question, options, by) {
    c.poll = { q: question, options: options.slice(0, 10), votes: {}, by, at: Date.now(), open: true };
    return c.poll;
}
function pollVote(c, senderId, idx) {
    if (!c.poll?.open) return 'closed';
    if (!Number.isInteger(idx) || idx < 0 || idx >= c.poll.options.length) return 'bad';
    c.poll.votes[senderId] = idx; return 'ok';
}
function pollResults(c) {
    if (!c.poll) return [];
    const counts = c.poll.options.map(() => 0);
    for (const v of Object.values(c.poll.votes)) if (counts[v] !== undefined) counts[v]++;
    return counts;
}
function giveawayStart(c, prize, by, minutes) {
    c.giveaway = { prize, by, at: Date.now(), endsAt: minutes ? Date.now() + minutes * 60e3 : 0,
        entries: {}, open: true };
    return c.giveaway;
}
function giveawayJoin(c, senderId, name) {
    if (!c.giveaway?.open) return 'closed';
    if (c.giveaway.entries[senderId]) return 'already';
    c.giveaway.entries[senderId] = name || ''; return 'ok';
}
function giveawayEnd(c, rand = Math.random) {
    if (!c.giveaway) return null;
    const ids = Object.keys(c.giveaway.entries);
    c.giveaway.open = false;
    if (!ids.length) return { winner: null, total: 0 };
    const winner = ids[Math.floor(rand() * ids.length)];
    c.giveaway.winner = winner;
    return { winner, total: ids.length };
}
module.exports = { FILE, DEF, load, save, cfg, getCfg, setCfg, checkDuplicate,
    channelDuplicate, spamCheck, applyWatermark, pollCreate, pollVote,
    pollResults, giveawayStart, giveawayJoin, giveawayEnd, normText };
