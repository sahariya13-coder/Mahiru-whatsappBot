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
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MAX_401_RETRIES = 3;
const MAX_AUTO_RESTORES_PER_ARCHIVE = 2;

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
    const sig = String(creds?.me?.id || 'unknown');
    const count = state.credsSig === sig ? Number(state.consecutive401 || 0) + 1 : 1;
    writeGuardState({ ...state, credsSig: sig, consecutive401: count, last401At: new Date().toISOString() }, root);
    return count;
}
function clear401(root = ROOT) {
    const state = readGuardState(root);
    if (state.consecutive401) writeGuardState({ ...state, consecutive401: 0 }, root);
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
function planArchiveRestore({ sessionClass, candidates, mode, restoreMarker }) {
    if (sessionClass === 'registered' || sessionClass === 'registered-incomplete') {
        return { action: 'none', reason: 'live session is registered' };
    }
    const usable = (candidates || []).filter(c => platformMatchesMode(c.creds, mode));
    if (!usable.length) return { action: 'none', reason: 'no archived registered session for mode ' + mode };
    const newest = usable[0];
    const attempts = restoreMarker && restoreMarker.archive === newest.name
        ? Number(restoreMarker.attempts || 0) : 0;
    if (attempts >= MAX_AUTO_RESTORES_PER_ARCHIVE) {
        return { action: 'none', reason: `archive ${newest.name} already auto-restored ${attempts}x and still failed — not looping` };
    }
    return { action: 'restore', candidate: newest, attempts: attempts + 1, reason: 'live session ' + sessionClass + ', archived registered session available' };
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
function maybeRestoreArchivedSession({ root = ROOT, mode = 'web', log = console.log } = {}) {
    try {
        const sessionDir = path.join(root, 'session');
        const sessionClass = classifySession(sessionDir);
        const state = readGuardState(root);
        const plan = planArchiveRestore({
            sessionClass,
            candidates: listArchiveCandidates(root),
            mode,
            restoreMarker: state.restoreMarker || null
        });
        if (plan.action !== 'restore') return { restored: false, reason: plan.reason };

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
        // Fresh resume gets a fresh 401 budget.
        writeGuardState({
            ...state,
            consecutive401: 0,
            restoreMarker: { archive: plan.candidate.name, attempts: plan.attempts, at: new Date().toISOString() }
        }, root);
        log(`[SESSION GUARD] Restored archived registered session ${plan.candidate.name} into session/ (attempt ${plan.attempts}) — resuming without a new pairing code.`);
        return { restored: true, archive: plan.candidate.name, reason: plan.reason };
    } catch (error) {
        return { restored: false, reason: 'restore failed: ' + (error?.message || error) };
    }
}

module.exports = {
    MAX_401_RETRIES, MAX_AUTO_RESTORES_PER_ARCHIVE,
    readCreds, isRegisteredCreds, isRegisteredIncomplete, classifySession,
    planCloseAction, record401, clear401,
    listArchiveCandidates, platformMatchesMode, planArchiveRestore,
    maybeRestoreArchivedSession, guardStateFile
};
