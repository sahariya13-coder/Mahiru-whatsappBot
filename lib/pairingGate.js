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
/**
 * HARD socket gate (2026-12-13 Altare bypass): MAHIRU_PAIRING_HOLD=1
 * must stop EVERY Baileys socket creation, whatever the caller —
 * delayed startup init (BOOT+186s), reconnect timers, session-guard
 * archive->fresh-pairing, Telegram Pair/Restart/Reconnect/Re-pair,
 * sub-bot restore/reconnect, health/self-healer timers. Caller-side
 * checks alone failed: a delayed init created a socket + pairing
 * codes at 15:28/15:31 while hold was ON and account restricted.
 * So the gate lives at the socket factory: gateSocketFactory wraps
 * makeWASocket itself, and guardPairingCodeMethod re-wraps
 * sock.requestPairingCode (incl. after Android install replaces it)
 * so no code can be generated under hold or before number entry.
 */
function holdError(scope) {
    const e = new Error('Pairing hold ON ache (account restriction) — WhatsApp socket/pairing code/reconnect hobe na (' + scopeKey(scope) + '). Restriction uthle MAHIRU_PAIRING_HOLD remove kore restart dao.');
    e.code = 'MAHIRU_PAIRING_HOLD';
    return e;
}
function isHoldError(e) { return e?.code === 'MAHIRU_PAIRING_HOLD' || /Pairing hold ON/.test(String(e?.message || '')); }
function assertSocketAllowed(scope) {
    if (pairingHoldActive()) throw holdError(scope);
    return true;
}
function guardPairingCodeMethod(sock, scope) {
    if (!sock || typeof sock.requestPairingCode !== 'function') return sock;
    const native = sock.requestPairingCode;
    if (native.__mahiruGateScope === scopeKey(scope)) return sock;
    const guarded = async (phoneNumber, customPairingCode) => {
        assertPairingAllowed(scope, phoneNumber); // hold + number-first
        return native.call(sock, phoneNumber, customPairingCode);
    };
    guarded.__mahiruGateScope = scopeKey(scope);
    sock.requestPairingCode = guarded;
    return sock;
}
function gateSocketFactory(factory, scope) {
    if (typeof factory !== 'function') throw new Error('Socket factory nai.');
    return (...args) => {
        assertSocketAllowed(scope); // throws BEFORE any Baileys socket exists
        const sock = factory(...args);
        return guardPairingCodeMethod(sock, scope);
    };
}
module.exports = { pairingHoldActive, authorizePairing, assertPairingAllowed, markCodeSent, canResend, authorizedNumber, clearPairing, _resetForTests, holdError, isHoldError, assertSocketAllowed, guardPairingCodeMethod, gateSocketFactory };
