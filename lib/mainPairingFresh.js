'use strict';
/**
 * Main-bot fresh pairing session decision (2026-12-13 audit).
 * Sub-bot pairing works because addSubBot always starts from a FRESH
 * empty auth dir + fresh socket + waitConnecting()+2.5s settle.
 * Main pairing reused a long-lived socket over a contaminated session/
 * (stale creds.me/pairingCode from dead attempts, exhausted archives,
 * signal keys of a logged-out device) -> companion_hello 1006 /
 * "Couldn't link device". When the live main session is not registered
 * and carries stale pairing markers, archive it (rename, never delete)
 * and pair from a fresh dir/socket exactly like a sub-bot.
 * A registered session is NEVER touched here.
 */
function needsFreshMainPairingSession({ sessionClass, creds, loggedOut401 = false } = {}) {
    if (sessionClass === 'registered' || sessionClass === 'registered-incomplete') {
        // 2026-12-21 live: WhatsApp logged the main bot out (401) but the
        // creds stayed registered=true, so pairing reused the dead session,
        // the socket closed 401 again and no code was ever issued (screen:
        // code expired without a code). A registered session with a proven
        // 401 logout (persisted consecutive-401 count for these creds) must
        // be archived (rename, never delete) so pairing starts fresh, like
        // a sub-bot. 403 forbidden alone never sets loggedOut401: that
        // session is preserved for reconnect after the restriction lifts.
        if (loggedOut401) return { fresh: true, reason: 'registered session logged out (401) — archive, fresh pairing' };
        return { fresh: false, reason: 'registered session untouched' };
    }
    if (sessionClass === 'missing' || sessionClass === 'empty') {
        return { fresh: false, reason: 'already fresh (empty session dir)' };
    }
    const stale = Boolean(creds && (creds.me?.id || creds.pairingCode));
    if (stale) return { fresh: true, reason: 'stale creds.me/pairingCode from dead pairing attempt' };
    if (sessionClass === 'corrupt') return { fresh: true, reason: 'corrupt session dir' };
    return { fresh: false, reason: 'unregistered without stale markers' };
}
module.exports = { needsFreshMainPairingSession };
