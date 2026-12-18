'use strict';
/**
 * Mahiru <-> Watchdog (@MSKWatchbot) bridge (Msk 2026-12-18).
 *
 * Watchdog shudhu request/display kore; asol kaj Mahiru WhatsApp
 * side-e hoy: backup/restore, order Accept/Reject, payment
 * Accept/Cancel, buyer message, delivery, broadcast, update.
 *
 * Watchdog theke queue ashar 2 poth (dutai support):
 *  1. Heartbeat POST-er response body-te queue JSON.
 *  2. Heartbeat payload-e deoa callback_url-e watchdog POST kore
 *     (primary port-er eki HTTP server, lib/videoStickerServer).
 * Callback URL-e secret thake (webhook URL theke derived), tai
 * alada token watchdog-ke jante hoy na. Secret kokhono log/report-e na.
 *
 * Buyer-er number/JID watchdog-e jay na — shudhu order_id + bot nam;
 * decision ferot ashle Mahiru nijer scoped shop data theke buyer
 * khuje message pathay. Main/sub data alada scope-ei thake.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { formatDhaka } = require('./timeFormat');

const ROOT = path.resolve(__dirname, '..');
// Shesh backup data/-te: .mahiru-backup hourly cleanup-e muche jay,
// restore_last-er jonno file-ta thakte hobe.
const BACKUP_DIR = path.join(ROOT, 'data');
const LAST_BACKUP_FILE = path.join(BACKUP_DIR, 'watchdog-last-backup.json.gz');
const LAST_BACKUP_META = path.join(BACKUP_DIR, 'watchdog-last-backup.json');
const STATE_FILE = path.join(ROOT, 'data', 'watchdog-bridge.json');
const MAX_FILE_BYTES = 20 * 1024 * 1024;

let getMainSock = () => null;
let updateRunning = false;
let restoreRunning = false;
const fileStore = new Map(); // id -> {buffer,fileName,mime,expires}
const lastEventSent = new Map(); // dedupe key -> ts

function setMainSocketGetter(fn) { if (typeof fn === 'function') getMainSock = fn; }
function mainSock() { try { return getMainSock() || null; } catch { return null; } }

function webhookUrl() { return String(process.env.WATCHDOG_WEBHOOK_URL || '').trim(); }
function callbackSecret() {
    const url = webhookUrl();
    if (!url) return null;
    return crypto.createHash('sha256').update(url + '|mahiru-watchdog-callback').digest('hex').slice(0, 40);
}
function publicPort() {
    return String(process.env.SERVER_PORT || process.env.PORT || '30420').trim();
}
function isPrivateIp(ip) {
    return /^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(String(ip || ''));
}
function isAltareHost() {
    const host = String(process.env.HOST_PROVIDER || process.env.HOSTNAME || '').toLowerCase();
    let osHost = '';
    try { osHost = require('os').hostname().toLowerCase(); } catch {}
    return host.includes('altare') || osHost.includes('altare') ||
        Boolean(process.env.ALTARE || process.env.ALTARE_ENV);
}
function publicBase() {
    const env = String(process.env.WATCHDOG_PUBLIC_BASE || process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
    if (env) return env;
    const port = publicPort();
    // Live check 2026-12-18 (bikal 5:54): backup request queue
    // Mahiru-te pouchayni. Panel-er SERVER_IP container-er bhetorer
    // private IP hole callback_url oi private address-e jeto, jeta
    // Telebot Creator theke kokhonoi pouchano jay na — queue hariye
    // jeto. Tai Altare hole allocation host-i age, SERVER_IP pore
    // (tao shudhu public hole). Owner-ke alada env bosate hobe na.
    // HOST_PROVIDER export startup-e na thakle isAltareHost() false
    // hote pare, tokhon callback_url faka jeto ar watchdog queue
    // Mahiru-te pouchatoi na (live 2026-12-18 sondhya backup
    // asheni). Panel env ba primary port 30420 thaklei Altare
    // allocation host dhore nao — owner-ke env bosate hobe na.
    const panelEnv = Boolean(process.env.SERVER_MEMORY || process.env.SERVER_DISK ||
        process.env.P_SERVER_UUID || process.env.SERVER_PORT);
    if (isAltareHost() || panelEnv || port === '30420') {
        return 'http://sg-sgp06.altare.global:' + port;
    }
    const ip = String(process.env.SERVER_IP || '').trim();
    if (ip && port && ip !== '0.0.0.0' && !isPrivateIp(ip)) return 'http://' + ip + ':' + port;
    return null;
}
function callbackHost() {
    const base = publicBase();
    return base ? base.replace(/^https?:\/\//, '') : null;
}
function callbackUrl() {
    const base = publicBase(); const secret = callbackSecret();
    return base && secret ? base + '/watchdog-callback/' + secret : null;
}
function registerFile(buffer, fileName, mime, ttlMs = 24 * 3600e3) {
    if (!Buffer.isBuffer(buffer) || !buffer.length) return null;
    const id = crypto.randomBytes(12).toString('hex');
    fileStore.set(id, { buffer, fileName: String(fileName || 'file'), mime: String(mime || 'application/octet-stream'), expires: Date.now() + ttlMs });
    for (const [k, v] of fileStore) if (v.expires < Date.now()) fileStore.delete(k);
    const base = publicBase(); const secret = callbackSecret();
    return base && secret ? base + '/watchdog-file/' + id + '/' + secret : null;
}

async function postEvent(payload) {
    const url = webhookUrl();
    if (!url) return false;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ callback_url: callbackUrl(), ...payload }),
            signal: ctrl.signal,
        });
        const text = await res.text().catch(() => '');
        // Diagnostic log (secret/body content na): queue_poll ba
        // backup event-er response-e queue elo kina log-e bojha jabe.
        if (payload && (payload.event === 'queue_poll' || payload.event === 'backup')) {
            let keys = '';
            try { keys = Object.keys(JSON.parse(text || '{}')).join(','); } catch { keys = '(json na, ' + text.length + ' byte)'; }
            console.log('[WATCHDOG]', payload.event, 'response:', res.status, 'keys:', keys || '(faka)');
        }
        if (text) {
            try {
                const body = JSON.parse(text);
                if (body && typeof body === 'object' && hasQueues(body)) {
                    // Response-e queue ashle process koro, kintu ei
                    // event-er response diye abar loop na.
                    setImmediate(() => processQueues(body).catch(() => {}));
                }
            } catch {}
        }
        if (!res.ok) console.warn('[WATCHDOG] event fail:', payload && payload.event, res.status);
        return res.ok;
    } catch (e) {
        console.warn('[WATCHDOG] event pathano jayni:', payload && payload.event, e.message);
        return false;
    } finally { clearTimeout(timer); }
}

function dedupe(key, ms) {
    const now = Date.now();
    if (now - (lastEventSent.get(key) || 0) < ms) return true;
    lastEventSent.set(key, now);
    if (lastEventSent.size > 200) for (const [k, ts] of lastEventSent) if (now - ts > 3600e3) lastEventSent.delete(k);
    return false;
}

function notifyOwner(text) {
    try { void require('./telegramControl').sendTelegramNotice(text, null, { force: true }); } catch {}
}

/* ---------- bot nam / scope ---------- */
function botLabelForSlot(slot) {
    if (!slot) return 'Main Bot';
    try {
        const b = require('./subBots').listSubBots().find(x => x.slot === Number(slot));
        if (b && b.name) return String(b.name).slice(0, 60);
    } catch {}
    return 'Sub Bot ' + slot;
}
function subBotNames() {
    try {
        const names = require('./subBots').listSubBots()
            .filter(b => b.status !== 'empty')
            .map(b => botLabelForSlot(b.slot));
        // Ek-i nam dubar jabe na (live status-e MSKBRO dubar
        // dekha geche 2026-12-18).
        return [...new Set(names)];
    } catch { return []; }
}
function subBotDetail() {
    try {
        return require('./subBots').listSubBots()
            .filter(b => b.status !== 'empty')
            .map(b => ({ name: botLabelForSlot(b.slot), slot: b.slot }));
    } catch { return []; }
}
function scopeForBot(bot) {
    const name = String(bot || '').trim();
    if (!name || /^main/i.test(name)) return { scope: 'main', slot: null, label: 'Main Bot' };
    const m = name.match(/sub(?:\s*bot)?\s*#?(\d+)/i);
    try {
        const list = require('./subBots').listSubBots().filter(b => b.status !== 'empty');
        const byName = list.find(b => botLabelForSlot(b.slot).toLowerCase() === name.toLowerCase());
        if (byName) return { scope: 'sub:' + byName.slot, slot: byName.slot, label: botLabelForSlot(byName.slot) };
        if (m) {
            const slot = Number(m[1]);
            // Watchdog-e nam na thakle "Sub Bot 1" mane list-er 1st
            // sub-bot hote pare, abar slot 1-o hote pare: slot thakle
            // slot-i, na thakle list-er oi position.
            if (list.some(b => b.slot === slot)) return { scope: 'sub:' + slot, slot, label: botLabelForSlot(slot) };
            const nth = list[slot - 1];
            if (nth) return { scope: 'sub:' + nth.slot, slot: nth.slot, label: botLabelForSlot(nth.slot) };
            return { scope: 'sub:' + slot, slot, label: botLabelForSlot(slot) };
        }
    } catch {}
    return { scope: 'main', slot: null, label: 'Main Bot' };
}
function sockForScope(slot) {
    if (!slot) return mainSock();
    try { return require('./subBots').getSubBotSocket(slot); } catch { return null; }
}
function sockReady(sock) { return Boolean(sock && sock.user && sock.__mahiruConnectionState === 'open'); }

/* ---------- state (dedupe + buyer outbox) ---------- */
function loadState() {
    try {
        const d = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
        return {
            processed: Array.isArray(d.processed) ? d.processed : [],
            outbox: Array.isArray(d.outbox) ? d.outbox : [],
            failNotify: d.failNotify && typeof d.failNotify === 'object' ? d.failNotify : {},
        };
    } catch { return { processed: [], outbox: [], failNotify: {} }; }
}
function saveState(d) {
    try {
        fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
        fs.writeFileSync(STATE_FILE, JSON.stringify(d));
    } catch {}
}

/* ---------- backup / restore ---------- */
async function notifyBackup(buffer, fileName, label) {
    try {
        fs.mkdirSync(BACKUP_DIR, { recursive: true });
        fs.writeFileSync(LAST_BACKUP_FILE, buffer);
        fs.writeFileSync(LAST_BACKUP_META, JSON.stringify({ at: new Date().toISOString(), fileName, label: label || '' }));
    } catch {}
    const url = registerFile(buffer, fileName, 'application/gzip');
    // Owner-er niom: backup file watchdog chat-ei document hisebe
    // asbe, shudhu event/link na. Tai event-e sposhto send_document
    // nirdesh + download URL, ar file choto hole base64-o jabe jate
    // watchdog URL fetch na korei file pathate pare.
    const base64 = buffer.length <= 2 * 1024 * 1024 ? buffer.toString('base64') : null;
    const payload = {
        event: 'backup',
        action: 'send_document',
        send_document: true,
        backup_time: formatDhaka(),
        backup_file: fileName,
        file_name: fileName,
        backup_url: url,
        file_url: url,
        document_url: url,
        document: url,
        caption: '💾 WhatsApp Bot Backup\nসময়: ' + formatDhaka(),
        size: buffer.length,
        ...(base64
            ? { backup_base64: base64, content_base64: base64, file_base64: base64 }
            : {}),
    };
    let delivered = await postEvent(payload);
    if (!delivered && base64) {
        // Boro base64 payload webhook-e atke gele URL-only event
        // abar pathao — watchdog file URL theke document pathabe.
        const { backup_base64, content_base64, file_base64, ...urlOnly } = payload;
        delivered = await postEvent(urlOnly);
    }
    if (!delivered) console.warn('[WATCHDOG] backup event watchdog-e pouchayni:', fileName);
    else console.log('[WATCHDOG] backup event watchdog-e pathano hoyeche:', fileName);
    return url;
}

async function doBackup(label = 'Watchdog') {
    console.log('[WATCHDOG] backup request paoa geche (' + label + ') — backup toiri hochhe');
    const { buffer, fileName } = await require('../commands/backup').createTelegramBackup();
    console.log('[WATCHDOG] backup toiri hoyeche:', fileName, buffer.length, 'byte — watchdog-e pathano hochhe');
    const url = await notifyBackup(buffer, fileName, label);
    // File owner-er Telegram-eo jabe (ager niom), watchdog URL fetch
    // korte na parleo file hariye jabe na.
    try {
        await require('./backupCleanup').sendBackupToTelegram(buffer, fileName, '💾 Mahiru ' + label + ' Backup');
    } catch (e) { console.warn('[WATCHDOG] backup Telegram copy warning:', e.message); }
    notifyOwner('💾 Watchdog backup তৈরি হয়েছে।\nFile: ' + fileName + '\nসময়: ' + formatDhaka());
    return { ok: true, fileName, url: Boolean(url) };
}

async function fetchBytes(url) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 60000);
    try {
        const res = await fetch(url, { signal: ctrl.signal });
        if (!res.ok) throw new Error('download fail (' + res.status + ')');
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > MAX_FILE_BYTES) throw new Error('file 20 MB-এর বেশি');
        return buf;
    } finally { clearTimeout(timer); }
}

async function telegramFileBytes(fileId) {
    const tokens = [process.env.WATCHDOG_TG_BOT_TOKEN, process.env.BACKUP_TG_BOT_TOKEN, process.env.TELEGRAM_BOT_TOKEN]
        .map(t => String(t || '').trim()).filter(Boolean);
    let lastErr = null;
    for (const token of tokens) {
        try {
            const r = await fetch('https://api.telegram.org/bot' + token + '/getFile?file_id=' + encodeURIComponent(fileId));
            const j = await r.json().catch(() => null);
            const fp = j && j.ok && j.result && j.result.file_path;
            if (!fp) { lastErr = new Error('Telegram file পাওয়া যায়নি'); continue; }
            return await fetchBytes('https://api.telegram.org/file/bot' + token + '/' + fp);
        } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('Telegram file download হয়নি');
}

async function doRestore(buffer, sourceLabel) {
    if (restoreRunning) throw new Error('আরেকটা restore চলছে');
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('Restore file ফাঁকা');
    if (buffer.length > MAX_FILE_BYTES) throw new Error('Restore file 20 MB-এর বেশি');
    const backupCmd = require('../commands/backup');
    const info = backupCmd.inspectBackupBuffer(buffer);
    if (info.kind !== 'plain') {
        throw new Error('এই file encrypted/full backup — key ছাড়া watchdog থেকে restore হবে না। Telegram control থেকে key দিয়ে restore করুন।');
    }
    restoreRunning = true;
    try {
        // Safety backup age (local + Telegram copy), tarpor restore.
        try {
            const safety = await backupCmd.createTelegramBackup();
            fs.mkdirSync(BACKUP_DIR, { recursive: true });
            fs.writeFileSync(path.join(BACKUP_DIR, 'watchdog-pre-restore.json.gz'), safety.buffer);
            await require('./backupCleanup').sendBackupToTelegram(safety.buffer,
                'Mahiru-PreRestore-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json.gz',
                '🛡️ Pre-restore Safety Backup').catch(() => {});
        } catch (e) { console.warn('[WATCHDOG] safety backup warning:', e.message); }
        const result = backupCmd.restoreBackupBuffer(buffer);
        const when = result.createdAt ? formatDhaka(result.createdAt) : 'জানা নেই';
        notifyOwner('♻️ Watchdog থেকে restore সফল হয়েছে (' + sourceLabel + ')।\nBackup-এর তারিখ: ' + when + '\nBot restart হচ্ছে।');
        await postEvent({ event: 'backup', backup_time: formatDhaka(), backup_file: 'Restore সম্পন্ন — ' + sourceLabel });
        setTimeout(() => { try { require('./selfRestart').selfRestart({ reason: 'watchdog-restore' }); } catch { process.exit(0); } }, 1500);
        return { ok: true, createdAt: result.createdAt };
    } finally { restoreRunning = false; }
}

async function doRestoreLast() {
    if (!fs.existsSync(LAST_BACKUP_FILE)) throw new Error('শেষ backup Mahiru-তে নেই — আগে watchdog থেকে Backup নিন');
    return doRestore(fs.readFileSync(LAST_BACKUP_FILE), 'শেষ backup');
}

async function doRestoreFile(item) {
    let buffer = null;
    const b64 = item.content_base64 || item.file_base64 || item.base64;
    if (b64) buffer = Buffer.from(String(b64), 'base64');
    else if (item.file_url || item.url) buffer = await fetchBytes(String(item.file_url || item.url));
    else if (item.file_id) buffer = await telegramFileBytes(String(item.file_id));
    else throw new Error('Restore file-এর তথ্য নেই');
    return doRestore(buffer, 'পাঠানো file');
}

/* ---------- order / payment ---------- */
async function notifyOrderProof(order, { sock, buffer, media } = {}) {
    if (!webhookUrl() || !order) return false;
    const slot = order.slot || (sock && sock.__mahiruSlot) || null;
    const bot = botLabelForSlot(slot);
    let screenshotUrl = null;
    if (buffer && buffer.length && media) {
        screenshotUrl = registerFile(buffer, media.fileName || ('proof-' + order.id + '.jpg'), media.mime || 'image/jpeg');
    }
    const base = {
        bot,
        order_id: order.id,
        buyer: order.buyerLabel && order.buyerLabel !== '@user' ? order.buyerLabel : 'একজন member',
        item: order.itemName,
        amount: order.price,
        time: formatDhaka(order.proofAt || order.at),
    };
    await postEvent({ event: 'order', ...base, screenshot_url: screenshotUrl });
    if (media) {
        await postEvent({ event: 'payment_screenshot', ...base, screenshot_url: screenshotUrl, photo_url: screenshotUrl, image_url: screenshotUrl });
    }
    return true;
}

async function sendBuyer(slot, target, content) {
    const sock = sockForScope(slot);
    if (!sockReady(sock)) return false;
    await sock.sendMessage(target, content);
    return true;
}

async function queueBuyerMessage(slot, target, text) {
    if (await sendBuyer(slot, target, { text }).catch(() => false)) return true;
    const d = loadState();
    d.outbox.push({ slot: slot || null, target, text, at: Date.now() });
    d.outbox = d.outbox.slice(-100);
    saveState(d);
    return false;
}

async function flushOutbox() {
    const d = loadState();
    if (!d.outbox.length) return;
    const keep = [];
    for (const m of d.outbox) {
        if (Date.now() - m.at > 7 * 24 * 3600e3) continue;
        const ok = await sendBuyer(m.slot, m.target, { text: m.text }).catch(() => false);
        if (!ok) keep.push(m);
    }
    if (keep.length !== d.outbox.length) { d.outbox = keep; saveState(d); }
}

async function handleOrderDecision(item) {
    const { scope, slot, label } = scopeForBot(item.bot || item.bot_name);
    const oid = String(item.order_id || item.id || '').trim();
    // Khali/placeholder order entry (order_id chara) nirobe bad —
    // live 2026-12-18 rate proti minute owner-ke error spam hochhilo.
    if (!oid) { console.log('[WATCHDOG] khali order entry bad deoa holo (order_id nei)'); return { ok: true, skipped: 'empty-order' }; }
    const shop = require('./shop');
    const { runWithScope } = require('./botScope');
    return runWithScope(scope, async () => {
        const order = shop.getOrder(oid);
        if (!order) throw new Error('Order পাওয়া যায়নি: ' + oid + ' (' + label + ')');
        const decision = String(item.decision || item.action || item.status || '').toLowerCase();
        const target = String(order.buyerJid || '').endsWith('@s.whatsapp.net') ? order.buyerJid : order.chatId;
        let updated = order;
        let buyerText = String(item.buyer_message || item.message || '').trim();
        if (/accept|approve|paid|confirm/.test(decision)) {
            if (order.status === 'pending') updated = shop.setOrderStatus(oid, 'paid', item.payment_method || '');
            if (!buyerText) {
                const when = String(item.delivery_time || item.delivery || '').trim();
                buyerText = '✅ আপনার order accept হয়েছে — ' + oid + '\n• Item: ' + order.itemName +
                    (when ? '\n• Delivery: ' + when : '');
            }
        } else if (/reject|cancel|decline/.test(decision)) {
            if (order.status !== 'delivered') updated = shop.setOrderStatus(oid, 'cancelled');
            if (!buyerText) {
                const reason = String(item.reason || item.cancel_reason || '').trim();
                buyerText = '❌ আপনার order cancel হয়েছে — ' + oid + '\n• Item: ' + order.itemName +
                    (reason ? '\n• কারণ: ' + reason : '');
            }
        } else if (/deliver/.test(decision)) {
            return handleDelivery({ ...item, order_id: oid, bot: label });
        } else {
            throw new Error('Order decision বোঝা যায়নি: ' + decision);
        }
        const sent = await queueBuyerMessage(slot, target, buyerText);
        notifyOwner('🛒 Watchdog order ' + oid + ' (' + label + '): ' + updated.status + (sent ? '' : ' — buyer message পরে যাবে (bot connected হলে)'));
        return { ok: true, order_id: oid, status: updated.status, buyer_message_sent: sent };
    });
}

async function handleDelivery(item) {
    const { scope, slot, label } = scopeForBot(item.bot || item.bot_name);
    const oid = String(item.order_id || item.id || '').trim();
    const shop = require('./shop');
    const { runWithScope } = require('./botScope');
    return runWithScope(scope, async () => {
        const order = oid ? shop.getOrder(oid) : null;
        const target = order
            ? (String(order.buyerJid || '').endsWith('@s.whatsapp.net') ? order.buyerJid : order.chatId)
            : String(item.buyer || item.chat_id || item.target || '');
        if (!target) throw new Error('Delivery-র buyer পাওয়া যায়নি');
        const text = String(item.content || item.text || item.message || '').trim();
        let buffer = null;
        const b64 = item.content_base64 || item.file_base64 || item.base64;
        if (b64) buffer = Buffer.from(String(b64), 'base64');
        else if (item.file_url || item.url) buffer = await fetchBytes(String(item.file_url || item.url));
        else if (item.file_id) buffer = await telegramFileBytes(String(item.file_id));
        const sock = sockForScope(slot);
        if (!sockReady(sock)) throw new Error(label + ' connected নেই — delivery পরে আবার চেষ্টা করুন');
        const mime = String(item.mime || item.mimetype || '');
        const kind = String(item.kind || item.type || '').toLowerCase();
        if (buffer && buffer.length) {
            const caption = text || ('📦 Delivery' + (oid ? ' — ' + oid : ''));
            const content = kind === 'photo' || kind === 'image' || mime.startsWith('image/')
                ? { image: buffer, caption }
                : kind === 'video' || mime.startsWith('video/')
                    ? { video: buffer, caption }
                    : { document: buffer, mimetype: mime || 'application/octet-stream', fileName: String(item.file_name || item.fileName || 'delivery'), caption };
            await sock.sendMessage(target, content);
        } else if (text) {
            await sock.sendMessage(target, { text: '📦 *Delivery' + (oid ? ' — ' + oid : '') + '*\n\n' + text });
        } else if (order) {
            // Watchdog theke content na ashle item-er preset delivery.
            const { deliverOrder } = require('../commands/shop');
            const r = await deliverOrder(sock, order, null);
            notifyOwner('📦 Watchdog delivery ' + oid + ' (' + label + '): ' + r.sentWhat);
            return { ok: true, order_id: oid, delivered: r.sentWhat };
        } else {
            throw new Error('Delivery content নেই');
        }
        if (order && order.status !== 'delivered') shop.setOrderStatus(oid, 'delivered');
        notifyOwner('📦 Watchdog delivery সম্পন্ন' + (oid ? ' — ' + oid : '') + ' (' + label + ')');
        return { ok: true, order_id: oid || null, delivered: buffer ? 'file' : 'text' };
    });
}

/* ---------- broadcast ---------- */
async function broadcastToSock(sock, label, text) {
    if (!sockReady(sock) || typeof sock.groupFetchAllParticipating !== 'function') {
        return { label, ok: false, sent: 0, groups: 0, reason: 'connected নেই' };
    }
    const participating = await sock.groupFetchAllParticipating().catch(() => ({}));
    const groups = Object.keys(participating || {}).filter(j => j.endsWith('@g.us'));
    let sent = 0;
    for (let i = 0; i < groups.length; i++) {
        try { await sock.sendMessage(groups[i], { text }); sent++; } catch {}
        if (i < groups.length - 1) await new Promise(r => setTimeout(r, 1000));
    }
    return { label, ok: sent > 0, sent, groups: groups.length };
}

async function handleBroadcast(item) {
    const text = String(item.text || item.message || item.content || '').trim().slice(0, 3500);
    if (!text) throw new Error('Broadcast লেখা নেই');
    const targetRaw = String(item.target || item.scope || item.to || 'main').toLowerCase();
    const wanted = [].concat(item.bots || item.sub_bots || item.selected || []).map(String);
    const results = [];
    const doMain = targetRaw === 'main' || targetRaw === 'all' || targetRaw.includes('main') || wanted.some(w => /^main/i.test(w));
    const doSubs = targetRaw === 'all' || targetRaw === 'sub' || targetRaw === 'subs' || targetRaw.includes('sub') || wanted.length > 0;
    if (doMain) results.push(await broadcastToSock(mainSock(), 'Main Bot', text));
    if (doSubs) {
        let list = [];
        try { list = require('./subBots').listSubBots().filter(b => b.status !== 'empty'); } catch {}
        for (const b of list) {
            const label = botLabelForSlot(b.slot);
            if (wanted.length && !wanted.some(w => w.toLowerCase() === label.toLowerCase() || scopeForBot(w).slot === b.slot)) continue;
            results.push(await broadcastToSock(sockForScope(b.slot), label, text));
        }
    }
    const summary = results.map(r => r.label + ': ' + r.sent + '/' + r.groups + ' group').join('\n');
    notifyOwner('📢 Watchdog broadcast সম্পন্ন।\n' + (summary || 'কোনো bot পাওয়া যায়নি'));
    return { ok: results.some(r => r.ok), results };
}

/* ---------- update ---------- */
async function handleUpdate() {
    if (updateRunning) throw new Error('আরেকটা update চলছে');
    const sock = mainSock();
    if (!sockReady(sock)) throw new Error('Main Bot connected নেই — update করা যায়নি');
    const number = String(require('../settings').ownerNumber || '').replace(/\D/g, '');
    if (!number) throw new Error('Owner number set নেই');
    const chatId = number + '@s.whatsapp.net';
    updateRunning = true;
    try {
        notifyOwner('🔄 Watchdog থেকে update শুরু হয়েছে।');
        await require('../commands/update')(sock, chatId, {
            key: { remoteJid: chatId, fromMe: true, id: 'watchdog-update-' + Date.now() },
            message: { conversation: '.update' },
        });
        return { ok: true };
    } finally { updateRunning = false; }
}

/* ---------- queue processing ---------- */
function hasQueues(body) {
    if (!body || typeof body !== 'object') return false;
    if (['data', 'result', 'payload'].some(k => hasQueues(body[k]))) return true;
    return ['backups', 'backup_queue', 'orders', 'order_queue', 'decisions', 'buyer_messages',
        'delivery_queue', 'broadcast_queue', 'queue', 'items', 'update_request', 'broadcast']
        .some(k => body[k] !== undefined && body[k] !== false && body[k] !== null &&
            !(Array.isArray(body[k]) && !body[k].length));
}

function normalizeItems(payload) {
    const items = [];
    const push = (v, kindHint) => {
        if (v === null || v === undefined || v === false) return;
        if (Array.isArray(v)) { v.forEach(x => push(x, kindHint)); return; }
        if (typeof v === 'string') { items.push({ type: v, _kind: kindHint }); return; }
        if (typeof v === 'object') {
            // Khali {} placeholder entry queue-te ele nirobe bad.
            if (!Object.keys(v).length) return;
            items.push({ ...v, _kind: kindHint || v._kind });
        }
    };
    if (Array.isArray(payload)) { push(payload); return items; }
    if (!payload || typeof payload !== 'object') return items;
    // Nested wrapper ({data:{backups:[...]}} / {result:{...}}) eleo
    // bhetorer queue ber kore nao, request hariye jabe na.
    for (const key of ['data', 'result', 'payload']) {
        if (payload[key] && typeof payload[key] === 'object') items.push(...normalizeItems(payload[key]));
    }
    if (payload.backup_queue === true || payload.backups === true) items.push({ type: 'backup_request', _kind: 'backup' });
    push(payload.backups, 'backup');
    push(payload.backup_queue, 'backup');
    push(payload.orders, 'order');
    push(payload.order_queue, 'order');
    push(payload.decisions, 'order');
    push(payload.buyer_messages, 'buyer_message');
    push(payload.delivery_queue, 'delivery');
    push(payload.broadcast_queue, 'broadcast');
    push(payload.queue);
    push(payload.items);
    if (payload.broadcast && typeof payload.broadcast === 'object') push(payload.broadcast, 'broadcast');
    if (payload.update_request) items.push({ type: 'update_request' });
    if (payload.type || payload.action || payload.event) {
        const t = String(payload.type || payload.action || payload.event);
        if (/backup|restore|order|payment|delivery|broadcast|update|buyer/.test(t) && !items.length) items.push({ ...payload });
    }
    return items;
}

async function dispatch(item) {
    const rawType = String(item.type || item.action || item.event || '').trim();
    const type = rawType.toLowerCase();
    const kind = String(item._kind || '').toLowerCase();
    if (['backup_request', 'backup', 'backup_now', 'create_backup', 'do_backup', 'now_backup'].includes(type) ||
        (kind === 'backup' && !type)) return doBackup('Watchdog');
    if (type === 'restore_last') return doRestoreLast();
    if (type.startsWith('restore_file')) {
        const fileId = type.includes('|') ? type.split('|')[1] : item.file_id;
        return doRestoreFile({ ...item, file_id: fileId || item.file_id });
    }
    if (type === 'update_request' || type === 'update') return handleUpdate();
    if (kind === 'broadcast' || type === 'broadcast') return handleBroadcast(item);
    if (kind === 'delivery' || type === 'delivery' || type === 'deliver') return handleDelivery(item);
    if (kind === 'buyer_message' || type === 'buyer_message') {
        const { slot } = scopeForBot(item.bot || item.bot_name);
        const oid = String(item.order_id || '').trim();
        let target = String(item.chat_id || item.target || '');
        if (!target && oid) {
            const { scope } = scopeForBot(item.bot || item.bot_name);
            const order = require('./botScope').runWithScope(scope, () => require('./shop').getOrder(oid));
            if (order) target = String(order.buyerJid || '').endsWith('@s.whatsapp.net') ? order.buyerJid : order.chatId;
        }
        // Target chara buyer_message entry nirobe bad — owner-ke
        // error spam noy (live 2026-12-18 rat).
        if (!target) { console.log('[WATCHDOG] target chara buyer_message entry bad deoa holo'); return { ok: true, skipped: 'empty-buyer-message' }; }
        const sent = await queueBuyerMessage(slot, target, String(item.text || item.message || ''));
        return { ok: true, buyer_message_sent: sent };
    }
    if (kind === 'order' || /order|payment/.test(type)) return handleOrderDecision(item);
    throw new Error('Watchdog queue item বোঝা যায়নি: ' + (rawType || kind || 'unknown'));
}

async function processQueues(payload) {
    const items = normalizeItems(payload);
    if (items.length) console.log('[WATCHDOG] queue elo:', items.map(i => i.type || i._kind).join(','));
    const results = [];
    const state = loadState();
    for (const item of items) {
        const qid = item.queue_id || item.qid || item.uuid || null;
        if (qid && state.processed.includes(String(qid))) {
            results.push({ ok: true, skipped: 'duplicate', queue_id: qid });
            continue;
        }
        try {
            const r = await dispatch(item);
            results.push({ ok: true, type: item.type || item._kind, ...r });
            // Shudhu success holei processed: fail hole porer poll-e
            // eki request abar chesta hobe, hariye jabe na.
            if (qid) { state.processed.push(String(qid)); state.processed = state.processed.slice(-500); saveState(state); }
        } catch (e) {
            results.push({ ok: false, type: item.type || item._kind, error: e.message });
            // Ek-i byartho kaj proti poll-e owner-ke spam noy:
            // eki error 30 minute-e ekbar-i janano hobe.
            const sig = (item.type || item._kind || '') + '|' + e.message;
            const now = Date.now();
            if (now - Number(state.failNotify[sig] || 0) > 30 * 60 * 1000) {
                state.failNotify[sig] = now;
                saveState(state);
                notifyOwner('⚠️ Watchdog কাজ ব্যর্থ: ' + (item.type || item._kind || '') + '\n' + e.message);
            }
            console.warn('[WATCHDOG] queue fail:', item.type || item._kind, e.message);
        }
    }
    return results;
}

/* ---------- heartbeat extras: session, Ryze, sub nam ---------- */
function sessionStatus() {
    try {
        const cls = require('./sessionGuard').classifySession(path.join(ROOT, 'session'));
        const ok = cls === 'registered' || cls === 'registered-incomplete';
        return { session_ok: ok, session_status: ok ? 'ok' : cls };
    } catch { return { session_ok: true, session_status: 'ok' }; }
}

async function ryzePing() {
    const port = Number(process.env.RYZE_PORT || 10001);
    const t0 = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3000);
    try {
        const res = await fetch('http://127.0.0.1:' + port + '/', { signal: ctrl.signal });
        await res.text().catch(() => '');
        return { ryze_status: 'connected', ryze_ping_ms: Date.now() - t0 };
    } catch {
        return { ryze_status: 'disconnected', ryze_ping_ms: null };
    } finally { clearTimeout(timer); }
}

let callbackHostLogged = false;
async function heartbeatExtras() {
    if (!callbackHostLogged) {
        callbackHostLogged = true;
        console.log('[WATCHDOG] callback host:', callbackHost() || '(nai — queue asbe na)');
    }
    const session = sessionStatus();
    const ryze = await ryzePing();
    if (!session.session_ok && !dedupe('session:' + session.session_status, 30 * 60e3)) {
        void postEvent({ event: 'session_corrupt', bot: 'Main Bot', session_ok: false, session_status: session.session_status });
    }
    if (ryze.ryze_status === 'connected') {
        // Proti heartbeat-ei, sob field name-e: watchdog jekono
        // name-e porleo ping pabe (live-e Ping: — dekha geche).
        void postEvent({
            event: 'ryze', ping_ms: ryze.ryze_ping_ms, ping: ryze.ryze_ping_ms,
            ryze_ping_ms: ryze.ryze_ping_ms, ryze_ping: ryze.ryze_ping_ms,
            ryze_status: 'connected',
        });
    }
    void flushOutbox().catch(() => {});
    const names = subBotNames();
    return {
        callback_url: callbackUrl(),
        callback_host: callbackHost(),
        // Proti heartbeat-ei queue chaowa: watchdog backup/order
        // queue thakle callback_url-e POST kore debe.
        request_queues: true,
        poll_queues: true,
        // Asol sub-bot nam sob sombhabbo field-e (live-e broadcast
        // card-e "Sub Bot 1" dekha geche, nam pouchayni).
        sub_bots: names,
        sub_bot_names: names,
        subbots: names,
        bot_names: ['Main Bot', ...names],
        bots_list: ['Main Bot', ...names],
        sub_bots_detail: subBotDetail(),
        ...session,
        ...ryze,
        ryze_ping: ryze.ryze_ping_ms,
        ping_ryze_ms: ryze.ryze_ping_ms,
    };
}

/* Queue poll: callback POST na pouchaleo proti minute-e watchdog-ke
 * jiggesh kore queue response-e neoa hobe (backup request hariye
 * jabe na). postEvent response-er queue nijei process kore. */
async function pollQueues() {
    if (!webhookUrl()) return false;
    console.log('[WATCHDOG] queue poll pathano hochhe (backup/order request ache kina)');
    return postEvent({ event: 'queue_poll', poll_queues: true, request_queues: true });
}

/* ---------- HTTP callback / file download (primary port) ---------- */
function sendJson(res, code, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
    res.end(body);
}

async function handleHttp(req, res, urlPath) {
    const secret = callbackSecret();
    if (!secret) return false;
    const cb = urlPath.match(/^\/watchdog-callback\/([a-f0-9]+)$/);
    if (cb) {
        if (cb[1] !== secret) { sendJson(res, 401, { ok: false }); return true; }
        // POST body charao GET/query diye queue ashle neoa hobe
        // (watchdog jekono poddhotite pathale request hariye na).
        let payload = {};
        const query = String(req.url || '').split('?')[1] || '';
        if (query) {
            const q = new URLSearchParams(query);
            for (const [k, v] of q) payload[k] = v;
            if (payload.payload) {
                try { payload = { ...payload, ...JSON.parse(payload.payload) }; } catch {}
            }
        }
        if (req.method === 'POST' || req.method === 'PUT') {
            const chunks = []; let total = 0;
            for await (const chunk of req) {
                total += chunk.length;
                if (total > 28 * 1024 * 1024) { req.destroy(); sendJson(res, 413, { ok: false }); return true; }
                chunks.push(chunk);
            }
            const raw = Buffer.concat(chunks).toString('utf8').trim();
            if (raw) {
                try { payload = { ...payload, ...JSON.parse(raw) }; }
                catch {
                    const q = new URLSearchParams(raw);
                    for (const [k, v] of q) payload[k] = v;
                }
            }
        }
        console.log('[WATCHDOG] callback elo:', req.method,
            normalizeItems(payload).map(i => i.type || i._kind).join(',') || '(queue nai)');
        const results = await processQueues(payload);
        sendJson(res, 200, { ok: true, results });
        return true;
    }
    const file = urlPath.match(/^\/watchdog-file\/([a-f0-9]+)\/([a-f0-9]+)$/);
    if (file) {
        if (file[2] !== secret) { sendJson(res, 401, { ok: false }); return true; }
        const entry = fileStore.get(file[1]);
        if (!entry || entry.expires < Date.now()) { sendJson(res, 404, { ok: false }); return true; }
        res.writeHead(200, {
            'Content-Type': entry.mime,
            'Content-Length': entry.buffer.length,
            'Content-Disposition': 'attachment; filename="' + entry.fileName.replace(/"/g, '') + '"',
        });
        res.end(entry.buffer);
        return true;
    }
    return false;
}

module.exports = {
    setMainSocketGetter, callbackUrl, callbackHost, publicBase, registerFile, postEvent,
    notifyBackup, doBackup, doRestore, doRestoreLast, doRestoreFile,
    notifyOrderProof, handleOrderDecision, handleDelivery, handleBroadcast,
    handleUpdate, processQueues, normalizeItems, hasQueues, heartbeatExtras,
    sessionStatus, ryzePing, botLabelForSlot, subBotNames, scopeForBot, handleHttp, pollQueues, publicPort,
};
