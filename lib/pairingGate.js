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
    if (!digits) throw new Error('Pairing number নাই.');
    if (pairingHoldActive()) throw new Error('Pairing hold ON আছে (account restriction) — restriction উঠলে hold remove করে আবার Pair চাপ দাও.');
    authorized.set(scopeKey(scope), { number: digits, codeSent: false, at: Date.now() });
    return true;
}
function assertPairingAllowed(scope, number) {
    if (pairingHoldActive()) throw new Error('Pairing hold ON আছে (account restriction) — code generate হবে না.');
    const a = authorized.get(scopeKey(scope));
    if (!a) throw new Error('আগে Pair button চাপ দিয়ে WhatsApp number-ta দাও — number ছাড়া pairing code হবে না.');
    if (number && String(number).replace(/\D/g, '') !== a.number) {
        throw new Error('Number mismatch — Pair flow-তে যে number diyecho শুধু oitai use হবে.');
    }
    return a;
}
function markCodeSent(scope) {
    const a = authorized.get(scopeKey(scope));
    if (a) a.codeSent = true;
}
function canResend(scope) {
    // Resend = eki number-e notun code (Msk 2026-12-14 18:43 bug):
    // number explicit type korar por first attempt fail holeo (codeSent
    // false) Resend eki number-e cholbe, number abar chaibe na.
    const a = authorized.get(scopeKey(scope));
    return !!(a && a.number && !pairingHoldActive());
}
function reauthorizeResend(scope, storedNumber) {
    // Restart-e gate in-memory khali thake; explicit Resend tap-e oi
    // bot-er stored number-tai reauthorize hoy (auto code kokhono na,
    // shudhu user-er Resend tap-e). Stored number na thakle null.
    const a = authorized.get(scopeKey(scope));
    if (a?.number) return a.number;
    const digits = String(storedNumber || '').replace(/\D/g, '');
    if (!digits) return null;
    authorizePairing(scope, digits); // hold thakle throw
    markCodeSent(scope);
    return digits;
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
    const e = new Error('Pairing hold ON আছে (account restriction) — WhatsApp socket/pairing code/reconnect হবে না (' + scopeKey(scope) + '). Restriction উঠলে MAHIRU_PAIRING_HOLD remove করে restart দাও.');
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
    if (typeof factory !== 'function') throw new Error('Socket factory নাই.');
    return (...args) => {
        assertSocketAllowed(scope); // throws BEFORE any Baileys socket exists
        const sock = factory(...args);
        // Link preview off (Msk 2026-12-15): main + sub-bot sob socket
        // ei factory diyei hoy, tai ekhane wrap korlei sob outgoing
        // text/caption-e preview chobi/card ashbe na, link thakbe.
        require('./noLinkPreview').guardNoLinkPreview(sock);
        // Automatic watermark (Msk 2026-12-19): sob pathano chobite
        // MSK / Mahiru Shiina watermark, main + sub ek jaygay.
        require('./imageWatermark').guardImageWatermark(sock);
        return guardPairingCodeMethod(sock, scope);
    };
}
module.exports = { pairingHoldActive, authorizePairing, assertPairingAllowed, markCodeSent, canResend, reauthorizeResend, authorizedNumber, clearPairing, _resetForTests, holdError, isHoldError, assertSocketAllowed, guardPairingCodeMethod, gateSocketFactory };
