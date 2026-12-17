// Transient WhatsApp/Baileys errors that self-recover: never alarm Owner.
// 'Cannot derive from empty media key': media message-e key khali thakle
// download hobe na, bot-er khoti nai — log-ei thakbe, report noy (Msk 2026-12-17).
const TRANSIENT_RX = /rate[- ]?overlimit|rate[- ]?limit|too many requests|\b429\b|connection closed|connection terminated|stream errored|timed out|restart required|media upload failed|cannot derive from empty media key|\b428\b|\b408\b|\b515\b/i;
function isTransientError(text) {
    const s = String(text || '');
    if (/logged.?out|\b401\b/i.test(s)) return false;
    return TRANSIENT_RX.test(s);
}
// Dedupe by normalized message only (location varies for same error).
function errorFingerprint(name, message) {
    return (String(name || 'Error') + '|' + String(message || '').toLowerCase().replace(/\s+/g, ' ').trim()).slice(0, 500);
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// Retry only transient rate errors with backoff; rethrow others immediately.
async function withRateBackoff(fn, { retries = 2, delays = [5000, 15000], sleepFn = sleep } = {}) {
    let last;
    for (let attempt = 0; attempt <= retries; attempt++) {
        try { return await fn(attempt); }
        catch (e) {
            last = e;
            if (!isTransientError(e?.message || e) || attempt === retries) throw e;
            await sleepFn(delays[Math.min(attempt, delays.length - 1)]);
        }
    }
    throw last;
}
module.exports = { TRANSIENT_RX, isTransientError, errorFingerprint, withRateBackoff };
