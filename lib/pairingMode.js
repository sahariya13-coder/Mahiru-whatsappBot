'use strict';
/**
 * Pairing device mode (Msk 2026-12-13: "Android a pair korar system add koro").
 *
 * Why: WhatsApp withholds view-once media from web-class linked devices.
 * Pairing as an Android companion (Browsers.android('13') -> Baileys
 * PlatformType.ANDROID_PHONE) receives the real view-once media.
 *
 * Safety contract:
 * - Default is 'web' (Browsers.macOS('Chrome')) — exactly the old behaviour.
 *   Nothing changes for the existing session until the owner explicitly
 *   confirms a re-pair in Telegram (or sets the mode and re-pairs).
 * - The mode is persisted in data/pairing-mode.json:
 *     { "mode": "web"|"android", "subModes": { "1": "android", ... } }
 *   Main bot uses `mode`; each sub-bot slot may override via `subModes`.
 * - Changing mode alone does NOT touch any session. A mode only takes
 *   effect on the NEXT pairing; an already-linked session keeps working
 *   (WhatsApp remembers the device type from pairing time).
 * - Re-pair flow (Telegram confirm): safety backup to Telegram first
 *   (abort on failure), then the current session folder is ARCHIVED
 *   (renamed into .mahiru-backup/, never deleted), mode is saved, and the
 *   bot restarts into the normal pairing-code flow (code sent to Telegram).
 *
 * Rollback if Android pairing is rejected (e.g. some WhatsApp Business
 * accounts refuse Android companion pairing):
 *   1. Stop the bot.
 *   2. Delete/rename the fresh (unpaired) session/ folder.
 *   3. Move the archived folder back:
 *        mv .mahiru-backup/session-archive-<timestamp> session
 *      (sub-bot: session-sub<N>-archive-<timestamp> -> session-sub<N>)
 *   4. Set mode back to 'web' in data/pairing-mode.json (or Telegram
 *      Pairing Mode screen after it boots — but boot needs the session,
 *      so edit the JSON first if the archive was a web session).
 *   5. Start the bot; the old session reconnects, no re-pair needed.
 *   Note: if the owner already removed the old device from WhatsApp
 *   Linked Devices on the phone, the archived session is dead and a
 *   fresh pairing is the only way back.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MODES = ['web', 'android'];
const DEFAULT_MODE = 'web';

function modeFile(root = ROOT) {
    return path.join(root, 'data', 'pairing-mode.json');
}

function normalizeMode(value) {
    const m = String(value || '').trim().toLowerCase();
    return MODES.includes(m) ? m : null;
}

function readPairingConfig(root = ROOT) {
    try {
        const parsed = JSON.parse(fs.readFileSync(modeFile(root), 'utf8'));
        if (parsed && typeof parsed === 'object') {
            return {
                mode: normalizeMode(parsed.mode) || DEFAULT_MODE,
                subModes: (parsed.subModes && typeof parsed.subModes === 'object') ? parsed.subModes : {},
                updatedAt: parsed.updatedAt || null
            };
        }
    } catch {}
    return { mode: DEFAULT_MODE, subModes: {}, updatedAt: null };
}

function writePairingConfig(config, root = ROOT) {
    const file = modeFile(root);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify({ ...config, updatedAt: new Date().toISOString() }, null, 2));
    fs.renameSync(tmp, file);
    return readPairingConfig(root);
}

/** slot omitted/null -> main bot mode; slot number -> that sub-bot's mode. */
function getPairingMode(slot, root = ROOT) {
    const config = readPairingConfig(root);
    if (slot === undefined || slot === null) return config.mode;
    return normalizeMode(config.subModes[String(slot)]) || DEFAULT_MODE;
}

/** Persist a mode. Does NOT touch any session (takes effect next pairing). */
function setPairingMode(mode, slot, root = ROOT) {
    const normalized = normalizeMode(mode);
    if (!normalized) throw new Error('Pairing mode shudhu "web" ba "android" hote pare.');
    const config = readPairingConfig(root);
    if (slot === undefined || slot === null) config.mode = normalized;
    else config.subModes[String(slot)] = normalized;
    writePairingConfig(config, root);
    return normalized;
}

/** Baileys browser descriptor for a mode. */
function browserForMode(Browsers, mode) {
    return normalizeMode(mode) === 'android'
        ? Browsers.android('13')
        : Browsers.macOS('Chrome');
}

function modeLabel(mode) {
    return normalizeMode(mode) === 'android' ? '🤖 Android' : '🌐 Web';
}

/**
 * Pure confirm-flow planner (unit-tested): given current + requested mode
 * and whether the owner tapped Re-pair, decide what the UI must do.
 * - Same mode, no re-pair  -> nothing to do (already on that mode).
 * - Different mode         -> confirm screen, then backup+archive+restart.
 * - Re-pair (any mode)     -> confirm screen, then backup+archive+restart
 *                             keeping the requested/current mode.
 */
function planPairingChange(currentMode, requestedMode, repair) {
    const current = normalizeMode(currentMode) || DEFAULT_MODE;
    const target = normalizeMode(requestedMode) || current;
    if (!repair && target === current) {
        return { action: 'already', current, target, needsConfirm: false, destructive: false };
    }
    return {
        action: repair && target === current ? 'repair' : 'switch-and-repair',
        current, target, needsConfirm: true, destructive: true
    };
}

/**
 * Archive (rename, never delete) a session folder into .mahiru-backup/
 * so a failed/rejected re-pair can roll back. Returns archive path, or
 * null when there was no session folder. Only the given folder is moved;
 * data/, .env and settings.js are never touched here.
 */
function archiveSessionDir(sessionDir, root = ROOT, label = 'session') {
    if (!fs.existsSync(sessionDir)) return null;
    const archiveRoot = path.join(root, '.mahiru-backup');
    fs.mkdirSync(archiveRoot, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    let dest = path.join(archiveRoot, `${label}-archive-${stamp}`);
    let n = 1;
    while (fs.existsSync(dest)) dest = path.join(archiveRoot, `${label}-archive-${stamp}-${n++}`);
    fs.renameSync(sessionDir, dest);
    return dest;
}

module.exports = {
    MODES, DEFAULT_MODE, normalizeMode, readPairingConfig, writePairingConfig,
    getPairingMode, setPairingMode, browserForMode, modeLabel,
    planPairingChange, archiveSessionDir, modeFile
};
