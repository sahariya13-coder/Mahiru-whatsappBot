'use strict';
/**
 * Anticall message cooldown (Msk 2026-12-17 live screenshot):
 * ekই caller bar bar call dile protibar anticall message giye
 * chat bhore jachhilo. Call reject protibar-i hobe, kintu
 * message ekই caller-ke 1 ghontay ekbar-er beshi na.
 * State per-bot alada file-e: main data/anticall-cooldown.json,
 * prottek sub data/sub-<slot>/anticall-cooldown.json —
 * restart/.update-er poro cooldown mone thake.
 */
const fs = require('fs');
const path = require('path');

const COOLDOWN_MS = 60 * 60 * 1000;

function cooldownFile(scope) {
    const base = process.env.MAHIRU_ANTICALL_COOLDOWN_FILE
        || path.join(__dirname, '..', 'data', 'anticall-cooldown.json');
    const m = /^sub:(\d+)$/.exec(String(scope || ''));
    if (!m) return base;
    return require('./botScope').siblingScopedPath(base, Number(m[1]));
}

function callerKey(callerJid) {
    return String(callerJid || '').replace(/:\d+@/, '@');
}

function readState(file) {
    try {
        const data = JSON.parse(fs.readFileSync(file, 'utf8') || '{}');
        return data && typeof data === 'object' ? data : {};
    } catch { return {}; }
}

function writeState(file, state) {
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tmp = file + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, JSON.stringify(state));
        fs.renameSync(tmp, file);
    } catch {}
}

// Message pathano jabe kina: jabe hole ekhoni record kore true,
// cooldown-er vitore hole false (reject tokhono hobe).
function claimAnticallNotice(scope, callerJid, now = Date.now()) {
    const key = callerKey(callerJid);
    if (!key) return false;
    const file = cooldownFile(scope);
    const state = readState(file);
    for (const [k, at] of Object.entries(state)) {
        if (!Number.isFinite(at) || now - at >= COOLDOWN_MS) delete state[k];
    }
    if (state[key]) { writeState(file, state); return false; }
    state[key] = now;
    writeState(file, state);
    return true;
}

// Message pathano fail hole claim chhere dao, porer call-e abar try hobe.
function releaseAnticallNotice(scope, callerJid) {
    const key = callerKey(callerJid);
    if (!key) return;
    const file = cooldownFile(scope);
    const state = readState(file);
    if (!(key in state)) return;
    delete state[key];
    writeState(file, state);
}

module.exports = { claimAnticallNotice, releaseAnticallNotice, cooldownFile, COOLDOWN_MS };
