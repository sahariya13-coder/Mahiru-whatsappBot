/**
 * Mahiru Telegram control bot (owner only).
 * Polling getUpdates (no webhook needed on Wispbyte).
 * - /start /help /status /details /backup for the configured owner chat
 * - Send a Mahiru .json.gz backup file here to restore it (safety backup first)
 * Only BACKUP_TG_CHAT_ID (fallback TELEGRAM_CHAT_ID) is accepted; others ignored.
 */
const fs = require('fs');
const path = require('path');
const settings = require('../settings');
const { normalizeWhatsAppNumber, isValidWhatsAppNumber } = require('./phoneNumber');

const ROOT = path.resolve(__dirname, '..');
const STATE_DIR = path.join(ROOT, '.mahiru-backup');
const STATE_FILE = path.join(STATE_DIR, 'telegram-state.json');
const MAX_RESTORE_BYTES = 20 * 1024 * 1024; // Telegram Bot API download limit

let started = false;
let pendingBroadcast = null;
let pendingInput = null; // {kind}
let lastGroupList = [];
let lastOwnerList = [];
let lastSudoList = [];
let lastUserPick = []; // [{digits,label}] for inline pickers
let lastChatIds = []; // chatIds in last shown chat-list order (callback index)
let lastWaGroups = [];
let lastWaMembers = [];
let lastWaChatIds = [];
let pairingInfo = { code: null, qr: null, registered: null, updatedAt: 0, number: null };
// Tap-to-copy pairing code: <code> renders monospace in Telegram, tapping it copies.
// copy_text inline button (Bot API) copies on tap; stripped+retried if unsupported.
const escCode = (t) => String(t || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const pairingCodeText = (code) => `<code>${escCode(code)}</code>`;
const copyCodeButton = (code) => ({ text: '📋 Copy Code', copy_text: { text: String(code || '') } });
const stripCopyButtons = (keyboard) => {
    if (!keyboard?.inline_keyboard) return keyboard;
    const rows = keyboard.inline_keyboard.map(r => r.filter(b => !b.copy_text)).filter(r => r.length);
    return rows.length ? { inline_keyboard: rows } : undefined;
};
const hasCopyButton = (keyboard) => !!keyboard?.inline_keyboard?.some(r => r.some(b => b.copy_text));
function setPairingInfo(info = {}) {
    pairingInfo = { ...pairingInfo, ...info, updatedAt: Date.now() };
    return pairingInfo;
}
async function sendPairingToTelegram(info = {}) {
    setPairingInfo(info);
    const { token, chatId } = tgConfig();
    if (!token || !chatId) return false;
    try {
        if (pairingInfo.qr) {
            try {
                const QRCode = require('qrcode');
                const png = await QRCode.toBuffer(pairingInfo.qr, { width: 512, margin: 2 });
                const form = new FormData();
                form.append('chat_id', chatId);
                form.append('caption', '📱 Mahiru WhatsApp QR — WhatsApp > Linked Devices > Link a Device diye scan koro. Karo sathe share koro na!');
                form.append('photo', new Blob([png], { type: 'image/png' }), 'mahiru-qr.png');
                const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, { method: 'POST', body: form, signal: AbortSignal.timeout(30000) });
                if (res.ok) return true;
            } catch (e) { console.warn('[TG CONTROL] QR photo failed:', e.message); }
        }
        if (pairingInfo.code) {
            const pairBody = { chat_id: chatId, parse_mode: 'HTML',
                text: `🔑 Mahiru Pairing Code (code-e tap korlei copy hobe):\n${pairingCodeText(pairingInfo.code)}\n\nWhatsApp &gt; Settings &gt; Linked Devices &gt; Link a Device &gt; code-ta dao.\n⚠️ Code karo sathe share koro na!`,
                reply_markup: { inline_keyboard: [[copyCodeButton(pairingInfo.code)]] } };
            try { await tgApi(fetch, token, 'sendMessage', pairBody); }
            catch { await tgApi(fetch, token, 'sendMessage', { ...pairBody, reply_markup: undefined }); }
            return true;
        }
        if (info.loggedOut) {
            await tgApi(fetch, token, 'sendMessage', { chat_id: chatId,
                text: '🚨 Mahiru WhatsApp logged out! Notun pairing code/QR ashle ekhane pathano hobe. /pair diye status dekho.' });
            return true;
        }
    } catch (e) { console.warn('[TG CONTROL] Pairing send failed:', e.message); }
    return false;
}
let polling = false;

function tgConfig() {
    return {
        token: String(process.env.BACKUP_TG_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '').trim(),
        chatId: String(process.env.BACKUP_TG_CHAT_ID || process.env.TELEGRAM_CHAT_ID || '').trim()
    };
}

function readState() {
    try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) || {}; } catch { return {}; }
}
function writeState(state) {
    try {
        fs.mkdirSync(STATE_DIR, { recursive: true });
        const tmp = STATE_FILE + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, JSON.stringify(state));
        fs.renameSync(tmp, STATE_FILE);
    } catch (e) { console.warn('[TG CONTROL] State save warning:', e.message); }
}

async function tgApi(fetchImpl, token, method, body, timeoutMs = 30000) {
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {}),
        signal: AbortSignal.timeout(timeoutMs)
    });
    let payload = null;
    try { payload = await res.json(); } catch {}
    if (!res.ok || payload?.ok !== true) {
        throw new Error(payload?.description || `Telegram HTTP ${res.status}`);
    }
    return payload.result;
}

function fmtUptime(sec) {
    sec = Math.floor(sec);
    const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600),
        m = Math.floor(sec % 3600 / 60), s = sec % 60;
    return [d && d + 'd', h && h + 'h', m && m + 'm', s + 's'].filter(Boolean).join(' ') || '0s';
}

const recentLogs = [];
function sanitizeLog(text, max = 300) {
    return String(text || '')
        .replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot[REDACTED]')
        .replace(/\b\d{10,}\b/g, '[number]')
        .replace(/(KEY|TOKEN|SECRET|PASSWORD)\S*=\S+/gi, '$1=[REDACTED]')
        .slice(0, max);
}
function pushLog(level, args) {
    try {
        const line = args.map(a => a instanceof Error ? a.message : (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
        recentLogs.push(`[${new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Dhaka' })}] ${level}: ${sanitizeLog(line)}`);
        while (recentLogs.length > 20) recentLogs.shift();
    } catch {}
}
let logHooked = false;
function hookLogs() {
    if (logHooked) return; logHooked = true;
    for (const level of ['error', 'warn']) {
        const orig = console[level].bind(console);
        console[level] = (...args) => { pushLog(level.toUpperCase(), args); orig(...args); };
    }
}

function mainKeyboard() {
    return { inline_keyboard: [
        [{ text: '📊 Status', callback_data: 'status' }, { text: '📋 Details', callback_data: 'details' }],
        [{ text: '💾 Backup', callback_data: 'backup' }, { text: '♻️ Restore', callback_data: 'restore' }],
        [{ text: '👥 Groups', callback_data: 'groups' }, { text: '🏓 Ping', callback_data: 'ping' }],
        [{ text: '🧾 Logs', callback_data: 'logs' }, { text: '🔐 Mode', callback_data: 'mode' }],
        [{ text: '📢 Broadcast', callback_data: 'broadcast' }, { text: '🏆 Top Commands', callback_data: 'topcmd' }],
        [{ text: '🚫 Ban List', callback_data: 'banlist' }, { text: '📞 Anticall', callback_data: 'anticall' }],
        [{ text: '🔄 Restart', callback_data: 'restart' }, { text: '⬆️ Update', callback_data: 'update' }],
        [{ text: '⚙️ All Toggles', callback_data: 'toggles' }, { text: '👑 Owner Commands', callback_data: 'owner' }],
        [{ text: '🔑 Pairing / QR', callback_data: 'pair' }, { text: '🤖 Sub-Bots', callback_data: 'subbots' }],
        [{ text: '🛠️ More Tools', callback_data: 'tools' }, { text: '🩺 Health Check', callback_data: 'health' }],
        [{ text: '📥 WhatsApp Inbox', callback_data: 'inbox' }, { text: '📱 WA Control', callback_data: 'wa' }]
    ]};
}
function confirmKeyboard(yesData, yesText) {
    return { inline_keyboard: [[
        { text: yesText, callback_data: yesData },
        { text: '❌ Cancel', callback_data: 'menu' }
    ]]};
}

function readJsonFile(rel, fallback = {}) {
    try { return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8')) || fallback; } catch { return fallback; }
}
function writeJsonFile(rel, data) {
    const file = path.join(ROOT, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file);
}
// Global on/off features: [key, label, file, defaultOn]
const GLOBAL_TOGGLES = [
    ['anticall', '📞 Anticall', 'data/anticall.json', false],
    ['antidelete', '🗑️ Antidelete', 'data/antidelete.json', true],
    ['autoread', '👀 Autoread', 'data/autoread.json', false],
    ['autotyping', '⌨️ Autotyping', 'data/autotyping.json', false],
    ['autostatus', '🟢 Autostatus', 'data/autoStatus.json', false],
    ['pmblocker', '🚫 PM Blocker', 'data/pmblocker.json', false]
];
function globalToggleState(key) {
    if (key === 'owneralert') { try { return !!require('./dynamicOwners').isOwnerAlertEnabled(); } catch { return false; } }
    if (key === 'human') return !!readJsonFile('data/chatbot_pro_config.json').humanMode;
    if (key === 'guard') { try { return !!require('./systemControl').getAntiAbuseConfig().enabled; } catch { return false; } }
    if (key === 'callblock') { try { return !!require('./callBlocker').getCallBlockState?.().enabled; } catch { return false; } }
    const def = GLOBAL_TOGGLES.find(t => t[0] === key);
    if (!def) return false;
    const data = readJsonFile(def[2], null);
    return data && typeof data.enabled === 'boolean' ? data.enabled : def[3];
}
function setGlobalToggle(key, enabled) {
    if (key === 'owneralert') return require('./dynamicOwners').setOwnerAlerts(enabled);
    if (key === 'human') { const d = readJsonFile('data/chatbot_pro_config.json'); d.humanMode = enabled; return writeJsonFile('data/chatbot_pro_config.json', d); }
    if (key === 'guard') return require('./systemControl').setAntiAbuseConfig({ enabled });
    if (key === 'callblock') return require('./callBlocker').setCallBlocker(enabled);
    const def = GLOBAL_TOGGLES.find(t => t[0] === key);
    if (!def) throw new Error('Unknown toggle');
    const data = readJsonFile(def[2]);
    data.enabled = enabled;
    return writeJsonFile(def[2], data);
}
const EXTRA_TOGGLES = [
    ['human', '🧑 Human Mode'], ['guard', '🛡️ Guard (Anti-Abuse)'],
    ['owneralert', '🔔 Owner Alert'], ['callblock', '📵 Call Blocker']
];
function togglesKeyboard() {
    const rows = [];
    const all = [...GLOBAL_TOGGLES.map(t => [t[0], t[1]]), ...EXTRA_TOGGLES];
    for (let i = 0; i < all.length; i += 2) {
        rows.push(all.slice(i, i + 2).map(([key, label]) => ({
            text: `${label}: ${globalToggleState(key) ? 'ON ✅' : 'OFF ❌'}`,
            callback_data: 'tg:' + key
        })));
    }
    rows.push([{ text: '👥 Group Toggles (welcome/antilink/chatbot...)', callback_data: 'gtoggles' }]);
    rows.push([{ text: '⬅️ Main Menu', callback_data: 'menu' }]);
    return { inline_keyboard: rows };
}
const GROUP_FEATURES = [
    ['welcome', '👋 Welcome'], ['goodbye', '👋 Goodbye'], ['antilink', '🔗 Antilink'],
    ['antitag', '🏷️ Antitag'], ['antibadword', '🤬 Antibadword'],
    ['chatbot', '🤖 Chatbot/GAI/IAI'], ['antibot', '🦾 Antibot']
];
function groupFeatureState(jid, feature) {
    if (feature === 'antibot') return !!readJsonFile('data/antibot.json')[jid]?.enabled;
    try { return !!require('./groupFeatureControl').getGroupFeatureState(jid, feature); } catch { return false; }
}
function setGroupFeatureState(jid, feature, enabled) {
    if (feature === 'antibot') {
        const data = readJsonFile('data/antibot.json');
        data[jid] = { ...(data[jid] || {}), enabled, action: data[jid]?.action || 'warn' };
        return writeJsonFile('data/antibot.json', data);
    }
    return require('./groupFeatureControl').setGroupFeature(jid, feature, enabled);
}

async function buildStatusText(getSock) {
    const sock = typeof getSock === 'function' ? getSock() : null;
    const mem = process.memoryUsage();
    let mode = 'public/public';
    try {
        const access = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'messageCount.json'), 'utf8')) || {};
        const fallback = access.isPublic === false ? 'private' : 'public';
        mode = `group:${access.groupMode || fallback} inbox:${access.inboxMode || fallback}`;
    } catch {}
    let commandCount = 0;
    try { commandCount = fs.readdirSync(path.join(ROOT, 'commands')).filter(f => f.endsWith('.js')).length; } catch {}
    let groups = 'unknown';
    if (sock?.groupFetchAllParticipating) {
        try {
            const all = await Promise.race([
                sock.groupFetchAllParticipating(),
                new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))
            ]);
            groups = String(Object.keys(all || {}).length);
        } catch { groups = 'unknown'; }
    }
    let lastBackup = 'unknown';
    try {
        const marker = JSON.parse(fs.readFileSync(path.join(STATE_DIR, 'last-backup.json'), 'utf8'));
        if (marker?.at) lastBackup = new Date(marker.at).toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka' }) +
            (marker.fileName ? ` (${marker.fileName})` : '');
    } catch {}
    let redis = 'not configured';
    try {
        const st = require('./persistent_data').getRedisStatus?.();
        if (st) redis = !st.configured ? 'not configured' : (st.disabled ? 'auth rejected (403) — local backup active' : 'configured');
    } catch {}
    return [
        '🤖 Mahiru Shiina — WhatsApp Bot Details',
        '',
        `⚙️ Version: ${settings.version || 'unknown'}`,
        `📶 WhatsApp: ${sock?.user ? 'Connected ✅' : 'Not connected ❌'}`,
        `⏱️ Uptime: ${fmtUptime(process.uptime())}`,
        (() => { try { return require('./hostingResources').getResourceLines().ram + ` (heap ${Math.round(mem.heapUsed / 1048576)} MB)`; } catch { return `🧠 RAM: ${Math.round(mem.rss / 1048576)} MB / 662 MB (0.65 GB) used, free ${Math.max(0, 662 - Math.round(mem.rss / 1048576))} MB`; } })(),
        (() => { try { return require('./hostingResources').getResourceLines().disk; } catch { return '💽 Disk: unknown / 1024 MB (1.00 GB)'; } })(),
        `👥 Groups: ${groups}`,
        `🧩 Command files: ${commandCount}`,
        `🔐 Mode: ${mode}`,
        `💾 Last backup: ${lastBackup}`,
        `🗄️ Redis: ${redis}`,
        `🕒 Time: ${new Date().toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka' })}`
    ].join('\n');
}

const HELP_TEXT = [
    '🤖 Mahiru Telegram Control (Owner only)',
    '',
    '/status — WhatsApp bot status/details',
    '/details — same as /status',
    '/backup — backup file ekhane pathabe',
    '/help — ei list',
    'Button menu: /start',
    '',
    '♻️ Restore: Mahiru backup file (.json.gz) ei chat-e Document hishebe pathao, bot restore kore restart hobe. Restore-er age safety backup neya hoy.'
].join('\n');

/**
 * Handle one Telegram update. deps injectable for tests:
 * { fetchImpl, getSock, restoreBuffer, createBackup, exitProcess }
 */
async function handleTelegramUpdate(update, deps = {}) {
    const fetchImpl = deps.fetchImpl || fetch;
    const { token, chatId } = deps.config || tgConfig();
    const msg = update?.message || update?.edited_message || update?.callback_query?.message;
    if (!msg || !token || !chatId) return { handled: false, reason: 'no-message-or-config' };
    if (String(msg.chat?.id) !== String(chatId)) return { handled: false, reason: 'unauthorized-chat' };

    const editMessageId = update?.callback_query?.message?.message_id || null;
    const send = async (text, keyboard) => {
        const isHtml = /<a href="https:\/\/wa\.me\//.test(String(text)) || String(text).includes('<code>');
        const body = { chat_id: chatId, text, ...(isHtml ? { parse_mode: 'HTML', disable_web_page_preview: true } : {}), ...(keyboard ? { reply_markup: keyboard } : {}) };
        const attempt = async (b) => {
            if (editMessageId) {
                try { return await tgApi(fetchImpl, token, 'editMessageText', { ...b, message_id: editMessageId }); }
                catch (e) {
                    if (/message is not modified/i.test(e.message)) return null;
                    if (hasCopyButton(b.reply_markup) && /copy|button/i.test(e.message)) throw e;
                    console.warn('[TG CONTROL] editMessageText failed, sending new message:', e.message);
                }
            }
            return tgApi(fetchImpl, token, 'sendMessage', b);
        };
        try { return await attempt(body); }
        catch (e) {
            if (!hasCopyButton(keyboard)) throw e;
            console.warn('[TG CONTROL] copy_text button unsupported, retrying without it:', e.message);
            const stripped = stripCopyButtons(keyboard);
            return attempt({ ...body, ...(stripped ? { reply_markup: stripped } : { reply_markup: undefined }) });
        }
    };
    const doBackup = async () => {
        await send('💾 Backup toiri hocche...');
        const create = deps.createBackup || require('../commands/backup').createTelegramBackup;
        const { buffer, fileName } = await create();
        const form = new FormData();
        form.append('chat_id', chatId);
        form.append('caption', `🛡️ Mahiru Backup\n📁 ${fileName}\n🕒 ${new Date().toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka' })}`);
        form.append('document', new Blob([buffer], { type: 'application/gzip' }), fileName);
        const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendDocument`, {
            method: 'POST', body: form, signal: AbortSignal.timeout(60000)
        });
        let payload = null;
        try { payload = await res.json(); } catch {}
        if (!res.ok || payload?.ok !== true) throw new Error(payload?.description || `Telegram HTTP ${res.status}`);
    };
    const modeFile = path.join(ROOT, 'data', 'messageCount.json');
    const getModes = () => {
        let data = {};
        try { data = JSON.parse(fs.readFileSync(modeFile, 'utf8')) || {}; } catch {}
        const fallback = data.isPublic === false ? 'private' : 'public';
        return { data, groupMode: data.groupMode || fallback, inboxMode: data.inboxMode || fallback };
    };
    const writeModes = (data) => {
        fs.mkdirSync(path.dirname(modeFile), { recursive: true });
        const tmp = modeFile + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
        fs.renameSync(tmp, modeFile);
    };
    const setMode = (mode) => {
        const { data } = getModes();
        data.groupMode = mode; data.inboxMode = mode; data.isPublic = mode === 'public';
        writeModes(data);
    };
    const toggleMode = (target) => {
        const { data, groupMode, inboxMode } = getModes();
        data.groupMode = groupMode; data.inboxMode = inboxMode;
        if (target === 'group') data.groupMode = groupMode === 'public' ? 'private' : 'public';
        else data.inboxMode = inboxMode === 'public' ? 'private' : 'public';
        writeModes(data);
        return { groupMode: data.groupMode, inboxMode: data.inboxMode };
    };
    const modeLabel = (m) => m === 'public' ? 'Public 🟢' : 'Private 🔴';
    const modeKeyboard = (modes = getModes()) => ({ inline_keyboard: [
        [{ text: `👥 Group Mode: ${modeLabel(modes.groupMode)}`, callback_data: 'mode_group' }],
        [{ text: `📥 Inbox Mode: ${modeLabel(modes.inboxMode)}`, callback_data: 'mode_inbox' }],
        [{ text: '⬅️ Back', callback_data: 'menu' }]] });
    const modeText = (modes = getModes()) =>
        `🔐 Mahiru Mode\n\n👥 Group Mode: ${modeLabel(modes.groupMode)}\n📥 Inbox Mode: ${modeLabel(modes.inboxMode)}\n\nButton tap korle oi mode-tai toggle hobe (Public 🟢 ↔ Private 🔴).`;
    // Display rule: name + WhatsApp link only — never raw number / LID.
    const escHtml = (t) => String(t || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const phoneDigits = (v) => { const d = String(v || '').split('@')[0].split(':')[0].replace(/\D/g, ''); return d.length >= 10 && d.length <= 15 ? d : ''; };
    const lidJid = (v) => { const r = String(v || '').trim().toLowerCase(); if (!r.includes('@lid')) return ''; const d = r.split('@')[0].split(':')[0].replace(/\D/g, ''); return d.length >= 8 ? d + '@lid' : ''; };
    const personText = (name, phone) => {
        const label = escHtml(String(name || '').trim() || 'WhatsApp User');
        const d = phoneDigits(phone);
        return d ? `${label} (<a href="https://wa.me/${d}">WhatsApp</a>)` : label;
    };
    // Resolve {phone, lid, name} for an identity using sock contacts/participants + LID mapping.
    const resolvePerson = async (ident = {}) => {
        let phone = phoneDigits(ident.phone || (String(ident.jid || '').includes('@lid') ? '' : ident.jid));
        let lid = lidJid(ident.lid || ident.jid);
        let name = String(ident.name || '').trim();
        const sock = deps.getSock?.();
        if (lid && !phone) {
            try { phone = phoneDigits(await require('./displayName').phoneFromLid?.(sock, lid)); } catch {}
            if (!phone) { try { const r = sock?.signalRepository?.lidMapping?.getPNForLID; if (r) phone = phoneDigits(await r.call(sock.signalRepository.lidMapping, lid)); } catch {} }
        }
        if (phone && !lid) {
            try { const r = sock?.signalRepository?.lidMapping?.getLIDForPN; if (r) lid = lidJid(await r.call(sock.signalRepository.lidMapping, phone + '@s.whatsapp.net')); } catch {}
        }
        if (!name && sock) {
            const contacts = { ...(sock.store?.contacts || {}), ...(sock.contacts || {}) };
            for (const key of [lid, phone && phone + '@s.whatsapp.net'].filter(Boolean)) {
                const c = contacts[key];
                if (c?.name || c?.notify || c?.verifiedName) { name = c.name || c.notify || c.verifiedName; break; }
            }
        }
        if (!name) {
            const known = await knownUsers().catch(() => []);
            const hit = known.find(u => (phone && u.phone === phone) || (lid && u.lid === lid));
            if (hit?.name) name = hit.name;
            if (hit && !phone) phone = hit.phone || '';
            if (hit && !lid) lid = hit.lid || '';
        }
        return { phone: phone || '', lid: lid || '', name: name || '' };
    };
    const cancelBack = (back='owner') => ({ inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'menu' }, { text: '⬅️ Back', callback_data: back }]] });
    // Known WhatsApp users from group participants (for button pickers, no typing)
    const knownUsers = async () => {
        const sock = deps.getSock?.(); const seen = new Map();
        try {
            if (sock?.groupFetchAllParticipating) {
                const all = await Promise.race([sock.groupFetchAllParticipating(), new Promise((_,rej)=>setTimeout(()=>rej(new Error('timeout')),8000))]);
                for (const g of Object.values(all||{}).slice(0,15)) {
                    for (const pt of (g?.participants||[])) {
                        const phone = phoneDigits(pt?.phoneNumber || pt?.phone_number || (String(pt?.id || '').includes('@lid') ? '' : pt?.id));
                        const lid = lidJid(pt?.lid || pt?.id);
                        const key = phone || lid;
                        if (key && !seen.has(key)) seen.set(key, { phone, lid, digits: phone, name: pt?.notify || pt?.name || pt?.verifiedName || '' });
                        if (seen.size>=30) break;
                    }
                    if (seen.size>=30) break;
                }
            }
        } catch {}
        return [...seen.values()];
    };
    const userPicker = async (kind, title) => {
        lastUserPick = await knownUsers();
        const rows = lastUserPick.map((u,i)=>[{ text: `👤 ${u.name || 'WhatsApp User ' + (i + 1)}`.slice(0,60), callback_data: `pick:${kind}:${i}` }]);
        rows.push([{ text: '✍️ Notun Number / LID (type korte hobe)', callback_data: 'typenum:'+kind }]);
        rows.push([{ text: '❌ Cancel', callback_data: 'menu' }, { text: '⬅️ Back', callback_data: 'owner' }]);
        await send(title + (lastUserPick.length ? '\nList theke button tap kore select koro:' : '\nKnown user list khali (WhatsApp connected na / group nai).'), { inline_keyboard: rows });
        return 'user-picker';
    };
    // Typed input: WhatsApp number OR LID (…@lid / lid:… / bare LID resolved via mapping)
    const parseTypedIdentity = async (raw) => {
        const text = String(raw || '').trim();
        if (/@lid/i.test(text) || /^lid[:\s]/i.test(text)) {
            const lid = lidJid(text.includes('@') ? text : text.replace(/^lid[:\s]*/i, '') + '@lid');
            return lid ? resolvePerson({ lid }) : null;
        }
        const digits = normalizeWhatsAppNumber(text) || text.replace(/\D/g, ''); // BD local -> 880
        if (digits.length < 10 || digits.length > 15) return null;
        // Bare digits: a resolvable LID mapping + invalid phone shape => LID.
        let phoneValid = true;
        try { phoneValid = require('awesome-phonenumber')('+' + digits).isValid(); } catch {}
        if (!phoneValid || digits.length >= 14) {
            const asLid = await resolvePerson({ lid: digits + '@lid' }).catch(() => null);
            if (asLid?.phone && asLid.phone !== digits) return asLid;
            if (!phoneValid && digits.length >= 14) return { phone: '', lid: digits + '@lid', name: '' };
        }
        return resolvePerson({ phone: digits });
    };
    const applyNumberAction = async (kind, ident) => {
        try {
            const person = await resolvePerson(typeof ident === 'string' ? { phone: ident } : (ident || {}));
            const { phone, lid, name } = person;
            if (!phone && !lid) { await send('❌ Sothik WhatsApp number ba LID dao.', mainKeyboard()); return kind+'-invalid'; }
            if (kind === 'addowner') { const r = require('./dynamicOwners').grantDynamicOwner({ phone, lid, name }); await send(r?.ok===false?`❌ ${r.error||'Failed'}`:`✅ Dynamic Owner add hoise: ${personText(name, phone)}`, mainKeyboard()); }
            else if (kind === 'delowner') { const r = require('./dynamicOwners').revokeDynamicOwner(lid || phone); await send(r?.ok===false?`❌ ${r.error||'Failed'}`:'✅ Dynamic Owner remove hoise.', mainKeyboard()); }
            else if (kind === 'addsudo' || kind === 'delsudo') {
                // Store BOTH forms so recognition works whether sender arrives as PN or LID.
                const jids = [phone && phone + '@s.whatsapp.net', lid].filter(Boolean);
                let ok = false;
                for (const jid of jids) ok = (kind==='addsudo' ? await require('./index').addSudo(jid) : await require('./index').removeSudo(jid)) || ok;
                await send(ok?`✅ Sudo ${kind==='addsudo'?'add':'remove'} hoise${kind==='addsudo' ? ': ' + personText(name, phone) : '.'}`:'❌ Sudo change kora jay nai.', mainKeyboard());
            }
            else if (kind === 'block' || kind === 'unblock') { const sock=deps.getSock?.(); if(!sock?.updateBlockStatus) throw new Error('WhatsApp connected na'); await sock.updateBlockStatus(phone ? phone + '@s.whatsapp.net' : lid, kind); await send(`✅ ${personText(name, phone)} ${kind} kora hoise.`, mainKeyboard()); }
            else if (kind === 'pair-number') { if (!phone) { await send('❌ Pairing-er jonno WhatsApp number lagbe, LID diye hobe na.', mainKeyboard()); return 'pair-no-number'; } return requestPairingForNumber(phone); }
            else if (kind === 'subbot-number') {
                if (!phone) { await send('❌ Sub-Bot pairing-er jonno WhatsApp number lagbe, LID diye hobe na.', mainKeyboard()); return 'subbot-no-number'; }
                const subBots = deps.subBots || require('./subBots');
                await send('🤖 Sub-bot pairing code generate hocche...');
                const r = await subBots.addSubBot(phone);
                await send(`🔑 Sub-Bot ${r.slot} Pairing Code (code-e tap korlei copy hobe):\n${pairingCodeText(r.code)}\n👤 ${personText(name, phone)}${r.warning?'\n'+escCode(r.warning):''}\n\nOi WhatsApp &gt; Linked Devices &gt; Link a Device &gt; code-ta dao.`,
                    { inline_keyboard: [[copyCodeButton(r.code)],[{ text:'✏️ Edit Number', callback_data:'subedit:'+r.slot },{ text:'🔁 Resend / New Code', callback_data:'subresend:'+r.slot }],[{ text:'❌ Cancel', callback_data:'subbots' },{ text:'⬅️ Back', callback_data:'menu' }]] });
            }
            return kind+'-ok';
        } catch(e) { await send(`❌ ${kind} failed: ${e.message}`, mainKeyboard()); return kind+'-failed'; }
    };
    const pairButtons = (code) => ({ inline_keyboard: [
        ...(code ? [[copyCodeButton(code)]] : []),
        [{ text: '✏️ Edit Number', callback_data: 'pair_edit' }, { text: '🔁 Resend / New Code', callback_data: 'pair_resend' }],
        [{ text: '❌ Cancel', callback_data: 'pair_cancel' }, { text: '⬅️ Back', callback_data: 'menu' }]] });
    const requestPairingForNumber = async (rawNumber) => {
        const number = normalizeWhatsAppNumber(rawNumber) || String(rawNumber||'').replace(/\D/g,'');
        const sock = deps.getSock?.();
        setPairingInfo({ number });
        if (!sock?.requestPairingCode) {
            await send('❌ WhatsApp socket ready na. Bot restart diye abar /pair try koro.', pairButtons());
            return 'pair-no-sock';
        }
        if (sock.user) { await send('✅ WhatsApp already connected, pairing lagbe na.', mainKeyboard()); return 'pair-connected'; }
        try {
            await send('🔑 Pairing code generate hocche...');
            let code = await sock.requestPairingCode(number);
            code = code?.match(/.{1,4}/g)?.join('-') || code;
            setPairingInfo({ code, registered: false, number });
            await send(`🔑 Pairing Code (code-e tap korlei copy hobe):\n${pairingCodeText(code)}\n👤 ${personText('', number)}\n\nWhatsApp &gt; Settings &gt; Linked Devices &gt; Link a Device &gt; "Link with phone number" &gt; code-ta dao.\n⚠️ Code karo sathe share koro na, expire hole Resend chap dao.`, pairButtons(code));
            return 'pair-code-sent';
        } catch (e) {
            await send(`❌ Pairing code generate failed: ${e.message}\nNumber thik ache kina check kore Resend/Edit try koro.`, pairButtons());
            return 'pair-failed';
        }
    };
    const handleAction = async (action) => {
        if (action === 'menu') { pendingBroadcast = null; pendingInput = null; await send(HELP_TEXT, mainKeyboard()); return 'menu'; }
        if (action === 'status' || action === 'details') { await send(await buildStatusText(deps.getSock), mainKeyboard()); return action; }
        if (action === 'ping') {
            const t0 = Date.now();
            let tgMs = null;
            try { await tgApi(fetchImpl, token, 'getMe', {}); tgMs = Date.now() - t0; } catch {}
            const sock = deps.getSock?.();
            let waMs = null;
            if (sock?.query) {
                const w0 = Date.now();
                try {
                    await Promise.race([
                        sock.query({ tag: 'iq', attrs: { to: 's.whatsapp.net', type: 'get', xmlns: 'w:p' }, content: [{ tag: 'ping', attrs: {} }] }),
                        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 5000))
                    ]);
                    waMs = Date.now() - w0;
                } catch {}
            }
            const lines = ['🏓 Pong!', `📡 Ping: ${tgMs !== null ? tgMs + ' ms' : 'measure kora jay nai'} (Telegram API round-trip)`];
            if (waMs !== null) lines.push(`💬 WhatsApp socket ping: ${waMs} ms`);
            else lines.push(`💬 WhatsApp: ${sock?.user ? 'Connected ✅' : 'Not connected ❌'}`);
            lines.push(`⏱️ Uptime: ${fmtUptime(process.uptime())}`);
            await send(lines.join('\n'), { inline_keyboard: [
                [{ text: '🏓 Re-Ping', callback_data: 'ping' }, { text: '📊 Status', callback_data: 'status' }],
                [{ text: '⬅️ Main Menu', callback_data: 'menu' }]] });
            return 'ping';
        }
        if (action === 'groups') {
            const sock = deps.getSock?.();
            let text = '👥 Groups: unknown (WhatsApp connected na)';
            if (sock?.groupFetchAllParticipating) {
                try {
                    const all = await Promise.race([sock.groupFetchAllParticipating(),
                        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]);
                    const names = Object.values(all || {}).map(g => g?.subject ? `${g.subject} (${g.participants?.length ?? '?'} members)` : null).filter(Boolean).slice(0, 30);
                    text = `👥 Total groups: ${Object.keys(all || {}).length}` + (names.length ? '\n\n' + names.map((n, i) => `${i + 1}. ${n}`).join('\n') : '');
                } catch { text = '👥 Groups list ana jay nai (timeout).'; }
            }
            await send(text, mainKeyboard()); return 'groups';
        }
        if (action === 'logs') {
            await send(recentLogs.length ? '🧾 Last 5 errors/warnings:\n\n' + recentLogs.slice(-5).join('\n') : '🧾 Recent error/warning nai ✅', mainKeyboard());
            return 'logs';
        }


        if (action === 'wa' || action.startsWith('wa:') || action.startsWith('wagroups') || action.startsWith('wagroup:') ||
            action.startsWith('wamembers:') || action.startsWith('wamember:') || action.startsWith('waact:') ||
            action.startsWith('wachatact:') || action.startsWith('wamsg:') || action.startsWith('wasend:')) {
            const sock = deps.getSock?.();
            const inbox = deps.telegramInbox || require('./telegramInbox');
            if (!sock) { await send('❌ WhatsApp connected na.', mainKeyboard()); return 'wa-no-sock'; }
            const backWa = [{ text: '⬅️ WA Control', callback_data: 'wa' }, { text: '🏠 Main Menu', callback_data: 'menu' }];
            const fetchGroups = async () => {
                let all = {};
                try { all = await Promise.race([sock.groupFetchAllParticipating(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]) || {}; } catch {}
                return Object.entries(all).map(([jid, g]) => ({ jid, subject: g?.subject || 'Group', participants: g?.participants || [], announce: Boolean(g?.announce), desc: g?.desc || '' }))
                    .sort((a, b) => a.subject.localeCompare(b.subject));
            };
            if (action === 'wa') {
                await send('📱 WhatsApp Control — sob inline button:', { inline_keyboard: [
                    [{ text: '👥 Group Controls', callback_data: 'wagroups:0' }, { text: '💬 Chat Actions', callback_data: 'inbox' }],
                    [{ text: '✉️ Send Message', callback_data: 'wa:sendpick:0' }, { text: '📸 Post Status', callback_data: 'wa:status' }],
                    [{ text: '👤 Profile Name', callback_data: 'wa:profilename' }, { text: '📝 Profile About', callback_data: 'wa:profileabout' }],
                    [{ text: '🟢 Presence: Online', callback_data: 'wa:presence:available' }, { text: '⚪ Presence: Offline', callback_data: 'wa:presence:unavailable' }],
                    [{ text: '⌨️ Typing...', callback_data: 'wa:presence:composing' }, { text: '🎙️ Recording...', callback_data: 'wa:presence:recording' }],
                    [{ text: '⬅️ Main Menu', callback_data: 'menu' }]] });
                return 'wa-menu';
            }
            if (action.startsWith('wa:presence:')) {
                const kind = action.split(':')[2];
                try { await sock.sendPresenceUpdate(kind); await send(`✅ Presence ekhon: ${kind}`, { inline_keyboard: [backWa] }); return 'wa-presence'; }
                catch (e) { await send(`❌ Presence failed: ${e.message}`, { inline_keyboard: [backWa] }); return 'wa-presence-failed'; }
            }
            if (action === 'wa:status' || action === 'wa:profilename' || action === 'wa:profileabout') {
                const kind = action === 'wa:status' ? 'wa-status' : action === 'wa:profilename' ? 'wa-profile-name' : 'wa-profile-about';
                pendingInput = { kind };
                await send(action === 'wa:status' ? '📸 Status text likhe pathao:' : action === 'wa:profilename' ? '👤 Notun profile name likhe pathao:' : '📝 Notun profile about likhe pathao:',
                    { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'wa' }]] });
                return 'wa-input-prompt';
            }
            if (action.startsWith('wa:sendpick:')) {
                const page = Math.max(0, Number(action.split(':')[2]) || 0);
                const groups = await fetchGroups();
                const chats = inbox.listChats('all');
                const map = new Map();
                for (const c of chats) map.set(c.chatId, { chatId: c.chatId, isGroup: c.isGroup, label: c.isGroup ? (c.groupName || 'Group') : (c.name || 'WhatsApp User'), lastTime: c.lastTime || 0 });
                for (const g of groups) if (!map.has(g.jid)) map.set(g.jid, { chatId: g.jid, isGroup: true, label: g.subject, lastTime: 0 });
                const all = [...map.values()].sort((a, b) => b.lastTime - a.lastTime);
                lastWaChatIds = all.map(c => c.chatId);
                const PAGE = 10, pageChats = all.slice(page * PAGE, page * PAGE + PAGE);
                const rows = pageChats.map((c, i) => [{ text: `${c.isGroup ? '👥' : '👤'} ${c.label}`.slice(0, 60), callback_data: 'wasend:' + (page * PAGE + i) }]);
                const nav = [];
                if (page > 0) nav.push({ text: '⬅️ Prev', callback_data: 'wa:sendpick:' + (page - 1) });
                if ((page + 1) * PAGE < all.length) nav.push({ text: 'Next ➡️', callback_data: 'wa:sendpick:' + (page + 1) });
                if (nav.length) rows.push(nav);
                rows.push(backWa);
                await send(`✉️ Kon chat-e message pathaba? (${all.length}ta chat, auto list)`, { inline_keyboard: rows });
                return 'wa-send-pick';
            }
            if (action.startsWith('wasend:')) {
                const chatId = lastWaChatIds[Number(action.split(':')[1])];
                if (!chatId) { await send('❌ Chat expire hoise, abar pick koro.', { inline_keyboard: [backWa] }); return 'wa-expired'; }
                pendingInput = { kind: 'wa-send', chatId };
                await send('✉️ Message-ta likhe pathao:', { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'wa' }]] });
                return 'wa-send-prompt';
            }
            if (action.startsWith('wagroups')) {
                const page = Math.max(0, Number(action.split(':')[1]) || 0);
                const groups = await fetchGroups();
                lastWaGroups = groups;
                const PAGE = 10, pageGroups = groups.slice(page * PAGE, page * PAGE + PAGE);
                const rows = pageGroups.map((g, i) => [{ text: `👥 ${g.subject} (${g.participants.length})`.slice(0, 60), callback_data: 'wagroup:' + (page * PAGE + i) }]);
                const nav = [];
                if (page > 0) nav.push({ text: '⬅️ Prev', callback_data: 'wagroups:' + (page - 1) });
                if ((page + 1) * PAGE < groups.length) nav.push({ text: 'Next ➡️', callback_data: 'wagroups:' + (page + 1) });
                if (nav.length) rows.push(nav);
                rows.push(backWa);
                await send(`👥 Group Controls (${groups.length}ta group${groups.length > PAGE ? `, page ${page + 1}/${Math.ceil(groups.length / PAGE)}` : ''})\nGroup button tap koro:`, { inline_keyboard: rows });
                return 'wa-groups';
            }
            const groupByIndex = async (idx) => {
                if (!lastWaGroups.length) lastWaGroups = await fetchGroups();
                return lastWaGroups[Number(idx)] || null;
            };
            if (action.startsWith('wagroup:')) {
                const idx = Number(action.split(':')[1]);
                const g = await groupByIndex(idx);
                if (!g) { await send('❌ Group expire hoise, list theke abar open koro.', { inline_keyboard: [backWa] }); return 'wa-expired'; }
                let meta = g;
                try { const m = await sock.groupMetadata(g.jid); if (m) meta = { ...g, subject: m.subject || g.subject, participants: m.participants || g.participants, announce: Boolean(m.announce), desc: m.desc || '' }; lastWaGroups[idx] = meta; } catch {}
                await send(`👥 ${escHtml(meta.subject)}\n👥 Members: ${meta.participants.length}\n🔇 Mute (announcement): ${meta.announce ? 'ON' : 'OFF'}${meta.desc ? '\n📝 ' + escHtml(String(meta.desc).slice(0, 200)) : ''}`,
                    { inline_keyboard: [
                        [{ text: '👥 Members', callback_data: `wamembers:${idx}:0` }, { text: meta.announce ? '🔊 Unmute Group' : '🔇 Mute Group', callback_data: `waact:${idx}:mute` }],
                        [{ text: '✏️ Group Name', callback_data: `waact:${idx}:name` }, { text: '📝 Group Description', callback_data: `waact:${idx}:desc` }],
                        [{ text: '🔗 Invite Link', callback_data: `waact:${idx}:link` }, { text: '♻️ Revoke Link', callback_data: `waact:${idx}:revoke` }],
                        [{ text: '📣 Tag All', callback_data: `waact:${idx}:tagall` }, { text: '💬 Send Message', callback_data: `waact:${idx}:send` }],
                        [{ text: '⬅️ Groups', callback_data: 'wagroups:0' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                return 'wa-group';
            }
            if (action.startsWith('wamembers:')) {
                const [, gidx, pageRaw] = action.split(':');
                const page = Math.max(0, Number(pageRaw) || 0);
                const g = await groupByIndex(gidx);
                if (!g) { await send('❌ Group expire hoise.', { inline_keyboard: [backWa] }); return 'wa-expired'; }
                let participants = g.participants;
                try { const m = await sock.groupMetadata(g.jid); if (m?.participants) { participants = m.participants; lastWaGroups[Number(gidx)] = { ...g, participants }; } } catch {}
                lastWaMembers = participants;
                const PAGE = 10, pageMembers = participants.slice(page * PAGE, page * PAGE + PAGE);
                const rows = [];
                for (let i = 0; i < pageMembers.length; i++) {
                    const pt = pageMembers[i];
                    const pr = await resolvePerson({ phone: phoneDigits(pt.phoneNumber || (String(pt.id || '').includes('@lid') ? '' : pt.id)), lid: lidJid(pt.lid || pt.id), name: pt.notify || pt.name || '' });
                    rows.push([{ text: `${pt.admin ? '👑' : '👤'} ${pr.name || 'WhatsApp User'}`.slice(0, 60), callback_data: `wamember:${gidx}:${page * PAGE + i}` }]);
                }
                const nav = [];
                if (page > 0) nav.push({ text: '⬅️ Prev', callback_data: `wamembers:${gidx}:${page - 1}` });
                if ((page + 1) * PAGE < participants.length) nav.push({ text: 'Next ➡️', callback_data: `wamembers:${gidx}:${page + 1}` });
                if (nav.length) rows.push(nav);
                rows.push([{ text: '⬅️ Group', callback_data: 'wagroup:' + gidx }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
                await send(`👥 ${escHtml(g.subject)} — Members (${participants.length}ta${participants.length > PAGE ? `, page ${page + 1}/${Math.ceil(participants.length / PAGE)}` : ''})\nMember button tap koro:`, { inline_keyboard: rows });
                return 'wa-members';
            }
            if (action.startsWith('wamember:')) {
                const [, gidx, midx] = action.split(':');
                const g = await groupByIndex(gidx);
                const pt = lastWaMembers[Number(midx)];
                if (!g || !pt) { await send('❌ Member expire hoise, list theke abar open koro.', { inline_keyboard: [backWa] }); return 'wa-expired'; }
                const pr = await resolvePerson({ phone: phoneDigits(pt.phoneNumber || (String(pt.id || '').includes('@lid') ? '' : pt.id)), lid: lidJid(pt.lid || pt.id), name: pt.notify || pt.name || '' });
                await send(`👤 ${personText(pr.name, pr.phone)}\n👥 ${escHtml(g.subject)}${pt.admin ? '\n👑 Admin' : ''}`,
                    { inline_keyboard: [
                        [{ text: '⬆️ Promote', callback_data: `waact:${gidx}:promote:${midx}` }, { text: '⬇️ Demote', callback_data: `waact:${gidx}:demote:${midx}` }],
                        [{ text: '⚠️ Warn', callback_data: `waact:${gidx}:warn:${midx}` }, { text: '🚫 Ban', callback_data: `waact:${gidx}:ban:${midx}` }],
                        [{ text: '👢 Kick', callback_data: `waact:${gidx}:kick:${midx}` }, { text: '⛔ Block', callback_data: `waact:${gidx}:block:${midx}` }],
                        [{ text: '⬅️ Members', callback_data: `wamembers:${gidx}:0` }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                return 'wa-member';
            }
            if (action.startsWith('waact:')) {
                const [, gidx, act, midx, confirm] = action.split(':');
                const g = await groupByIndex(gidx);
                if (!g) { await send('❌ Group expire hoise.', { inline_keyboard: [backWa] }); return 'wa-expired'; }
                const pt = midx !== undefined ? lastWaMembers[Number(midx)] : null;
                const targetJid = pt?.id || '';
                const danger = ['kick', 'ban', 'revoke', 'block'].includes(act);
                if (danger && confirm !== 'yes') {
                    await send(`⚠️ Sure? ${act.toUpperCase()} — ${escHtml(g.subject)}`, { inline_keyboard: [[
                        { text: '✅ Hya, koro', callback_data: `waact:${gidx}:${act}:${midx ?? ''}:yes` },
                        { text: '❌ Cancel', callback_data: 'wagroup:' + gidx }]] });
                    return 'wa-confirm';
                }
                try {
                    if (act === 'mute') { await sock.groupSettingUpdate(g.jid, g.announce ? 'not_announcement' : 'announcement'); await send(`✅ Group ${g.announce ? 'unmute' : 'mute'} hoise.`, { inline_keyboard: [[{ text: '👥 Group', callback_data: 'wagroup:' + gidx }]] }); }
                    else if (act === 'name') { pendingInput = { kind: 'wa-group-name', chatId: g.jid }; await send('✏️ Notun group name likhe pathao:', { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'wagroup:' + gidx }]] }); return 'wa-input-prompt'; }
                    else if (act === 'desc') { pendingInput = { kind: 'wa-group-desc', chatId: g.jid }; await send('📝 Notun group description likhe pathao:', { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'wagroup:' + gidx }]] }); return 'wa-input-prompt'; }
                    else if (act === 'send') { pendingInput = { kind: 'wa-send', chatId: g.jid }; await send('💬 Message-ta likhe pathao:', { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'wagroup:' + gidx }]] }); return 'wa-send-prompt'; }
                    else if (act === 'link') { const code = await sock.groupInviteCode(g.jid); await send(`🔗 Invite Link:\nhttps://chat.whatsapp.com/${code}`, { inline_keyboard: [[{ text: '📋 Copy Link', copy_text: { text: 'https://chat.whatsapp.com/' + code } }], [{ text: '👥 Group', callback_data: 'wagroup:' + gidx }]] }); }
                    else if (act === 'revoke') { const code = await sock.groupRevokeInvite(g.jid); await send(`♻️ Link revoke hoise. Notun link:\nhttps://chat.whatsapp.com/${code}`, { inline_keyboard: [[{ text: '📋 Copy Link', copy_text: { text: 'https://chat.whatsapp.com/' + code } }], [{ text: '👥 Group', callback_data: 'wagroup:' + gidx }]] }); }
                    else if (act === 'tagall') {
                        const mentions = (g.participants || []).map(p => p.id).filter(Boolean).slice(0, 256);
                        await sock.sendMessage(g.jid, { text: '📣 ' + mentions.map(m => '@' + m.split('@')[0].split(':')[0]).join(' '), mentions });
                        await send('✅ Tag All pathano hoise.', { inline_keyboard: [[{ text: '👥 Group', callback_data: 'wagroup:' + gidx }]] });
                    }
                    else if (act === 'promote' || act === 'demote' || act === 'kick') {
                        await sock.groupParticipantsUpdate(g.jid, [targetJid], act === 'kick' ? 'remove' : act);
                        await send(`✅ ${act} hoise.`, { inline_keyboard: [[{ text: '👥 Members', callback_data: `wamembers:${gidx}:0` }]] });
                    }
                    else if (act === 'warn') {
                        const warnings = readJsonFile('data/warnings.json', {});
                        warnings[g.jid] = warnings[g.jid] || {};
                        warnings[g.jid][targetJid] = (warnings[g.jid][targetJid] || 0) + 1;
                        const count = warnings[g.jid][targetJid];
                        if (count >= 3) { await sock.groupParticipantsUpdate(g.jid, [targetJid], 'remove'); delete warnings[g.jid][targetJid]; }
                        writeJsonFile('data/warnings.json', warnings);
                        await send(`⚠️ Warn deya hoise (${count}/3)${count >= 3 ? ' — 3 warn-e auto-kick hoise.' : ''}`, { inline_keyboard: [[{ text: '👥 Members', callback_data: `wamembers:${gidx}:0` }]] });
                    }
                    else if (act === 'ban') {
                        const banned = readJsonFile('data/banned.json', []);
                        const list = Array.isArray(banned) ? banned : Object.keys(banned || {});
                        if (!list.includes(targetJid)) list.push(targetJid);
                        writeJsonFile('data/banned.json', list);
                        await send('🚫 Ban hoise (bot use korte parbe na).', { inline_keyboard: [[{ text: '👥 Members', callback_data: `wamembers:${gidx}:0` }]] });
                    }
                    else if (act === 'block') { await sock.updateBlockStatus(targetJid, 'block'); await send('⛔ Block hoise.', { inline_keyboard: [[{ text: '👥 Members', callback_data: `wamembers:${gidx}:0` }]] }); }
                    else { await send('❌ Unknown action.', { inline_keyboard: [backWa] }); return 'wa-unknown'; }
                    return 'wa-action-ok';
                } catch (e) { await send(`❌ ${act} failed: ${e.message}\nBot group admin ache kina check koro.`, { inline_keyboard: [[{ text: '👥 Group', callback_data: 'wagroup:' + gidx }]] }); return 'wa-action-failed'; }
            }
            if (action.startsWith('wachatact:')) {
                const idx = Number(action.split(':')[1]);
                const chatId = lastChatIds[idx];
                const chat = chatId ? inbox.getChat(chatId) : null;
                if (!chat) { await send('❌ Chat expire hoise, list theke abar open koro.', mainKeyboard()); return 'wa-expired'; }
                const msgs = (chat.messages || []).slice(-5);
                const offset = (chat.messages || []).length - msgs.length;
                const rows = [];
                if (!chat.isGroup) rows.push([{ text: '⛔ Block', callback_data: `wamsg:${idx}:block` }, { text: '✅ Unblock', callback_data: `wamsg:${idx}:unblock` }]);
                rows.push([{ text: '⌨️ Typing...', callback_data: `wamsg:${idx}:typing` }, { text: '🔇 Mute Chat', callback_data: `wamsg:${idx}:mutechat` }]);
                msgs.forEach((m, i) => {
                    rows.push([
                        { text: `❤️ React: ${String(m.text || '(media)').slice(0, 20)}`, callback_data: `wamsg:${idx}:react:${offset + i}` },
                        { text: '🗑️ Delete', callback_data: `wamsg:${idx}:delete:${offset + i}` }]);
                });
                rows.push([{ text: '⬅️ Thread', callback_data: 'inboxchat:' + idx }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
                await send('⚙️ Chat Actions — button tap koro:', { inline_keyboard: rows });
                return 'wa-chat-actions';
            }
            if (action.startsWith('wamsg:')) {
                const [, idx, act, msgIdx, confirm] = action.split(':');
                const chatId = lastChatIds[Number(idx)];
                const chat = chatId ? inbox.getChat(chatId) : null;
                if (!chat) { await send('❌ Chat expire hoise.', mainKeyboard()); return 'wa-expired'; }
                if (['block', 'delete'].includes(act) && confirm !== 'yes') {
                    await send(`⚠️ Sure? ${act.toUpperCase()} korba?`, { inline_keyboard: [[
                        { text: '✅ Hya, koro', callback_data: `wamsg:${idx}:${act}:${msgIdx ?? ''}:yes` },
                        { text: '❌ Cancel', callback_data: 'wachatact:' + idx }]] });
                    return 'wa-confirm';
                }
                try {
                    if (act === 'block' || act === 'unblock') await sock.updateBlockStatus(chat.chatId, act);
                    else if (act === 'typing') { await sock.sendPresenceUpdate('composing', chat.chatId); setTimeout(() => sock.sendPresenceUpdate('paused', chat.chatId).catch(() => {}), 3000); }
                    else if (act === 'mutechat') await sock.chatModify({ mute: 8 * 60 * 60 * 1000 }, chat.chatId);
                    else if (act === 'react' || act === 'delete') {
                        const m = chat.messages?.[Number(msgIdx)];
                        if (!m) throw new Error('Message expire hoise');
                        const key = { remoteJid: chat.chatId, id: m.msgId, fromMe: Boolean(m.fromMe), ...(m.participant ? { participant: m.participant } : {}) };
                        if (act === 'react') await sock.sendMessage(chat.chatId, { react: { text: '❤️', key } });
                        else await sock.sendMessage(chat.chatId, { delete: key });
                    }
                    await send(`✅ ${act} hoise.`, { inline_keyboard: [[{ text: '⚙️ Chat Actions', callback_data: 'wachatact:' + idx }, { text: '💬 Thread', callback_data: 'inboxchat:' + idx }]] });
                    return 'wa-msg-ok';
                } catch (e) { await send(`❌ ${act} failed: ${e.message}`, { inline_keyboard: [[{ text: '⚙️ Chat Actions', callback_data: 'wachatact:' + idx }]] }); return 'wa-msg-failed'; }
            }
            return 'wa-unknown';
        }
        if (action === 'inbox' || action.startsWith('inboxchats:') || action.startsWith('inboxchat:') ||
            action.startsWith('inboxview:') || action.startsWith('inboxreply:') || action.startsWith('inboxmsgreply:') ||
            action.startsWith('inboxpreset:') || action.startsWith('inboxmsgpreset:') || action.startsWith('inboxchatreply:') || action.startsWith('inboxchatpreset:') ||
            action === 'inboxrecent' || action === 'inboxown' || action === 'inboxclear' || action === 'inboxclear_yes') {
            const inbox = deps.telegramInbox || require('./telegramInbox');
            const sock = deps.getSock?.();
            const groupNames = {};
            if (sock?.groupFetchAllParticipating) {
                try { const all = await Promise.race([sock.groupFetchAllParticipating(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 5000))]);
                    for (const [jid, g] of Object.entries(all || {})) groupNames[jid] = g?.subject || ''; } catch {}
            }
            const fmtTime = (t) => t ? new Date(t).toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
            const enrich = async (item) => {
                const pr = await resolvePerson({ phone: item.senderPhone, lid: item.senderLid, name: item.senderName });
                return { ...item, name: pr.name || item.senderName || '', phone: pr.phone, group: item.isGroup ? (groupNames[item.chatId] || item.groupName || 'Group') : 'Inbox' };
            };
            const recordOwn = (chatId, text, result, isGroup) => {
                try { inbox.record({ chatId, msgId: result?.key?.id || ('tg-' + Date.now()), senderName: 'Me', isGroup: Boolean(isGroup), fromMe: true, text, time: Date.now() }); } catch {}
            };
            const sendReply = async (item, text) => {
                if (!sock?.sendMessage) throw new Error('WhatsApp connected na');
                const result = await sock.sendMessage(item.chatId, { text }, { quoted: {
                    key: { remoteJid: item.chatId, id: item.msgId, fromMe: Boolean(item.fromMe), ...(item.participant ? { participant: item.participant } : {}) },
                    message: { conversation: item.text || '' }
                }});
                recordOwn(item.chatId, text, result, item.isGroup);
            };
            const sendToChat = async (chat, text) => {
                if (!sock?.sendMessage) throw new Error('WhatsApp connected na');
                const result = await sock.sendMessage(chat.chatId, { text });
                recordOwn(chat.chatId, text, result, chat.isGroup);
            };
            const presets = ['ধন্যবাদ 💗', 'ঠিক আছে 👍', 'একটু পরে জানাচ্ছি।', '🛠️ Maintenance চলছে, একটু পরে try করো।'];
            const presetRows = (prefix) => [
                [{ text: '💗 ধন্যবাদ', callback_data: `${prefix}:0` }, { text: '👍 ঠিক আছে', callback_data: `${prefix}:1` }],
                [{ text: '⏳ একটু পরে জানাচ্ছি', callback_data: `${prefix}:2` }, { text: '🛠️ Maintenance', callback_data: `${prefix}:3` }]];
            // Auto-add: stored chats + every existing group (even with no stored
            // message yet) get a button automatically. New group / new inbox
            // message appears on next open, recent first. No manual add.
            const allChats = () => {
                const map = new Map();
                for (const c of inbox.listChats('all')) map.set(c.chatId, { ...c });
                for (const [jid, subject] of Object.entries(groupNames)) {
                    if (!map.has(jid)) map.set(jid, { chatId: jid, isGroup: true, groupName: subject || 'Group', name: '', phone: '', lid: '', lastTime: 0, lastPreview: '', unread: 0, messages: [] });
                    else if (subject) map.get(jid).groupName = subject;
                }
                return [...map.values()].sort((a, b) => (b.lastTime || 0) - (a.lastTime || 0));
            };
            const chatByIndex = (idx) => {
                const chatId = lastChatIds[Number(idx)];
                if (!chatId) return null;
                return allChats().find(c => c.chatId === chatId) || inbox.getChat(chatId);
            };
            const chatTitle = async (chat) => {
                if (chat.isGroup) return '👥 ' + escHtml(groupNames[chat.chatId] || chat.groupName || 'Group');
                const pr = await resolvePerson({ phone: chat.phone, lid: chat.lid, name: chat.name });
                return '👤 ' + personText(pr.name || chat.name, pr.phone || chat.phone);
            };
            const chatLabel = (chat) => chat.isGroup
                ? (groupNames[chat.chatId] || chat.groupName || 'Group')
                : (chat.name || 'WhatsApp User');

            if (action === 'inboxown') {
                inbox.setIgnoreOwn(!inbox.getIgnoreOwn());
                await send(`📥 Nijer message ignore: ${inbox.getIgnoreOwn() ? 'ON ✅' : 'OFF ❌'}`, { inline_keyboard: [[{ text: '📥 Chat List', callback_data: 'inbox' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                return 'inbox-own-toggle';
            }
            if (action === 'inboxclear') { await send('⚠️ Inbox-er sob chat history clear korba?', confirmKeyboard('inboxclear_yes', '✅ Hya, Clear')); return 'inbox-clear-confirm'; }
            if (action === 'inboxclear_yes') { inbox.clear(); await send('✅ Inbox clear hoise.', mainKeyboard()); return 'inbox-cleared'; }
            if (action.startsWith('inboxpreset:')) {
                const [, idx, n] = action.split(':');
                const item = inbox.get(Number(idx));
                if (!item) { await send('❌ Message expire hoise.', mainKeyboard()); return 'inbox-expired'; }
                try { await sendReply(item, presets[Number(n)] || presets[0]); await send('✅ WhatsApp-e reply pathano hoise.', { inline_keyboard: [[{ text: '📥 Chat List', callback_data: 'inbox' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] }); return 'inbox-reply-sent'; }
                catch (e) { await send(`❌ Reply failed: ${e.message}`, mainKeyboard()); return 'inbox-reply-failed'; }
            }
            if (action.startsWith('inboxmsgpreset:')) {
                const [, idx, msgIdx, n] = action.split(':');
                const chat = chatByIndex(idx);
                const item = chat?.messages?.[Number(msgIdx)];
                if (!item) { await send('❌ Message expire hoise.', mainKeyboard()); return 'inbox-expired'; }
                try { await sendReply(item, presets[Number(n)] || presets[0]); await send('✅ WhatsApp-e reply pathano hoise.', { inline_keyboard: [[{ text: '💬 Chat Thread', callback_data: 'inboxchat:' + idx }, { text: '📥 Chat List', callback_data: 'inbox' }]] }); return 'inbox-reply-sent'; }
                catch (e) { await send(`❌ Reply failed: ${e.message}`, mainKeyboard()); return 'inbox-reply-failed'; }
            }
            if (action.startsWith('inboxchatpreset:')) {
                const [, idx, n] = action.split(':');
                const chat = chatByIndex(idx);
                if (!chat) { await send('❌ Chat expire hoise, list theke abar open koro.', mainKeyboard()); return 'inbox-expired'; }
                try { await sendToChat(chat, presets[Number(n)] || presets[0]); await send('✅ WhatsApp-e message pathano hoise.', { inline_keyboard: [[{ text: '💬 Chat Thread', callback_data: 'inboxchat:' + idx }, { text: '📥 Chat List', callback_data: 'inbox' }]] }); return 'inbox-chat-sent'; }
                catch (e) { await send(`❌ Send failed: ${e.message}`, mainKeyboard()); return 'inbox-chat-failed'; }
            }
            if (action.startsWith('inboxmsgreply:')) {
                const [, idx, msgIdx] = action.split(':');
                const chat = chatByIndex(idx);
                const item = chat?.messages?.[Number(msgIdx)];
                if (!item) { await send('❌ Message expire hoise.', mainKeyboard()); return 'inbox-expired'; }
                pendingInput = { kind: 'inbox-msg-reply', chatId: chat.chatId, msgId: item.msgId };
                await send('✍️ Reply-ta likhe pathao, ba preset button use koro:', { inline_keyboard: [
                    ...presetRows(`inboxmsgpreset:${idx}:${msgIdx}`),
                    [{ text: '❌ Cancel', callback_data: 'inboxchat:' + idx }]] });
                return 'inbox-reply-prompt';
            }
            if (action.startsWith('inboxchatreply:')) {
                const idx = action.split(':')[1];
                const chat = chatByIndex(idx);
                if (!chat) { await send('❌ Chat expire hoise, list theke abar open koro.', mainKeyboard()); return 'inbox-expired'; }
                pendingInput = { kind: 'inbox-chat-reply', chatId: chat.chatId };
                await send('✍️ Message-ta likhe pathao, ba preset button use koro:', { inline_keyboard: [
                    ...presetRows(`inboxchatpreset:${idx}`),
                    [{ text: '❌ Cancel', callback_data: 'inboxchat:' + idx }]] });
                return 'inbox-chat-reply-prompt';
            }
            if (action.startsWith('inboxreply:')) {
                const idx = Number(action.split(':')[1]);
                if (!inbox.get(idx)) { await send('❌ Message expire hoise.', mainKeyboard()); return 'inbox-expired'; }
                pendingInput = { kind: 'inbox-reply', index: idx };
                await send('✍️ Reply-ta likhe pathao (custom reply type kortei hobe), ba preset button use koro:', { inline_keyboard: [
                    ...presetRows(`inboxpreset:${idx}`),
                    [{ text: '❌ Cancel', callback_data: 'inbox' }]] });
                return 'inbox-reply-prompt';
            }
            if (action.startsWith('inboxview:')) {
                const idx = Number(action.split(':')[1]);
                const raw = inbox.get(idx);
                if (!raw) { await send('❌ Message expire hoise.', mainKeyboard()); return 'inbox-expired'; }
                const item = await enrich(raw);
                await send(`📥 ${item.isGroup ? '👥 ' + escHtml(item.group) : '📥 Inbox'}\n👤 ${personText(item.name, item.phone)}\n🕒 ${fmtTime(item.time)}\n\n${escHtml(item.text || '(media)')}`,
                    { inline_keyboard: [
                        [{ text: '↩️ Reply', callback_data: 'inboxreply:' + idx }],
                        [{ text: '⬅️ Chat List', callback_data: 'inbox' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                return 'inbox-view';
            }
            if (action.startsWith('inboxchat:')) {
                const idx = Number(action.split(':')[1]);
                const chat = chatByIndex(idx);
                if (!chat) { await send('❌ Chat expire hoise, list theke abar open koro.', mainKeyboard()); return 'inbox-expired'; }
                inbox.markRead(chat.chatId);
                const msgs = (chat.messages || []).slice(-12);
                const offset = (chat.messages || []).length - msgs.length;
                const lines = [];
                for (const m of msgs) {
                    const who = m.fromMe ? '🟢 Me' : '👤 ' + escHtml(m.senderName || 'WhatsApp User');
                    lines.push(`${who} • ${fmtTime(m.time)}\n${escHtml(m.text || '(media)')}`);
                }
                const rows = [];
                msgs.forEach((m, i) => {
                    if (!m.fromMe) rows.push([{ text: `↩️ Reply: ${String(m.text || '(media)').replace(/\s+/g, ' ').slice(0, 35)}`, callback_data: `inboxmsgreply:${idx}:${offset + i}` }]);
                });
                rows.push([{ text: '💬 Reply to Chat', callback_data: 'inboxchatreply:' + idx }, { text: '⚙️ Chat Actions', callback_data: 'wachatact:' + idx }]);
                rows.push([{ text: '⬅️ Chat List', callback_data: 'inbox' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
                await send(`${await chatTitle(chat)}\n${chat.isGroup ? '👥 Group chat' : '💬 Inbox chat'} • ${msgs.length}ta recent message\n\n${lines.join('\n\n') || 'Ekhono kono stored message nai. Reply to Chat diye message pathate paro.'}`,
                    { inline_keyboard: rows });
                return 'inbox-thread';
            }
            if (action === 'inboxrecent') {
                const items = inbox.list().slice(0, 15);
                const rows = []; const lines = [];
                for (let i = 0; i < items.length; i++) {
                    const item = await enrich(items[i]);
                    const preview = String(item.text || '').replace(/\s+/g, ' ').slice(0, 40);
                    lines.push(`${i + 1}. ${personText(item.name, item.phone)} • ${escHtml(item.group)} • ${fmtTime(item.time)}\n   ${escHtml(preview)}`);
                    rows.push([{ text: `📩 ${item.name || 'WhatsApp User'} • ${item.group}: ${preview}`.slice(0, 60), callback_data: 'inboxview:' + i }]);
                }
                rows.push([{ text: '⬅️ Chat List', callback_data: 'inbox' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
                await send('🕘 Recent Messages (' + items.length + ')\n\n' + (lines.join('\n') || 'Kono recent message nai.'), { inline_keyboard: rows });
                return 'inbox-recent';
            }
            // Chat list (default): tabs + pagination, auto-added chats.
            const parts = action.split(':');
            const filter = ['group', 'dm'].includes(parts[1]) ? parts[1] : 'all';
            const page = Math.max(0, Number(parts[2]) || 0);
            const PAGE = 10;
            const chats = allChats().filter(c => filter === 'all' || (filter === 'group' ? c.isGroup : !c.isGroup));
            lastChatIds = chats.map(c => c.chatId);
            const pageChats = chats.slice(page * PAGE, page * PAGE + PAGE);
            const rows = [[
                { text: (filter === 'all' ? '✅ ' : '') + '📥 All', callback_data: 'inboxchats:all:0' },
                { text: (filter === 'group' ? '✅ ' : '') + '👥 Groups', callback_data: 'inboxchats:group:0' },
                { text: (filter === 'dm' ? '✅ ' : '') + '💬 Inbox', callback_data: 'inboxchats:dm:0' }]];
            const lines = [];
            for (let i = 0; i < pageChats.length; i++) {
                const chat = pageChats[i];
                const idx = page * PAGE + i;
                const preview = String(chat.lastPreview || '').replace(/\s+/g, ' ').slice(0, 40);
                const unread = chat.unread ? ` 🔴${chat.unread}` : '';
                lines.push(`${await chatTitle(chat)}${unread}${chat.lastTime ? ' • ' + fmtTime(chat.lastTime) : ''}${preview ? '\n   ' + escHtml(preview) : ''}`);
                rows.push([{ text: `${chat.isGroup ? '👥' : '👤'} ${chatLabel(chat)}${unread}${preview ? ': ' + preview : ''}`.slice(0, 60), callback_data: 'inboxchat:' + idx }]);
            }
            const nav = [];
            if (page > 0) nav.push({ text: '⬅️ Prev', callback_data: `inboxchats:${filter}:${page - 1}` });
            if ((page + 1) * PAGE < chats.length) nav.push({ text: 'Next ➡️', callback_data: `inboxchats:${filter}:${page + 1}` });
            if (nav.length) rows.push(nav);
            rows.push([{ text: '🕘 Recent Messages', callback_data: 'inboxrecent' }]);
            rows.push([{ text: inbox.getIgnoreOwn() ? '🙈 Nijer Msg Ignore: ON' : '👀 Nijer Msg Ignore: OFF', callback_data: 'inboxown' }, { text: '🧹 Clear Inbox', callback_data: 'inboxclear' }]);
            rows.push([{ text: '⬅️ Main Menu', callback_data: 'menu' }]);
            await send(`📥 WhatsApp Chats (${chats.length}ta${chats.length > PAGE ? `, page ${page + 1}/${Math.ceil(chats.length / PAGE)}` : ''})\nSob group + inbox chat auto list-e ashe, notun message/group ashle notun button nijei jog hobe.\n\n${lines.join('\n') || 'Kono chat nai ekhono.'}\n\nChat button tap korle thread + Reply kora jabe.`, { inline_keyboard: rows });
            return 'inbox-chat-list';
        }
        if (action === 'tools') {
            let maint = false;
            try { maint = !!JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'maintenance.json'), 'utf8'))?.enabled; } catch {}
            await send('🛠️ More Tools — button tap koro:', { inline_keyboard: [
                [{ text: '🩺 Health Check', callback_data: 'health' }, { text: '🧾 Error Logs (20)', callback_data: 'logs20' }],
                [{ text: '🧹 Storage / Cleanup', callback_data: 'storage' }, { text: '🔐 Session Info', callback_data: 'sessioninfo' }],
                [{ text: '🧩 Env Check', callback_data: 'envcheck' }, { text: '🗄️ Redis Status', callback_data: 'redis' }],
                [{ text: '📊 Command Stats', callback_data: 'cmdstats' }, { text: '👥 Group Stats', callback_data: 'groupstats' }],
                [{ text: '🚀 Speed Test', callback_data: 'ping' }, { text: '⬆️ Version Check', callback_data: 'versioncheck' }],
                [{ text: '💾 Backup List', callback_data: 'backuplist' }, { text: '📢 Announcement', callback_data: 'broadcast' }],
                [{ text: '🔌 Reconnect WhatsApp', callback_data: 'reconnect' }, { text: maint ? '🛠️ Maintenance: ON ✅' : '🛠️ Maintenance: OFF ❌', callback_data: 'maintenance' }],
                [{ text: '⬅️ Main Menu', callback_data: 'menu' }]] });
            return 'tools-menu';
        }
        if (action === 'health' || action === 'redis' || action === 'sessioninfo' || action === 'envcheck' ||
            action === 'storage' || action === 'cmdstats' || action === 'groupstats' || action === 'backuplist' ||
            action === 'versioncheck' || action === 'logs20') {
            const sock = deps.getSock?.();
            const back = { inline_keyboard: [[{ text: '🛠️ More Tools', callback_data: 'tools' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] };
            const dirSize = (dir) => { let total = 0, files = 0; const walk = (d) => { try { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const fp = path.join(d, e.name); if (e.isDirectory()) walk(fp); else { try { total += fs.statSync(fp).size; files++; } catch {} } } } catch {} }; walk(path.join(ROOT, dir)); return { total, files }; };
            const fmtBytes = (n) => n >= 1048576 ? (n / 1048576).toFixed(2) + ' MB' : n >= 1024 ? (n / 1024).toFixed(1) + ' KB' : n + ' B';
            if (action === 'logs20') { await send(recentLogs.length ? '🧾 Last ' + Math.min(20, recentLogs.length) + ' errors/warnings:\n\n' + recentLogs.slice(-20).join('\n') : '🧾 Recent error/warning nai ✅', back); return 'logs20'; }
            if (action === 'redis') {
                let line = '🗄️ Redis: not configured';
                try { const st = require('./persistent_data').getRedisStatus?.(); if (st) line = '🗄️ Redis: ' + (!st.configured ? 'not configured' : st.disabled ? 'auth rejected (403) — local backup active ⚠️' : 'configured ✅'); } catch (e) { line = '🗄️ Redis check failed: ' + e.message; }
                await send(line + '\nEnv names: UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN (value dekha hoy na)', back); return 'redis';
            }
            if (action === 'envcheck') {
                const names = ['GEMINI_API_KEY','GROQ_API_KEY','OPENROUTER_API_KEY','TELEGRAM_BOT_TOKEN','BACKUP_TG_BOT_TOKEN','BACKUP_TG_CHAT_ID','UPSTASH_REDIS_REST_URL','UPSTASH_REDIS_REST_TOKEN','UPDATE_ZIP_URL'];
                const rows = names.map(n => {
                    const present = Boolean(process.env[n]) || [1,2,3,4,5].some(i => process.env[n + '_' + i] || process.env[n.replace('_KEY','_KEY_' + i)]);
                    return (present ? '✅ ' : '❌ ') + n;
                });
                await send('🧩 Env Check (shudhu name, value na):\n\n' + rows.join('\n'), back); return 'envcheck';
            }
            if (action === 'sessioninfo') {
                const sess = dirSize('session');
                let registered = 'unknown';
                try { registered = JSON.parse(fs.readFileSync(path.join(ROOT, 'session', 'creds.json'), 'utf8'))?.registered ? 'yes ✅' : 'no ❌'; } catch {}
                await send(['🔐 Session Info', `📶 WhatsApp: ${sock?.user ? 'Connected ✅' : 'Not connected ❌'}`, `👤 Account: ${sock?.user?.name || 'Mahiru Shiina'}`, `📁 Session folder: ${fmtBytes(sess.total)} (${sess.files} file)`, `✅ Registered: ${registered}`, '⚠️ Session file karo sathe share koro na.'].join('\n'), back);
                return 'sessioninfo';
            }
            if (action === 'storage') {
                const parts = ['tmp','temp','data','session','node_modules'].map(d => { const r = dirSize(d); return `📁 ${d}: ${fmtBytes(r.total)} (${r.files} file)`; });
                let res = ''; try { res = require('./hostingResources').getResourceLines().disk; } catch {}
                await send('🧹 Storage:\n' + (res ? res + '\n' : '') + '\n' + parts.join('\n'), { inline_keyboard: [
                    [{ text: '🧹 Clear tmp/temp Cache', callback_data: 'cleantmp' }],
                    [{ text: '🛠️ More Tools', callback_data: 'tools' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                return 'storage';
            }
            if (action === 'cmdstats') {
                let text = '📊 Command Stats:\n\n';
                try {
                    const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'commandUsage.json'), 'utf8'));
                    const counts = data?.counts || {};
                    const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 15);
                    text += (data?.date ? 'Date: ' + data.date + '\n' : '') + (top.length ? top.map(([n, c], i) => `${i + 1}. .${n} — ${c}`).join('\n') + `\n\nTotal: ${Object.values(counts).reduce((a, b) => a + b, 0)}` : 'Ajo kono command use hoy nai.');
                } catch { text += 'Stats data nai.'; }
                await send(text, back); return 'cmdstats';
            }
            if (action === 'groupstats') {
                let text = '👥 Group Stats: WhatsApp connected na';
                if (sock?.groupFetchAllParticipating) {
                    try {
                        const all = await Promise.race([sock.groupFetchAllParticipating(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]);
                        const groups = Object.values(all || {});
                        const members = groups.reduce((a, g) => a + (g?.participants?.length || 0), 0);
                        const biggest = [...groups].sort((a, b) => (b?.participants?.length || 0) - (a?.participants?.length || 0)).slice(0, 5);
                        text = `👥 Group Stats\nTotal groups: ${groups.length}\nTotal members (sob group miliye): ${members}\n\nBoro group:\n` +
                            biggest.map((g, i) => `${i + 1}. ${g?.subject || 'Group'} (${g?.participants?.length ?? '?'} members)`).join('\n');
                    } catch { text = '👥 Group Stats ana jay nai (timeout).'; }
                }
                await send(text, back); return 'groupstats';
            }
            if (action === 'backuplist') {
                const rows = [];
                for (const dir of ['.mahiru-backup', 'backups', 'backup']) {
                    try {
                        for (const f of fs.readdirSync(path.join(ROOT, dir))) {
                            try { const st = fs.statSync(path.join(ROOT, dir, f)); if (st.isFile()) rows.push({ f: dir + '/' + f, size: st.size, mtime: st.mtimeMs }); } catch {}
                        }
                    } catch {}
                }
                rows.sort((a, b) => b.mtime - a.mtime);
                await send('💾 Backup List (' + rows.length + '):\n\n' + (rows.length
                    ? rows.slice(0, 15).map((r, i) => `${i + 1}. ${r.f} — ${fmtBytes(r.size)} — ${new Date(r.mtime).toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka' })}`).join('\n')
                    : 'Local backup file nai. Daily backup Telegram-e pathano hoy.'), back);
                return 'backuplist';
            }
            if (action === 'versioncheck') {
                let latest = 'check kora jay nai';
                try {
                    const res = await fetchImpl('https://raw.githubusercontent.com/sahariya13-coder/Mahiru-whatsappBot/main/settings.js', { signal: AbortSignal.timeout(10000) });
                    const txt = await res.text();
                    const m = txt.match(/version\s*[:=]\s*['"]([0-9.]+)['"]/);
                    if (m) latest = 'v' + m[1];
                } catch {}
                const current = 'v' + (settings.version || 'unknown');
                await send(`⬆️ Version Check\nCurrent: ${current}\nGitHub main: ${latest}\n` +
                    (latest === current ? '✅ Up to date ache.' : latest.startsWith('v') ? '⚠️ Notun version ache — Update button diye update korte paro.' : ''),
                    { inline_keyboard: [[{ text: '⬆️ Update Now', callback_data: 'update' }], [{ text: '🛠️ More Tools', callback_data: 'tools' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                return 'versioncheck';
            }
            // health
            const mem = process.memoryUsage();
            let redisLine = 'unknown';
            try { const st = require('./persistent_data').getRedisStatus?.(); if (st) redisLine = !st.configured ? 'not configured' : st.disabled ? '403 ⚠️ (local backup)' : 'ok ✅'; } catch {}
            let resLines = '';
            try { const r = require('./hostingResources').getResourceLines(); resLines = r.ram + '\n' + r.disk; } catch { resLines = `🧠 RAM: ${Math.round(mem.rss / 1048576)} MB`; }
            await send(['🩺 Health Check', `📶 WhatsApp: ${sock?.user ? 'Connected ✅' : 'Not connected ❌'}`, `⚙️ Version: v${settings.version || 'unknown'}`, `⏱️ Uptime: ${fmtUptime(process.uptime())}`, resLines, `🗄️ Redis: ${redisLine}`, `🧾 Recent errors: ${recentLogs.length}`, `🕒 ${new Date().toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka' })}`].join('\n'),
                { inline_keyboard: [[{ text: '🏓 Ping', callback_data: 'ping' }, { text: '🧾 Error Logs', callback_data: 'logs20' }], [{ text: '🛠️ More Tools', callback_data: 'tools' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
            return 'health';
        }
        if (action === 'reconnect') { await send('⚠️ WhatsApp socket reconnect korba? Bot restart hobe na, shudhu connection notun hobe, kichukhon offline thakbe.', confirmKeyboard('reconnect_yes', '✅ Hya, Reconnect')); return 'reconnect-confirm'; }
        if (action === 'reconnect_yes') {
            const sock = deps.getSock?.();
            try {
                if (deps.reconnectSock) await deps.reconnectSock();
                else if (sock?.ws?.close) sock.ws.close();
                else if (sock?.end) sock.end(new Error('Telegram reconnect'));
                else throw new Error('Socket pawa jay nai');
                await send('🔌 Reconnect shuru hoise, auto-reconnect hobe. Status button diye check koro.', mainKeyboard());
                return 'reconnect-ok';
            } catch (e) { await send(`❌ Reconnect failed: ${e.message}`, mainKeyboard()); return 'reconnect-failed'; }
        }
        if (action === 'maintenance') {
            let maint = false;
            try { maint = !!JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'maintenance.json'), 'utf8'))?.enabled; } catch {}
            await send(`🛠️ Maintenance Mode ekhon ${maint ? 'ON ✅ (owner/sudo chara command bondho)' : 'OFF ❌'}\n${maint ? 'OFF' : 'ON'} korba?`, confirmKeyboard('maintenance_yes', maint ? '✅ Hya, OFF koro' : '✅ Hya, ON koro'));
            return 'maintenance-confirm';
        }
        if (action === 'maintenance_yes') {
            let maint = false;
            try { maint = !!JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'maintenance.json'), 'utf8'))?.enabled; } catch {}
            try {
                fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true });
                fs.writeFileSync(path.join(ROOT, 'data', 'maintenance.json'), JSON.stringify({ enabled: !maint, updatedAt: Date.now() }, null, 2));
                await send(`🛠️ Maintenance Mode ekhon ${!maint ? 'ON ✅ — owner/sudo chara sob command bondho thakbe.' : 'OFF ❌ — sob command abar cholbe.'}`, mainKeyboard());
                return 'maintenance-ok';
            } catch (e) { await send(`❌ Maintenance toggle failed: ${e.message}`, mainKeyboard()); return 'maintenance-failed'; }
        }
        if (action === 'restore') { await send('♻️ Restore korte Mahiru backup file (.json.gz) ei chat-e Document hishebe pathao. Restore-er age safety backup neya hobe.', mainKeyboard()); return 'restore-help'; }
        if (action === 'backup') {
            try { await doBackup(); await send('✅ Backup pathano hoise.', mainKeyboard()); return 'backup-ok'; }
            catch (e) { await send(`❌ Backup failed: ${e.message}`, mainKeyboard()); return 'backup-failed'; }
        }
        if (action === 'restart') { await send('⚠️ Bot restart korba? WhatsApp kichukhon offline thakbe.', confirmKeyboard('restart_yes', '✅ Hya, Restart')); return 'restart-confirm'; }
        if (action === 'restart_yes') {
            await send('🔄 Bot restart hocche...');
            (deps.exitProcess || ((c) => setTimeout(() => process.exit(c), 1000)))(0);
            return 'restart-ok';
        }
        if (action === 'mode') {
            await send(modeText(), modeKeyboard());
            return 'mode-menu';
        }
        if (action === 'mode_group' || action === 'mode_inbox') {
            const target = action === 'mode_group' ? 'group' : 'inbox';
            try {
                const modes = toggleMode(target);
                await send(modeText(modes), modeKeyboard(modes));
                return target === 'group' ? 'mode-group-' + modes.groupMode : 'mode-inbox-' + modes.inboxMode;
            } catch (e) { await send(`❌ Mode change failed: ${e.message}`, modeKeyboard()); return 'mode-failed'; }
        }
        if (action === 'mode_public' || action === 'mode_private') {
            const m = action === 'mode_public' ? 'public' : 'private';
            await send(`⚠️ Group + Inbox mode ${m.toUpperCase()} korba?`, confirmKeyboard(action + '_yes', `✅ Hya, ${m}`));
            return 'mode-confirm';
        }
        if (action === 'mode_public_yes' || action === 'mode_private_yes') {
            const m = action.startsWith('mode_public') ? 'public' : 'private';
            try { setMode(m); await send(`✅ Mode ekhon ${m.toUpperCase()} (group + inbox).`, mainKeyboard()); return 'mode-ok'; }
            catch (e) { await send(`❌ Mode change failed: ${e.message}`, mainKeyboard()); return 'mode-failed'; }
        }
        if (action === 'update') { await send('⚠️ GitHub theke latest code diye bot update + restart korba?', confirmKeyboard('update_yes', '✅ Hya, Update')); return 'update-confirm'; }
        if (action === 'update_yes') {
            await send('⬆️ Update shuru hocche...');
            try {
                const updateCommand = deps.updateCommand || require('../commands/update');
                const fakeSock = { sendMessage: async (_jid, content) => { if (content?.text) await send(content.text); } };
                await updateCommand(fakeSock, 'telegram-owner', { key: { fromMe: true, remoteJid: 'telegram-owner' } });
                return 'update-ok';
            } catch (e) { await send(`❌ Update failed: ${e.message}`, mainKeyboard()); return 'update-failed'; }
        }
        if (action === 'broadcast') {
            await send('📢 Broadcast — preset button tap koro, ba nijer message likhte chaile Custom:', { inline_keyboard: [
                [{ text: '🛠️ Maintenance Notice', callback_data: 'bcpreset:0' }],
                [{ text: '⬆️ Bot Updated Notice', callback_data: 'bcpreset:1' }],
                [{ text: '📜 Rules Reminder', callback_data: 'bcpreset:2' }],
                [{ text: '✍️ Custom Message (type)', callback_data: 'bccustom' }],
                [{ text: '❌ Cancel', callback_data: 'menu' }]] });
            return 'broadcast-menu';
        }
        if (action.startsWith('bcpreset:')) {
            const presets = [
                '🛠️ Mahiru maintenance cholche, kichukhon bot slow/offline thakte pare. Dhonnobad! 💗',
                '⬆️ Mahiru bot update hoise! Notun feature dekhte .menu likho. 💗',
                '📜 Sobai group rules mene cholo, spam/link theke biroto thako. Dhonnobad! 💗'];
            pendingBroadcast = { stage: 'await-confirm', text: presets[Number(action.split(':')[1])] || presets[0] };
            const sock = deps.getSock?.(); let count = '?';
            try { if (sock?.groupFetchAllParticipating) count = Object.keys(await sock.groupFetchAllParticipating() || {}).length; } catch {}
            await send(`📢 Broadcast preview (${count} group-e jabe):\n\n${pendingBroadcast.text}\n\nPathaba?`, confirmKeyboard('broadcast_yes', '✅ Hya, Pathao'));
            return 'broadcast-preset-confirm';
        }
        if (action === 'bccustom') {
            pendingBroadcast = { stage: 'await-text', text: '' };
            await send('📢 Broadcast message-ta ekhon likhe pathao (custom text type kortei hobe).', cancelBack('broadcast'));
            return 'broadcast-prompt';
        }
        if (action === 'broadcast_yes') {
            const text = pendingBroadcast?.text || '';
            pendingBroadcast = null;
            if (!text) { await send('❌ Broadcast text nai.', mainKeyboard()); return 'broadcast-empty'; }
            const sock = deps.getSock?.();
            if (!sock?.groupFetchAllParticipating || !sock?.sendMessage) { await send('❌ WhatsApp connected na.', mainKeyboard()); return 'broadcast-failed'; }
            try {
                const all = await sock.groupFetchAllParticipating();
                const jids = Object.keys(all || {});
                await send(`📢 ${jids.length} group-e broadcast pathano hocche...`);
                let ok = 0, fail = 0;
                for (const jid of jids) {
                    try { await sock.sendMessage(jid, { text }); ok++; } catch { fail++; }
                    await new Promise(r => setTimeout(r, deps.broadcastDelayMs ?? 1000));
                }
                await send(`✅ Broadcast done. Success: ${ok}, Failed: ${fail}`, mainKeyboard());
                return 'broadcast-ok';
            } catch (e) { await send(`❌ Broadcast failed: ${e.message}`, mainKeyboard()); return 'broadcast-failed'; }
        }
        if (action === 'topcmd') {
            let text = '🏆 Ajker top commands:\n\n';
            try {
                const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'commandUsage.json'), 'utf8'));
                const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
                const counts = data?.date === today ? (data.counts || {}) : {};
                const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 10);
                const total = Object.values(counts).reduce((a, b) => a + b, 0);
                text += top.length ? top.map(([n, c], i) => `${i + 1}. .${n} — ${c}`).join('\n') + `\n\nTotal today: ${total}` : 'Ajke ekhono kono command use hoy nai.';
            } catch { text += 'Ajke ekhono kono command use hoy nai.'; }
            await send(text, mainKeyboard()); return 'topcmd';
        }
        if (action === 'banlist') {
            let list = [];
            try { const d = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'banned.json'), 'utf8')); list = Array.isArray(d) ? d : Object.keys(d || {}); } catch {}
            const persons = [];
            for (const x of list.slice(0, 30)) persons.push(await resolvePerson({ jid: typeof x === 'string' ? x : '' }));
            const names = persons.map((pr, i) => `${i + 1}. ${personText(pr.name, pr.phone)}`);
            await send(`🚫 Banned users: ${list.length}` + (names.length ? '\n\n' + names.join('\n') : ''), mainKeyboard());
            return 'banlist';
        }
        if (action === 'anticall') {
            let enabled = false;
            try { enabled = !!JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'anticall.json'), 'utf8'))?.enabled; } catch {}
            await send(`📞 Anticall ekhon ${enabled ? 'ON ✅' : 'OFF ❌'}`, { inline_keyboard: [
                [{ text: enabled ? '📞 Anticall OFF koro' : '📞 Anticall ON koro', callback_data: enabled ? 'anticall_off' : 'anticall_on' }],
                [{ text: '❌ Cancel', callback_data: 'menu' }]] });
            return 'anticall-menu';
        }
        if (action === 'anticall_on' || action === 'anticall_off') {
            const enable = action === 'anticall_on';
            try {
                fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true });
                fs.writeFileSync(path.join(ROOT, 'data', 'anticall.json'), JSON.stringify({ enabled: enable }, null, 2));
                await send(`✅ Anticall ${enable ? 'ON' : 'OFF'} kora hoise.`, mainKeyboard());
                return 'anticall-ok';
            } catch (e) { await send(`❌ Anticall failed: ${e.message}`, mainKeyboard()); return 'anticall-failed'; }
        }
        if (action === 'toggles') {
            await send('⚙️ All On/Off Toggles (tap = toggle)\nNote: Autoreact permanently locked OFF (code-e). Takeover per-inbox, Owner menu-te count/clear ache.', togglesKeyboard());
            return 'toggles';
        }
        if (action.startsWith('tg:')) {
            const key = action.slice(3);
            try {
                const next = !globalToggleState(key);
                setGlobalToggle(key, next);
                await send(`✅ ${key} ekhon ${next ? 'ON' : 'OFF'}`, togglesKeyboard());
                return 'toggle-ok';
            } catch (e) { await send(`❌ Toggle failed: ${e.message}`, togglesKeyboard()); return 'toggle-failed'; }
        }
        if (action === 'gtoggles' || action === 'gactpick') {
            const sock = deps.getSock?.();
            if (!sock?.groupFetchAllParticipating) { await send('❌ WhatsApp connected na.', mainKeyboard()); return 'gtoggles-failed'; }
            try {
                const all = await sock.groupFetchAllParticipating();
                lastGroupList = Object.entries(all || {}).map(([jid, g]) => ({ jid, subject: g?.subject || 'Group' })).slice(0, 30);
                const rows = lastGroupList.map((g, i) => [{ text: `👥 ${g.subject}`.slice(0, 60), callback_data: (action === 'gactpick' ? 'ga:' : 'gp:') + i }]);
                rows.push([{ text: '⬅️ Main Menu', callback_data: 'menu' }]);
                await send(action === 'gactpick' ? '👥 Kon group activate/deactivate korba?' : '👥 Kon group-er settings change korba?', { inline_keyboard: rows });
                return 'group-pick';
            } catch (e) { await send(`❌ Group list failed: ${e.message}`, mainKeyboard()); return 'gtoggles-failed'; }
        }
        if (action.startsWith('gp:') || action.startsWith('gf:')) {
            const parts = action.split(':');
            const idx = Number(parts[1]);
            const group = lastGroupList[idx];
            if (!group) { await send('❌ Group list expire hoise, abar pick koro.', mainKeyboard()); return 'group-expired'; }
            if (action.startsWith('gf:')) {
                const feature = parts[2];
                try { setGroupFeatureState(group.jid, feature, !groupFeatureState(group.jid, feature)); }
                catch (e) { await send(`❌ ${feature} failed: ${e.message}`); }
            }
            const rows = [];
            for (let i = 0; i < GROUP_FEATURES.length; i += 2) {
                rows.push(GROUP_FEATURES.slice(i, i + 2).map(([key, label]) => ({
                    text: `${label}: ${groupFeatureState(group.jid, key) ? 'ON ✅' : 'OFF ❌'}`,
                    callback_data: `gf:${idx}:${key}`
                })));
            }
            rows.push([{ text: '⬅️ Group List', callback_data: 'gtoggles' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
            await send(`👥 ${group.subject} — Group Toggles (tap = toggle)`, { inline_keyboard: rows });
            return 'group-toggles';
        }
        if (action.startsWith('ga:')) {
            const group = lastGroupList[Number(action.slice(3))];
            if (!group) { await send('❌ Group list expire hoise.', mainKeyboard()); return 'group-expired'; }
            let active = true;
            try { active = require('./groupAccess').isActive(group.jid); } catch {}
            await send(`👥 ${group.subject}\nStatus: ${active ? 'Active ✅' : 'Inactive ❌'}`, { inline_keyboard: [
                [{ text: active ? '⏸️ Deactivate (gdeact)' : '▶️ Activate (gact)', callback_data: `ga2:${action.slice(3)}:${active ? 'off' : 'on'}` }],
                [{ text: '🗑️ Leave Group (gdelete)', callback_data: `gdel:${action.slice(3)}` }],
                [{ text: '⬅️ Main Menu', callback_data: 'menu' }]] });
            return 'group-access';
        }
        if (action.startsWith('ga2:')) {
            const [, idx, onoff] = action.split(':');
            const group = lastGroupList[Number(idx)];
            if (!group) return 'group-expired';
            try { require('./groupAccess').setActive(group.jid, onoff === 'on'); await send(`✅ ${group.subject} ${onoff === 'on' ? 'Active' : 'Deactivated'}`, mainKeyboard()); return 'gact-ok'; }
            catch (e) { await send(`❌ Failed: ${e.message}`, mainKeyboard()); return 'gact-failed'; }
        }
        if (action.startsWith('gdel:') && !action.endsWith('_yes')) {
            const group = lastGroupList[Number(action.slice(5))];
            await send(`⚠️ ${group?.subject || 'Group'} theke bot leave korbe?`, confirmKeyboard(action + '_yes', '✅ Hya, Leave'));
            return 'gdelete-confirm';
        }
        if (action.startsWith('gdel:') && action.endsWith('_yes')) {
            const group = lastGroupList[Number(action.slice(5, -4))];
            const sock = deps.getSock?.();
            try {
                require('./groupAccess').setActive(group.jid, false);
                await sock.groupLeave(group.jid);
                await send(`✅ ${group.subject} theke leave kora hoise.`, mainKeyboard());
                return 'gdelete-ok';
            } catch (e) { await send(`❌ Leave failed: ${e.message}`, mainKeyboard()); return 'gdelete-failed'; }
        }
        if (action === 'owner') {
            let lockdown = false, takeoverCount = 0;
            try { lockdown = !!require('./dynamicOwners').getState().lockdown; } catch {}
            try { takeoverCount = Object.keys(readJsonFile('data/takeover_prefs.json').chats || {}).length; } catch {}
            await send(`👑 Owner Commands\n🔐 Lockdown: ${lockdown ? 'ON' : 'OFF'} | 🎭 Takeover inbox: ${takeoverCount}`, { inline_keyboard: [
                [{ text: '👑 Owner List', callback_data: 'ownerlist' }, { text: '➕ Add Owner', callback_data: 'addowner' }],
                [{ text: '➖ Remove Owner', callback_data: 'delowner' }, { text: lockdown ? '🔓 Unlockdown' : '🔐 Lockdown', callback_data: 'lockdown' }],
                [{ text: '🚫 Block Number', callback_data: 'block' }, { text: '✅ Unblock Number', callback_data: 'unblock' }],
                [{ text: '👥 Group Activate/Leave', callback_data: 'gactpick' }, { text: '🧹 Clean Temp', callback_data: 'cleantmp' }],
                [{ text: '🎭 Clear Takeover', callback_data: 'cleartakeover' }, { text: '🩺 Sys Health', callback_data: 'status' }],
                [{ text: '🛡️ Sudo List', callback_data: 'sudolist' }, { text: '➕ Add Sudo', callback_data: 'addsudo' }],
                [{ text: '➖ Remove Sudo', callback_data: 'delsudo' }, { text: '⚠️ Clear Session', callback_data: 'clearsession' }],
                [{ text: '⬅️ Back', callback_data: 'menu' }]] });
            return 'owner-menu';
        }
        if (action === 'ownerlist') {
            try {
                const st = require('./dynamicOwners').getState();
                const owners = Array.isArray(st?.owners) ? st.owners : [];
                const rows = [];
                for (let i = 0; i < owners.length; i++) {
                    const pr = await resolvePerson(owners[i] || {});
                    rows.push(`${i + 1}. ${personText(pr.name || owners[i]?.name, pr.phone)}`);
                }
                const text = `👑 Owner List (${owners.length})\n🔐 Lockdown: ${st?.lockdown ? 'ON' : 'OFF'}\n\n` +
                    (rows.length ? rows.join('\n') : 'কোনো Dynamic Owner যোগ করা হয়নি।\nAdd করতে Owner Commands > ➕ Add Owner চাপ দাও।');
                await send(text, { inline_keyboard: [
                    [{ text: '➕ Add Owner', callback_data: 'addowner' }, { text: '➖ Remove Owner', callback_data: 'delowner' }],
                    [{ text: '⬅️ Owner Commands', callback_data: 'owner' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
            } catch (e) {
                console.error('[TG CONTROL] ownerlist failed:', e.message);
                await send(`❌ Owner List ana jay nai: ${e.message}`, mainKeyboard());
            }
            return 'ownerlist';
        }
        if (action === 'sudolist') {
            try {
                const list = await require('./index').getSudoList();
                const arr = (Array.isArray(list) ? list : []).filter(Boolean);
                const persons = [];
                for (const jid of arr) {
                    const pr = await resolvePerson({ jid: String(jid) });
                    if (persons.some(x => (pr.phone && x.phone === pr.phone) || (pr.lid && x.lid === pr.lid))) continue;
                    persons.push(pr);
                }
                const rows = persons.map((pr, i) => `${i + 1}. ${personText(pr.name, pr.phone)}`);
                const text = `🛡️ Sudo List (${persons.length})\n\n` +
                    (rows.length ? rows.join('\n') : 'কোনো Sudo user নেই।\nAdd করতে ➕ Add Sudo চাপ দাও।');
                await send(text, { inline_keyboard: [
                    [{ text: '➕ Add Sudo', callback_data: 'addsudo' }, { text: '➖ Remove Sudo', callback_data: 'delsudo' }],
                    [{ text: '⬅️ Owner Commands', callback_data: 'owner' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
            } catch (e) {
                console.error('[TG CONTROL] sudolist failed:', e.message);
                await send(`❌ Sudo List ana jay nai: ${e.message}`, mainKeyboard());
            }
            return 'sudolist';
        }
        if (action.startsWith('pick:')) {
            const [, kind, idx] = action.split(':');
            const u = lastUserPick[Number(idx)];
            if (!u) { await send('❌ List expire hoise, abar select koro.', mainKeyboard()); return 'pick-expired'; }
            return applyNumberAction(kind, u);
        }
        if (action.startsWith('typenum:')) {
            const kind = action.split(':')[1];
            pendingInput = { kind };
            await send('✍️ WhatsApp number (country code shoho, jemon 8801...) othoba LID (jemon 123456789012345@lid) likhe pathao.', cancelBack('owner'));
            return 'type-number-prompt';
        }
        if (action === 'delowner' || action === 'delsudo') {
            const isOwner = action === 'delowner';
            let items = [];
            try {
                if (isOwner) { lastOwnerList = require('./dynamicOwners').getState().owners || []; for (const o of lastOwnerList) items.push(await resolvePerson(o || {})); lastOwnerList = items; }
                else { const raw = (await require('./index').getSudoList()||[]).filter(Boolean); for (const j of raw) { const pr = await resolvePerson({ jid: String(j) }); if (!items.some(x => (pr.phone && x.phone === pr.phone) || (pr.lid && x.lid === pr.lid))) items.push(pr); } lastSudoList = items; }
            } catch {}
            if (!items.length) { await send(isOwner?'👑 Kono Dynamic Owner nai, remove korar kichu nai.':'🛡️ Kono Sudo nai, remove korar kichu nai.', { inline_keyboard: [[{ text:'⬅️ Owner Commands', callback_data:'owner' }]] }); return 'remove-empty'; }
            const rows = items.map((it,i)=>[{ text:`➖ ${it.name || 'WhatsApp User ' + (i + 1)}`.slice(0,60), callback_data:`rm:${action}:${i}` }]);
            rows.push([{ text:'❌ Cancel', callback_data:'menu' },{ text:'⬅️ Back', callback_data:'owner' }]);
            await send((isOwner?'👑 Kon Owner remove korba?':'🛡️ Kon Sudo remove korba?')+' Button tap koro:', { inline_keyboard: rows });
            return 'remove-picker';
        }
        if (action.startsWith('rm:')) {
            const [, kind, idx] = action.split(':');
            const ident = kind==='delowner' ? lastOwnerList[Number(idx)] : lastSudoList[Number(idx)];
            if (!ident) { await send('❌ List expire hoise.', mainKeyboard()); return 'remove-expired'; }
            return applyNumberAction(kind, ident);
        }
        if (action === 'unblock') {
            let blocked = [];
            try { const sock=deps.getSock?.(); if (sock?.fetchBlocklist) blocked = await sock.fetchBlocklist() || []; } catch {}
            if (!blocked.length) { try { const d=readJsonFile('data/banned.json',[]); blocked = Array.isArray(d)?d:Object.keys(d||{}); } catch {} }
            lastUserPick = [];
            for (const j of blocked.slice(0, 30)) lastUserPick.push(await resolvePerson({ jid: String(j) }));
            const rows = lastUserPick.map((u,i)=>[{ text:`✅ Unblock ${u.name || 'WhatsApp User ' + (i + 1)}`.slice(0,60), callback_data:`pick:unblock:${i}` }]);
            rows.push([{ text:'✍️ Notun Number (type)', callback_data:'typenum:unblock' }]);
            rows.push([{ text:'❌ Cancel', callback_data:'menu' },{ text:'⬅️ Back', callback_data:'owner' }]);
            await send('✅ Kake unblock korba?'+(lastUserPick.length?' Button tap koro:':' Blocked list khali.'), { inline_keyboard: rows });
            return 'unblock-picker';
        }
        if (['addowner', 'block', 'addsudo'].includes(action)) {
            const titles = { addowner:'👑 Kon user-ke Owner banaba?', addsudo:'🛡️ Kon user-ke Sudo banaba?', block:'🚫 Kon user-ke block korba?' };
            return userPicker(action, titles[action]);
        }
        if (action === 'lockdown') {
            let lockdown = false;
            try { lockdown = !!require('./dynamicOwners').getState().lockdown; } catch {}
            await send(`⚠️ Lockdown ${lockdown ? 'OFF' : 'ON'} korba?`, confirmKeyboard('lockdown_yes', '✅ Hya'));
            return 'lockdown-confirm';
        }
        if (action === 'lockdown_yes') {
            try {
                const cur = !!require('./dynamicOwners').getState().lockdown;
                require('./dynamicOwners').setLockdown(!cur);
                await send(`✅ Lockdown ekhon ${!cur ? 'ON 🔐' : 'OFF 🔓'}`, mainKeyboard());
                return 'lockdown-ok';
            } catch (e) { await send(`❌ ${e.message}`, mainKeyboard()); return 'lockdown-failed'; }
        }
        if (action === 'cleantmp') { await send('⚠️ Temp/cache clean korba?', confirmKeyboard('cleantmp_yes', '✅ Hya, Clean')); return 'clean-confirm'; }
        if (action === 'cleantmp_yes') {
            let removed = 0;
            for (const dir of ['temp', 'tmp']) {
                try {
                    for (const f of fs.readdirSync(path.join(ROOT, dir))) {
                        try { fs.rmSync(path.join(ROOT, dir, f), { recursive: true, force: true }); removed++; } catch {}
                    }
                } catch {}
            }
            await send(`✅ Temp clean done (${removed} item).`, mainKeyboard());
            return 'clean-ok';
        }
        if (action === 'cleartakeover') { await send('⚠️ Sob takeover inbox clear korba?', confirmKeyboard('cleartakeover_yes', '✅ Hya')); return 'takeover-confirm'; }
        if (action === 'cleartakeover_yes') {
            writeJsonFile('data/takeover_prefs.json', { chats: {} });
            await send('✅ Takeover clear hoise. (Bot restart-e puropuri apply hobe)', mainKeyboard());
            return 'takeover-ok';
        }
        if (action === 'clearsession') {
            await send('🚨 DANGER: Session clear korle bot logout hobe, abar QR/pairing lagbe. Sure?', confirmKeyboard('clearsession_yes', '🚨 Hya, Clear Session'));
            return 'clearsession-confirm';
        }
        if (action === 'clearsession_yes') {
            await send('🚨 Session clear kore restart hocche...');
            try { fs.rmSync(path.join(ROOT, 'session'), { recursive: true, force: true }); } catch {}
            (deps.exitProcess || ((c) => setTimeout(() => process.exit(c), 1000)))(0);
            return 'clearsession-ok';
        }
        if (action === 'subbots' || action.startsWith('subremove:') || action.startsWith('subresend:') || action.startsWith('subedit:') || action === 'subadd') {
            const subBots = deps.subBots || require('./subBots');
            const subButtons = (slot, code) => ({ inline_keyboard: [
                ...(code ? [[copyCodeButton(code)]] : []),
                [{ text: '✏️ Edit Number', callback_data: 'subedit:' + slot }, { text: '🔁 Resend / New Code', callback_data: 'subresend:' + slot }],
                [{ text: '❌ Cancel', callback_data: 'subbots' }, { text: '⬅️ Back', callback_data: 'menu' }]] });
            if (action === 'subadd') {
                await send(`🤖 Sub-Bot add — RAM limit: max ${subBots.ramInfo().maxSubBots}ta, aro ${subBots.ramInfo().canAdd}ta add kora jabe.`);
                return userPicker('subbot-number', '🤖 Kon number diye Sub-Bot pair korba?');
            }
            if (action.startsWith('subedit:')) {
                const slot = action.split(':')[1];
                try { await subBots.removeSubBot(slot); } catch {}
                return userPicker('subbot-number', '✏️ Notun kon number diye pair korba?');
            }
            if (action.startsWith('subresend:')) {
                const slot = Number(action.split(':')[1]);
                try {
                    await send('🔑 Notun pairing code generate hocche...');
                    const r = await subBots.resendSubBotCode(slot);
                    await send(`🔑 Sub-Bot ${r.slot} Pairing Code (code-e tap korlei copy hobe):\n${pairingCodeText(r.code)}\n\nOi number-er WhatsApp &gt; Linked Devices &gt; Link a Device &gt; code-ta dao.`, subButtons(r.slot, r.code));
                    return 'subbot-code-resent';
                } catch (e) { await send(`❌ Resend failed: ${e.message}`, subButtons(slot)); return 'subbot-resend-failed'; }
            }
            if (action.startsWith('subremove:') && !action.endsWith('_yes')) {
                const slot = action.split(':')[1];
                await send(`⚠️ Sub-Bot ${slot} logout + remove korba? Or session delete hobe, main bot-e kichu hobe na.`,
                    confirmKeyboard(action + '_yes', '✅ Hya, Remove'));
                return 'subbot-remove-confirm';
            }
            if (action.startsWith('subremove:') && action.endsWith('_yes')) {
                const slot = Number(action.split(':')[1].replace('_yes',''));
                try { await subBots.removeSubBot(slot); await send(`✅ Sub-Bot ${slot} remove hoise.`, mainKeyboard()); return 'subbot-removed'; }
                catch (e) { await send(`❌ Remove failed: ${e.message}`, mainKeyboard()); return 'subbot-remove-failed'; }
            }
            const list = subBots.listSubBots();
            const rows = [];
            const ri = subBots.ramInfo(); let text = `🤖 Sub-Bots\n${(() => { try { const r = require('./hostingResources').getResourceLines(); return r.ram + '\n' + r.disk; } catch { return `🧠 RAM: ${ri.usedMb}MB / ${ri.limitMb}MB (${ri.percent}%), free ${Math.max(0, ri.limitMb - ri.usedMb)}MB`; } })()}\n📌 RAM onujayi limit: ${ri.maxSubBots}ta, ekhon ache ${ri.current}ta, aro ${ri.canAdd}ta add kora jabe${ri.overLimit ? '\n⚠️ RAM kome geche, existing cholbe kintu notun add bondho.' : ''}\nMain bot alada session-e chole.\n`;
            for (const b of list) {
                const pr = b.status === 'empty' ? null : await resolvePerson({ phone: b.number || '' });
                text += `\n${b.slot}. ${b.status === 'empty' ? 'Empty slot' : `${personText(pr?.name, pr?.phone)} — ${b.connected ? 'Connected ✅' : b.status}`}`;
                if (b.status !== 'empty') rows.push([{ text: `🗑️ Remove Sub-Bot ${b.slot}`, callback_data: 'subremove:' + b.slot }]);
            }
            if (list.some(b => b.status === 'empty')) rows.push([{ text: '➕ Add Sub-Bot (Pairing)', callback_data: 'subadd' }]);
            rows.push([{ text: '⬅️ Back', callback_data: 'menu' }]);
            await send(text, { inline_keyboard: rows });
            return 'subbots';
        }
        if (action === 'pair' || action === 'pair_edit') {
            const sock = deps.getSock?.();
            if (sock?.user) { await send('✅ WhatsApp connected ache, pairing lagbe na.', mainKeyboard()); return 'pair-connected'; }
            const saved = pairingInfo.number || String(settings.ownerNumber || '').replace(/\D/g, '');
            const rows = [];
            if (saved) rows.push([{ text: '✅ Saved Number diye Pair', callback_data: 'pair_saved' }]);
            rows.push([{ text: '✍️ Notun Number (type)', callback_data: 'typenum:pair-number' }]);
            rows.push([{ text: '❌ Cancel', callback_data: 'pair_cancel' }, { text: '⬅️ Back', callback_data: 'menu' }]);
            await send('🔑 Pairing — button tap koro, type lagbe na:', { inline_keyboard: rows });
            return 'pair-menu';
        }
        if (action === 'pair_saved') {
            const number = pairingInfo.number || String(settings.ownerNumber || '').replace(/\D/g, '');
            if (!number) { await send('❌ Saved number nai.', mainKeyboard()); return 'pair-no-number'; }
            return requestPairingForNumber(number);
        }
        if (action === 'pair_cancel') {
            pendingInput = null;
            await send('❌ Pairing cancel kora hoise.', mainKeyboard());
            return 'pair-cancelled';
        }
        if (action === 'pair_resend') {
            const number = pairingInfo.number || String(settings.ownerNumber || '').replace(/\D/g, '');
            if (!number) { await send('❌ Number nai, /pair diye number dao.', mainKeyboard()); return 'pair-no-number'; }
            return requestPairingForNumber(number);
        }
        return null;
    };

    // Inline button callback
    if (update?.callback_query) {
        const cb = update.callback_query;
        if (String(cb.message?.chat?.id) !== String(chatId)) return { handled: false, reason: 'unauthorized-chat' };
        try { await tgApi(fetchImpl, token, 'answerCallbackQuery', { callback_query_id: cb.id }); } catch {}
        try {
            const action = await handleAction(String(cb.data || ''));
            if (!action) {
                console.warn('[TG CONTROL] Unknown callback:', String(cb.data || ''));
                await send('⚠️ Ei button-ta purano/unknown. Notun menu theke try koro.', mainKeyboard());
                return { handled: true, action: 'unknown-callback' };
            }
            return { handled: true, action };
        } catch (e) {
            console.error('[TG CONTROL] Callback failed:', String(cb.data || ''), e.message);
            try { await tgApi(fetchImpl, token, 'sendMessage', { chat_id: chatId, text: `❌ Button kaj kore nai: ${e.message}`, reply_markup: mainKeyboard() }); } catch {}
            return { handled: true, action: 'callback-failed' };
        }
    }

    // Backup file restore
    if (msg.document) {
        const name = String(msg.document.file_name || '');
        if (!/\.json\.gz$/i.test(name)) {
            await send('❌ Shudhu Mahiru backup file (.json.gz) restore kora jabe.');
            return { handled: true, action: 'restore-rejected-name' };
        }
        if (msg.document.file_size && msg.document.file_size > MAX_RESTORE_BYTES) {
            await send('❌ File 20 MB-er beshi, Telegram bot diye download kora jabe na.');
            return { handled: true, action: 'restore-rejected-size' };
        }
        try {
            await send('♻️ Backup file verify kore restore kora hocche...');
            const file = await tgApi(fetchImpl, token, 'getFile', { file_id: msg.document.file_id });
            const res = await fetchImpl(`https://api.telegram.org/file/bot${token}/${file.file_path}`, {
                signal: AbortSignal.timeout(60000)
            });
            if (!res.ok) throw new Error(`File download HTTP ${res.status}`);
            const buffer = Buffer.from(await res.arrayBuffer());
            if (buffer.length > MAX_RESTORE_BYTES) throw new Error('File too large');
            const restore = deps.restoreBuffer || require('../commands/backup').restoreBackupBuffer;
            const result = restore(buffer);
            await send(`✅ Restore successful!\nBackup date: ${result?.createdAt || 'Unknown'}\nBot restart hocche...`);
            const exit = deps.exitProcess || ((code) => setTimeout(() => process.exit(code), 1500));
            exit(0);
            return { handled: true, action: 'restore-ok' };
        } catch (error) {
            console.error('[TG CONTROL] Restore failed:', error.message);
            await send(`❌ Restore failed: ${error.message}\nSothik Mahiru backup file pathao.`);
            return { handled: true, action: 'restore-failed' };
        }
    }

    const text = String(msg.text || '').trim();
    const cmd = (text.split(/\s+/)[0] || '').toLowerCase().replace(/@.*$/, '');
    if (cmd === '/cancel') { pendingBroadcast = null; pendingInput = null; await send('❌ Cancel kora hoise.', mainKeyboard()); return { handled: true, action: 'cancel' }; }
    if (pendingInput && text && !text.startsWith('/')) {
        const kind = pendingInput.kind;
        const pendingIndex = pendingInput.index;
        const pendingChatId = pendingInput.chatId;
        const pendingMsgId = pendingInput.msgId;
        pendingInput = null;
        if (kind === 'inbox-reply') {
            const inbox = deps.telegramInbox || require('./telegramInbox');
            const item = inbox.get(Number(pendingIndex));
            const sock = deps.getSock?.();
            if (!item || !sock?.sendMessage) { await send('❌ Reply pathano jay nai (message expire / WhatsApp connected na).', mainKeyboard()); return { handled: true, action: 'inbox-reply-failed' }; }
            try {
                const result = await sock.sendMessage(item.chatId, { text: text.slice(0, 3000) }, { quoted: {
                    key: { remoteJid: item.chatId, id: item.msgId, fromMe: Boolean(item.fromMe), ...(item.participant ? { participant: item.participant } : {}) },
                    message: { conversation: item.text || '' } } });
                try { inbox.record({ chatId: item.chatId, msgId: result?.key?.id || ('tg-' + Date.now()), senderName: 'Me', isGroup: item.isGroup, fromMe: true, text: text.slice(0, 3000), time: Date.now() }); } catch {}
                await send('✅ WhatsApp-e reply pathano hoise.', { inline_keyboard: [[{ text: '📥 Inbox', callback_data: 'inbox' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                return { handled: true, action: 'inbox-reply-sent' };
            } catch (e) { await send(`❌ Reply failed: ${e.message}`, mainKeyboard()); return { handled: true, action: 'inbox-reply-failed' }; }
        }
        if (kind === 'inbox-chat-reply' || kind === 'inbox-msg-reply') {
            const inbox = deps.telegramInbox || require('./telegramInbox');
            const sock = deps.getSock?.();
            const chat = inbox.getChat(pendingChatId);
            const item = kind === 'inbox-msg-reply' ? chat?.messages?.find(m => m.msgId === pendingMsgId) : null;
            if (!chat || !sock?.sendMessage || (kind === 'inbox-msg-reply' && !item)) { await send('❌ Reply pathano jay nai (chat expire / WhatsApp connected na).', mainKeyboard()); return { handled: true, action: 'inbox-reply-failed' }; }
            try {
                const body = text.slice(0, 3000);
                const result = item
                    ? await sock.sendMessage(chat.chatId, { text: body }, { quoted: { key: { remoteJid: chat.chatId, id: item.msgId, fromMe: Boolean(item.fromMe), ...(item.participant ? { participant: item.participant } : {}) }, message: { conversation: item.text || '' } } })
                    : await sock.sendMessage(chat.chatId, { text: body });
                try { inbox.record({ chatId: chat.chatId, msgId: result?.key?.id || ('tg-' + Date.now()), senderName: 'Me', isGroup: chat.isGroup, fromMe: true, text: body, time: Date.now() }); } catch {}
                await send('✅ WhatsApp-e reply pathano hoise.', { inline_keyboard: [[{ text: '📥 Chat List', callback_data: 'inbox' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                return { handled: true, action: 'inbox-reply-sent' };
            } catch (e) { await send(`❌ Reply failed: ${e.message}`, mainKeyboard()); return { handled: true, action: 'inbox-reply-failed' }; }
        }
        if (kind.startsWith('wa-')) {
            const sock = deps.getSock?.();
            const inbox = deps.telegramInbox || require('./telegramInbox');
            if (!sock) { await send('❌ WhatsApp connected na.', mainKeyboard()); return { handled: true, action: 'wa-failed' }; }
            try {
                if (kind === 'wa-status') await sock.sendMessage('status@broadcast', { text: text.slice(0, 700), backgroundColor: '#25D366', font: 1 }, { broadcast: true });
                else if (kind === 'wa-profile-name') await sock.updateProfileName(text.slice(0, 25));
                else if (kind === 'wa-profile-about') await sock.updateProfileStatus(text.slice(0, 139));
                else if (kind === 'wa-group-name') await sock.groupUpdateSubject(pendingChatId, text.slice(0, 100));
                else if (kind === 'wa-group-desc') await sock.groupUpdateDescription(pendingChatId, text.slice(0, 512));
                else if (kind === 'wa-send') {
                    const result = await sock.sendMessage(pendingChatId, { text: text.slice(0, 3000) });
                    try { inbox.record({ chatId: pendingChatId, msgId: result?.key?.id || ('tg-' + Date.now()), senderName: 'Me', isGroup: String(pendingChatId).endsWith('@g.us'), fromMe: true, text: text.slice(0, 3000), time: Date.now() }); } catch {}
                }
                await send('✅ Hoise.', { inline_keyboard: [[{ text: '📱 WA Control', callback_data: 'wa' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                return { handled: true, action: kind + '-ok' };
            } catch (e) { await send(`❌ Failed: ${e.message}`, mainKeyboard()); return { handled: true, action: 'wa-failed' }; }
        }
        if (kind === 'subbot-number') {
            const digits = normalizeWhatsAppNumber(text);
            let valid = !!digits && isValidWhatsAppNumber(digits);
            if (!valid) {
                pendingInput = { kind: 'subbot-number' };
                await send('❌ Number format thik nai. Sothik number dao (01... ba country code shoho).', cancelBack('menu'));
                return { handled: true, action: 'subbot-invalid-number' };
            }
            const subBots = deps.subBots || require('./subBots');
            try {
                await send('🤖 Sub-bot pairing code generate hocche...');
                const r = await subBots.addSubBot(digits);
                await send(`🔑 Sub-Bot ${r.slot} Pairing Code (code-e tap korlei copy hobe):\n${pairingCodeText(r.code)}\n👤 ${personText('', digits)}${r.warning ? '\n' + escCode(r.warning) : ''}\n\nOi WhatsApp &gt; Settings &gt; Linked Devices &gt; Link a Device &gt; "Link with phone number" &gt; code-ta dao.\nConnected hole ekhane notice asbe.`,
                    { inline_keyboard: [
                        [copyCodeButton(r.code)],
                        [{ text: '✏️ Edit Number', callback_data: 'subedit:' + r.slot }, { text: '🔁 Resend / New Code', callback_data: 'subresend:' + r.slot }],
                        [{ text: '❌ Cancel', callback_data: 'subbots' }, { text: '⬅️ Back', callback_data: 'menu' }]] });
                return { handled: true, action: 'subbot-code-sent' };
            } catch (e) { await send(`❌ Sub-bot add failed: ${e.message}`, mainKeyboard()); return { handled: true, action: 'subbot-add-failed' }; }
        }
        if (kind === 'pair-number') {
            let number = normalizeWhatsAppNumber(text.trim().toLowerCase() === 'same'
                ? (pairingInfo.number || settings.ownerNumber || '') : text);
            let valid = !!number && isValidWhatsAppNumber(number);
            if (!valid) {
                pendingInput = { kind: 'pair-number' };
                await send('❌ Number format thik nai. Country code shoho sothik WhatsApp number dao (jemon 8801...).', cancelBack('menu'));
                return { handled: true, action: 'pair-invalid-number' };
            }
            const action = await requestPairingForNumber(number);
            return { handled: true, action };
        }
        const ident = await parseTypedIdentity(text);
        if (!ident || (!ident.phone && !ident.lid)) {
            pendingInput = { kind };
            await send('❌ Sothik WhatsApp number (8801...) othoba LID (…@lid) dao.', cancelBack('owner'));
            return { handled: true, action: 'owner-input-invalid' };
        }
        const action = await applyNumberAction(kind, ident);
        return { handled: true, action };
    }
    if (pendingBroadcast?.stage === 'await-text' && text && !text.startsWith('/')) {
        pendingBroadcast = { stage: 'await-confirm', text: text.slice(0, 3000) };
        const sock = deps.getSock?.();
        let count = '?';
        try { if (sock?.groupFetchAllParticipating) count = Object.keys(await sock.groupFetchAllParticipating() || {}).length; } catch {}
        await send(`📢 Broadcast preview (${count} group-e jabe):\n\n${pendingBroadcast.text}\n\nPathaba?`,
            confirmKeyboard('broadcast_yes', '✅ Hya, Pathao'));
        return { handled: true, action: 'broadcast-confirm' };
    }
    const map = { '/start': 'menu', '/help': 'menu', '/menu': 'menu', '/status': 'status',
        '/details': 'details', '/backup': 'backup', '/restore': 'restore',
        '/ping': 'ping', '/groups': 'groups', '/logs': 'logs', '/mode': 'mode', '/restart': 'restart',
        '/update': 'update', '/inbox': 'inbox', '/tools': 'tools', '/health': 'health', '/broadcast': 'broadcast', '/topcmd': 'topcmd', '/banlist': 'banlist', '/anticall': 'anticall',
        '/toggles': 'toggles', '/subbots': 'subbots', '/subbot': 'subbots', '/owner': 'owner', '/ownerlist': 'ownerlist', '/sudolist': 'sudolist', '/sudo': 'sudolist', '/lockdown': 'lockdown', '/pair': 'pair' };
    if (map[cmd]) {
        const action = await handleAction(map[cmd]);
        return { handled: true, action };
    }
    const replyLabels = { '📊 status':'status','👥 groups':'groups','🔐 mode':'mode','👑 owner':'owner','🤖 sub-bots':'subbots','🔑 pairing':'pair','💾 backup':'backup','📢 broadcast':'broadcast','🏠 menu':'menu' };
    if (replyLabels[text.toLowerCase()]) { const action = await handleAction(replyLabels[text.toLowerCase()]); return { handled: true, action }; }
    if (text) { await send('🤖 Button tap koro — type lagbe na:', mainKeyboard()); return { handled: true, action: 'menu-fallback' }; }
    return { handled: false, reason: 'unknown-command' };
}

async function pollLoop(getSock) {
    if (polling) return;
    polling = true;
    const { token, chatId } = tgConfig();
    let offset = Number(readState().offset) || 0;
    console.log('[TG CONTROL] Telegram control bot polling started (owner chat only).');
    while (true) {
        try {
            const updates = await tgApi(fetch, token, 'getUpdates',
                { offset, timeout: 25, allowed_updates: ['message', 'callback_query'] }, 35000);
            for (const update of updates || []) {
                // Persist offset BEFORE handling so a restore-restart never replays it.
                offset = Math.max(offset, (update.update_id || 0) + 1);
                writeState({ offset });
                try { await handleTelegramUpdate(update, { getSock }); }
                catch (e) { console.error('[TG CONTROL] Update error:', e.message); }
            }
        } catch (error) {
            // 409 = another poller/webhook on same token; back off, don't crash bot.
            console.warn('[TG CONTROL] Polling error:', String(error.message).slice(0, 200));
            await new Promise(r => setTimeout(r, 10000));
        }
    }
}

const BOT_COMMANDS = [
    { command: 'start', description: '🏠 Main Menu (button)' }, { command: 'status', description: '📊 Status' },
    { command: 'groups', description: '👥 Groups' }, { command: 'mode', description: '🔐 Mode' },
    { command: 'broadcast', description: '📢 Broadcast' }, { command: 'backup', description: '💾 Backup' },
    { command: 'owner', description: '👑 Owner Commands' }, { command: 'subbots', description: '🤖 Sub-Bots' },
    { command: 'pair', description: '🔑 Pairing' }, { command: 'toggles', description: '⚙️ All Toggles' },
    { command: 'inbox', description: '📥 WhatsApp Inbox' }, { command: 'tools', description: '🛠️ More Tools' }, { command: 'health', description: '🩺 Health Check' },
    { command: 'cancel', description: '❌ Cancel' }
];
async function setupBotMenu(fetchImpl = fetch) {
    const { token, chatId } = tgConfig();
    if (!token) return false;
    try {
        await tgApi(fetchImpl, token, 'setMyCommands', { commands: BOT_COMMANDS });
        await tgApi(fetchImpl, token, 'setChatMenuButton', { chat_id: chatId, menu_button: { type: 'commands' } });
        return true;
    } catch (e) { console.warn('[TG CONTROL] setMyCommands failed:', e.message); return false; }
}
function startTelegramControl(getSock) {
    if (started) return false;
    const { token, chatId } = tgConfig();
    if (!token || !chatId) {
        console.log('[TG CONTROL] Disabled: BACKUP_TG_BOT_TOKEN / BACKUP_TG_CHAT_ID not set.');
        return false;
    }
    started = true;
    hookLogs();
    setupBotMenu().catch(()=>{});
    pollLoop(getSock).catch(e => console.error('[TG CONTROL] Poll loop stopped:', e.message));
    return true;
}

let lastDisconnectNoticeAt = 0;
let wasDisconnected = false;
async function notifyConnectionEvent(event = {}) {
    const { token, chatId } = tgConfig();
    if (!token || !chatId) return false;
    const sendText = (text) => tgApi(fetch, token, 'sendMessage', { chat_id: chatId, text }).then(() => true).catch(() => false);
    if (event.type === 'open') {
        setPairingInfo({ code: null, qr: null, registered: true });
        if (wasDisconnected) {
            wasDisconnected = false;
            return sendText(`✅ Mahiru WhatsApp abar connected!\n⚙️ Version: ${settings.version || ''}\n🕒 ${new Date().toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka' })}`);
        }
        return false;
    }
    if (event.type === 'close') {
        wasDisconnected = true;
        const code = Number(event.statusCode) || 0;
        if (event.isLoggedOut || code === 401) {
            lastDisconnectNoticeAt = Date.now();
            await sendText(`🚨 Mahiru WhatsApp LOGGED OUT (401)!\nAbar pair korte hobe. Notun pairing code/QR generate hole ekhanei pathano hobe. /pair diye status dekho.\n🕒 ${new Date().toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka' })}`);
            if (pairingInfo.code || pairingInfo.qr) await sendPairingToTelegram({});
            return true;
        }
        // Transient disconnect: throttle to 1 notice per 30 minutes.
        if (Date.now() - lastDisconnectNoticeAt < 30 * 60 * 1000) return false;
        lastDisconnectNoticeAt = Date.now();
        return sendText(`⚠️ Mahiru WhatsApp disconnected (code ${code || 'unknown'}). Auto-reconnect chesta cholche.\n🕒 ${new Date().toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka' })}`);
    }
    return false;
}

async function sendTelegramNotice(text) {
    const { token, chatId } = tgConfig();
    if (!token || !chatId || !text) return false;
    try {
        await tgApi(fetch, token, 'sendMessage', { chat_id: chatId, text: sanitizeLog(String(text).replace(/\*/g, ''), 3500) });
        return true;
    } catch { return false; }
}

module.exports = { pairingCodeText, copyCodeButton, stripCopyButtons, startTelegramControl, setupBotMenu, BOT_COMMANDS, handleTelegramUpdate, buildStatusText, tgConfig, mainKeyboard, pushLog, recentLogs, sendTelegramNotice, setPairingInfo, sendPairingToTelegram, notifyConnectionEvent };
