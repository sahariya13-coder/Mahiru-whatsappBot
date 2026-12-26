'use strict';
/**
 * Session guard (2026-12-13 live bug): owner entered the Android text
 * pairing code, creds.json became registered=true with me present, but
 * prekeys were never uploaded yet (nextPreKeyId=1) — the NORMAL state
 * between pair-success and the first successful reconnect (515 Restart
 * required). The reconnect never happened, and on deployment restart
 * the registered session was archived as "logged out", forcing a new
 * pairing code for a session WhatsApp had already accepted.
 *
 * Rules enforced here:
 * 1. A registered creds.json (registered=true + me.id) is NEVER archived
 *    merely because prekey/session files are missing. On a 401 close it
 *    gets bounded reconnect retries first (persisted across restarts);
 *    only repeated 401s (genuinely logged out) archive it.
 * 2. If session/ is empty/unregistered but an archived REGISTERED
 *    session exists (.mahiru-session-backups/session-* from the 401
 *    archiver, or .mahiru-backup/session-archive-* from re-pair), the
 *    newest one is restored automatically at startup (mode must match
 *    the archive's platform when known), so an already-paired session
 *    resumes without a new code. A marker prevents restore loops: the
 *    same archive is auto-restored at most twice.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MAX_401_RETRIES = 3;
const MAX_AUTO_RESTORES_PER_ARCHIVE = 2; // legacy export, superseded below
const MAX_AUTO_RESTORES_PER_CREDS = 2;
const MAX_RESUME_FAILURES = 8;

function readCreds(sessionDir) {
    try {
        const raw = fs.readFileSync(path.join(sessionDir, 'creds.json'), 'utf8');
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : null;
    } catch { return null; }
}

function isRegisteredCreds(creds) {
    return Boolean(creds && creds.registered === true && creds.me && creds.me.id);
}

function keyMaterial(key) {
    const pub = key?.public ?? key;
    if (Buffer.isBuffer(pub) || pub instanceof Uint8Array) return Buffer.from(pub).toString('base64');
    if (Array.isArray(pub)) return Buffer.from(pub).toString('base64');
    if (pub?.type === 'Buffer' && Array.isArray(pub.data)) return Buffer.from(pub.data).toString('base64');
    return typeof pub === 'string' ? pub : '';
}
/**
 * Stable identity of a creds set across archive copies (same keys), but
 * different after a fresh pairing (new noise/identity keys). Never
 * includes the phone number in stored form — only its hash.
 */
function credsIdentity(creds) {
    if (!creds) return null;
    const parts = [String(creds.me?.id || ''), keyMaterial(creds.noiseKey),
        keyMaterial(creds.signedIdentityKey), String(creds.registrationId ?? '')];
    if (!parts[0] && !parts[1] && !parts[2]) return null;
    return crypto.createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 32);
}

/** Registered but prekeys never uploaded = just paired, first reconnect pending. */
function isRegisteredIncomplete(creds, sessionDir) {
    if (!isRegisteredCreds(creds)) return false;
    const nextPreKeyId = Number(creds.nextPreKeyId || 0);
    const firstUnuploaded = Number(creds.firstUnuploadedPreKeyId || 0);
    if (nextPreKeyId <= 1 && firstUnuploaded <= 1) return true;
    if (sessionDir) {
        try {
            const files = fs.readdirSync(sessionDir);
            if (!files.some(f => f.startsWith('pre-key-'))) return true;
        } catch { return true; }
    }
    return false;
}

function classifySession(sessionDir) {
    if (!sessionDir || !fs.existsSync(sessionDir)) return 'missing';
    const creds = readCreds(sessionDir);
    if (!creds) {
        try {
            return fs.readdirSync(sessionDir).length ? 'corrupt' : 'empty';
        } catch { return 'missing'; }
    }
    if (isRegisteredCreds(creds)) {
        return isRegisteredIncomplete(creds, sessionDir) ? 'registered-incomplete' : 'registered';
    }
    return 'unregistered';
}

/**
 * Decide what a connection-close means for the session folder.
 * Returns { action: 'reconnect'|'archive'|'none', delayMs, reason }.
 * 515 (restart required, normal post-pairing) and every non-401 close
 * reconnect promptly; 401 archives ONLY after MAX_401_RETRIES
 * consecutive 401s against a registered session (or immediately for
 * corrupt/unregistered creds, which can never log in anyway).
 */
function planCloseAction({ statusCode, sessionClass, consecutive401 = 0 }) {
    const code = Number(statusCode);
    if (code === 515) {
        return { action: 'reconnect', delayMs: 1000, reason: '515 restart required (post-pairing)' };
    }
    if (code === 403) {
        // 403 forbidden: WhatsApp account/session-kei dhukte dichhe na
        // (restriction). Reconnect loop-e labh nai — thamiye alert,
        // session delete/archive noy (Msk 2026-12-21).
        return { action: 'forbidden', delayMs: null, reason: '403 forbidden — account restriction, reconnect bondho' };
    }
    if (code === 440) {
        return { action: 'reconnect', delayMs: null, reason: '440 conflict backoff' };
    }
    if (code !== 401) {
        return { action: 'reconnect', delayMs: 5000, reason: 'connection closed ' + (code || 'unknown') };
    }
    // 401 loggedOut
    const registered = sessionClass === 'registered' || sessionClass === 'registered-incomplete';
    if (registered && consecutive401 < MAX_401_RETRIES) {
        const delays = [3000, 10000, 30000];
        return {
            action: 'reconnect',
            delayMs: delays[Math.min(consecutive401, delays.length - 1)],
            reason: `401 on ${sessionClass} session — retry ${consecutive401 + 1}/${MAX_401_RETRIES} before archiving`
        };
    }
    return { action: 'archive', delayMs: null, reason: registered ? '401 persisted after retries — genuinely logged out' : '401 on unusable session' };
}

// --- persisted 401 counter (survives deployment restarts) ---
function guardStateFile(root = ROOT) { return path.join(root, 'data', 'session-guard.json'); }
function readGuardState(root = ROOT) {
    try {
        const parsed = JSON.parse(fs.readFileSync(guardStateFile(root), 'utf8'));
        if (parsed && typeof parsed === 'object') return parsed;
    } catch {}
    return {};
}
function writeGuardState(state, root = ROOT) {
    try {
        const file = guardStateFile(root);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tmp = file + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
        fs.renameSync(tmp, file);
    } catch {}
    return state;
}
/** Record a 401 against this creds identity; returns consecutive count. */
function record401(creds, root = ROOT) {
    const state = readGuardState(root);
    const sig = credsIdentity(creds) || 'unknown';
    const count = state.credsSig === sig ? Number(state.consecutive401 || 0) + 1 : 1;
    writeGuardState({ ...state, credsSig: sig, consecutive401: count, last401At: new Date().toISOString() }, root);
    return count;
}
/** Persisted consecutive-401 count, only if it belongs to these creds. */
function consecutive401For(creds, root = ROOT) {
    const state = readGuardState(root);
    const sig = credsIdentity(creds);
    return sig && state.credsSig === sig ? Number(state.consecutive401 || 0) : 0;
}
function clear401(root = ROOT) {
    const state = readGuardState(root);
    if (state.consecutive401) writeGuardState({ ...state, consecutive401: 0 }, root);
}
/** Mark these creds dead: never auto-restore them again (loop break). */
function markCredsExhausted(creds, root = ROOT) {
    const id = credsIdentity(creds);
    if (!id) return null;
    const state = readGuardState(root);
    const ledger = { ...(state.restoreLedger || {}) };
    ledger[id] = { ...(ledger[id] || {}), exhaustedAt: new Date().toISOString() };
    writeGuardState({ ...state, restoreLedger: ledger }, root);
    return id;
}
// Owner explicit Full Restore: restored creds get a fresh budget —
// old exhausted/401 ledger must not block the session he just restored.
function clearCredsBlock(creds, root = ROOT) {
    const id = credsIdentity(creds);
    const state = readGuardState(root);
    let changed = false;
    if (id && state.restoreLedger?.[id]) {
        const ledger = { ...state.restoreLedger };
        delete ledger[id];
        state.restoreLedger = ledger;
        changed = true;
    }
    if (state.consecutive401) { state.consecutive401 = 0; changed = true; }
    if (changed) writeGuardState(state, root);
    return changed;
}
function isCredsExhausted(creds, state) {
    const id = credsIdentity(creds);
    return Boolean(id && state?.restoreLedger?.[id]?.exhaustedAt);
}

// --- archived registered session restore ---
function listArchiveCandidates(root = ROOT) {
    const roots = [
        path.join(root, '.mahiru-session-backups'),
        path.join(root, '.mahiru-backup')
    ];
    const out = [];
    for (const dir of roots) {
        let entries = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
        for (const e of entries) {
            if (!e.isDirectory()) continue;
            if (!/^(session-|session-archive-)/.test(e.name)) continue;
            const full = path.join(dir, e.name);
            const creds = readCreds(full);
            if (!isRegisteredCreds(creds)) continue;
            let mtime = 0;
            try { mtime = fs.statSync(path.join(full, 'creds.json')).mtimeMs; } catch {}
            out.push({ dir: full, name: e.name, creds, mtime });
        }
    }
    return out.sort((a, b) => b.mtime - a.mtime);
}

function platformMatchesMode(creds, mode) {
    const platform = String(creds?.platform || '').toLowerCase();
    if (!platform) return true; // unknown — do not block resume
    if (mode === 'android') return platform.includes('android');
    return !platform.includes('android');
}

/**
 * Pure decision: should startup restore an archived registered session?
 * Only when the live session cannot log in (missing/empty/unregistered/
 * corrupt) — a live registered session is never touched.
 */
function planArchiveRestore({ sessionClass, candidates, mode, restoreMarker, guardState }) {
    if (sessionClass === 'registered' || sessionClass === 'registered-incomplete') {
        return { action: 'none', reason: 'live session is registered' };
    }
    const ledger = guardState?.restoreLedger || {};
    const usable = (candidates || []).filter(c => platformMatchesMode(c.creds, mode));
    if (!usable.length) return { action: 'none', reason: 'no archived registered session for mode ' + mode };
    for (const candidate of usable) {
        const id = credsIdentity(candidate.creds);
        const entry = (id && ledger[id]) || {};
        if (entry.exhaustedAt) continue; // these creds already failed for good
        // Legacy marker (pre-ledger state on the live host): an archive
        // already restored MAX times under the old scheme counts too.
        const legacy = restoreMarker && restoreMarker.archive === candidate.name
            ? Number(restoreMarker.attempts || 0) : 0;
        const attempts = Math.max(Number(entry.attempts || 0), legacy);
        if (attempts >= MAX_AUTO_RESTORES_PER_CREDS) continue;
        return { action: 'restore', candidate, credsId: id, attempts: attempts + 1, reason: 'live session ' + sessionClass + ', archived registered session available' };
    }
    return { action: 'none', reason: 'archived registered session(s) exhausted restore budget — fresh pairing required', exhausted: true };
}

function copyDirSync(src, dest) {
    fs.mkdirSync(dest, { recursive: true });
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
        const s = path.join(src, e.name);
        const d = path.join(dest, e.name);
        if (e.isDirectory()) copyDirSync(s, d);
        else if (e.isFile()) fs.copyFileSync(s, d);
    }
}

/**
 * Startup hook: restore newest archived registered session into
 * session/ when the live one is unusable. Returns
 * { restored, archive, reason } — never throws.
 */
function maybeRestoreArchivedSession({ root = ROOT, mode = 'android', log = console.log } = {}) {
    try {
        const sessionDir = path.join(root, 'session');
        const sessionClass = classifySession(sessionDir);
        const state = readGuardState(root);
        const plan = planArchiveRestore({
            sessionClass,
            candidates: listArchiveCandidates(root),
            mode,
            restoreMarker: state.restoreMarker || null,
            guardState: state
        });
        if (plan.action !== 'restore') return { restored: false, reason: plan.reason, exhausted: !!plan.exhausted };

        // Preserve whatever unusable live session exists (never delete).
        if (fs.existsSync(sessionDir) && fs.readdirSync(sessionDir).length) {
            const asideRoot = path.join(root, '.mahiru-backup');
            fs.mkdirSync(asideRoot, { recursive: true });
            const stamp = new Date().toISOString().replace(/[:.]/g, '-');
            fs.renameSync(sessionDir, path.join(asideRoot, `session-unusable-${stamp}`));
        } else if (fs.existsSync(sessionDir)) {
            fs.rmSync(sessionDir, { recursive: true, force: true });
        }
        copyDirSync(plan.candidate.dir, sessionDir);
        // Ledger by creds identity; do NOT reset the 401 budget — that
        // reset was half of the restore loop.
        const ledger = { ...(state.restoreLedger || {}) };
        if (plan.credsId) {
            ledger[plan.credsId] = { ...(ledger[plan.credsId] || {}),
                attempts: plan.attempts, lastArchive: plan.candidate.name, at: new Date().toISOString() };
        }
        writeGuardState({
            ...state,
            restoreLedger: ledger,
            restoreMarker: { archive: plan.candidate.name, attempts: plan.attempts, at: new Date().toISOString() }
        }, root);
        log(`[SESSION GUARD] Restored archived registered session ${plan.candidate.name} into session/ (attempt ${plan.attempts}) — resuming without a new pairing code.`);
        return { restored: true, archive: plan.candidate.name, reason: plan.reason };
    } catch (error) {
        return { restored: false, reason: 'restore failed: ' + (error?.message || error) };
    }
}

/** Startup socket plan (2026-12-13 Altare 401 loop): only a fully
 * registered session auto-connects at boot. Unregistered / registered-
 * incomplete / corrupt / empty session must NOT create a socket or
 * reconnect loop before owner taps Pair + enters number; archive the
 * dead/incomplete session once, then idle (Telegram control only).
 * Owner-authorized pairing (number entered) may create the socket. */
function planStartupSocket(sessionClass, { pairingAuthorized = false } = {}) {
    if (sessionClass === 'registered') return { action: 'connect', archive: false, reason: 'registered session auto-connect' };
    if (pairingAuthorized) return { action: 'connect', archive: false, reason: 'owner entered number, pairing socket' };
    return { action: 'idle', archive: ['registered-incomplete','corrupt','unregistered'].includes(sessionClass),
        reason: sessionClass + ' session — no socket until owner pairs with number' };
}
module.exports = {
    MAX_401_RETRIES, MAX_AUTO_RESTORES_PER_ARCHIVE, MAX_AUTO_RESTORES_PER_CREDS, MAX_RESUME_FAILURES,
    readCreds, isRegisteredCreds, isRegisteredIncomplete, classifySession, credsIdentity,
    planCloseAction, planStartupSocket, record401, consecutive401For, clear401, markCredsExhausted, isCredsExhausted, clearCredsBlock,
    readGuardState, writeGuardState,
    listArchiveCandidates, platformMatchesMode, planArchiveRestore,
    maybeRestoreArchivedSession, guardStateFile
};
