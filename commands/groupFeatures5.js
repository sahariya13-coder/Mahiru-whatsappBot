'use strict';
/** WhatsApp commands + message hook for the 5 group features.
 * Config = group admin / owner / sudo. Vote/join = everyone.
 * Toggle status text-e ON/OFF lekha thake (Msk toggle rule). */
const F = require('../lib/groupFeatures5');
const isAdmin = require('../lib/isAdmin');
const { formatUserLabel } = require('../lib/displayName');
const { sendInteractiveCard } = require('../lib/buttonEngine');
const botScope = require('../lib/botScope');

const onOff = (b) => b ? '🟢 ON' : '🔴 OFF';
async function senderIsAdmin(sock, chatId, senderId, message, ctx) {
    if (message?.key?.fromMe || ctx?.isOwnerOrSudo) return true;
    try { return Boolean((await isAdmin(sock, chatId, senderId)).isSenderAdmin); }
    catch { return false; }
}
const send = (sock, chatId, text, message, extra = {}) =>
    sock.sendMessage(chatId, { text, ...extra }, message ? { quoted: message } : undefined);

async function handle(sock, chatId, userMessage, senderId, message, ctx = {}) {
    const parts = userMessage.trim().split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const arg = (parts[1] || '').toLowerCase();
    const rest = userMessage.trim().slice(parts[0].length).trim();
    const admin = await senderIsAdmin(sock, chatId, senderId, message, ctx);
    const needAdmin = async () => { if (!admin) await send(sock, chatId,
        '🔒 এই setting শুধু Group Admin / Owner বদলাইতে পারবে।', message); return admin; };

    if (cmd === '.duplicate' || cmd === '.dup') {
        if (arg === 'on' || arg === 'off') { if (!await needAdmin()) return;
            const c = F.setCfg(chatId, c => c.dup.on = arg === 'on');
            return send(sock, chatId, `♻️ *Duplicate Detection*\n• Status: ${onOff(c.dup.on)}\n• Action: ${c.dup.action}\nএকই post আবার আসলে ${c.dup.action === 'delete' ? 'delete হইবো' : 'warn যাইবো'}।`, message); }
        if (arg === 'set' && ['delete', 'warn'].includes((parts[2] || '').toLowerCase())) {
            if (!await needAdmin()) return;
            const c = F.setCfg(chatId, c => { c.dup.action = parts[2].toLowerCase(); c.dup.on = true; });
            return send(sock, chatId, `♻️ *Duplicate Detection*\n• Status: ${onOff(c.dup.on)}\n• Action: ${c.dup.action}`, message); }
        const c = F.getCfg(chatId);
        return send(sock, chatId, `♻️ *Duplicate Detection*\n• Status: ${onOff(c.dup.on)}\n• Action: ${c.dup.action}\n\n.duplicate on / off\n.duplicate set delete | warn`, message);
    }
    if (cmd === '.antispam' || cmd === '.spam') {
        if (arg === 'on' || arg === 'off') { if (!await needAdmin()) return;
            const c = F.setCfg(chatId, c => c.spam.on = arg === 'on');
            return send(sock, chatId, spamText(c), message); }
        if (arg === 'set') { if (!await needAdmin()) return;
            const limit = Math.min(50, Math.max(2, parseInt(parts[2]) || 5));
            const win = Math.min(300, Math.max(3, parseInt(parts[3]) || 10));
            const c = F.setCfg(chatId, c => { c.spam.limit = limit; c.spam.windowSec = win; c.spam.on = true; });
            return send(sock, chatId, spamText(c), message); }
        if (arg === 'kick') { if (!await needAdmin()) return;
            const c = F.setCfg(chatId, c => c.spam.kick = (parts[2] || '').toLowerCase() === 'on');
            return send(sock, chatId, spamText(c), message); }
        if (arg === 'slow') { if (!await needAdmin()) return;
            const sec = Math.min(3600, Math.max(0, parseInt(parts[2]) || 0));
            const c = F.setCfg(chatId, c => { c.spam.slowSec = sec; if (sec) c.spam.on = true; });
            return send(sock, chatId, spamText(c), message); }
        return send(sock, chatId, spamText(F.getCfg(chatId)), message);
    }
    if (cmd === '.watermark' || cmd === '.wm') {
        if (arg === 'on' || arg === 'off') { if (!await needAdmin()) return;
            const c = F.setCfg(chatId, c => c.wm.on = arg === 'on');
            return send(sock, chatId, wmText(c), message); }
        if (arg === 'set' && rest.slice(3).trim()) { if (!await needAdmin()) return;
            const c = F.setCfg(chatId, c => { c.wm.text = rest.slice(3).trim().slice(0, 40); c.wm.on = true; });
            return send(sock, chatId, wmText(c), message); }
        if (arg === 'channel') { if (!await needAdmin()) return;
            const c = F.setCfg(chatId, c => c.wm.chan = (parts[2] || '').toLowerCase() === 'on');
            return send(sock, chatId, wmText(c), message); }
        if (arg === 'color' || arg === 'colour') { if (!await needAdmin()) return;
            const col = F.parseWmColor(parts[2]);
            if (!col) return send(sock, chatId,
                '🎨 Color বুঝি নাই। নাম দাও: ' + Object.keys(F.WM_COLORS).join(', ') +
                '\nবা hex: .watermark color #ff4081', message);
            const c = F.setCfg(chatId, c => { c.wm.color = col; c.wm.on = true; });
            return send(sock, chatId, wmText(c), message); }
        if (arg === 'position' || arg === 'pos') { if (!await needAdmin()) return;
            const pos = (parts[2] || '').toLowerCase().replace(/_/g, '-');
            const alias = { 'topright': 'top-right', 'topleft': 'top-left',
                'bottomright': 'bottom-right', 'bottomleft': 'bottom-left',
                'tr': 'top-right', 'tl': 'top-left', 'br': 'bottom-right', 'bl': 'bottom-left' };
            const p = alias[pos.replace(/-/g, '')] || pos;
            if (!F.WM_POSITIONS.includes(p)) return send(sock, chatId,
                '📍 Position দাও: ' + F.WM_POSITIONS.join(' | '), message);
            const c = F.setCfg(chatId, c => { c.wm.position = p; c.wm.on = true; });
            return send(sock, chatId, wmText(c), message); }
        if (arg === 'size') { if (!await needAdmin()) return;
            const n = parseFloat(parts[2]);
            if (!(n >= 1 && n <= 20)) return send(sock, chatId,
                '🔠 Size 1-20 (%) দাও, যেমন .watermark size 6', message);
            const c = F.setCfg(chatId, c => { c.wm.size = n; c.wm.on = true; });
            return send(sock, chatId, wmText(c), message); }
        if (arg === 'opacity') { if (!await needAdmin()) return;
            const n = parseInt(parts[2]);
            if (!(n >= 10 && n <= 100)) return send(sock, chatId,
                '🌫️ Opacity 10-100 (%) দাও, যেমন .watermark opacity 70', message);
            const c = F.setCfg(chatId, c => { c.wm.opacity = n; c.wm.on = true; });
            return send(sock, chatId, wmText(c), message); }
        return send(sock, chatId, wmText(F.getCfg(chatId)), message);
    }
    if (cmd === '.poll') {
        if (arg === 'create') { if (!await needAdmin()) return;
            const segs = rest.slice(6).split('|').map(s => s.trim()).filter(Boolean);
            if (segs.length < 3) return send(sock, chatId,
                'ব্যবহার: .poll create প্রশ্ন | option 1 | option 2', message);
            const c = F.setCfg(chatId, c => F.pollCreate(c, segs[0], segs.slice(1), senderId));
            return send(sock, chatId, pollText(c), message); }
        if (arg === 'vote') {
            const idx = parseInt(parts[2]) - 1; let r;
            const c = F.setCfg(chatId, c => r = F.pollVote(c, senderId, idx));
            if (r !== 'ok') return send(sock, chatId, r === 'closed'
                ? '📊 এখন কোনো Poll চলতাছে না।' : '📊 ঠিক number দাও, যেমন .poll vote 1', message);
            return send(sock, chatId, pollText(c), message); }
        if (arg === 'end') { if (!await needAdmin()) return;
            const c = F.setCfg(chatId, c => { if (c.poll) c.poll.open = false; });
            return send(sock, chatId, pollText(c, true), message); }
        return send(sock, chatId, pollText(F.getCfg(chatId)), message);
    }
    if (cmd === '.giveaway' || cmd === '.ga') {
        if (arg === 'start') { if (!await needAdmin()) return;
            // .giveaway start <prize> [minute] [w<winner count>]  e.g. start 100MB 10 w3
            let tail = rest.slice(5).trim(), winners = 1;
            const wm = tail.match(/\s+w(\d+)\s*$/i);
            if (wm) { winners = F.clampWinners(wm[1]); tail = tail.slice(0, wm.index).trim(); }
            const m = tail.match(/^(.*?)(?:\s+(\d+)\s*m?)?$/);
            const prize = (m?.[1] || '').trim() || 'Giveaway';
            const mins = m?.[2] ? parseInt(m[2]) : 0;
            return startGiveaway(sock, chatId, prize, mins, senderId, message, winners); }
        if (arg === 'winners' || arg === 'winner') { if (!await needAdmin()) return;
            let n; const c = F.setCfg(chatId, c => n = F.giveawaySetWinners(c, parts[2]));
            if (!n) return send(sock, chatId, '🎁 এখন কোনো Giveaway চলতাছে না।', message);
            return send(sock, chatId, `🎁 Winner সংখ্যা এখন ${n} জন।\n${gaText(c)}`, message); }
        if (arg === 'join') {
            let r; F.setCfg(chatId, c =>
                r = F.giveawayJoin(c, senderId, message?.pushName || ''));
            return send(sock, chatId, r === 'ok' ? '🎁 Giveaway-তে যোগ হইছো! শুভকামনা 🍀'
                : r === 'already' ? '🎁 তুমি আগেই যোগ হইছো।'
                : '🎁 এখন কোনো Giveaway চলতাছে না।', message); }
        if (arg === 'list') {
            const c = F.getCfg(chatId);
            const names = Object.values(c.giveaway?.entries || {});
            return send(sock, chatId, names.length
                ? `🎁 *Giveaway Entry (${names.length} জন)*\n` + names.map((n, i) => `${i + 1}. ${n || 'Member'}`).join('\n')
                : '🎁 এখনো কেউ যোগ হয় নাই।', message); }
        if (arg === 'cancel') { if (!await needAdmin()) return;
            return cancelGiveaway(sock, chatId, message); }
        if (arg === 'end') { if (!await needAdmin()) return;
            return endGiveaway(sock, chatId, message); }
        return send(sock, chatId, gaText(F.getCfg(chatId)), message);
    }
}
const spamText = (c) => `🛡️ *Anti-Spam*\n• Status: ${onOff(c.spam.on)}\n• Limit: ${c.spam.windowSec} second-এ ${c.spam.limit} message\n• Slowmode: ${c.spam.slowSec ? c.spam.slowSec + ' second' : 'OFF'}\n• Mute: ${c.spam.muteMin} minute থাইকা বাড়বে\n• Kick: ${c.spam.kick ? '🟢 ON' : '🔴 OFF'}\n\n.antispam on / off\n.antispam set 5 10\n.antispam slow 10 (0 = বন্ধ)\n.antispam kick on / off`;
const wmText = (c) => `💧 *Auto Watermark*\n• Status: ${onOff(c.wm.on)}\n• Text: ${c.wm.text}\n• Color: ${c.wm.color}\n• Position: ${c.wm.position}\n• Size: ${c.wm.size}%\n• Opacity: ${c.wm.opacity}%\n• Channel post: ${onOff(c.wm.chan)}\n\n.watermark on / off\n.watermark set MSK\n.watermark color red | #ff4081\n.watermark position top-right\n.watermark size 6\n.watermark opacity 85\n.watermark channel on / off`;
function pollText(c, ended = false) {
    if (!c.poll) return '📊 এখন কোনো Poll নাই।\nAdmin: .poll create প্রশ্ন | option 1 | option 2';
    const counts = F.pollResults(c), total = counts.reduce((a, b) => a + b, 0);
    const lines = c.poll.options.map((o, i) =>
        `${i + 1}. ${o} — ${counts[i]} vote${total ? ` (${Math.round(counts[i] * 100 / total)}%)` : ''}`);
    return `📊 *Poll${ended || !c.poll.open ? ' Result' : ''}*\n${c.poll.q}\n\n${lines.join('\n')}\n\nমোট vote: ${total}${c.poll.open ? '\nVote: .poll vote <number>' : ''}`;
}
const gaText = (c) => c.giveaway?.open
    ? `🎁 *Giveaway চলতাছে*\n• Prize: ${c.giveaway.prize}\n• Winner: ${c.giveaway.winnerCount || 1} জন\n• Entry: ${Object.keys(c.giveaway.entries).length} জন\n\nযোগ দিতে নিচের Join button-এ tap করো 👇`
    : '🎁 এখন কোনো Giveaway নাই।\nAdmin: .giveaway start <prize> [minute] [w<winner>]';

// ---- Giveaway shared (WhatsApp command + Telegram control) ----
// Join = quick_reply button (Msk): tap-ei join, kono link khulbe na,
// CTA URL na. Button id '.giveaway join' main flow-te command hoye ase.
const gaTimers = new Map();
const gaKey = (chatId) => botScope.scopedKey(chatId);
function clearGaTimer(chatId) {
    const t = gaTimers.get(gaKey(chatId));
    if (t) { clearTimeout(t); gaTimers.delete(gaKey(chatId)); }
}
async function startGiveaway(sock, chatId, prize, mins, by, message, winnerCount = 1) {
    clearGaTimer(chatId);
    const c = F.setCfg(chatId, c => F.giveawayStart(c, prize, by, mins, winnerCount));
    const endsAt = c.giveaway.endsAt, scope = botScope.currentScope();
    if (mins > 0) {
        const t = setTimeout(() => {
            gaTimers.delete(gaKey(chatId));
            botScope.runWithScope(scope, async () => {
                try {
                    const cur = F.getCfg(chatId).giveaway;
                    if (!cur?.open || cur.endsAt !== endsAt) return;
                    await endGiveaway(sock, chatId, null);
                } catch (e) { console.warn('[GROUP5] giveaway timer:', e.message); }
            });
        }, mins * 60e3);
        if (t.unref) t.unref();
        gaTimers.set(gaKey(chatId), t);
    }
    await sendInteractiveCard(sock, chatId, {
        body: gaText(c),
        headerTitle: '🎁 Giveaway',
        buttons: [{ text: '🎁 Join', id: '.giveaway join', type: 'quick_reply' }],
        quoted: message || null,
    });
    return c;
}
async function endGiveaway(sock, chatId, message) {
    clearGaTimer(chatId);
    let out; const c = F.setCfg(chatId, c => out = F.giveawayEnd(c));
    if (!out?.winners?.length) {
        await send(sock, chatId, '🎁 Giveaway শেষ — কেউ যোগ হয় নাই।', message);
        return { out, cfg: c, winnerNames: [] };
    }
    const tags = [], mentions = [], winnerNames = [];
    for (const w of out.winners) {
        const info = await formatUserLabel(sock, w, { chatId }).catch(() => null);
        tags.push(info ? info.tag : (c.giveaway.entries[w] || 'একজন member'));
        winnerNames.push(c.giveaway.entries[w] || info?.name || 'Member');
        if (info?.mentions) mentions.push(...info.mentions);
    }
    await send(sock, chatId,
        `🎉 *Giveaway Winner (${out.winners.length} জন)*\n• Prize: ${c.giveaway.prize}\n` +
        tags.map((t, i) => `${i + 1}. ${t}`).join('\n') + `\n• মোট entry: ${out.total}`,
        message, mentions.length ? { mentions } : {});
    return { out, cfg: c, winnerNames };
}
async function cancelGiveaway(sock, chatId, message) {
    clearGaTimer(chatId);
    const c = F.setCfg(chatId, c => F.giveawayCancel(c));
    await send(sock, chatId, '🎁 Giveaway cancel করা হইছে।', message);
    return c;
}

// Message hook: spam / duplicate / watermark. Returns true = message
// handled/deleted, main flow thambe. Admin/owner/sudo exempt.
async function onGroupMessage(sock, chatId, message, userMessage, senderId, ctx = {}) {
    try {
        if (message?.key?.fromMe) return false;
        const c = F.getCfg(chatId);
        const msg = message?.message || {};
        const isImage = Boolean(msg.imageMessage);
        if (!c.spam.on && !c.dup.on && !(c.wm.on && isImage)) return false;
        if (await senderIsAdmin(sock, chatId, senderId, message, ctx)) return false;
        const del = () => sock.sendMessage(chatId, { delete: message.key }).catch(() => {});
        if (c.spam.on && !String(userMessage || '').startsWith('.')) {
            const r = F.spamCheck(chatId, senderId, c);
            if (r.action !== 'ok') {
                await del();
                if (r.action === 'warn') await send(sock, chatId,
                    '⚠️ Spam কইরো না — আবার হইলে mute হইবা।', null);
                if (r.action === 'mute') await send(sock, chatId,
                    `🔇 Spam-এর জন্য ${r.mins} minute mute।`, null);
                if (r.action === 'kick') {
                    await sock.groupParticipantsUpdate(chatId, [senderId], 'remove').catch(() => {});
                    await send(sock, chatId, '🚫 বারবার spam করায় group থেকে remove করা হইছে।', null);
                }
                return true;
            }
        }
        if (c.dup.on) {
            const mediaKey = msg.imageMessage?.fileSha256 || msg.videoMessage?.fileSha256 ||
                msg.documentMessage?.fileSha256;
            const key = mediaKey ? 'media|' + Buffer.from(mediaKey).toString('base64')
                : (F.normText(userMessage).length >= 10 ? 'text|' + F.normText(userMessage) : '');
            if (key && F.checkDuplicate(chatId, key, senderId)) {
                if (c.dup.action === 'delete') await del();
                await send(sock, chatId, '♻️ এই post-টা আগেই হইছে — duplicate পাঠাইয়ো না।', null);
                return c.dup.action === 'delete';
            }
        }
        if (c.wm.on && isImage) {
            const { downloadMediaMessage } = require('@whiskeysockets/baileys');
            const buf = await downloadMediaMessage(message, 'buffer', {}).catch(() => null);
            if (buf) {
                const out = await F.applyWatermark(buf, c.wm).catch(() => null);
                if (out) {
                    await sock.sendMessage(chatId,
                        { image: out, caption: msg.imageMessage.caption || '' });
                    await del();
                    return true;
                }
            }
        }
    } catch (e) { console.warn('[GROUP5]', e.message); }
    return false;
}
module.exports = { handle, onGroupMessage, startGiveaway, endGiveaway, cancelGiveaway, gaText };
