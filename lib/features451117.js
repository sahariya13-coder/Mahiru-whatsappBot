'use strict';
/** Msk 2026-12-15 — 4+5+11+17:
 * 4 Post Sajano (link/number na bodlaiya Preview Approve)
 * 5 Log Doctor (error sohoj Bangla, serious kina, ki korba)
 * 11 Server Live Status + Down Alert (server list Msk select kore,
 *    Telegram alert + group notice) — 15/MSK Tunnel na, generic server.
 * 17 Bhul theke shekhe (❌ reaction -> sothik shekhano -> mone rakhe)
 * Main/sub alada data (scoped), tag not number, two styles. */
const crypto = require('crypto');
const net = require('net');
const { readScopedJson, writeScopedJson, runWithScope } = require('./botScope');
const { formatDhaka } = require('./timeFormat');

const FILE = 'features451117.json';
const DEFAULTS = () => ({ sajanoPending: {}, servers: [], corrections: [], aiReplies: [], teachPending: {} });
function load() {
    const d = readScopedJson(FILE, DEFAULTS());
    const out = { ...DEFAULTS(), ...(d && typeof d === 'object' ? d : {}) };
    if (!Array.isArray(out.servers)) out.servers = [];
    if (!Array.isArray(out.corrections)) out.corrections = [];
    if (!Array.isArray(out.aiReplies)) out.aiReplies = [];
    if (!out.sajanoPending || typeof out.sajanoPending !== 'object') out.sajanoPending = {};
    if (!out.teachPending || typeof out.teachPending !== 'object') out.teachPending = {};
    return out;
}
function save(d) { writeScopedJson(FILE, d); return d; }
const id = (p) => p + crypto.randomBytes(4).toString('hex');
const cleanText = (s, n = 1000) => String(s || '').replace(/@\d{8,}/g, '@user').slice(0, n);

/* ---------- 4. Post Sajano ---------- */
// Link/number/email/@mention protect: AI bodlaite parbe na, placeholder
// thakbe, pore asol-ta boshe. Placeholder hariye gele AI output bad,
// local sajano fallback (original sob thakbe).
const PROTECT_RE = /(https?:\/\/[^\s]+|www\.[^\s]+|[\w.+-]+@[\w-]+\.[\w.]+|@[\w.]{3,}|\+?\d[\d\s-]{6,}\d|\b\d+(?:[.,]\d+)?\b)/g;
function protectTokens(text) {
    const tokens = [];
    const protectedText = String(text || '').replace(PROTECT_RE, (m) => {
        tokens.push(m);
        return `__SAJANO_${tokens.length - 1}__`;
    });
    return { protectedText, tokens };
}
function restoreTokens(text, tokens) {
    let out = String(text || '');
    for (let i = 0; i < tokens.length; i++) {
        if (!out.includes(`__SAJANO_${i}__`)) return null; // hariye geche
        out = out.split(`__SAJANO_${i}__`).join(tokens[i]);
    }
    return out;
}
function localSajano(text) {
    const lines = String(text || '').split(/\n+/).map(s => s.trim()).filter(Boolean);
    if (!lines.length) return '';
    const [first, ...rest] = lines;
    const head = first.length <= 80 && !first.startsWith('*') ? `*${first.replace(/\*/g, '')}*` : first;
    return [head, ...rest.map(l => (/^[-•📌✅🔗👉]/.test(l) ? l : '• ' + l))].join('\n');
}
async function sajanoPost(rawText, aiFn) {
    const raw = String(rawText || '').trim().slice(0, 3000);
    if (!raw) return '';
    const { protectedText, tokens } = protectTokens(raw);
    try {
        const ask = aiFn || (async (prompt) => {
            const { chatWithMahiruAI } = require('./mahiruAI');
            return chatWithMahiruAI({ uid: 'postsajano', text: prompt });
        });
        const reply = await ask('তুমি Post Sajano। নিচের এলোমেলো লেখাটা সুন্দর post আকারে সাজাও:\n'
            + '- প্রথম লাইনে *bold heading*\n- তারপর bullet (•) দিয়ে মূল কথা\n'
            + '- __SAJANO_N__ লেখাগুলা হুবহু একই জায়গায় রাখবা, বদলাবা না, বাদ দিবা না\n'
            + '- নতুন তথ্য, নতুন link, নতুন number যোগ করবা না\n- ছোট আর পরিষ্কার রাখো, বাড়তি কথা না\n\nলেখা:\n' + protectedText);
        const restored = restoreTokens(String(reply || '').trim(), tokens);
        if (restored && restored.length >= 3) return restored.slice(0, 3500);
    } catch {}
    return localSajano(raw);
}
function setSajanoPending(key, text) {
    const d = load(); d.sajanoPending[key] = { text, at: Date.now() }; save(d);
}
function takeSajanoPending(key) {
    const d = load(); const v = d.sajanoPending[key] || null;
    if (v) { delete d.sajanoPending[key]; save(d); }
    return v && Date.now() - v.at < 30 * 60 * 1000 ? v.text : null;
}

/* ---------- 5. Log Doctor ---------- */
const LOG_PATTERNS = [
    [/401|logged out|logout/i, '🔴 Serious', 'WhatsApp session logout হইছে।', 'Telegram control থাইকা আবার Pair করো। Session file delete কইরো না আগে backup নাও।'],
    [/515|restart required/i, '🟢 Normal', 'WhatsApp নিজেই restart চাইছে, এটা স্বাভাবিক।', 'কিছু করা লাগবে না, bot নিজে reconnect হইবো। বারবার হইলে Restart দাও।'],
    [/rate-overlimit|rate limit|too many/i, '🟡 মাঝারি', 'WhatsApp বেশি request-এর জন্য সাময়িক আটকাইছে।', 'কিছুক্ষণ অপেক্ষা করো, বারবার command/update দিও না।'],
    [/enoent|no such file/i, '🟡 মাঝারি', 'একটা data file পাওয়া যাইতাছে না।', 'Bot restart দাও, file নিজে তৈরি হইবো। বারবার হইলে কোন file-এর নাম log-এ আছে দেখো।'],
    [/econnrefused|enotfound|etimedout|network|fetch failed|socket hang up/i, '🟡 মাঝারি', 'Server/API-তে connect হইতাছে না — network বা server down।', 'Internet/server ঠিক আছে কিনা দেখো, একটু পরে আবার try করো।'],
    [/out of memory|heap|ram/i, '🔴 Serious', 'RAM শেষ হইয়া গেছে।', 'Restart দাও, sub-bot বেশি থাকলে কমাও। বারবার হইলে hosting RAM বাড়াইতে হইবো।'],
    [/permission|eacces|eperm/i, '🟡 মাঝারি', 'File/folder-এ লেখার permission নাই।', 'Hosting-এ file permission check করো, দরকারে re-deploy করো।'],
    [/syntaxerror|is not defined|is not a function|cannot find module/i, '🔴 Serious', 'Code-এ ভুল আছে, এই অংশটা চলতাছে না।', '.update দিয়া latest code নাও। তাও থাকলে error-টা পাঠাও, fix করা লাগবে।'],
    [/connection closed|428|408|440/i, '🟢 Normal', 'WhatsApp connection সাময়িক বন্ধ হইছে।', 'Bot নিজে reconnect হইবো। ৫ মিনিটেও না হইলে Restart দাও।'],
];
function classifyLog(text) {
    const t = String(text || '');
    for (const [re, level, what, todo] of LOG_PATTERNS)
        if (re.test(t)) return { level, what, todo };
    return { level: '🟡 মাঝারি', what: 'চেনা pattern না, তবে bot-এর একটা অংশে সমস্যা হইছে।', todo: 'আগে Restart দিয়া দেখো। বারবার একই error আসলে পুরা log পাঠাও।' };
}
async function diagnoseLog(rawText, aiFn) {
    const raw = cleanText(rawText, 2500).trim();
    if (!raw) return '🩺 Log Doctor\n\nকোনো error পাই নাই। Error-এর লেখাটা পাঠাও, অথবা WhatsApp-এ .logdoctor <error> লিখো।';
    const c = classifyLog(raw);
    let aiLine = '';
    try {
        const ask = aiFn || (async (prompt) => {
            const { chatWithMahiruAI } = require('./mahiruAI');
            return chatWithMahiruAI({ uid: 'logdoctor', text: prompt });
        });
        const reply = await ask('তুমি Log Doctor। এই bot error-টা সহজ বাংলায় ২ লাইনে বুঝাও: কি হইছে আর কি করা উচিত। '
            + 'Number/password/secret লিখবা না। বাড়তি কথা না।\n\nError:\n' + raw);
        if (reply && String(reply).trim()) aiLine = '\n\n🤖 ' + cleanText(reply, 700).trim();
    } catch {}
    return ['🩺 *Log Doctor*', '', `⚠️ কত serious: ${c.level}`,
        `🔍 কি হইছে: ${c.what}`, `✅ কি করবা: ${c.todo}`, aiLine].join('\n');
}

/* ---------- 11. Server Live Status + Down Alert ---------- */
function validServerTarget(target) {
    const t = String(target || '').trim().slice(0, 300);
    if (!t) return null;
    let host = '', port = null, url = null;
    if (/^https?:\/\//i.test(t)) {
        try { const u = new URL(t); host = u.hostname; port = u.port ? Number(u.port) : (u.protocol === 'https:' ? 443 : 80); url = u.toString(); }
        catch { return null; }
    } else {
        const m = /^([a-z0-9.-]+)(?::(\d{1,5}))?$/i.exec(t);
        if (!m) return null;
        host = m[1]; port = m[2] ? Number(m[2]) : 80;
    }
    // Nijer public server check hobe; localhost/private/metadata na (SSRF guard)
    const h = host.toLowerCase();
    if (h === 'localhost' || h.endsWith('.local') || h === 'metadata.google.internal') return null;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
        const [a, b] = h.split('.').map(Number);
        if (a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)) return null;
    }
    if (!port || port < 1 || port > 65535) return null;
    return { host, port, url, target: t };
}
function addServer(name, target) {
    const v = validServerTarget(target);
    if (!v) return { ok: false, error: 'target' };
    const d = load();
    if (d.servers.length >= 20) return { ok: false, error: 'full' };
    const rec = { id: id('s'), name: cleanText(name, 60) || v.host, ...v,
        on: true, groupNotice: false, noticeGroupJid: null, noticeGroupName: null,
        status: 'unknown', lastCheckAt: 0, lastChangeAt: 0, latencyMs: null, failCount: 0 };
    d.servers.push(rec); save(d);
    return { ok: true, server: rec };
}
const listServers = () => load().servers;
const getServer = (sid) => load().servers.find(s => s.id === sid) || null;
function updateServer(sid, patch) {
    const d = load(); const s = d.servers.find(x => x.id === sid);
    if (!s) return null; Object.assign(s, patch); save(d); return s;
}
function deleteServer(sid) {
    const d = load(); const before = d.servers.length;
    d.servers = d.servers.filter(s => s.id !== sid); save(d);
    return d.servers.length < before;
}
async function checkServer(server, fetchImpl) {
    const started = Date.now();
    try {
        if (server.url) {
            const f = fetchImpl || fetch;
            const res = await f(server.url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(10000) });
            // 5xx = server bipod; 2xx/3xx/4xx = server beche ache
            return { up: res.status < 500, latencyMs: Date.now() - started, detail: 'HTTP ' + res.status };
        }
        await new Promise((resolve, reject) => {
            const sock = net.connect({ host: server.host, port: server.port });
            const timer = setTimeout(() => { sock.destroy(); reject(new Error('timeout')); }, 8000);
            sock.once('connect', () => { clearTimeout(timer); sock.end(); resolve(); });
            sock.once('error', (e) => { clearTimeout(timer); reject(e); });
        });
        return { up: true, latencyMs: Date.now() - started, detail: 'port open' };
    } catch (e) {
        return { up: false, latencyMs: null, detail: cleanText(e.message, 120) };
    }
}
function serverStatusText(s) {
    const icon = s.status === 'up' ? '🟢 UP' : s.status === 'down' ? '🔴 DOWN' : '⚪ জানা নাই';
    return [`🖥️ ${s.name} — ${icon}`,
        `• Target: ${s.target}`,
        `• Monitor: ${s.on ? 'ON ✅' : 'OFF ❌'} | Group Notice: ${s.groupNotice && s.noticeGroupJid ? 'ON ✅ (' + (s.noticeGroupName || 'Group') + ')' : 'OFF ❌'}`,
        s.latencyMs != null ? `• Response: ${s.latencyMs}ms` : null,
        s.lastCheckAt ? `• শেষ check: ${formatDhaka(s.lastCheckAt)}` : '• এখনো check হয় নাই',
    ].filter(Boolean).join('\n');
}
// Transition holei alert (down confirm 2 bar fail, up 1 bar). notify(text),
// sendGroup(jid,text) caller dey — scope onujayi main/sub alada.
async function tickServers({ notify, sendGroup, fetchImpl, force = false } = {}) {
    const results = [];
    for (const s of listServers()) {
        if (!s.on) continue;
        if (!force && Date.now() - (s.lastCheckAt || 0) < 2 * 60 * 1000) continue;
        const r = await checkServer(s, fetchImpl);
        const failCount = r.up ? 0 : (s.failCount || 0) + 1;
        const next = r.up ? 'up' : (failCount >= 2 || s.status === 'down' ? 'down' : s.status);
        const changed = next !== s.status && (next === 'down' || (next === 'up' && s.status === 'down'));
        updateServer(s.id, { status: next, failCount, latencyMs: r.latencyMs, lastCheckAt: Date.now(),
            ...(changed ? { lastChangeAt: Date.now() } : {}) });
        results.push({ server: getServer(s.id), ...r, changed });
        if (changed) {
            const text = next === 'down'
                ? `🔴 *Server Down Alert*\n\n🖥️ ${s.name}\n• Target: ${s.target}\n• সমস্যা: ${r.detail}\n🕒 ${formatDhaka()}`
                : `🟢 *Server আবার UP*\n\n🖥️ ${s.name}\n• Target: ${s.target}\n• Response: ${r.latencyMs}ms\n🕒 ${formatDhaka()}`;
            try { if (notify) await notify(text.replace(/\*/g, ''), getServer(s.id)); } catch {}
            try {
                if (s.groupNotice && s.noticeGroupJid && sendGroup) await sendGroup(s.noticeGroupJid, text);
            } catch {}
        }
    }
    return results;
}

/* ---------- 17. Bhul theke shekhe ---------- */
const normQ = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
function recordAiReply({ msgId, chatId, question, answer }) {
    if (!msgId || !answer) return;
    const d = load();
    d.aiReplies = [{ msgId, chatId, question: cleanText(question, 500), answer: cleanText(answer, 1000), at: Date.now() },
        ...d.aiReplies.filter(r => r.msgId !== msgId)].slice(0, 200);
    save(d);
}
const findAiReply = (msgId) => load().aiReplies.find(r => r.msgId === msgId) || null;
function addCorrection(question, correct, wrong) {
    const q = cleanText(question, 500).trim(), a = cleanText(correct, 1500).trim();
    if (!q || !a) return null;
    const d = load();
    const existing = d.corrections.find(c => normQ(c.question) === normQ(q));
    if (existing) { existing.correct = a; existing.wrong = cleanText(wrong, 1000); existing.at = Date.now(); save(d); return existing; }
    const rec = { id: id('c'), question: q, correct: a, wrong: cleanText(wrong, 1000), at: Date.now(), uses: 0 };
    d.corrections = [rec, ...d.corrections].slice(0, 300); save(d);
    return rec;
}
const listCorrections = () => load().corrections;
function deleteCorrection(cid) {
    const d = load(); const before = d.corrections.length;
    d.corrections = d.corrections.filter(c => c.id !== cid); save(d);
    return d.corrections.length < before;
}
function findCorrection(question) {
    const nq = normQ(question);
    if (!nq) return null;
    const list = listCorrections();
    let hit = list.find(c => normQ(c.question) === nq);
    if (!hit) {
        const words = new Set(nq.split(' ').filter(w => w.length >= 2));
        let best = 0;
        for (const c of list) {
            const cw = new Set(normQ(c.question).split(' ').filter(w => w.length >= 2));
            if (!cw.size || !words.size) continue;
            let common = 0; for (const w of cw) if (words.has(w)) common++;
            const score = common / Math.max(cw.size, words.size);
            if (score > best) { best = score; hit = c; }
        }
        if (best < 0.8) hit = null;
    }
    if (hit) { const d = load(); const r = d.corrections.find(c => c.id === hit.id); if (r) { r.uses = (r.uses || 0) + 1; save(d); } }
    return hit;
}
function setTeachPending(key, data) { const d = load(); d.teachPending[key] = { ...data, at: Date.now() }; save(d); }
function takeTeachPending(key) {
    const d = load(); const v = d.teachPending[key] || null;
    if (v) { delete d.teachPending[key]; save(d); }
    return v && Date.now() - v.at < 30 * 60 * 1000 ? v : null;
}
const peekTeachPending = (key) => {
    const v = load().teachPending[key] || null;
    return v && Date.now() - v.at < 30 * 60 * 1000 ? v : null;
};

module.exports = { load, save, cleanText,
    protectTokens, restoreTokens, localSajano, sajanoPost, setSajanoPending, takeSajanoPending,
    classifyLog, diagnoseLog,
    validServerTarget, addServer, listServers, getServer, updateServer, deleteServer,
    checkServer, serverStatusText, tickServers,
    recordAiReply, findAiReply, addCorrection, listCorrections, deleteCorrection,
    findCorrection, setTeachPending, takeTeachPending, peekTeachPending, normQ, runWithScope };
