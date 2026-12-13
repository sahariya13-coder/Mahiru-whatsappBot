'use strict';
/**
 * Auto health alerts: offline/disconnect, RAM high, disk high,
 * repeated errors, restart-loop detection. Pure evaluation +
 * persisted boot/throttle state (local JSON only).
 */
const fs = require('fs');
const path = require('path');

let stateFile = path.join(__dirname, '..', 'data', 'health-alert-state.json');
const errorTimes = [];

function _setStateFile(file) { stateFile = file; }
function loadState() {
    try {
        const d = JSON.parse(fs.readFileSync(stateFile, 'utf8')) || {};
        return { boots: Array.isArray(d.boots) ? d.boots : [], lastAlertAt: d.lastAlertAt || {} };
    } catch { return { boots: [], lastAlertAt: {} }; }
}
function saveState(s) {
    try {
        fs.mkdirSync(path.dirname(stateFile), { recursive: true });
        const tmp = stateFile + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, JSON.stringify(s, null, 2));
        fs.renameSync(tmp, stateFile);
    } catch (_) {}
}

/** Record this process boot. Loop = 3+ boots within 10 minutes. */
function recordBoot(now = Date.now()) {
    const s = loadState();
    s.boots = s.boots.filter(t => now - t < 24 * 3600 * 1000);
    s.boots.push(now);
    saveState(s);
    const bootsInWindow = s.boots.filter(t => now - t < 10 * 60 * 1000).length;
    return { bootsInWindow, loop: bootsInWindow >= 3 };
}

/** Throttle gate: true (and marks) if this alert type may fire now. */
function shouldAlert(type, throttleMs, now = Date.now()) {
    const s = loadState();
    if (now - (s.lastAlertAt[type] || 0) < throttleMs) return false;
    s.lastAlertAt[type] = now;
    saveState(s);
    return true;
}

const EXPECTED_ERROR = /logged.?out|\b401\b|pairing|pairing hold|connection closed|connection terminated|stream errored|restart required|\b428\b|\b408\b|\b515\b|bad-request|groups list|rate-overlimit|timed out|timeout/i;
function isExpectedError(message) { return EXPECTED_ERROR.test(String(message || '')); }
function noteError(now = Date.now(), message = '') {
    // Expected pairing/hold/logout/transient errors are not instability.
    if (message && isExpectedError(message)) return false;
    errorTimes.push(now);
    while (errorTimes.length && now - errorTimes[0] > 30 * 60 * 1000) errorTimes.shift();
    return true;
}
function errorCount(windowMs = 10 * 60 * 1000, now = Date.now()) {
    return errorTimes.filter(t => now - t < windowMs).length;
}

/**
 * Pure check. Returns [{type, throttleMs, text}] for conditions met.
 * Offline only after boot grace (uptime>3min) and sustained 3min.
 */
function evaluate(o = {}) {
    const alerts = [];
    const now = o.now || Date.now();
    if (!o.suppressExpected && !o.connected && (o.uptimeSec || 0) > 180 && o.offlineSince && now - o.offlineSince > 180000) {
        alerts.push({ type: 'offline', throttleMs: 30 * 60 * 1000,
            text: `🚨 Health Alert: WhatsApp ${Math.round((now - o.offlineSince) / 60000)} minute dhore offline/disconnected!` });
    }
    if (o.ramPercent != null && o.ramLimit && o.ramPercent >= o.ramLimit) {
        alerts.push({ type: 'ram', throttleMs: 30 * 60 * 1000,
            text: `🧠 Health Alert: RAM ${Math.round(o.ramPercent)}% used (${o.ramLimit}%+ limit)!` });
    }
    if (o.diskPercent != null && o.diskLimit && o.diskPercent >= o.diskLimit) {
        alerts.push({ type: 'disk', throttleMs: 60 * 60 * 1000,
            text: `💽 Health Alert: Disk ${Math.round(o.diskPercent)}% full (${o.diskLimit}%+ limit)! Clean tmp korle jayga khali hobe.` });
    }
    const threshold = Math.max(8, o.errorThreshold || 5);
    if (!o.suppressExpected && (o.errors || 0) >= threshold) {
        alerts.push({ type: 'errors', throttleMs: 30 * 60 * 1000,
            text: `🧾 Health Alert: Last 10 minute-e ${o.errors}ta error! Bot unstable hote pare.` });
    }
    return alerts;
}

module.exports = { recordBoot, shouldAlert, noteError, errorCount, evaluate, isExpectedError, _setStateFile, _resetErrorsForTests: () => { errorTimes.length = 0; } };
