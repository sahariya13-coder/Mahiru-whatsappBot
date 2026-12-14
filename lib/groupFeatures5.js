'use strict';
/** 5 group features (Msk 2026-12-15): Duplicate, Poll, Anti-Spam,
 * Auto Watermark, Giveaway. Per-group config + data scoped per bot
 * (main data/, sub data/sub-<slot>/) — main/sub isolation thake. */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { readScopedJson, writeScopedJson, scopedKey, scopedDataDir } = require('./botScope');
const FILE = 'groupFeatures5.json';
const DEF = () => ({
    dup: { on: false, action: 'delete', windowH: 24 },
    spam: { on: false, limit: 5, windowSec: 10, slowSec: 0, muteMin: 5, kick: false },
    wm: { on: false, text: 'MSK', chan: false, color: '#ffffff',
        position: 'top-right', size: 4.5, opacity: 85 },
    poll: null, giveaway: null,
});
function load() { const d = readScopedJson(FILE, { groups: {}, hashes: {} });
    if (!d.groups) d.groups = {}; if (!d.hashes) d.hashes = {}; return d; }
function save(d) { writeScopedJson(FILE, d); return d; }
function cfg(d, chatId) { if (!d.groups[chatId]) d.groups[chatId] = DEF();
    const c = d.groups[chatId], def = DEF();
    for (const k of ['dup','spam','wm']) c[k] = { ...def[k], ...(c[k] || {}) };
    c.wm = normWm(c.wm);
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

// ---- Watermark customize (Msk 2026-12-15): text/color/position/
// size/opacity mon moto. Default position top-right (upore dan pashe).
const WM_COLORS = { white: '#ffffff', black: '#000000', red: '#ff2d2d',
    green: '#00c853', blue: '#2979ff', yellow: '#ffd600', orange: '#ff9100',
    pink: '#ff4081', purple: '#aa00ff', cyan: '#00e5ff', gold: '#ffc400',
    gray: '#9e9e9e', grey: '#9e9e9e' };
const WM_POSITIONS = ['top-right', 'top-left', 'bottom-right', 'bottom-left', 'center'];
function parseWmColor(input) {
    const s = String(input || '').trim().toLowerCase();
    if (WM_COLORS[s]) return WM_COLORS[s];
    const m = s.match(/^#?([0-9a-f]{6})$/);
    return m ? '#' + m[1] : null;
}
function normWm(wm) {
    const d = DEF().wm, w = { ...d, ...(wm || {}) };
    w.text = String(w.text || 'MSK').slice(0, 40) || 'MSK';
    w.color = parseWmColor(w.color) || d.color;
    if (!WM_POSITIONS.includes(w.position)) w.position = d.position;
    w.size = Math.min(20, Math.max(1, Number(w.size) || d.size));
    w.opacity = Math.min(100, Math.max(10, Number(w.opacity) || d.opacity));
    w.on = Boolean(w.on); w.chan = Boolean(w.chan);
    return w;
}
function wmSvg(w, h, wm) {
    const c = normWm(wm);
    const fs2 = Math.max(14, Math.round(w * c.size / 100));
    const label = c.text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const m = 14;
    const pos = {
        'top-right': [w - m, m + fs2, 'end'],
        'top-left': [m, m + fs2, 'start'],
        'bottom-right': [w - m, h - m, 'end'],
        'bottom-left': [m, h - m, 'start'],
        'center': [Math.round(w / 2), Math.round(h / 2 + fs2 * 0.35), 'middle'],
    }[c.position];
    const stroke = c.color === '#000000' ? 'white' : 'black';
    return `<svg width="${w}" height="${h}"><text x="${pos[0]}" y="${pos[1]}" ` +
        `font-family="sans-serif" font-size="${fs2}" font-weight="bold" fill="${c.color}" ` +
        `fill-opacity="${c.opacity / 100}" stroke="${stroke}" stroke-opacity="0.45" stroke-width="1" ` +
        `text-anchor="${pos[2]}">${label}</text></svg>`;
}
async function applyWatermark(buffer, textOrWm) {
    const sharp = require('sharp');
    const img = sharp(buffer); const meta = await img.metadata();
    const w = meta.width || 800, h = meta.height || 800;
    const wm = typeof textOrWm === 'object' && textOrWm ? textOrWm : { text: textOrWm };
    return img.composite([{ input: Buffer.from(wmSvg(w, h, wm)), top: 0, left: 0 }]).jpeg().toBuffer();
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
const clampWinners = (n) => Math.min(100, Math.max(1, parseInt(n) || 1));
function giveawayStart(c, prize, by, minutes, winnerCount = 1, prizeId = '') {
    c.giveaway = { prize, prizeId: prizeId || '', by, at: Date.now(),
        endsAt: minutes ? Date.now() + minutes * 60e3 : 0,
        entries: {}, open: true, winnerCount: clampWinners(winnerCount), winners: [] };
    return c.giveaway;
}
// ---- Prize Vault (Msk 2026-12-15): prize age rekhe dewa, winner
// hole private-e automatic jabe, group-e jabe na. Scoped file-ei
// thake boila sub data alada + backup/restore-e ashe.
function listPrizes() { const d = load(); return Array.isArray(d.prizes) ? d.prizes : []; }
function prizeFilePath(rec) {
    return rec?.fileStore ? path.join(scopedDataDir('prize-files'), rec.fileStore) : '';
}
function addPrize(item) {
    const d = load(); if (!Array.isArray(d.prizes)) d.prizes = [];
    const rec = { id: 'pz' + Date.now().toString(36) + Math.floor(Math.random() * 1e4),
        name: String(item.name || 'Prize').slice(0, 100),
        type: ['text', 'link', 'file'].includes(item.type) ? item.type : 'text',
        text: String(item.text || '').slice(0, 4000),
        caption: String(item.caption || '').slice(0, 1024),
        fileName: String(item.fileName || '').slice(0, 150),
        mime: String(item.mime || '').slice(0, 100),
        data: '', fileStore: '', size: Number(item.size) || 0, at: Date.now() };
    // File disk-e scoped prize-files/-e thake (base64 JSON na) —
    // 2GB porjonto file rakha jay (Msk file rule), backup-e data/ shoho ashe.
    if (rec.type === 'file' && (item.filePath || item.data)) {
        const storeName = rec.id + '.bin';
        const dest = path.join(scopedDataDir('prize-files'), storeName);
        if (item.filePath) {
            try { fs.renameSync(item.filePath, dest); }
            catch { fs.copyFileSync(item.filePath, dest); try { fs.unlinkSync(item.filePath); } catch {} }
        } else fs.writeFileSync(dest, Buffer.from(String(item.data), 'base64'));
        rec.fileStore = storeName;
        rec.size = fs.statSync(dest).size;
    }
    d.prizes.push(rec); save(d); return rec;
}
function getPrize(id) { return listPrizes().find(p => p.id === id) || null; }
function deletePrize(id) {
    const d = load(); const before = (d.prizes || []).length;
    const gone = (d.prizes || []).find(p => p.id === id);
    d.prizes = (d.prizes || []).filter(p => p.id !== id); save(d);
    if (gone?.fileStore) { try { fs.unlinkSync(prizeFilePath(gone)); } catch {} }
    return d.prizes.length < before;
}
function giveawaySetWinners(c, n) {
    if (!c.giveaway?.open) return null;
    c.giveaway.winnerCount = clampWinners(n);
    return c.giveaway.winnerCount;
}
function giveawayCancel(c) {
    if (!c.giveaway?.open) return null; // sesh/nai hole cancel na
    c.giveaway.open = false; c.giveaway.cancelled = true;
    return c.giveaway;
}
function giveawayJoin(c, senderId, name, altJid) {
    if (!c.giveaway?.open) return 'closed';
    // Entry key LID hoite pare; phone JID (alt) alada rekhe dewa,
    // winner private-e prize pathanor somoy sothik inbox JID lagbe.
    if (altJid && String(altJid).endsWith('@s.whatsapp.net')) {
        if (!c.giveaway.entryAlt) c.giveaway.entryAlt = {};
        c.giveaway.entryAlt[senderId] = String(altJid).replace(/:\d+(?=@)/, '');
    }
    // Ek-i manush LID + phone JID duita key-te entry hobe na:
    // poll vote LID, command join phone JID hoite pare.
    const alt = altJid && String(altJid).endsWith('@s.whatsapp.net')
        ? String(altJid).replace(/:\d+(?=@)/, '') : '';
    if (senderId in c.giveaway.entries || (alt && alt in c.giveaway.entries) ||
        Object.values(c.giveaway.entryAlt || {}).includes(senderId)) return 'already';
    c.giveaway.entries[senderId] = name || ''; return 'ok';
}
function giveawayLeave(c, senderId) {
    if (!c.giveaway?.open) return 'closed';
    if (!(senderId in c.giveaway.entries)) return 'not-joined';
    delete c.giveaway.entries[senderId];
    if (c.giveaway.entryAlt) delete c.giveaway.entryAlt[senderId];
    return 'ok';
}
function giveawayEnd(c, rand = Math.random) {
    if (!c.giveaway) return null;
    // Double end (timer + manual / double tap): abar winner
    // bachai + prize delivery hobe na.
    if (!c.giveaway.open) return { alreadyEnded: true,
        winner: c.giveaway.winner || null, winners: c.giveaway.winners || [],
        total: Object.keys(c.giveaway.entries || {}).length };
    const ids = Object.keys(c.giveaway.entries);
    c.giveaway.open = false;
    if (!ids.length) { c.giveaway.winners = []; return { winner: null, winners: [], total: 0 }; }
    // Winner count (Msk): random-e otojon, join-er chaite beshi hole sobai.
    const pool = [...ids], winners = [];
    const want = Math.min(clampWinners(c.giveaway.winnerCount), pool.length);
    while (winners.length < want) {
        const i = Math.min(pool.length - 1, Math.floor(rand() * pool.length));
        winners.push(pool.splice(i, 1)[0]);
    }
    c.giveaway.winners = winners;
    c.giveaway.winner = winners[0];
    return { winner: winners[0], winners, total: ids.length };
}
module.exports = { FILE, DEF, load, save, cfg, getCfg, setCfg, checkDuplicate,
    channelDuplicate, spamCheck, applyWatermark, pollCreate, pollVote,
    pollResults, giveawayStart, giveawayJoin, giveawayLeave, giveawayEnd, giveawaySetWinners,
    giveawayCancel, clampWinners, normText, listPrizes, addPrize, getPrize, deletePrize, prizeFilePath,
    WM_COLORS, WM_POSITIONS, parseWmColor, normWm, wmSvg };
