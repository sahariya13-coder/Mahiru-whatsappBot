'use strict';
/**
 * Main Bot power mode (Msk 2026-12-14, two OFF modes):
 *  - 'on'     normal.
 *  - 'silent' connected but responds to NOTHING on WhatsApp.
 *  - 'off'    Full OFF: socket stopped, session preserved.
 * Telegram control stays alive in every mode. Persisted in
 * data/main-bot-power.local.json (gitignored *.local.json, rides
 * Normal/Full backup data/) so restart/deploy/update keeps the mode
 * until owner changes it in Telegram control. Legacy {enabled:false}
 * files read as 'off'; default 'on' when no file exists.
 */
const fs = require('fs');
const path = require('path');
const { normalizeMode } = require('./botMode');
const ROOT = path.resolve(__dirname, '..');
function powerFile() {
    return process.env.MAHIRU_MAIN_POWER_FILE
        || path.join(ROOT, 'data', 'main-bot-power.local.json');
}
function getState() {
    try {
        const raw = JSON.parse(fs.readFileSync(powerFile(), 'utf8'));
        const mode = raw?.mode ? normalizeMode(raw.mode)
            : (raw?.enabled === false ? 'off' : 'on');
        return { mode, enabled: mode !== 'off', silent: mode === 'silent', updatedAt: raw?.updatedAt || null };
    } catch {
        return { mode: 'on', enabled: true, silent: false, updatedAt: null };
    }
}
function getMode() { return getState().mode; }
function isEnabled() { return getState().mode !== 'off'; }
function isSilent() { return getState().mode === 'silent'; }
function setMode(mode) {
    const m = normalizeMode(mode);
    const state = { mode: m, enabled: m !== 'off', updatedAt: new Date().toISOString() };
    const file = powerFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, file);
    return { ...state, silent: m === 'silent' };
}
function setEnabled(enabled) { return setMode(enabled ? 'on' : 'off'); }
module.exports = { getState, getMode, isEnabled, isSilent, setMode, setEnabled, powerFile };
