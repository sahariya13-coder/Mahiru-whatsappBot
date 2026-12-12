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
let pendingBroadcast = null; // {stage:'await-text'|'await-confirm', text}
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
        [{ text: '🔄 Restart', callback_data: 'restart' }, { text: '⬆️ Update', callback_data: 'update' }]
    ]};
}
function confirmKeyboard(yesData, yesText) {
    return { inline_keyboard: [[
        { text: yesText, callback_data: yesData },
        { text: '❌ Cancel', callback_data: 'menu' }
    ]]};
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
        `🧠 RAM: ${Math.round(mem.rss / 1048576)} MB (heap ${Math.round(mem.heapUsed / 1048576)} MB)`,
        `💽 Disk: ${(() => { try { const d = require('./hostingResources').getDiskInfo(); const f = require('./hostingResources').formatBytes; return d.projectBytes != null ? f(d.projectBytes) + ' used' + (d.quotaBytes ? ' / ' + f(d.quotaBytes) : '') : 'unknown'; } catch { return 'unknown'; } })()}`, 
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

    const send = (text, keyboard) => tgApi(fetchImpl, token, 'sendMessage',
        { chat_id: chatId, text, ...(keyboard ? { reply_markup: keyboard } : {}) });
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
    const setMode = (mode) => {
        const file = path.join(ROOT, 'data', 'messageCount.json');
        let data = {};
        try { data = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch {}
        data.groupMode = mode; data.inboxMode = mode; data.isPublic = mode === 'public';
        const tmp = file + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
        fs.renameSync(tmp, file);
    };
    const handleAction = async (action) => {
        if (action === 'menu') { pendingBroadcast = null; await send(HELP_TEXT, mainKeyboard()); return 'menu'; }
        if (action === 'status' || action === 'details') { await send(await buildStatusText(deps.getSock), mainKeyboard()); return action; }
        if (action === 'ping') { await send('🏓 Pong! Bot online ache.', mainKeyboard()); return 'ping'; }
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
            await send('🔐 Mode change korba?', { inline_keyboard: [
                [{ text: '🌐 Public', callback_data: 'mode_public' }, { text: '🔒 Private', callback_data: 'mode_private' }],
                [{ text: '❌ Cancel', callback_data: 'menu' }]] });
            return 'mode-menu';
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
            pendingBroadcast = { stage: 'await-text', text: '' };
            await send('📢 Broadcast message-ta ekhon likhe pathao. Cancel korte /cancel likho.');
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
        return null;
    };

    // Inline button callback
    if (update?.callback_query) {
        const cb = update.callback_query;
        if (String(cb.message?.chat?.id) !== String(chatId)) return { handled: false, reason: 'unauthorized-chat' };
        try { await tgApi(fetchImpl, token, 'answerCallbackQuery', { callback_query_id: cb.id }); } catch {}
        const action = await handleAction(String(cb.data || ''));
        return { handled: Boolean(action), action: action || 'unknown-callback' };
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
    if (cmd === '/cancel') { pendingBroadcast = null; await send('❌ Cancel kora hoise.', mainKeyboard()); return { handled: true, action: 'cancel' }; }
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
        '/update': 'update', '/broadcast': 'broadcast', '/topcmd': 'topcmd', '/banlist': 'banlist', '/anticall': 'anticall' };
    if (map[cmd]) {
        const action = await handleAction(map[cmd]);
        return { handled: true, action };
    }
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

function startTelegramControl(getSock) {
    if (started) return false;
    const { token, chatId } = tgConfig();
    if (!token || !chatId) {
        console.log('[TG CONTROL] Disabled: BACKUP_TG_BOT_TOKEN / BACKUP_TG_CHAT_ID not set.');
        return false;
    }
    started = true;
    hookLogs();
    pollLoop(getSock).catch(e => console.error('[TG CONTROL] Poll loop stopped:', e.message));
    return true;
}

async function sendTelegramNotice(text) {
    const { token, chatId } = tgConfig();
    if (!token || !chatId || !text) return false;
    try {
        await tgApi(fetch, token, 'sendMessage', { chat_id: chatId, text: sanitizeLog(String(text).replace(/\*/g, ''), 3500) });
        return true;
    } catch { return false; }
}

module.exports = { startTelegramControl, handleTelegramUpdate, buildStatusText, tgConfig, mainKeyboard, pushLog, recentLogs, sendTelegramNotice };
