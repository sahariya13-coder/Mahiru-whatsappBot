'use strict';
// Mahiru Watchdog heartbeat (Msk 2026-12-17): প্রতি ২ মিনিটে Telebot
// Creator-এর watchdog bot (@MSKWatchbot)-এর webhook-এ signal পাঠায়,
// শুধু WhatsApp connected থাকলে। ১০ মিনিট signal না পেলে watchdog
// owner-কে Telegram alert দেয়, ফিরে এলে recovery message দেয়।
// Webhook link secret — repo-তে নয়, Altare env WATCHDOG_WEBHOOK_URL-এ
// থাকে। Env না থাকলে এই অংশ পুরোপুরি বন্ধ, কোনো ক্ষতি নেই।
let started = false;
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

function ramInfo() {
    const rss = process.memoryUsage().rss;
    const limit = ramLimitBytes();
    return {
        ram: `${Math.round(rss / 1048576)} MB`,
        ram_pct: limit > 0 ? Math.round((rss / limit) * 100) : null,
        ram_limit_mb: limit > 0 ? Math.round(limit / 1048576) : null,
    };
}

async function postWatchdog(payload) {
    const url = process.env.WATCHDOG_WEBHOOK_URL;
    if (!url) return false;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
            signal: ctrl.signal,
        });
        return res.ok;
    } catch (_) {
        return false;
    } finally {
        clearTimeout(timer);
    }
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

async function sendHeartbeat(getSocket) {
    const url = process.env.WATCHDOG_WEBHOOK_URL;
    if (!url) return false;
    const sock = typeof getSocket === 'function' ? getSocket() : null;
    // শুধু WhatsApp connected থাকলেই signal — socket open না হলে
    // signal যাবে না, watchdog সেটাকেই down ধরে alert দেবে।
    if (!sock || sock.__mahiruConnectionState !== 'open' || !sock.user) return false;
    let bots = 'Main Bot 1টা';
    try {
        const list = require('./subBots').listSubBots().filter(b => b.status !== 'empty');
        const conn = list.filter(b => b.connected).length;
        bots = `Main 1 + Sub ${conn}/${list.length} connected`;
    } catch (_) {}
    const payload = {
        event: 'heartbeat',
        bots,
        ping_ms: lastPingMs,
        uptime: fmtUptime(process.uptime()),
        ...ramInfo(),
    };
    const t0 = Date.now();
    const ok = await postWatchdog(payload);
    if (ok) lastPingMs = Date.now() - t0;
    return ok;
}

// WhatsApp session ছুটে গেলে (logged out / 401) সঙ্গে সঙ্গে signal —
// একই bot-এর জন্য ৩০ মিনিটে একবারের বেশি নয়।
const lastLogoutSent = new Map();
async function sendWatchdogLogout(botLabel) {
    const bot = String(botLabel || 'Main Bot').slice(0, 60);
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
    console.log('[WATCHDOG] Heartbeat chalu — proti 2 minute signal jabe.');
}

module.exports = { startWatchdogHeartbeat, sendHeartbeat, sendWatchdogError, sendWatchdogLogout, ramInfo, fmtUptime };
