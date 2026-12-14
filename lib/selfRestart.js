'use strict';
// Self-restart after .update / restore (Msk 2026-12-14: "update por auto
// restart hobe"). Hosts (bot-hosting, Altare) treat a clean process.exit(0)
// as Stopped and do NOT start the bot again, so the bot must spawn its own
// replacement process before exiting. The child waits (index.js calls
// waitForSelfRestartDelay first thing) until the parent is gone, so the
// instance lock, WhatsApp session and Telegram polling never overlap.
const path = require('path');
const { spawn } = require('child_process');

const DEFAULT_DELAY_MS = 4000; // child boot delay; parent exits ~0.5s in
const PARENT_EXIT_MS = 500;
let restarting = false;

function buildChildEnv(env, { now = Date.now(), delayMs = DEFAULT_DELAY_MS, reason = 'restart', parentPid = process.pid } = {}) {
    return {
        ...env,
        MAHIRU_SELF_RESTART_AT: String(now + delayMs),
        MAHIRU_SELF_RESTART_PARENT_PID: String(parentPid),
        MAHIRU_SELF_RESTART_REASON: String(reason || 'restart'),
    };
}

function resolveEntry(cwd = process.cwd(), argv1 = process.argv[1]) {
    if (argv1 && /\.js$/i.test(argv1)) return path.resolve(argv1);
    return path.join(cwd, 'index.js');
}

// Spawn the replacement process, then exit this one. Returns the child,
// or false if a restart is already in progress (double-start guard).
function selfRestart({
    reason = 'restart',
    delayMs = DEFAULT_DELAY_MS,
    spawnImpl = spawn,
    exitImpl = (code) => process.exit(code),
    setTimeoutImpl = setTimeout,
    entry = resolveEntry(),
    cwd = process.cwd(),
    env = process.env,
    execPath = process.execPath,
    now = Date.now(),
    log = console.log,
} = {}) {
    if (restarting) {
        log('[SELF-RESTART] already restarting, duplicate request ignored');
        return false;
    }
    restarting = true;
    const childEnv = buildChildEnv(env, { now, delayMs, reason });
    const child = spawnImpl(execPath, [entry], {
        cwd,
        env: childEnv,
        detached: true,
        stdio: 'inherit',
        windowsHide: true,
    });
    if (child && typeof child.unref === 'function') child.unref();
    log(`[SELF-RESTART] replacement process spawned (pid ${child?.pid || '?'}, reason: ${reason}); parent exiting, child boots in ${Math.round(delayMs / 1000)}s`);
    setTimeoutImpl(() => exitImpl(0), PARENT_EXIT_MS);
    return child;
}

// Child side, called at the very top of index.js before anything connects:
// sleep synchronously until the scheduled boot time so the parent process
// (instance lock, WhatsApp socket, Telegram polling, Ryze) is fully gone.
function waitForSelfRestartDelay(env = process.env, now = Date.now(), sleepImpl = null) {
    const at = Number(env.MAHIRU_SELF_RESTART_AT || 0);
    if (!at || !Number.isFinite(at)) return 0;
    const waitMs = Math.min(Math.max(at - now, 0), 15000);
    if (waitMs <= 0) return 0;
    if (sleepImpl) { sleepImpl(waitMs); return waitMs; }
    try {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitMs);
    } catch {}
    return waitMs;
}

module.exports = { selfRestart, buildChildEnv, resolveEntry, waitForSelfRestartDelay, DEFAULT_DELAY_MS, PARENT_EXIT_MS };
