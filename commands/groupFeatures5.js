'use strict';
/** WhatsApp commands + message hook for the 5 group features.
 * Config = group admin / owner / sudo. Vote/join = everyone.
 * Toggle status text-e ON/OFF lekha thake (Msk toggle rule). */
const F = require('../lib/groupFeatures5');
const isAdmin = require('../lib/isAdmin');
const { formatUserLabel } = require('../lib/displayName');
const { sendInteractiveCard } = require('../lib/buttonEngine');
const botScope = require('../lib/botScope');
const crypto = require('crypto');
const { formatDhaka } = require('../lib/timeFormat');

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
        rearmGiveawayTimers(sock);
        if (arg === 'prize' || arg === 'vault') { if (!await needAdmin()) return;
            return prizeVaultCmd(sock, chatId, parts, rest, message); }
        if (arg === 'start') { if (!await needAdmin()) return;
            // .giveaway start <prize> [minute] [w<winner>] [p<vault no>]
            let tail = rest.slice(5).trim(), winners = 1, prizeId = '';
            const pm = tail.match(/(?:^|\s+)p(\d+)\s*$/i);
            if (pm) { const it = F.listPrizes()[parseInt(pm[1]) - 1];
                if (!it) return send(sock, chatId, '🎁 Prize Vault-এ ওই নম্বর নাই। .giveaway prize list দেখো।', message);
                prizeId = it.id; tail = tail.slice(0, pm.index).trim(); }
            const wm = tail.match(/\s+w(\d+)\s*$/i);
            if (wm) { winners = F.clampWinners(wm[1]); tail = tail.slice(0, wm.index).trim(); }
            const m = tail.match(/^(.*?)(?:\s+(\d+)\s*m?)?$/);
            const vaultItem = prizeId ? F.getPrize(prizeId) : null;
            const prize = (m?.[1] || '').trim() || vaultItem?.name || 'Giveaway';
            const mins = m?.[2] ? parseInt(m[2]) : 0;
            const started = await startGiveaway(sock, chatId, prize, mins, senderId, message, winners, prizeId);
            if (started?.alreadyOpen) return send(sock, chatId,
                '🎁 একটা Giveaway already চলতাছে — আগে .giveaway end বা cancel করো, entry হারাইবো না।', message);
            return started; }
        if (arg === 'winners' || arg === 'winner') { if (!await needAdmin()) return;
            let n; const c = F.setCfg(chatId, c => n = F.giveawaySetWinners(c, parts[2]));
            if (!n) return send(sock, chatId, '🎁 এখন কোনো Giveaway চলতাছে না।', message);
            return send(sock, chatId, `🎁 Winner সংখ্যা এখন ${n} জন।\n${gaText(c)}`, message); }
        if (arg === 'join') {
            const joinAlt = [message?.key?.participantAlt, message?.key?.remoteJidAlt,
                message?.key?.participant].find(j => String(j || '').endsWith('@s.whatsapp.net'));
            let r; F.setCfg(chatId, c =>
                r = F.giveawayJoin(c, senderId, message?.pushName || '', joinAlt));
            // Button tap (Msk 2026-12-15): '🎁 Join' reply message-o
            // thakbe na, bot confirm-o na — chupchap join, tap
            // message-ta delete try (bot admin hole muche jabe).
            const m0 = message?.message || {};
            if (m0.interactiveResponseMessage || m0.buttonsResponseMessage ||
                m0.templateButtonReplyMessage || m0.listResponseMessage) {
                await sock.sendMessage(chatId, { delete: message.key }).catch(() => {});
                return;
            }
            return send(sock, chatId, r === 'ok' ? '🎁 Giveaway-তে যোগ হইছো! শুভকামনা 🍀'
                : r === 'already' ? '🎁 তুমি আগেই যোগ হইছো।'
                : '🎁 এখন কোনো Giveaway চলতাছে না।', message); }
        if (arg === 'list') {
            // Members hide (Msk 2026-12-15): group-e ke Join korlo
            // keu dekhbe na, shudhu songkhya. Naam shudhu owner-er
            // Telegram control Join List-e.
            const c = F.getCfg(chatId);
            const count = Object.keys(c.giveaway?.entries || {}).length;
            return send(sock, chatId, count
                ? `🎁 *Giveaway Entry: ${count} জন*\nকে Join করছে group-এ দেখানো হয় না।`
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
// Ekta message-i (Msk 2026-12-15): card+poll duita na, shudhu
// poll, poll question-e mul tottho. Barti lekha nai.
const gaText = (c) => c.giveaway?.open
    ? `🎁 Giveaway\n• Prize: ${String(c.giveaway.prize).slice(0, 100)}\n• Winner: ${c.giveaway.winnerCount || 1} জন` +
      (c.giveaway.endsAt ? `\n⏰ End: ${formatDhaka(c.giveaway.endsAt)}` : '')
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
// Prize Vault WhatsApp: .giveaway prize list / add <name> | <text/link>
// / media-te reply diye .giveaway prize add <name> / del <n>
async function prizeVaultCmd(sock, chatId, parts, rest, message) {
    const sub = (parts[2] || 'list').toLowerCase();
    const list = F.listPrizes();
    if (sub === 'list') return send(sock, chatId, list.length
        ? '🎁 *Prize Vault*\n' + list.map((p, i) =>
            `${i + 1}. ${p.name} (${p.type === 'file' ? '📎 ' + (p.fileName || 'file') : p.type})`).join('\n') +
          '\n\nStart-এ select: .giveaway start <prize> <minute> w<winner> p<নম্বর>'
        : '🎁 Prize Vault খালি।\nAdd: .giveaway prize add <name> | <text/link>\nবা file/media-তে reply দিয়া .giveaway prize add <name>', message);
    if (sub === 'del' || sub === 'delete') {
        const it = list[parseInt(parts[3]) - 1];
        if (!it) return send(sock, chatId, '🎁 ওই নম্বর নাই। .giveaway prize list দেখো।', message);
        F.deletePrize(it.id);
        return send(sock, chatId, `🗑️ Prize delete হইছে: ${it.name}`, message);
    }
    if (sub === 'add') {
        const body = rest.replace(/^\S+\s+\S+\s*/i, '').trim();
        const [nameRaw, ...textParts] = body.split('|');
        const name = (nameRaw || '').trim().slice(0, 100);
        const text = textParts.join('|').trim();
        if (!name) return send(sock, chatId,
            '🎁 ব্যবহার: .giveaway prize add <name> | <text/link>\nবা file/media-তে reply দিয়া .giveaway prize add <name>', message);
        const quoted = message?.message?.extendedTextMessage?.contextInfo?.quotedMessage;
        const mediaMsg = quoted && (quoted.imageMessage || quoted.videoMessage ||
            quoted.documentMessage || quoted.audioMessage || quoted.stickerMessage);
        if (mediaMsg) {
            try {
                const { downloadMediaMessage } = require('@whiskeysockets/baileys');
                const qm = { key: { remoteJid: chatId,
                    id: message.message.extendedTextMessage.contextInfo.stanzaId,
                    participant: message.message.extendedTextMessage.contextInfo.participant },
                    message: quoted };
                // Stream koira temp-e, 2GB porjonto file (Msk file rule)
                const fileRule = require('../lib/fileRule');
                const stream = await downloadMediaMessage(qm, 'stream', {});
                const os = require('os'); const path = require('path'); const fs = require('fs');
                const { pipeline } = require('stream/promises');
                const { Transform } = require('stream');
                const tmpPath = path.join(os.tmpdir(), 'mahiru-prize-' + Date.now() + '.bin');
                let bytes = 0;
                try {
                    await pipeline(stream, new Transform({ transform(c, e, cb) {
                        bytes += c.length;
                        if (bytes > fileRule.WA_MAX_BYTES) return cb(new Error('file-too-big'));
                        cb(null, c);
                    } }), fs.createWriteStream(tmpPath));
                } catch (e) { try { fs.unlinkSync(tmpPath); } catch {}
                    if (/file-too-big/.test(e.message))
                        return send(sock, chatId, '🎁 File 2GB-এর বেশি — WhatsApp limit 2GB, রাখা যাইবো না।', message);
                    throw e; }
                const mime = mediaMsg.mimetype || 'application/octet-stream';
                const rec = F.addPrize({ name, type: 'file', mime,
                    caption: text || mediaMsg.caption || '',
                    fileName: mediaMsg.fileName || (name + '.' + (mime.split('/')[1] || 'bin')),
                    filePath: tmpPath, size: bytes });
                return send(sock, chatId, `✅ Prize Vault-এ রাখা হইছে: ${rec.name} (নম্বর ${F.listPrizes().length})`, message);
            } catch (e) { return send(sock, chatId, '❌ File রাখা যায় নাই: ' + e.message, message); }
        }
        if (!text) return send(sock, chatId,
            '🎁 Text/link দাও: .giveaway prize add <name> | <text/link>', message);
        const rec = F.addPrize({ name, type: /^https?:\/\//i.test(text) ? 'link' : 'text', text });
        return send(sock, chatId, `✅ Prize Vault-এ রাখা হইছে: ${rec.name} (নম্বর ${F.listPrizes().length})`, message);
    }
    return send(sock, chatId, '🎁 .giveaway prize list / add / del <নম্বর>', message);
}
// Winner private inbox JID resolve: entry key LID hoile phone JID
// ber kora (join-er somoy rakha alt, lidMapping, group participant).
// Na paile LID JID-i private address hisabe try. Group JID hoile
// prize kokhonoi pathano hobe na (guard).
async function resolveWinnerJid(sock, winnerJid, opts = {}) {
    const clean = (j) => String(j || '').replace(/:\d+(?=@)/, '');
    const isPn = (j) => clean(j).endsWith('@s.whatsapp.net');
    let target = [opts.altJid, winnerJid].map(clean).find(isPn) || '';
    const lid = [winnerJid, opts.altJid].map(clean).find(j => j.endsWith('@lid'));
    if (!target && lid) {
        try {
            const { phoneFromLid } = require('../lib/displayName');
            const phone = phoneFromLid ? await phoneFromLid(sock, lid) : '';
            if (phone) target = `${phone}@s.whatsapp.net`;
        } catch {}
    }
    if (!target && lid && opts.chatId?.endsWith('@g.us')) {
        try {
            const { findParticipant } = require('../lib/jidHelper');
            const meta = await sock.groupMetadata(opts.chatId);
            const part = findParticipant(meta?.participants || [], [lid]);
            const phone = [part?.phoneNumber, part?.phone_number, part?.pn,
                String(part?.id || '').endsWith('@s.whatsapp.net') ? part.id : '']
                .map(v => String(v || '').split('@')[0].split(':')[0].replace(/\D/g, ''))
                .find(n => n.length >= 8 && n.length <= 15);
            if (phone) target = `${phone}@s.whatsapp.net`;
        } catch {}
    }
    if (!target && lid) {
        try {
            const { getLidMappingValue } = require('../lib/jidHelper');
            const pn = String(getLidMappingValue(lid.split('@')[0], 'lidToPn') || '')
                .split('@')[0].split(':')[0].replace(/\D/g, '');
            if (pn.length >= 8 && pn.length <= 15) target = `${pn}@s.whatsapp.net`;
        } catch {}
    }
    if (!target) target = clean(winnerJid);
    if (!target || target.endsWith('@g.us') || target.endsWith('@broadcast') ||
        target === clean(opts.chatId))
        throw new Error('winner private JID resolve hoy nai (group JID-te prize pathano bondho)');
    return target;
}
async function deliverPrize(sock, winnerJid, item, prizeName, opts = {}) {
    const target = await resolveWinnerJid(sock, winnerJid, opts);
    const cap = String(item?.caption || '').trim();
    const head = `🎉 অভিনন্দন! Giveaway Winner হইছো\n• Prize: ${prizeName}` +
        (item ? `\n\nতোমার prize 👇` : '') + (cap ? `\n\n${cap}` : '');
    if (item?.type === 'file' && (item.fileStore || item.data)) {
        const fileRule = require('../lib/fileRule');
        const mime = item.mime || 'application/octet-stream';
        let content;
        if (item.fileStore) {
            const fp = F.prizeFilePath(item);
            const size = item.size || require('fs').statSync(fp).size;
            content = fileRule.waContent({ filePath: fp, size, mime,
                fileName: item.fileName || 'prize', caption: head });
        } else { // purano base64 prize
            const buf = Buffer.from(item.data, 'base64');
            content = fileRule.waContent({ buffer: buf, size: buf.length, mime,
                fileName: item.fileName || 'prize', caption: head });
        }
        if (content.audio) await sock.sendMessage(target, { text: head });
        await sock.sendMessage(target, content);
    } else if (item) {
        await sock.sendMessage(target, { text: head + '\n\n' + (item.text || '') });
    } else {
        // Vault prize select na thakleo winner private-e obhinondon jabe.
        await sock.sendMessage(target, { text: head });
    }
    return target;
}
async function gaTelegramReport(sock, text) {
    try { await require('../lib/telegramControl').sendTelegramNotice(text, null, { sock }); } catch {}
}
const gaEditAt = new Map();
async function gaEditEntryCount() {
    // Ekta poll message-i, entry count vote count-e live dekha jay.
    // Alada card/edit/message na (Msk 2026-12-15).
}
function armGaTimer(sock, chatId, endsAt) {
    clearGaTimer(chatId);
    if (!endsAt) return;
    const scope = botScope.currentScope();
    const delay = Math.max(1000, Math.min(endsAt - Date.now(), 2 ** 31 - 1));
    const t = setTimeout(() => {
        gaTimers.delete(gaKey(chatId));
        botScope.runWithScope(scope, async () => {
            try {
                const cur = F.getCfg(chatId).giveaway;
                if (!cur?.open || cur.endsAt !== endsAt) return;
                if (cur.endsAt > Date.now() + 1000) { armGaTimer(sock, chatId, cur.endsAt); return; }
                await endGiveaway(sock, chatId, null);
            } catch (e) { console.warn('[GROUP5] giveaway timer:', e.message); }
        });
    }, delay);
    if (t.unref) t.unref();
    gaTimers.set(gaKey(chatId), t);
}
// Restart/update-er por timer hariye jeto — open giveaway gula
// abar arm (sock paoa matro lazy: command/poll vote/control).
function rearmGiveawayTimers(sock) {
    try {
        const d = F.load();
        for (const [chatId, c] of Object.entries(d.groups || {})) {
            const ga = c?.giveaway;
            if (ga?.open && ga.endsAt && !gaTimers.has(gaKey(chatId)))
                armGaTimer(sock, chatId, ga.endsAt);
        }
    } catch (e) { console.warn('[GROUP5] giveaway rearm:', e.message); }
}
async function startGiveaway(sock, chatId, prize, mins, by, message, winnerCount = 1, prizeId = '') {
    // Choloman giveaway overwrite kore entry harano jabe na.
    if (F.getCfg(chatId).giveaway?.open) return { alreadyOpen: true };
    clearGaTimer(chatId);
    const c = F.setCfg(chatId, c => F.giveawayStart(c, prize, by, mins, winnerCount, prizeId));
    if (mins > 0) armGaTimer(sock, chatId, c.giveaway.endsAt);
    // Join tap-only (Msk 2026-12-15): quick_reply/template/list —
    // sob button tap-ei WhatsApp group-e reply message pathay,
    // admin-only group-e non-admin-er oi message atke jay. Ekmatro
    // tap-only poth native Poll vote: message jay na, admin-only
    // group-eo member vote dite pare. Tai card-er niche native
    // poll ekta message-i, '🎁 Join' option tap = chupchap join.
    // Poll pathano fail hole purano quick_reply button fallback —
    // tap silent + tap message delete try (upore join handler).
    // Members hide (Msk 2026-12-15): ke Join korlo group-e keu
    // dekhbe na, shudhu vote/entry songkhya. WhatsApp-er nijer
    // 'Hide voter names' = proto hideParticipantName. Baileys
    // sendMessage poll-e field-ta nao thakte pare, tai proto-te
    // field thakle raw relay; na thakle/fail hole normal poll
    // fallback (join cholbe). Naam shudhu owner Telegram Join List.
    let pollSent = null, pollSecret = null, pollHidden = false;
    try {
        const baileys = require('@whiskeysockets/baileys');
        const proto = baileys.proto;
        const fields = proto?.Message?.PollCreationMessage?.fields || {};
        if (sock.relayMessage && baileys.generateWAMessageFromContent &&
            ('hideParticipantName' in fields)) {
            pollSecret = crypto.randomBytes(32);
            const waMessage = baileys.generateWAMessageFromContent(chatId, {
                pollCreationMessageV3: {
                    name: gaText(c),
                    options: [{ optionName: GA_JOIN_OPTION }, { optionName: GA_NO_OPTION }],
                    selectableOptionsCount: 1,
                    hideParticipantName: true,
                },
                messageContextInfo: { messageSecret: pollSecret },
            }, { userJid: sock.user?.id });
            await sock.relayMessage(chatId, waMessage.message, { messageId: waMessage.key.id });
            pollSent = waMessage; pollHidden = true;
        }
    } catch (e) { console.warn('[GROUP5] giveaway hidden poll:', e.message); pollSent = null; pollSecret = null; }
    if (!pollSent) {
        try {
            pollSent = await sock.sendMessage(chatId, { poll: {
                name: gaText(c),
                values: [GA_JOIN_OPTION, GA_NO_OPTION], selectableCount: 1,
                hideVoter: true, hideVoterNames: true, hideParticipantName: true,
            } });
            pollSecret = pollSent?.message?.messageContextInfo?.messageSecret;
            pollHidden = Boolean(pollSent?.message?.pollCreationMessageV3?.hideParticipantName ||
                pollSent?.message?.pollCreationMessage?.hideParticipantName);
        } catch (e) { console.warn('[GROUP5] giveaway poll:', e.message); pollSent = null; }
    }
    if (pollSent?.key?.id && pollSecret) {
        return F.setCfg(chatId, c => { if (c.giveaway?.open) {
            c.giveaway.pollMsgId = pollSent.key.id;
            c.giveaway.pollSecret = Buffer.from(pollSecret).toString('base64');
            c.giveaway.joinMode = 'poll';
            c.giveaway.pollHidden = pollHidden;
        } });
    }
    console.warn('[GROUP5] giveaway poll secret/id nai — quick_reply fallback');
    await sendInteractiveCard(sock, chatId, {
        body: gaText(c),
        headerTitle: '🎁 Giveaway',
        buttons: [{ text: '🎁 Join', id: '.giveaway join', type: 'quick_reply' }],
        quoted: message || null,
    });
    return F.setCfg(chatId, c => { if (c.giveaway?.open) c.giveaway.joinMode = 'button'; });
}
async function endGiveaway(sock, chatId, message, opts = {}) {
    clearGaTimer(chatId);
    let out; const c = F.setCfg(chatId, c => out = F.giveawayEnd(c));
    if (!out || out.alreadyEnded) {
        // Double end: abar broadcast/delivery na.
        if (message) await send(sock, chatId, '🎁 এখন কোনো Giveaway চলতাছে না।', message);
        return { out, cfg: c, winnerNames: [], prizeDelivered: 0, prizeFailed: 0, alreadyEnded: true };
    }
    if (!out?.winners?.length) {
        await send(sock, chatId, '🎁 Giveaway শেষ — কেউ যোগ হয় নাই।', message);
        if (opts.telegramReport !== false) await gaTelegramReport(sock,
            `🎁 Giveaway শেষ — কেউ যোগ হয় নাই।\n• Prize: ${c.giveaway?.prize || ''}`);
        return { out, cfg: c, winnerNames: [], prizeDelivered: 0, prizeFailed: 0 };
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
    // Prize Vault select thakle prize shudhu winner private-e jabe,
    // group-e na. Ekadhik winner sobar kache. Na thakle shudhu naam.
    let prizeDelivered = 0, prizeFailed = 0;
    const item = c.giveaway.prizeId ? F.getPrize(c.giveaway.prizeId) : null;
    if (c.giveaway.prizeId && !item) await gaTelegramReport(sock,
        `⚠️ Giveaway prize Vault থাইকা delete হইয়া গেছে — winner শুধু অভিনন্দন পাইবো, prize হাতে দিও।\n• Prize: ${c.giveaway.prize}`);
    const failReasons = [];
    for (const w of out.winners) {
        try {
            await deliverPrize(sock, w, item, c.giveaway.prize,
                { chatId, altJid: c.giveaway.entryAlt?.[w] });
            prizeDelivered++;
        } catch (e) {
            prizeFailed++; failReasons.push(e.message);
            console.warn('[GROUP5] prize deliver:', e.message);
        }
    }
    // Prize dewa hoile bot thaika delete (Msk 2026-12-15): sob
    // winner-er delivery sofol hoilei Vault entry + disk file
    // delete. Ekjonero fail hoile delete na, retry-r jonno thakbe.
    let prizeDeleted = false;
    if (item && !prizeFailed && prizeDelivered === out.winners.length && prizeDelivered > 0) {
        try { prizeDeleted = F.deletePrize(item.id); }
        catch (e) { console.warn('[GROUP5] prize delete:', e.message); }
    }
    // Prize/congrats private-e na gele chup thaka jabe na — Telegram
    // control theke end korleo error report jabei.
    if (prizeFailed) await gaTelegramReport(sock,
        `⚠️ Giveaway prize winner private-এ পাঠানো যায় নাই\n• Prize: ${c.giveaway.prize}\n` +
        `• Winner: ${winnerNames.join(', ')}\n• Fail: ${prizeFailed} জন\n• কারণ: ${failReasons[0] || 'unknown'}` +
        (item ? '\n• Prize Vault-এই রাখা হইছে, delete হয় নাই — retry করা যাইবো।' : ''));
    if (opts.telegramReport !== false) await gaTelegramReport(sock,
        `🎉 Giveaway Winner group-এ broadcast হইছে\n• Prize: ${c.giveaway.prize}\n` +
        `• Winner: ${winnerNames.join(', ')}\n• মোট entry: ${out.total}` +
        `\n• ${item ? 'Prize' : 'অভিনন্দন'} private-এ পাঠানো: ${prizeDelivered} জন${prizeFailed ? `, fail ${prizeFailed} জন` : ''}` +
        (prizeDeleted ? '\n• Prize দেওয়া শেষ — Vault থাইকা file delete হইয়া গেছে।' : ''));
    return { out, cfg: c, winnerNames, prizeDelivered, prizeFailed, prizeDeleted };
}
async function cancelGiveaway(sock, chatId, message) {
    clearGaTimer(chatId);
    let cancelled; const c = F.setCfg(chatId, c => cancelled = F.giveawayCancel(c));
    if (!cancelled) {
        if (message) await send(sock, chatId, '🎁 এখন কোনো Giveaway চলতাছে না।', message);
        return { ...c, alreadyEnded: true };
    }
    await send(sock, chatId, '🎁 Giveaway cancel করা হইছে।', message);
    return c;
}


// ---- Giveaway native Poll join (tap-only, no message) ----
const GA_JOIN_OPTION = '🎁 Join';
const GA_NO_OPTION = '❌ Join করবো না';
const gaOptionHash = (name) => crypto.createHash('sha256').update(name).digest('hex');
const normJid = (j) => String(j || '').replace(/:\d+(?=@)/, '');
function decryptGaVote(vote, pollEncKey, pollMsgId, creatorJid, voterJid) {
    try {
        const { decryptPollVote } = require('@whiskeysockets/baileys');
        if (typeof decryptPollVote === 'function') {
            const out = decryptPollVote(vote, { pollCreatorJid: creatorJid, pollMsgId, pollEncKey, voterJid });
            return (out?.selectedOptions || []).map(h => Buffer.from(h).toString('hex'));
        }
    } catch {}
    // Nijer decrypt (Baileys-er-i derivation): export na thakleo cholbe.
    const sign = Buffer.concat([Buffer.from(pollMsgId), Buffer.from(creatorJid),
        Buffer.from(voterJid), Buffer.from('Poll Vote'), Buffer.from([1])]);
    const key0 = crypto.createHmac('sha256', Buffer.alloc(32)).update(pollEncKey).digest();
    const decKey = crypto.createHmac('sha256', key0).update(sign).digest();
    const payload = Buffer.from(vote.encPayload), iv = Buffer.from(vote.encIv);
    const decipher = crypto.createDecipheriv('aes-256-gcm', decKey, iv);
    decipher.setAAD(Buffer.from(`${pollMsgId}\0${voterJid}`));
    decipher.setAuthTag(payload.subarray(payload.length - 16));
    const plain = Buffer.concat([decipher.update(payload.subarray(0, payload.length - 16)), decipher.final()]);
    // PollVoteMessage proto: field 1 repeated bytes (selectedOptions)
    const hashes = []; let i = 0;
    while (i < plain.length) {
        const tag = plain[i++]; if (tag !== 0x0a) break;
        let len = 0, shift = 0;
        while (i < plain.length) { const b = plain[i++]; len |= (b & 0x7f) << shift; shift += 7; if (!(b & 0x80)) break; }
        hashes.push(plain.subarray(i, i + len).toString('hex')); i += len;
    }
    return hashes;
}
// Poll vote ashle chupchap join/leave — group-e kono message na.
// Entry count poll-er vote count-ei live dekha jay.
async function handlePollVote(sock, message) {
    try {
        let m = message?.message || {};
        for (let d = 0; d < 5; d++) {
            const n = m.ephemeralMessage?.message || m.viewOnceMessage?.message ||
                m.viewOnceMessageV2?.message || m.deviceSentMessage?.message;
            if (!n) break; m = n;
        }
        const upd = m.pollUpdateMessage;
        if (!upd?.vote || !upd.pollCreationMessageKey?.id) return false;
        const chatId = message.key?.remoteJid;
        if (!chatId?.endsWith('@g.us')) return false;
        rearmGiveawayTimers(sock);
        const ga = F.getCfg(chatId).giveaway;
        if (!ga?.open || ga.pollMsgId !== upd.pollCreationMessageKey.id || !ga.pollSecret) return false;
        const pollEncKey = Buffer.from(ga.pollSecret, 'base64');
        const creators = [...new Set([normJid(sock?.user?.id), normJid(sock?.user?.lid),
            normJid(upd.pollCreationMessageKey.participant),
            normJid(upd.pollCreationMessageKey.participantAlt)].filter(Boolean))];
        const voters = [...new Set([message.key.participant, message.key.participantAlt,
            message.key.remoteJidAlt].map(normJid).filter(j => j && !j.endsWith('@g.us')))];
        let selected = null, voterId = voters[0] || '';
        outer: for (const creatorJid of creators) for (const voterJid of voters) {
            try { selected = decryptGaVote(upd.vote, pollEncKey, ga.pollMsgId, creatorJid, voterJid); voterId = voterJid; break outer; }
            catch {}
        }
        if (!selected) { console.warn('[GROUP5] giveaway poll vote decrypt fail'); return true; }
        // Entry key: LID prefer (baki flow-r moto), na hole vote-er jid
        const entryId = voters.find(j => j.endsWith('@lid')) || voterId;
        const altJid = voters.find(j => j.endsWith('@s.whatsapp.net'));
        if (selected.includes(gaOptionHash(GA_JOIN_OPTION)))
            F.setCfg(chatId, c => F.giveawayJoin(c, entryId, message.pushName || '', altJid));
        else F.setCfg(chatId, c => F.giveawayLeave(c, entryId));
        await gaEditEntryCount(sock, chatId);
        return true;
    } catch (e) { console.warn('[GROUP5] giveaway poll vote:', e.message); return false; }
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
                    // Purano group watermark boshe geche — socket wrap
                    // abar bosale double hobe, tai flag diye ekta-i rakha.
                    await sock.sendMessage(chatId,
                        { image: out, caption: msg.imageMessage.caption || '', __mahiruWatermarked: true });
                    await del();
                    return true;
                }
            }
        }
    } catch (e) { console.warn('[GROUP5]', e.message); }
    return false;
}
module.exports = { handle, onGroupMessage, startGiveaway, endGiveaway, cancelGiveaway, gaText, handlePollVote, GA_JOIN_OPTION, GA_NO_OPTION, gaOptionHash, decryptGaVote, deliverPrize, resolveWinnerJid, rearmGiveawayTimers };
