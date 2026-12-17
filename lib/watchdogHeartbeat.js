'use strict';
// Mahiru Watchdog heartbeat (Msk 2026-12-17): প্রতি ২ মিনিটে Telebot
// Creator-এর watchdog bot (@MSKWatchbot)-এর webhook-এ signal পাঠায়,
// শুধু WhatsApp connected থাকলে। ১০ মিনিট signal না পেলে watchdog
// owner-কে Telegram alert দেয়, ফিরে এলে recovery message দেয়।
// Webhook link secret — repo-তে নয়, Altare env WATCHDOG_WEBHOOK_URL-এ
// থাকে। Env না থাকলে এই অংশ পুরোপুরি বন্ধ, কোনো ক্ষতি নেই।
let started = false;
let lastPingMs = null;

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
        bots,
        ping_ms: lastPingMs,
        uptime: fmtUptime(process.uptime()),
        ram: `${Math.round(process.memoryUsage().rss / 1048576)} MB`,
    };
    const t0 = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
            signal: ctrl.signal,
        });
        lastPingMs = Date.now() - t0;
        return res.ok;
    } catch (_) {
        return false;
    } finally {
        clearTimeout(timer);
    }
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

module.exports = { startWatchdogHeartbeat, sendHeartbeat, fmtUptime };
