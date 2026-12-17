'use strict';
// Extra Telegram-control state: scheduled messages, auto-reply rules,
// call history, daily report, view-once notices. Persisted JSON.
const fs = require('fs');
const path = require('path');
const { formatDhaka, formatDhakaTime } = require('./timeFormat');

// Per-bot alada file (Msk 2026-12-17): main data/telegramExtra.json
// (ager file-i), sub slot N data/sub-N/telegramExtra.json — schedule/
// auto-reply/AFK/notes/XP/calls sob oi bot-er nijer. Scope botScope
// ALS theke (WhatsApp message + Telegram active-bot context).
const botScope = require('./botScope');
const FILE = path.join(__dirname, '..', 'data', 'telegramExtra.json');
const fileForScope = (scope) => botScope.scopedPathForScope('telegramExtra.json', scope);
const file = () => fileForScope(botScope.currentScope());
const empty = () => ({
    schedules: [], autoreplies: [], calls: [],
    dailyReport: { enabled: false, hour: 21, lastDate: '' },
    viewOnceNotice: true, lastAutoReply: {},
    alerts: { keywords: [], mention: true, antideleteForward: true },
    groupCommands: {}, backupSchedule: { enabled: true, hour: 0, lastDate: '' },
    aiAutoReply: {}, statusViewers: [], language: 'bn',
    nightMode: { enabled: false, start: 23, end: 7 },
    raidGroups: {}, linkWhitelist: [], joinLeaveLog: true, xp: {},
    birthdays: [], afk: { enabled: false, message: 'আমি এখন AFK, pore reply দিবো 💗' },
    cooldown: { enabled: false, seconds: 5 },
    ramAlert: { enabled: true, percent: 85 },
    healthAlert: { enabled: true, diskPercent: 85, errorThreshold: 5 },
    prayerWeather: { enabled: false, hour: 6, lastDate: '' }, notes: [], todos: [],
    mediaForward: { enabled: true, scope: 'all', inbox: true, group: true }, forwardedMedia: {},
    groupNotices: { enabled: true, mutedGroups: {} }
});
// Message Notice (Msk 2026-12-17): inbox/group alada ON/OFF.
// Ager Media Forward {enabled, scope} theke migrate: enabled OFF =
// duitai OFF, scope all/group/inbox = oi dik ON. Notun inbox/group
// field thakle setai shotto; enabled/scope sync thake purano
// button/code-er jonno.
function normalizeMediaForward(mf) {
    const d = mf && typeof mf === 'object' ? mf : {};
    const hasNew = typeof d.inbox === 'boolean' || typeof d.group === 'boolean';
    let inbox, group;
    if (hasNew) { inbox = d.inbox !== false; group = d.group !== false; }
    else if (d.enabled === false) { inbox = false; group = false; }
    else if (d.scope === 'group') { inbox = false; group = true; }
    else if (d.scope === 'inbox') { inbox = true; group = false; }
    else { inbox = true; group = true; }
    return { inbox, group, enabled: inbox || group,
        scope: inbox && group ? 'all' : group ? 'group' : inbox ? 'inbox' : 'none' };
}
function load(scope) {
    try {
        const d = JSON.parse(fs.readFileSync(scope ? fileForScope(scope) : file(), 'utf8')) || {};
        const s = { ...empty(), ...d };
        s.schedules = Array.isArray(d.schedules) ? d.schedules : [];
        s.autoreplies = Array.isArray(d.autoreplies) ? d.autoreplies : [];
        s.calls = Array.isArray(d.calls) ? d.calls : [];
        s.dailyReport = { ...empty().dailyReport, ...(d.dailyReport || {}) };
        s.lastAutoReply = d.lastAutoReply || {};
        s.alerts = { ...empty().alerts, ...(d.alerts || {}) };
        s.groupCommands = d.groupCommands || {};
        s.backupSchedule = { ...empty().backupSchedule, ...(d.backupSchedule || {}) };
        s.aiAutoReply = d.aiAutoReply || {};
        s.statusViewers = Array.isArray(d.statusViewers) ? d.statusViewers : [];
        s.language = d.language || 'bn';
        s.nightMode = { ...empty().nightMode, ...(d.nightMode || {}) };
        s.raidGroups = d.raidGroups || {};
        s.linkWhitelist = Array.isArray(d.linkWhitelist) ? d.linkWhitelist : [];
        s.joinLeaveLog = d.joinLeaveLog !== false;
        s.xp = d.xp || {};
        s.birthdays = Array.isArray(d.birthdays) ? d.birthdays : [];
        s.afk = { ...empty().afk, ...(d.afk || {}) };
        s.cooldown = { ...empty().cooldown, ...(d.cooldown || {}) };
        s.ramAlert = { ...empty().ramAlert, ...(d.ramAlert || {}) };
        s.healthAlert = { ...empty().healthAlert, ...(d.healthAlert || {}) };
        s.prayerWeather = { ...empty().prayerWeather, ...(d.prayerWeather || {}) };
        s.notes = Array.isArray(d.notes) ? d.notes : [];
        s.todos = Array.isArray(d.todos) ? d.todos : [];
        s.mediaForward = normalizeMediaForward(d.mediaForward);
        s.forwardedMedia = d.forwardedMedia || {};
        s.groupNotices = { ...empty().groupNotices, ...(d.groupNotices || {}) };
        return s;
    } catch { return empty(); }
}
function save(s, scope) {
    const target = scope ? fileForScope(scope) : file();
    try {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        const tmp = target + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, JSON.stringify(s, null, 2));
        fs.renameSync(tmp, target);
        return true;
    } catch (e) { console.warn('[TG EXTRA] save failed:', e.message); return false; }
}
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// --- Scheduled messages ---
function addSchedule(chatId, label, text, at) {
    const s = load();
    const item = { id: uid(), chatId: String(chatId), label: String(label || 'Chat').slice(0, 60), text: String(text).slice(0, 3000), at: Number(at), createdAt: Date.now() };
    s.schedules.push(item);
    s.schedules.sort((a, b) => a.at - b.at);
    save(s);
    return item;
}
function listSchedules() { return load().schedules; }
function cancelSchedule(id) {
    const s = load();
    const before = s.schedules.length;
    s.schedules = s.schedules.filter(x => x.id !== id);
    if (s.schedules.length !== before) save(s);
    return s.schedules.length !== before;
}
function dueSchedules(now = Date.now()) { return load().schedules.filter(x => x.at <= now); }
function removeSchedule(id) { return cancelSchedule(id); }

// --- Auto-reply rules ---
function addAutoReply(keyword, reply) {
    const s = load();
    const rule = { id: uid(), keyword: String(keyword).trim().toLowerCase().slice(0, 60), reply: String(reply).slice(0, 1000), enabled: true };
    s.autoreplies.push(rule);
    save(s);
    return rule;
}
function listAutoReplies() { return load().autoreplies; }
function toggleAutoReply(id) {
    const s = load();
    const r = s.autoreplies.find(x => x.id === id);
    if (!r) return null;
    r.enabled = !r.enabled;
    save(s);
    return r;
}
function deleteAutoReply(id) {
    const s = load();
    const before = s.autoreplies.length;
    s.autoreplies = s.autoreplies.filter(x => x.id !== id);
    if (s.autoreplies.length !== before) save(s);
    return s.autoreplies.length !== before;
}
// Returns reply text or null. Throttled per chat (60s) to avoid loops/spam.
function matchAutoReply(chatId, text, now = Date.now()) {
    const t = String(text || '').trim().toLowerCase();
    if (!t || t.startsWith('.')) return null;
    const s = load();
    const rule = s.autoreplies.find(r => r.enabled && r.keyword &&
        (r.keyword === '*' || t === r.keyword || t.includes(r.keyword)));
    if (!rule) return null;
    if (now - (s.lastAutoReply[chatId] || 0) < 60000) return null;
    s.lastAutoReply[chatId] = now;
    save(s);
    return rule.reply;
}

// --- Call history ---
function recordCall(entry = {}) {
    try {
        const s = load();
        const item = {
            id: String(entry.id || uid()), from: String(entry.from || ''),
            name: String(entry.name || '').slice(0, 60),
            status: String(entry.status || 'offer'), isVideo: Boolean(entry.isVideo),
            time: Number(entry.time) || Date.now()
        };
        const existing = s.calls.findIndex(c => c.id === item.id);
        if (existing >= 0) s.calls[existing] = { ...s.calls[existing], status: item.status };
        else s.calls.unshift(item);
        s.calls = s.calls.slice(0, 30);
        save(s);
        return item;
    } catch { return null; }
}
function listCalls() { return load().calls; }

// --- Daily report / view-once notice ---
function getDailyReport() { return load().dailyReport; }
function setDailyReport(patch) {
    const s = load();
    s.dailyReport = { ...s.dailyReport, ...patch };
    save(s);
    return s.dailyReport;
}
function getViewOnceNotice() { return load().viewOnceNotice !== false; }
function setViewOnceNotice(v) { const s = load(); s.viewOnceNotice = Boolean(v); save(s); return s.viewOnceNotice; }

// Dhaka date string YYYY-MM-DD
function dhakaDate(now = new Date()) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
function dhakaHour(now = new Date()) {
    return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dhaka', hour: '2-digit', hour12: false }).format(now)) % 24;
}
function dailyReportDue(now = new Date()) {
    const cfg = getDailyReport();
    return Boolean(cfg.enabled && dhakaHour(now) >= cfg.hour && cfg.lastDate !== dhakaDate(now));
}

// --- Helpers over inbox data ---
function searchMessages(inbox, query, limit = 20) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return [];
    const out = [];
    for (const chat of inbox.listChats('all')) {
        for (const m of chat.messages || []) {
            if (String(m.text || '').toLowerCase().includes(q)) out.push({ chat, msg: m });
            if (out.length >= limit) return out;
        }
    }
    return out;
}
function exportChatText(chat) {
    const title = chat.isGroup ? (chat.groupName || 'Group') : (chat.name || 'WhatsApp User');
    const lines = [`Mahiru Chat Export — ${title}`, `Exported: ${formatDhaka()}`, ''];
    for (const m of chat.messages || []) {
        const who = m.fromMe ? 'Me' : (m.senderName || title);
        lines.push(`[${formatDhaka(m.time)}] ${who}: ${m.text || '(media)'}`);
    }
    return lines.join('\n');
}
function extractiveSummary(chat) {
    const msgs = (chat.messages || []).filter(m => m.text && !/^📷|^🎥|^🎵|^🏷️|^📄/.test(m.text));
    if (!msgs.length) return 'Summary করার মতো text message নাই.';
    const senders = {};
    for (const m of msgs) { const w = m.fromMe ? 'Me' : (m.senderName || 'WhatsApp User'); senders[w] = (senders[w] || 0) + 1; }
    const top = Object.entries(senders).sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n} (${c})`).join(', ');
    const last = msgs.slice(-5).map(m => `• ${m.fromMe ? 'Me' : (m.senderName || 'User')}: ${String(m.text).slice(0, 120)}`).join('\n');
    return `📝 Chat Summary\nMessages: ${msgs.length}\nActive: ${top}\n\nশেষ message-gula:\n${last}`;
}


// --- Alerts (keyword / mention / anti-delete forward) ---
function getAlerts() { return load().alerts; }
function setAlerts(patch) { const s = load(); s.alerts = { ...s.alerts, ...patch }; save(s); return s.alerts; }
function addKeyword(kw) {
    const s = load(); const k = String(kw).trim().toLowerCase().slice(0, 60);
    if (k && !s.alerts.keywords.includes(k)) s.alerts.keywords.push(k);
    save(s); return s.alerts.keywords;
}
function removeKeyword(kw) {
    const s = load(); s.alerts.keywords = s.alerts.keywords.filter(k => k !== kw); save(s); return s.alerts.keywords;
}
function matchKeyword(text) {
    const t = String(text || '').toLowerCase();
    return load().alerts.keywords.find(k => k && t.includes(k)) || null;
}
// --- Per-group command on/off ---
function getGroupCommands(jid) { return load().groupCommands[String(jid)] || {}; }
function setGroupCommand(jid, cmd, enabled) {
    const s = load(); const id = String(jid); const c = String(cmd).replace(/^\./, '').toLowerCase();
    s.groupCommands[id] = s.groupCommands[id] || {};
    if (enabled) delete s.groupCommands[id][c]; else s.groupCommands[id][c] = false;
    save(s); return s.groupCommands[id];
}
function isGroupCommandOff(jid, cmd) {
    const c = String(cmd || '').replace(/^\./, '').toLowerCase();
    return load().groupCommands[String(jid)]?.[c] === false;
}
// --- Backup schedule (Telegram delivery) ---
function getBackupSchedule() { return load().backupSchedule; }
function setBackupSchedule(patch) { const s = load(); s.backupSchedule = { ...s.backupSchedule, ...patch }; save(s); return s.backupSchedule; }
function backupDue(now = new Date()) {
    const cfg = getBackupSchedule();
    return Boolean(cfg.enabled && dhakaHour(now) >= cfg.hour && cfg.lastDate !== dhakaDate(now));
}


// --- AI auto-reply per chat / language / night mode / raid / whitelist ---
function getAiAutoReply(chatId) { return Boolean(load().aiAutoReply[String(chatId)]); }
function setAiAutoReply(chatId, on) { const s = load(); if (on) s.aiAutoReply[String(chatId)] = true; else delete s.aiAutoReply[String(chatId)]; save(s); return on; }
function listAiAutoReply() { return Object.keys(load().aiAutoReply); }
function recordStatusViewer(entry = {}) {
    const s = load();
    const item = { jid: String(entry.jid || ''), name: String(entry.name || '').slice(0, 60), time: Number(entry.time) || Date.now() };
    if (!item.jid) return null;
    s.statusViewers = s.statusViewers.filter(v => v.jid !== item.jid);
    s.statusViewers.unshift(item);
    s.statusViewers = s.statusViewers.slice(0, 50);
    save(s); return item;
}
function listStatusViewers() { return load().statusViewers; }
function getLanguage() { return load().language || 'bn'; }
function setLanguage(lang) { const s = load(); s.language = ['bn','en','hi','ar'].includes(lang) ? lang : 'bn'; save(s); return s.language; }
function getNightMode() { return load().nightMode; }
function setNightMode(patch) { const s = load(); s.nightMode = { ...s.nightMode, ...patch }; save(s); return s.nightMode; }
function isNightNow(now = new Date()) {
    const n = getNightMode(); if (!n.enabled) return false;
    const h = dhakaHour(now);
    return n.start <= n.end ? (h >= n.start && h < n.end) : (h >= n.start || h < n.end);
}
function getRaid(jid) { return Boolean(load().raidGroups[String(jid)]); }
function setRaid(jid, on) { const s = load(); if (on) s.raidGroups[String(jid)] = true; else delete s.raidGroups[String(jid)]; save(s); return on; }
function getLinkWhitelist() { return load().linkWhitelist; }
function addLinkWhitelist(domain) {
    const s = load(); const d = String(domain).trim().toLowerCase().replace(/^https?:\/\//,'').split('/')[0];
    if (d && !s.linkWhitelist.includes(d)) s.linkWhitelist.push(d);
    save(s); return s.linkWhitelist;
}
function removeLinkWhitelist(domain) { const s = load(); s.linkWhitelist = s.linkWhitelist.filter(d => d !== domain); save(s); return s.linkWhitelist; }
function isLinkWhitelisted(text) {
    const t = String(text || '').toLowerCase();
    return load().linkWhitelist.some(d => t.includes(d));
}
function getJoinLeaveLog() { return load().joinLeaveLog !== false; }
function setJoinLeaveLog(v) { const s = load(); s.joinLeaveLog = Boolean(v); save(s); return s.joinLeaveLog; }
// --- XP / economy ---
function addXp(userKey, name, amount = 5) {
    const s = load(); const key = String(userKey);
    const cur = s.xp[key] || { name: '', xp: 0, coins: 0, msgs: 0 };
    cur.name = String(name || cur.name || '').slice(0, 60);
    cur.xp += amount; cur.coins += 1; cur.msgs += 1; cur.updatedAt = Date.now();
    s.xp[key] = cur; save(s); return cur;
}
function getXpUser(userKey) {
    const v = load().xp[String(userKey)];
    return v ? { key: String(userKey), points: 0, coins: 0, xp: 0, msgs: 0, ...v } : null;
}
// Game points/coins (quiz/guess/slot). New users start with 100 coins.
function addPoints(userKey, name, delta = {}) {
    const s = load(); const key = String(userKey);
    const cur = s.xp[key] || { name: '', xp: 0, coins: 100, msgs: 0, points: 0 };
    cur.name = String(name || cur.name || '').slice(0, 60);
    cur.points = Math.max(0, (cur.points || 0) + (delta.points || 0));
    cur.coins = Math.max(0, (cur.coins || 0) + (delta.coins || 0));
    cur.xp = (cur.xp || 0) + Math.max(0, delta.points || 0);
    cur.updatedAt = Date.now();
    s.xp[key] = cur; save(s);
    return { key, ...cur };
}
function listXp() {
    return Object.entries(load().xp).map(([key, v]) => ({ key, ...v, level: Math.floor(Math.sqrt((v.xp || 0) / 100)) + 1 }))
        .sort((a, b) => b.xp - a.xp);
}
function resetXp() { const s = load(); s.xp = {}; save(s); return true; }


function listBirthdays() { return load().birthdays; }
function addBirthday(name, date, opts = {}) { const s = load(); const item = { id: 'bd' + Date.now().toString(36), name: String(name).slice(0,60), date: String(date), chatId: String(opts.chatId || ''), jid: String(opts.jid || ''), lastWish: '' }; s.birthdays.push(item); save(s); return item; }
function markBirthdayWished(id, dateStr) { const s = load(); const b = s.birthdays.find(x => x.id === id); if (b) { b.lastWish = dateStr; save(s); } return b || null; }
function removeBirthday(id) { const s = load(); s.birthdays = s.birthdays.filter(b => b.id !== id); save(s); return s.birthdays; }
function birthdaysToday(now = new Date()) {
    const md = dhakaDate(now).slice(5);
    return load().birthdays.filter(b => String(b.date).slice(5) === md || String(b.date) === md);
}
function getAfk() { return load().afk; }
function setAfk(patch) { const s = load(); s.afk = { ...s.afk, ...patch }; save(s); return s.afk; }
function getCooldown() { return load().cooldown; }
function setCooldown(patch) { const s = load(); s.cooldown = { ...s.cooldown, ...patch }; save(s); return s.cooldown; }
function getRamAlert() { return load().ramAlert; }
function setRamAlert(patch) { const s = load(); s.ramAlert = { ...s.ramAlert, ...patch }; save(s); return s.ramAlert; }
function getHealthAlert() { return load().healthAlert; }
function setHealthAlert(patch) { const s = load(); s.healthAlert = { ...s.healthAlert, ...patch }; save(s); return s.healthAlert; }
function getPrayerWeather() { return load().prayerWeather; }
function setPrayerWeather(patch) { const s = load(); s.prayerWeather = { ...s.prayerWeather, ...patch }; save(s); return s.prayerWeather; }
function prayerWeatherDue(now = new Date()) {
    const pw = getPrayerWeather();
    return pw.enabled && dhakaHour(now) >= pw.hour && pw.lastDate !== dhakaDate(now);
}
function weeklyLeaderboard() {
    const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
    return listXp().filter(u => !u.updatedAt || u.updatedAt >= weekAgo);
}


function listNotes() { return load().notes; }
function addNote(text) { const s = load(); s.notes.unshift({ id: 'n' + Date.now().toString(36), text: String(text).slice(0, 1000), time: Date.now() }); s.notes = s.notes.slice(0, 50); save(s); return s.notes; }
function removeNote(id) { const s = load(); s.notes = s.notes.filter(n => n.id !== id); save(s); return s.notes; }
function listTodos() { return load().todos; }
function addTodo(text) { const s = load(); s.todos.push({ id: 't' + Date.now().toString(36), text: String(text).slice(0, 500), done: false }); save(s); return s.todos; }
function toggleTodo(id) { const s = load(); const t = s.todos.find(x => x.id === id); if (t) t.done = !t.done; save(s); return s.todos; }
function removeTodo(id) { const s = load(); s.todos = s.todos.filter(t => t.id !== id); save(s); return s.todos; }

function getMediaForward() { return load().mediaForward; }
function setMediaForward(patch) {
    const s = load(); const cur = s.mediaForward; const p = patch || {};
    let next;
    if (typeof p.inbox === 'boolean' || typeof p.group === 'boolean')
        next = { inbox: typeof p.inbox === 'boolean' ? p.inbox : cur.inbox,
                 group: typeof p.group === 'boolean' ? p.group : cur.group };
    else if (p.scope) next = normalizeMediaForward({ enabled: p.enabled !== false, scope: p.scope });
    else if (typeof p.enabled === 'boolean')
        next = p.enabled ? { inbox: true, group: true } : { inbox: false, group: false };
    else next = cur;
    s.mediaForward = normalizeMediaForward(next); save(s); return s.mediaForward;
}
// Shudhu WhatsApp message notice (text+media forward); error/order/
// reply notice ei gate-e pore na.
function messageNoticeAllowed(isGroup) {
    const mf = load().mediaForward;
    return isGroup ? mf.group !== false : mf.inbox !== false;
}
function saveForwardedMedia(entry) {
    const scope = entry.slot ? 'sub:' + entry.slot : 'main';
    const s = load(scope);
    const id = 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    s.forwardedMedia[id] = { slot: entry.slot || null, chatId: entry.chatId, msgId: entry.msgId, participant: entry.participant || '', fromMe: Boolean(entry.fromMe), type: entry.type || '', senderName: String(entry.senderName || '').slice(0, 80), text: String(entry.text || '').slice(0, 1000), time: Date.now() };
    const keys = Object.keys(s.forwardedMedia);
    if (keys.length > 100) for (const k of keys.slice(0, keys.length - 100)) delete s.forwardedMedia[k];
    save(s, scope); return id;
}
function getForwardedMedia(id) {
    const scopes = [botScope.currentScope(), 'main',
        ...botScope.discoverSubSlots().map(n => 'sub:' + n)];
    for (const scope of [...new Set(scopes)]) {
        const rec = load(scope).forwardedMedia[id];
        if (rec) return rec;
    }
    return null;
}

function getGroupNotices() { return load().groupNotices; }
function setGroupNotices(patch) { const s = load(); s.groupNotices = { ...s.groupNotices, ...patch }; save(s); return s.groupNotices; }
function muteGroupNotice(jid, mute) { const s = load(); if (mute) s.groupNotices.mutedGroups[String(jid)] = true; else delete s.groupNotices.mutedGroups[String(jid)]; save(s); return s.groupNotices; }
function isGroupNoticeMuted(jid) { const g = load().groupNotices; return !g.enabled || Boolean(g.mutedGroups[String(jid)]); }

module.exports = {
    load, save, file, fileForScope, addSchedule, listSchedules, cancelSchedule, dueSchedules, removeSchedule,
    addAutoReply, listAutoReplies, toggleAutoReply, deleteAutoReply, matchAutoReply,
    recordCall, listCalls, getDailyReport, setDailyReport, dailyReportDue, dhakaDate,
    getViewOnceNotice, setViewOnceNotice, searchMessages, exportChatText, extractiveSummary,
    getAlerts, setAlerts, addKeyword, removeKeyword, matchKeyword,
    getGroupCommands, setGroupCommand, isGroupCommandOff,
    getBackupSchedule, setBackupSchedule, backupDue,
    getAiAutoReply, setAiAutoReply, listAiAutoReply, recordStatusViewer, listStatusViewers,
    getLanguage, setLanguage, getNightMode, setNightMode, isNightNow,
    getRaid, setRaid, getLinkWhitelist, addLinkWhitelist, removeLinkWhitelist, isLinkWhitelisted,
    getJoinLeaveLog, setJoinLeaveLog, addXp, listXp, resetXp, getXpUser, addPoints,
    listBirthdays, addBirthday, removeBirthday, birthdaysToday, markBirthdayWished, getAfk, setAfk,
    getCooldown, setCooldown, getRamAlert, setRamAlert, getHealthAlert, setHealthAlert, getPrayerWeather, setPrayerWeather,
    prayerWeatherDue, weeklyLeaderboard, listNotes, addNote, removeNote, listTodos, addTodo, toggleTodo, removeTodo,
    getMediaForward, setMediaForward, messageNoticeAllowed, normalizeMediaForward, saveForwardedMedia, getForwardedMedia,
    getGroupNotices, setGroupNotices, muteGroupNotice, isGroupNoticeMuted, dhakaHour
};
