'use strict';
/* Session guard checks (2026-12-13 post-pairing archive bug). */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const guard = require('../lib/sessionGuard');

function tmpRoot() { return fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-guard-')); }
function writeCreds(dir, creds) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'creds.json'), JSON.stringify(creds));
}
const registeredIncomplete = {
    registered: true, me: { id: '8801000000000:1@s.whatsapp.net' },
    platform: 'android', nextPreKeyId: 1, firstUnuploadedPreKeyId: 1,
    noiseKey: { public: Buffer.alloc(32, 3) }, signedIdentityKey: { public: Buffer.alloc(32, 4) }, registrationId: 42
};
const registeredFull = { ...registeredIncomplete, nextPreKeyId: 31, firstUnuploadedPreKeyId: 31 };

// 1. Classification: registered + no prekeys = registered-incomplete, kept.
{
    const root = tmpRoot();
    const session = path.join(root, 'session');
    writeCreds(session, registeredIncomplete);
    fs.writeFileSync(path.join(session, 'message-secret-1.json'), '{}');
    assert.strictEqual(guard.classifySession(session), 'registered-incomplete');
    writeCreds(session, registeredFull);
    fs.writeFileSync(path.join(session, 'pre-key-1.json'), '{}');
    assert.strictEqual(guard.classifySession(session), 'registered');
    writeCreds(session, { registered: false, noiseKey: {} });
    assert.strictEqual(guard.classifySession(session), 'unregistered');
    assert.strictEqual(guard.classifySession(path.join(root, 'nope')), 'missing');
}

// 2. Close plans: 515 fast reconnect; 401 on registered retries, archives only after budget.
{
    assert.deepStrictEqual(
        guard.planCloseAction({ statusCode: 515, sessionClass: 'registered-incomplete' }).action, 'reconnect');
    assert.strictEqual(
        guard.planCloseAction({ statusCode: 515, sessionClass: 'registered-incomplete' }).delayMs, 1000);
    for (let n = 0; n < guard.MAX_401_RETRIES; n++) {
        assert.strictEqual(
            guard.planCloseAction({ statusCode: 401, sessionClass: 'registered-incomplete', consecutive401: n }).action,
            'reconnect', `401 #${n + 1} on registered-incomplete must retry, not archive`);
    }
    assert.strictEqual(
        guard.planCloseAction({ statusCode: 401, sessionClass: 'registered-incomplete', consecutive401: guard.MAX_401_RETRIES }).action,
        'archive');
    assert.strictEqual(
        guard.planCloseAction({ statusCode: 401, sessionClass: 'unregistered', consecutive401: 0 }).action, 'archive');
    assert.strictEqual(
        guard.planCloseAction({ statusCode: 428, sessionClass: 'registered' }).action, 'reconnect');
    assert.strictEqual(guard.planCloseAction({ statusCode: 403, sessionClass: 'registered' }).action, 'forbidden', '403 loop bondho, archive noy');
}

// 3. Persisted 401 counter survives restarts, resets on clear.
{
    const root = tmpRoot();
    assert.strictEqual(guard.record401(registeredIncomplete, root), 1);
    assert.strictEqual(guard.record401(registeredIncomplete, root), 2);
    guard.clear401(root);
    assert.strictEqual(guard.record401(registeredIncomplete, root), 1);
}

// 4. Archive restore: empty live session + archived registered android
//    session -> restored; live registered session never touched;
//    mode mismatch and restore-loop marker block it.
{
    const root = tmpRoot();
    const archive = path.join(root, '.mahiru-session-backups', 'session-2026-12-13T06-45-00-000Z');
    writeCreds(archive, registeredIncomplete);
    fs.mkdirSync(path.join(root, 'session'), { recursive: true });

    const res = guard.maybeRestoreArchivedSession({ root, mode: 'android', log: () => {} });
    assert.strictEqual(res.restored, true, res.reason);
    assert.strictEqual(guard.classifySession(path.join(root, 'session')), 'registered-incomplete');
    assert.ok(fs.existsSync(path.join(archive, 'creds.json')), 'archive kept intact');

    // Live registered now: second call must not touch it.
    const again = guard.maybeRestoreArchivedSession({ root, mode: 'android', log: () => {} });
    assert.strictEqual(again.restored, false);

    // Mode mismatch: android archive must not restore into web mode.
    const root2 = tmpRoot();
    writeCreds(path.join(root2, '.mahiru-session-backups', 'session-x'), registeredIncomplete);
    fs.mkdirSync(path.join(root2, 'session'), { recursive: true });
    assert.strictEqual(guard.maybeRestoreArchivedSession({ root: root2, mode: 'web', log: () => {} }).restored, false);

    // Loop guard by CREDS HASH (2026-12-13 13:00 live loop): every
    // failed resume re-archives the SAME creds under a NEW timestamped
    // name; archive-name marker reset each time and restore looped.
    const root3 = tmpRoot();
    for (let i = 0; i < 2; i++) {
        writeCreds(path.join(root3, '.mahiru-session-backups', `session-2026-12-13T07-0${i}-00-000Z`), registeredFull);
        fs.rmSync(path.join(root3, 'session'), { recursive: true, force: true });
        fs.mkdirSync(path.join(root3, 'session'), { recursive: true });
        assert.strictEqual(guard.maybeRestoreArchivedSession({ root: root3, mode: 'android', log: () => {} }).restored, true,
            `restore ${i + 1} under new archive name`);
    }
    // Third copy, yet another new name, same creds: refused.
    writeCreds(path.join(root3, '.mahiru-session-backups', 'session-2026-12-13T07-03-00-000Z'), registeredFull);
    fs.rmSync(path.join(root3, 'session'), { recursive: true, force: true });
    fs.mkdirSync(path.join(root3, 'session'), { recursive: true });
    const refused = guard.maybeRestoreArchivedSession({ root: root3, mode: 'android', log: () => {} });
    assert.strictEqual(refused.restored, false, 'same creds, new archive name: no third restore');
    assert.strictEqual(refused.exhausted, true, 'fresh pairing fallback signalled');
    // Exhausted marking blocks even a first restore; different creds
    // (fresh pairing, new keys) are unaffected.
    const root4 = tmpRoot();
    writeCreds(path.join(root4, '.mahiru-session-backups', 'session-dead'), registeredIncomplete);
    guard.markCredsExhausted(registeredIncomplete, root4);
    fs.mkdirSync(path.join(root4, 'session'), { recursive: true });
    assert.strictEqual(guard.maybeRestoreArchivedSession({ root: root4, mode: 'android', log: () => {} }).restored, false,
        'exhausted creds never restored');
    assert.notStrictEqual(guard.credsIdentity(registeredIncomplete),
        guard.credsIdentity({ ...registeredIncomplete, noiseKey: { public: Buffer.alloc(32, 9) } }),
        'fresh pairing keys = new identity');
    // Restore must NOT reset the 401 budget (other half of the loop).
    const root5 = tmpRoot();
    writeCreds(path.join(root5, '.mahiru-session-backups', 'session-z'), registeredFull);
    guard.record401(registeredFull, root5); guard.record401(registeredFull, root5);
    fs.mkdirSync(path.join(root5, 'session'), { recursive: true });
    assert.strictEqual(guard.maybeRestoreArchivedSession({ root: root5, mode: 'android', log: () => {} }).restored, true);
    assert.strictEqual(guard.readGuardState(root5).consecutive401, 2, '401 budget preserved across restore');
}

// 5. index.js wiring: reconnect scheduled before owner notice, no unref.
{
    const indexSrc = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
    assert.ok(!indexSrc.includes('reconnectTimer.unref'), 'reconnect timer must stay ref’d');
    const closeAt = indexSrc.indexOf("if (connection === 'close')");
    const scheduleAt = indexSrc.indexOf('scheduleReconnect(plan.reason', closeAt);
    const notifyAt = indexSrc.indexOf('notifyOwner(XeonBotInc', closeAt);
    assert.ok(scheduleAt > closeAt && notifyAt > scheduleAt, 'reconnect must be scheduled before owner notice');
    assert.ok(indexSrc.includes('maybeRestoreArchivedSession'), 'startup archive restore wired');
    assert.ok(indexSrc.includes('markCredsExhausted'), 'archive marks creds exhausted');
    assert.ok(indexSrc.includes('MAX_RESUME_FAILURES'), 'resume failure cap wired');
    assert.ok(indexSrc.includes('__mahiruEnsurePairingSocket'), 'pairing socket ensure hook wired');
    assert.ok(indexSrc.includes('installAndroidPairingCode'), 'android pairing hello wired');
    assert.ok(indexSrc.includes('Math.pow(2,'), 'exponential reconnect backoff');
}

// 6. Pairing socket wait: null -> ready socket appears; ensure hook used.
(async () => {
    const tc = require('../lib/telegramControl');
    let sock = null;
    setTimeout(() => { sock = { requestPairingCode: async () => 'ABCD1234', ws: { readyState: 1 } }; }, 120);
    const got = await tc.waitForPairingSocket({ getSock: () => sock, timeoutMs: 3000, pollMs: 30 });
    assert.ok(got && got.requestPairingCode, 'waited for socket instead of dead-end');
    const none = await tc.waitForPairingSocket({ getSock: () => null, ensurePairingSocket: async () => null, timeoutMs: 200, pollMs: 30 });
    assert.strictEqual(none, null, 'bounded wait, then null');
    console.log('check-session-guard: OK');
})().catch(e => { console.error(e); process.exit(1); });
