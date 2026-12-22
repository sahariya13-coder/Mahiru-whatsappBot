'use strict';
// Mahiru Watchdog heartbeat (Msk 2026-12-17): প্রতি ২ মিনিটে Telebot
// Creator-এর watchdog bot (@MSKWatchbot)-এর webhook-এ signal পাঠায়।
// Main WhatsApp connected না থাকলেও signal যাবে (2026-12-22 fix):
// আগে main open না হলে heartbeat চুপচাপ বন্ধ থাকত, ফলে host চললেও
// watchdog পুরো offline দেখাত। এখন payload-এ main-এর অবস্থা আলাদা
// করে যায় — host online, main offline বোঝা যাবে। ১০ মিনিট signal
// না পেলে watchdog
// owner-কে Telegram alert দেয়, ফিরে এলে recovery message দেয়।
// Webhook link secret — repo-তে নয়, Altare env WATCHDOG_WEBHOOK_URL-এ
// থাকে। Env না থাকলে এই অংশ পুরোপুরি বন্ধ, কোনো ক্ষতি নেই।
let started = false;
let mainLoggedOut = false; // 401 logout-er por socket null hoye geleo mone thakbe
let lastPingMs = null;
const lastErrorSent = new Map(); // fingerprint -> ts (spam guard)

// Container-এর RAM limit (cgroup) থাকলে সেটাই, না হলে host-এর মোট RAM।
function ramLimitBytes() {
    try {
        const fs = require('fs');
        for (const p of ['/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes']) {
            try {
                const v = fs.readFileSync(p, 'utf8').trim();
                const n = Number(v);
                if (Number.isFinite(n) && n > 0 && n < 1e15) return n;
            } catch (_) {}
        }
    } catch (_) {}
    return require('os').totalmem();
}

// Container-এর CPU quota (cgroup cpu.max) থাকলে সেটাই core সংখ্যা,
// না হলে host-এর core সংখ্যা। cpu_pct এই সীমার শতাংশ।
function cpuCores() {
    try {
        const fs = require('fs');
        const v = fs.readFileSync('/sys/fs/cgroup/cpu.max', 'utf8').trim().split(/\s+/);
        const quota = Number(v[0]); const period = Number(v[1]);
        if (Number.isFinite(quota) && quota > 0 && Number.isFinite(period) && period > 0) return quota / period;
    } catch (_) {}
    try {
        const fs = require('fs');
        const quota = Number(fs.readFileSync('/sys/fs/cgroup/cpu/cpu.cfs_quota_us', 'utf8').trim());
        const period = Number(fs.readFileSync('/sys/fs/cgroup/cpu/cpu.cfs_period_us', 'utf8').trim());
        if (quota > 0 && period > 0) return quota / period;
    } catch (_) {}
    return require('os').cpus().length || 1;
}

// Owner চান % দশমিকসহ (0.1% হলে 0.1%-ই, গোল করে 0/1 নয়)।
const round1 = (n) => Math.round(n * 10) / 10;

let lastCpuSample = null; // {usage, at}
function cpuInfo() {
    const now = Date.now();
    const usage = process.cpuUsage();
    const prev = lastCpuSample;
    lastCpuSample = { usage, at: now };
    if (!prev || now - prev.at < 1000) return { cpu_pct: null };
    const usedUs = (usage.user - prev.usage.user) + (usage.system - prev.usage.system);
    const pct = round1((usedUs / ((now - prev.at) * 1000 * cpuCores())) * 100);
    return { cpu_pct: Math.max(0, Math.min(100, pct)) };
}

function diskInfo() {
    // WhatsApp .ping-এর একই system (lib/hostingResources): ব্যবহার =
    // bot-এর নিজের project folder-এর মাপ, মোট বরাদ্দ = panel env
    // (SERVER_DISK ইত্যাদি) থেকে automatic। Server-এর পুরো disk
    // (statfs) দেখানো যাবে না — ওটা host-এর হিসাব, bot-এর বরাদ্দ নয়।
    // Panel env-তে বরাদ্দ না থাকলে পুরোনো 1 GB fallback ধরা যাবে না;
    // তখন মোট/শতাংশ null, শুধু ব্যবহারটাই যাবে।
    try {
        const d = require('./hostingResources').getDiskInfo();
        const used = Number.isFinite(d.projectBytes) ? d.projectBytes : null;
        const total = d.quotaSource === 'panel-env' && d.quotaBytes > 0 ? d.quotaBytes : null;
        if (used === null) return { disk_pct: null, disk_free_gb: null, disk_total_gb: null, disk_used_gb: null, disk_used_mb: null };
        return {
            disk_pct: total ? round1(Math.min(100, (used / total) * 100)) : null,
            disk_free_gb: total ? round1(Math.max(0, total - used) / 1073741824) : null,
            disk_total_gb: total ? round1(total / 1073741824) : null,
            disk_used_gb: round1(used / 1073741824),
            disk_used_mb: Math.round(used / 1048576),
        };
    } catch (_) {
        return { disk_pct: null, disk_free_gb: null, disk_total_gb: null, disk_used_gb: null, disk_used_mb: null };
    }
}

function ramInfo() {
    const rss = process.memoryUsage().rss;
    const limit = ramLimitBytes();
    return {
        ram: `${Math.round(rss / 1048576)} MB`,
        ram_pct: limit > 0 ? round1((rss / limit) * 100) : null,
        ram_limit_mb: limit > 0 ? Math.round(limit / 1048576) : null,
        ram_used_mb: Math.round(rss / 1048576),
        ram_free_mb: limit > 0 ? Math.max(0, Math.round((limit - rss) / 1048576)) : null,
    };
}

async function postWatchdogDetailed(payload) {
    const url = process.env.WATCHDOG_WEBHOOK_URL;
    if (!url) return { ok: false, error: 'WATCHDOG_WEBHOOK_URL env nai' };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
            signal: ctrl.signal,
        });
        // Watchdog queue (backup/order/broadcast/update) response
        // body-te ashle Mahiru side-e process hobe (2026-12-18).
        try {
            const text = await res.text();
            if (text) {
                const body = JSON.parse(text);
                const bridge = require('./watchdogBridge');
                if (body && typeof body === 'object' && bridge.hasQueues(body)) {
                    setImmediate(() => bridge.processQueues(body).catch(() => {}));
                }
            }
        } catch (_) {}
        return res.ok ? { ok: true, status: res.status }
            : { ok: false, status: res.status, error: 'HTTP ' + res.status };
    } catch (e) {
        return { ok: false, error: (e && e.name === 'AbortError') ? 'timeout (15s)' : String((e && e.message) || e || 'unknown') };
    } finally {
        clearTimeout(timer);
    }
}

async function postWatchdog(payload) {
    return (await postWatchdogDetailed(payload)).ok;
}

// Main-এর অবস্থা: connected / logged_out / disconnected।
// Logged out প্রমাণ: socket-এ বসানো flag (index.js 401 close-এ
// বসায়) অথবা session guard-এ জমা 401 হিসাব।
function mainConnectionStatus(sock) {
    if (sock && sock.__mahiruConnectionState === 'open' && sock.user) { mainLoggedOut = false; return 'connected'; }
    if (mainLoggedOut || (sock && sock.__mahiruLoggedOut)) return 'logged_out';
    try {
        const guard = require('./sessionGuard');
        const path = require('path');
        const creds = guard.readCreds(path.resolve('./session'));
        if (guard.consecutive401For(creds) > 0) return 'logged_out';
    } catch (_) {}
    return 'disconnected';
}

// বড় error হলে watchdog-কে signal — একই error ৩০ মিনিটে একবারের বেশি নয়।
async function sendWatchdogError(errorText, source) {
    const text = String(errorText || '').replace(/\d{6,}@(lid|s\.whatsapp\.net|g\.us)/g, '[hidden]').slice(0, 500);
    if (!text) return false;
    const key = text.slice(0, 120);
    const now = Date.now();
    if (now - (lastErrorSent.get(key) || 0) < 30 * 60 * 1000) return false;
    lastErrorSent.set(key, now);
    if (lastErrorSent.size > 100) {
        for (const [k, ts] of lastErrorSent) if (now - ts > 3600000) lastErrorSent.delete(k);
    }
    return postWatchdog({ event: 'error', error: text, source: String(source || 'Mahiru').slice(0, 100) });
}

const fmtUptime = (sec) => {
    const s = Math.floor(sec);
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d) return `${d}d ${h}h ${m}m`;
    if (h) return `${h}h ${m}m`;
    return `${m}m`;
};

// Watchdog নিজে বন্ধ কিনা বোঝা: Mahiru চালু থাকা অবস্থায় heartbeat
// POST পরপর ৫ বার (~১০ মিনিট) fail হলে watchdog/Telebot Creator-এ
// সমস্যা ধরে Telegram control দিয়ে owner-কে জানানো হয়, ফিরে এলে
// recovery notice। সীমাবদ্ধতা: Mahiru নিজেই বন্ধ থাকলে এই খবরও
// যাবে না — তখন watchdog-এর down alert-ই ভরসা (দুজনে দুজনকে দেখে)।
let watchdogFailStreak = 0;
let watchdogDownNotified = false;
function noteWatchdogResult(ok) {
    if (ok) {
        watchdogFailStreak = 0;
        if (watchdogDownNotified) {
            watchdogDownNotified = false;
            try {
                void require('./telegramControl').sendTelegramNotice(
                    '✅ Watchdog bot (@MSKWatchbot) আবার সাড়া দিচ্ছে। Heartbeat signal ঠিকমতো যাচ্ছে।',
                    null, { force: true });
            } catch (_) {}
        }
        return;
    }
    watchdogFailStreak += 1;
    if (watchdogFailStreak >= 5 && !watchdogDownNotified) {
        watchdogDownNotified = true;
        try {
            void require('./telegramControl').sendTelegramNotice(
                '🔴 Watchdog bot (@MSKWatchbot) সাড়া দিচ্ছে না — পরপর ৫ বার heartbeat পাঠানো যায়নি (~১০ মিনিট)। Telebot Creator-এ bot Active আছে কিনা check করুন। Mahiru নিজে চালু আছে।',
                null, { force: true });
        } catch (_) {}
    }
}

async function sendHeartbeat(getSocket) {
    const url = process.env.WATCHDOG_WEBHOOK_URL;
    if (!url) return false;
    const sock = typeof getSocket === 'function' ? getSocket() : null;
    // Main connected না থাকলেও heartbeat যাবে — process বেঁচে আছে
    // কিনা সেটাই host signal, main-এর অবস্থা payload-এ আলাদা।
    const mainStatus = mainConnectionStatus(sock);
    let bots = mainStatus === 'connected' ? 'Main Bot 1টা' : 'Main offline';
    try {
        const list = require('./subBots').listSubBots().filter(b => b.status !== 'empty');
        const conn = list.filter(b => b.connected).length;
        // Nam ekhane noy: extras-er sub_bots theke watchdog nam
        // dekhay, ekhaneo dile status-e nam dubar ashe (live
        // 2026-12-18: MSKBRO dubar).
        bots = `${mainStatus === 'connected' ? 'Main 1' : 'Main offline'} + Sub ${conn}/${list.length} connected`;
    } catch (_) {}
    let extras = {};
    try { extras = await require('./watchdogBridge').heartbeatExtras(); } catch (_) {}
    const payload = {
        event: 'heartbeat',
        bots,
        ...extras,
        host_online: true,
        main_status: mainStatus,
        main_connected: mainStatus === 'connected',
        ping_ms: lastPingMs,
        uptime: fmtUptime(process.uptime()),
        ...ramInfo(),
        ...cpuInfo(),
        ...diskInfo(),
        node: process.version,
        host: (() => { try { return require('./hostingResources').detectHostProvider(process.env, require('os').hostname()); } catch (_) { return null; } })(),
    };
    const t0 = Date.now();
    const result = await postWatchdogDetailed(payload);
    const ok = result.ok;
    if (ok) {
        lastPingMs = Date.now() - t0;
        console.log(`[WATCHDOG] heartbeat ok main=${mainStatus} ping=${lastPingMs}ms`);
    } else {
        console.warn(`[WATCHDOG] heartbeat fail main=${mainStatus} karon=${result.error || 'unknown'}`);
    }
    noteWatchdogResult(ok);
    return ok;
}

// WhatsApp session ছুটে গেলে (logged out / 401) সঙ্গে সঙ্গে signal —
// একই bot-এর জন্য ৩০ মিনিটে একবারের বেশি নয়।
const lastLogoutSent = new Map();
async function sendWatchdogLogout(botLabel) {
    const bot = String(botLabel || 'Main Bot').slice(0, 60);
    if (/^main/i.test(bot)) mainLoggedOut = true;
    const now = Date.now();
    if (now - (lastLogoutSent.get(bot) || 0) < 30 * 60 * 1000) return false;
    lastLogoutSent.set(bot, now);
    return postWatchdog({ event: 'logout', bot });
}

function startWatchdogHeartbeat(getSocket) {
    if (started) return;
    if (!process.env.WATCHDOG_WEBHOOK_URL) {
        console.log('[WATCHDOG] WATCHDOG_WEBHOOK_URL env nai — heartbeat bondho.');
        return;
    }
    started = true;
    const tick = () => { sendHeartbeat(getSocket).catch(() => {}); };
    setTimeout(tick, 15000).unref?.();
    setInterval(tick, 120000).unref?.();
    // Queue poll proti minute-e — main connected na thakleo cholbe
    // (2026-12-22): backup/order/update queue main offline thakay
    // atke thakbe na. WhatsApp-lage emon kaj fail hole processed
    // hobe na, porer poll-e abar chesta hobe (watchdogBridge).
    const poll = () => {
        try { void require('./watchdogBridge').pollQueues().catch(() => {}); } catch (_) {}
    };
    setTimeout(poll, 45000).unref?.();
    setInterval(poll, 60000).unref?.();
    console.log('[WATCHDOG] Heartbeat chalu — proti 2 minute signal jabe.');
}

module.exports = { startWatchdogHeartbeat, sendHeartbeat, sendWatchdogError, sendWatchdogLogout, ramInfo, cpuInfo, diskInfo, noteWatchdogResult, fmtUptime, mainConnectionStatus };
