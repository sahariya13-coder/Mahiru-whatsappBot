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
let pairingInfo = { code: null, qr: null, registered: null, updatedAt: 0, number: null };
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
            await tgApi(fetch, token, 'sendMessage', { chat_id: chatId,
                text: `🔑 Mahiru Pairing Code: ${pairingInfo.code}\n\nWhatsApp > Settings > Linked Devices > Link a Device > code-ta dao.\n⚠️ Code karo sathe share koro na!` });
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
        [{ text: '🔑 Pairing / QR', callback_data: 'pair' }, { text: '🤖 Sub-Bots', callback_data: 'subbots' }]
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
        const body = { chat_id: chatId, text, ...(keyboard ? { reply_markup: keyboard } : {}) };
        if (editMessageId) {
            try { return await tgApi(fetchImpl, token, 'editMessageText', { ...body, message_id: editMessageId }); }
            catch (e) {
                if (/message is not modified/i.test(e.message)) return null;
                console.warn('[TG CONTROL] editMessageText failed, sending new message:', e.message);
                // fall through to a fresh message
            }
        }
        return tgApi(fetchImpl, token, 'sendMessage', body);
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
    const maskNum = (d) => { d = String(d||'').replace(/\D/g,''); return d ? d.slice(0,5)+'***'+d.slice(-2) : 'unknown'; };
    const cancelBack = (back='owner') => ({ inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'menu' }, { text: '⬅️ Back', callback_data: back }]] });
    // Known WhatsApp users from group participants (for button pickers, no typing)
    const knownUsers = async () => {
        const sock = deps.getSock?.(); const seen = new Map();
        try {
            if (sock?.groupFetchAllParticipating) {
                const all = await Promise.race([sock.groupFetchAllParticipating(), new Promise((_,rej)=>setTimeout(()=>rej(new Error('timeout')),8000))]);
                for (const g of Object.values(all||{}).slice(0,15)) {
                    for (const pt of (g?.participants||[])) {
                        const raw = String(pt?.phoneNumber || pt?.id || '');
                        const digits = raw.split('@')[0].replace(/\D/g,'');
                        if (digits.length>=10 && !seen.has(digits)) seen.set(digits, { digits, label: pt?.notify || pt?.name || maskNum(digits) });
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
        const rows = lastUserPick.map((u,i)=>[{ text: `👤 ${u.label} (${maskNum(u.digits)})`.slice(0,60), callback_data: `pick:${kind}:${i}` }]);
        rows.push([{ text: '✍️ Notun Number (type korte hobe)', callback_data: 'typenum:'+kind }]);
        rows.push([{ text: '❌ Cancel', callback_data: 'menu' }, { text: '⬅️ Back', callback_data: 'owner' }]);
        await send(title + (lastUserPick.length ? '\nList theke button tap kore select koro:' : '\nKnown user list khali (WhatsApp connected na / group nai).'), { inline_keyboard: rows });
        return 'user-picker';
    };
    const applyNumberAction = async (kind, digits) => {
        try {
            if (kind === 'addowner') { const r = require('./dynamicOwners').grantDynamicOwner({ phone: digits }); await send(r?.ok===false?`❌ ${r.error||'Failed'}`:'✅ Dynamic Owner add hoise.', mainKeyboard()); }
            else if (kind === 'delowner') { const r = require('./dynamicOwners').revokeDynamicOwner(digits); await send(r?.ok===false?`❌ ${r.error||'Failed'}`:'✅ Dynamic Owner remove hoise.', mainKeyboard()); }
            else if (kind === 'addsudo' || kind === 'delsudo') { const jid=digits+'@s.whatsapp.net'; const ok = kind==='addsudo' ? await require('./index').addSudo(jid) : await require('./index').removeSudo(jid); await send(ok?`✅ Sudo ${kind==='addsudo'?'add':'remove'} hoise.`:'❌ Sudo change kora jay nai.', mainKeyboard()); }
            else if (kind === 'block' || kind === 'unblock') { const sock=deps.getSock?.(); if(!sock?.updateBlockStatus) throw new Error('WhatsApp connected na'); await sock.updateBlockStatus(digits+'@s.whatsapp.net', kind); await send(`✅ Number ${kind} kora hoise.`, mainKeyboard()); }
            else if (kind === 'pair-number') { return requestPairingForNumber(digits); }
            else if (kind === 'subbot-number') {
                const subBots = deps.subBots || require('./subBots');
                await send('🤖 Sub-bot pairing code generate hocche...');
                const r = await subBots.addSubBot(digits);
                await send(`🔑 Sub-Bot ${r.slot} Pairing Code: ${r.code}\n📱 Number: ${maskNum(digits)}${r.warning?'\n'+r.warning:''}\n\nOi number-er WhatsApp > Linked Devices > Link a Device > code-ta dao.`,
                    { inline_keyboard: [[{ text:'✏️ Edit Number', callback_data:'subedit:'+r.slot },{ text:'🔁 Resend / New Code', callback_data:'subresend:'+r.slot }],[{ text:'❌ Cancel', callback_data:'subbots' },{ text:'⬅️ Back', callback_data:'menu' }]] });
            }
            return kind+'-ok';
        } catch(e) { await send(`❌ ${kind} failed: ${e.message}`, mainKeyboard()); return kind+'-failed'; }
    };
    const pairButtons = () => ({ inline_keyboard: [
        [{ text: '✏️ Edit Number', callback_data: 'pair_edit' }, { text: '🔁 Resend / New Code', callback_data: 'pair_resend' }],
        [{ text: '❌ Cancel', callback_data: 'pair_cancel' }, { text: '⬅️ Back', callback_data: 'menu' }]] });
    const requestPairingForNumber = async (number) => {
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
            await send(`🔑 Pairing Code: ${code}\n📱 Number: ${number.slice(0, 5)}***${number.slice(-2)}\n\nWhatsApp > Settings > Linked Devices > Link a Device > "Link with phone number" > code-ta dao.\n⚠️ Code karo sathe share koro na, expire hole Resend chap dao.`, pairButtons());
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
            const names = list.slice(0, 30).map((x, i) => `${i + 1}. ${sanitizeLog(typeof x === 'string' ? x.split('@')[0].slice(0, 4) + '***' : 'user')}`);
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
                const rows = owners.map((o, i) => {
                    const d = String(o?.phone || '').replace(/\D/g, '');
                    const masked = d ? d.slice(0, 5) + '***' + d.slice(-2) : 'unknown';
                    return `${i + 1}. ${o?.name || 'Dynamic Owner'} (${masked})`;
                });
                const text = `👑 Owner List (${owners.length})\n🔐 Lockdown: ${st?.lockdown ? 'ON' : 'OFF'}\n\n` +
                    (rows.length ? rows.join('\n') : 'কোনো Dynamic Owner যোগ করা হয়নি।\nAdd করতে Owner Commands > ➕ Add Owner চাপ দিয়া number পাঠাও।');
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
                const rows = arr.map((jid, i) => {
                    const d = String(jid).split('@')[0].replace(/\D/g, '');
                    const masked = d ? d.slice(0, 5) + '***' + d.slice(-2) : String(jid).slice(0, 12) + '***';
                    return `${i + 1}. Sudo (${masked})`;
                });
                const text = `🛡️ Sudo List (${arr.length})\n\n` +
                    (rows.length ? rows.join('\n') : 'কোনো Sudo user নেই।\nAdd করতে ➕ Add Sudo চাপ দিয়া number পাঠাও।');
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
            return applyNumberAction(kind, u.digits);
        }
        if (action.startsWith('typenum:')) {
            const kind = action.split(':')[1];
            pendingInput = { kind };
            await send('✍️ Notun number-ta likhe pathao (country code shoho, jemon 8801...). Brand-new number button diye banano jay na, tai ei ekta type lagbe.', cancelBack('owner'));
            return 'type-number-prompt';
        }
        if (action === 'delowner' || action === 'delsudo') {
            const isOwner = action === 'delowner';
            let items = [];
            try {
                if (isOwner) { lastOwnerList = require('./dynamicOwners').getState().owners || []; items = lastOwnerList.map(o=>({digits:String(o?.phone||'').replace(/\D/g,''), label:o?.name||'Dynamic Owner'})); }
                else { lastSudoList = (await require('./index').getSudoList()||[]).filter(Boolean); items = lastSudoList.map(j=>({digits:String(j).split('@')[0].replace(/\D/g,''), label:'Sudo'})); }
            } catch {}
            if (!items.length) { await send(isOwner?'👑 Kono Dynamic Owner nai, remove korar kichu nai.':'🛡️ Kono Sudo nai, remove korar kichu nai.', { inline_keyboard: [[{ text:'⬅️ Owner Commands', callback_data:'owner' }]] }); return 'remove-empty'; }
            const rows = items.map((it,i)=>[{ text:`➖ ${it.label} (${maskNum(it.digits)})`.slice(0,60), callback_data:`rm:${action}:${i}` }]);
            rows.push([{ text:'❌ Cancel', callback_data:'menu' },{ text:'⬅️ Back', callback_data:'owner' }]);
            await send((isOwner?'👑 Kon Owner remove korba?':'🛡️ Kon Sudo remove korba?')+' Button tap koro:', { inline_keyboard: rows });
            return 'remove-picker';
        }
        if (action.startsWith('rm:')) {
            const [, kind, idx] = action.split(':');
            const digits = kind==='delowner' ? String(lastOwnerList[Number(idx)]?.phone||'').replace(/\D/g,'') : String(lastSudoList[Number(idx)]||'').split('@')[0].replace(/\D/g,'');
            if (!digits) { await send('❌ List expire hoise.', mainKeyboard()); return 'remove-expired'; }
            return applyNumberAction(kind, digits);
        }
        if (action === 'unblock') {
            let blocked = [];
            try { const sock=deps.getSock?.(); if (sock?.fetchBlocklist) blocked = await sock.fetchBlocklist() || []; } catch {}
            if (!blocked.length) { try { const d=readJsonFile('data/banned.json',[]); blocked = Array.isArray(d)?d:Object.keys(d||{}); } catch {} }
            lastUserPick = blocked.map(j=>({digits:String(j).split('@')[0].replace(/\D/g,''), label:'Blocked'})).filter(u=>u.digits.length>=10).slice(0,30);
            const rows = lastUserPick.map((u,i)=>[{ text:`✅ Unblock ${maskNum(u.digits)}`, callback_data:`pick:unblock:${i}` }]);
            rows.push([{ text:'✍️ Notun Number (type)', callback_data:'typenum:unblock' }]);
            rows.push([{ text:'❌ Cancel', callback_data:'menu' },{ text:'⬅️ Back', callback_data:'owner' }]);
            await send('✅ Kon number unblock korba?'+(lastUserPick.length?' Button tap koro:':' Blocked list khali.'), { inline_keyboard: rows });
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
            const subButtons = (slot) => ({ inline_keyboard: [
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
                    await send(`🔑 Sub-Bot ${r.slot} Pairing Code: ${r.code}\n\nOi number-er WhatsApp > Linked Devices > Link a Device > code-ta dao.`, subButtons(r.slot));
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
                text += `\n${b.slot}. ${b.status === 'empty' ? 'Empty slot' : `${b.masked} — ${b.connected ? 'Connected ✅' : b.status}`}`;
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
            if (saved) rows.push([{ text: `✅ Saved Number (${maskNum(saved)}) diye Pair`, callback_data: 'pair_saved' }]);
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
        pendingInput = null;
        if (kind === 'subbot-number') {
            const digits = text.replace(/\D/g, '');
            let valid = /^\d{10,15}$/.test(digits);
            try { valid = valid && require('awesome-phonenumber')('+' + digits).isValid(); } catch {}
            if (!valid) {
                pendingInput = { kind: 'subbot-number' };
                await send('❌ Number format thik nai. Country code shoho sothik number dao.', cancelBack('menu'));
                return { handled: true, action: 'subbot-invalid-number' };
            }
            const subBots = deps.subBots || require('./subBots');
            try {
                await send('🤖 Sub-bot pairing code generate hocche...');
                const r = await subBots.addSubBot(digits);
                await send(`🔑 Sub-Bot ${r.slot} Pairing Code: ${r.code}\n📱 Number: ${digits.slice(0,5)}***${digits.slice(-2)}${r.warning ? '\n' + r.warning : ''}\n\nOi number-er WhatsApp > Settings > Linked Devices > Link a Device > "Link with phone number" > code-ta dao.\nConnected hole ekhane notice asbe.`,
                    { inline_keyboard: [
                        [{ text: '✏️ Edit Number', callback_data: 'subedit:' + r.slot }, { text: '🔁 Resend / New Code', callback_data: 'subresend:' + r.slot }],
                        [{ text: '❌ Cancel', callback_data: 'subbots' }, { text: '⬅️ Back', callback_data: 'menu' }]] });
                return { handled: true, action: 'subbot-code-sent' };
            } catch (e) { await send(`❌ Sub-bot add failed: ${e.message}`, mainKeyboard()); return { handled: true, action: 'subbot-add-failed' }; }
        }
        if (kind === 'pair-number') {
            let number = text.trim().toLowerCase() === 'same'
                ? (pairingInfo.number || String(settings.ownerNumber || '').replace(/\D/g, ''))
                : text.replace(/\D/g, '');
            let valid = /^\d{10,15}$/.test(number);
            try { valid = valid && require('awesome-phonenumber')('+' + number).isValid(); } catch {}
            if (!valid) {
                pendingInput = { kind: 'pair-number' };
                await send('❌ Number format thik nai. Country code shoho sothik WhatsApp number dao (jemon 8801...).', cancelBack('menu'));
                return { handled: true, action: 'pair-invalid-number' };
            }
            const action = await requestPairingForNumber(number);
            return { handled: true, action };
        }
        const digits = text.replace(/\D/g, '');
        if (digits.length < 10) { await send('❌ Sothik number dao.', mainKeyboard()); return { handled: true, action: 'owner-input-invalid' }; }
        try {
            if (kind === 'addowner') {
                const r = require('./dynamicOwners').grantDynamicOwner({ phone: digits });
                await send(r?.ok === false ? `❌ ${r.error || 'Failed'}` : '✅ Dynamic Owner add hoise.', mainKeyboard());
            } else if (kind === 'delowner') {
                const r = require('./dynamicOwners').revokeDynamicOwner(digits);
                await send(r?.ok === false ? `❌ ${r.error || 'Failed'}` : '✅ Dynamic Owner remove hoise.', mainKeyboard());
            } else if (kind === 'addsudo' || kind === 'delsudo') {
                const jid = digits + '@s.whatsapp.net';
                const ok = kind === 'addsudo'
                    ? await require('./index').addSudo(jid)
                    : await require('./index').removeSudo(jid);
                await send(ok ? `✅ Sudo ${kind === 'addsudo' ? 'add' : 'remove'} hoise.` : '❌ Sudo change kora jay nai.', mainKeyboard());
            } else if (kind === 'block' || kind === 'unblock') {
                const sock = deps.getSock?.();
                if (!sock?.updateBlockStatus) throw new Error('WhatsApp connected na');
                await sock.updateBlockStatus(digits + '@s.whatsapp.net', kind);
                await send(`✅ Number ${kind} kora hoise.`, mainKeyboard());
            }
            return { handled: true, action: kind + '-ok' };
        } catch (e) { await send(`❌ ${kind} failed: ${e.message}`, mainKeyboard()); return { handled: true, action: kind + '-failed' }; }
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
        '/update': 'update', '/broadcast': 'broadcast', '/topcmd': 'topcmd', '/banlist': 'banlist', '/anticall': 'anticall',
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

module.exports = { startTelegramControl, setupBotMenu, BOT_COMMANDS, handleTelegramUpdate, buildStatusText, tgConfig, mainKeyboard, pushLog, recentLogs, sendTelegramNotice, setPairingInfo, sendPairingToTelegram, notifyConnectionEvent };
