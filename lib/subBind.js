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
function setBind(slot, telegramId, mode, by) {
    return writeBind(slot, {
        mode: mode === 'transfer' ? 'transfer' : 'bind',
        telegramId: String(telegramId),
        boundBy: String(by || ''),
        at: Date.now(),
    });
}
function clearBind(slot) {
    try { fs.unlinkSync(bindFile(slot)); } catch {}
}
// Transfer hoye gele binder bind change/unbind/abar transfer
// korte parbe na (full transfer manei malikana chole gese).
const isTransferred = (slot) => readBind(slot)?.mode === 'transfer';
const canChangeBind = (slot) => !isTransferred(slot);
module.exports = { bindFile, readBind, setBind, clearBind, isTransferred, canChangeBind };
