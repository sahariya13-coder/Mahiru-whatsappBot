/**
 * Pairing gate (Msk 2026-12-13): a pairing code may be generated ONLY
 * after the owner explicitly starts Pair/Re-pair AND types/confirms the
 * WhatsApp number in that flow. Startup, logout, disconnect, session
 * archive/clear and pairing-mode switches must NEVER auto-generate a
 * code (the old boot path used the saved ownerNumber automatically, so
 * a code arrived in Telegram before any number was entered).
 * Authorization is in-memory only: a restart clears it, so a stored /
 * previous number is never reused without a fresh explicit flow.
 * MAHIRU_PAIRING_HOLD=1 (account restriction) blocks everything.
 */
const authorized = new Map(); // scope -> {number, codeSent, at}
const scopeKey = (scope) => String(scope || 'main');
function pairingHoldActive(env = process.env) {
    return String(env.MAHIRU_PAIRING_HOLD || '') === '1';
}
function authorizePairing(scope, number) {
    const digits = String(number || '').replace(/\D/g, '');
    if (!digits) throw new Error('Pairing number nai.');
    if (pairingHoldActive()) throw new Error('Pairing hold ON ache (account restriction) — restriction uthle hold remove kore abar Pair chap dao.');
    authorized.set(scopeKey(scope), { number: digits, codeSent: false, at: Date.now() });
    return true;
}
function assertPairingAllowed(scope, number) {
    if (pairingHoldActive()) throw new Error('Pairing hold ON ache (account restriction) — code generate hobe na.');
    const a = authorized.get(scopeKey(scope));
    if (!a) throw new Error('Age Pair button chap diye WhatsApp number-ta dao — number chara pairing code hobe na.');
    if (number && String(number).replace(/\D/g, '') !== a.number) {
        throw new Error('Number mismatch — Pair flow-te je number diyecho shudhu oitai use hobe.');
    }
    return a;
}
function markCodeSent(scope) {
    const a = authorized.get(scopeKey(scope));
    if (a) a.codeSent = true;
}
function canResend(scope) {
    const a = authorized.get(scopeKey(scope));
    return !!(a && a.codeSent && !pairingHoldActive());
}
function authorizedNumber(scope) {
    return authorized.get(scopeKey(scope))?.number || null;
}
function clearPairing(scope) { authorized.delete(scopeKey(scope)); }
function _resetForTests() { authorized.clear(); }
module.exports = { pairingHoldActive, authorizePairing, assertPairingAllowed, markCodeSent, canResend, authorizedNumber, clearPairing, _resetForTests };
