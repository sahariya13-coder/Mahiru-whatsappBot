'use strict';
/**
 * Sub-Bot Telegram bind / full transfer (Msk 2026-12-17).
 * Two options per slot, record in the slot's OWN data file
 * (data/sub-<slot>/bind.json — main/sub/prottek sub alada):
 *  - bind:     owner binds slot to a Telegram user (sub-owner);
 *              owner can change/unbind anytime, full control thake.
 *  - transfer: full ownership transfer — new user-i permanent
 *              sub-owner; binder ar bind change/unbind korte parbe
 *              na. Main owner-er global host power (remove/power/
 *              system) safety-r jonno thake, slot control na.
 * Auth authority ekhono telegram state subAdmins (slot->tgId);
 * ei file mode/record rakhe, duita eksathe sync hoy.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const bindFile = (slot) => path.join(ROOT, 'data', 'sub-' + Number(slot), 'bind.json');
function readBind(slot) {
    try {
        const d = JSON.parse(fs.readFileSync(bindFile(slot), 'utf8'));
        if (d && /^\d{5,15}$/.test(String(d.telegramId || ''))
            && ['bind', 'transfer'].includes(d.mode)) return d;
    } catch {}
    return null;
}
function writeBind(slot, rec) {
    const file = bindFile(slot);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(rec, null, 2));
    fs.renameSync(tmp, file);
    return rec;
}
// Bind record-e bound user-er Telegram naam/@username-o save thake
// (Msk 2026-12-17: sob jaygay Sub-Bot N-er bodle oi naam dekhabe).
// Naam local state thekei ase, menu render-e network call na.
const cleanName = (v) => String(v || '').replace(/[<>&\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
const cleanUsername = (v) => { const u = String(v || '').replace(/^@/, '').trim(); return /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(u) ? u : ''; };
function setBind(slot, telegramId, mode, by, who = {}) {
    const name = cleanName(who.name);
    const username = cleanUsername(who.username);
    return writeBind(slot, {
        mode: mode === 'transfer' ? 'transfer' : 'bind',
        telegramId: String(telegramId),
        ...(name ? { name } : {}),
        ...(username ? { username } : {}),
        boundBy: String(by || ''),
        at: Date.now(),
    });
}
// Pore naam jana gele (user /start dile) purano bind record-eo naam
// boshe jabe — sudhu bodlalei write, proti message-e na.
function updateBindName(slot, telegramId, who = {}) {
    const rec = readBind(slot);
    if (!rec || String(rec.telegramId) !== String(telegramId)) return false;
    const name = cleanName(who.name) || rec.name || '';
    const username = cleanUsername(who.username) || rec.username || '';
    if (name === (rec.name || '') && username === (rec.username || '')) return false;
    writeBind(slot, { ...rec, ...(name ? { name } : {}), ...(username ? { username } : {}) });
    return true;
}
const maskId = (id) => { const s = String(id || ''); return s.length > 4 ? s.slice(0, 2) + '•••' + s.slice(-2) : (s ? '•••' : ''); };
// Display naam: record/state-er naam, na thakle @username, tao na
// thakle masked ID. Bind-i na thakle null (caller Sub-Bot N dekhabe).
function displayNameFor(rec, tgUser) {
    const id = String(rec?.telegramId || '');
    if (!/^\d{5,15}$/.test(id)) return null;
    const name = cleanName(rec?.name) || cleanName(tgUser?.name);
    if (name) return name;
    const username = cleanUsername(rec?.username) || cleanUsername(tgUser?.username);
    if (username) return '@' + username;
    return maskId(id);
}
function clearBind(slot) {
    try { fs.unlinkSync(bindFile(slot)); } catch {}
}
// Transfer hoye gele binder bind change/unbind/abar transfer
// korte parbe na (full transfer manei malikana chole gese).
const isTransferred = (slot) => readBind(slot)?.mode === 'transfer';
const canChangeBind = (slot) => !isTransferred(slot);
module.exports = { bindFile, readBind, setBind, clearBind, isTransferred, canChangeBind, updateBindName, displayNameFor, maskId, cleanName, cleanUsername };
