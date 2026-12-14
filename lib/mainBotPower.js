'use strict';
/**
 * Main Bot ON/OFF power state (Msk 2026-12-14).
 * OFF = WhatsApp socket stopped, session preserved, Telegram control
 * stays alive. Persisted in data/main-bot-power.local.json (gitignored
 * *.local.json, rides Normal/Full backup data/) so restart/deploy/update
 * while OFF stays OFF until owner taps ON in Telegram control.
 * Default ON when no file exists (existing installs unchanged).
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
function powerFile() {
    return process.env.MAHIRU_MAIN_POWER_FILE
        || path.join(ROOT, 'data', 'main-bot-power.local.json');
}
function getState() {
    try {
        const raw = JSON.parse(fs.readFileSync(powerFile(), 'utf8'));
        return { enabled: raw?.enabled !== false, updatedAt: raw?.updatedAt || null };
    } catch {
        return { enabled: true, updatedAt: null };
    }
}
function isEnabled() { return getState().enabled; }
function setEnabled(enabled) {
    const state = { enabled: !!enabled, updatedAt: new Date().toISOString() };
    const file = powerFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, file);
    return state;
}
module.exports = { getState, isEnabled, setEnabled, powerFile };
