'use strict';
// Pairing Mode (Msk 2026-12-13): Android companion pairing for view-once.
//  - default stays 'web' (existing session behaviour unchanged)
//  - mode persisted per main bot + per sub-bot slot
//  - confirm flow: backup FIRST (abort on failure), session archived
//    (never deleted), then restart; same-mode tap does nothing
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const pm = require('../lib/pairingMode');
const tc = require('../lib/telegramControl');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-pairmode-'));
const sessionDir = path.join(tmp, 'session');
fs.mkdirSync(sessionDir, { recursive: true });
fs.writeFileSync(path.join(sessionDir, 'creds.json'), '{"registered":true}');
fs.mkdirSync(path.join(tmp, 'data'), { recursive: true });
fs.writeFileSync(path.join(tmp, 'data', 'keep.json'), '{"keep":true}');

// 1. Defaults + persistence (main + sub slot independent).
assert.strictEqual(pm.getPairingMode(null, tmp), 'web', 'default main mode is web');
assert.strictEqual(pm.getPairingMode(1, tmp), 'web', 'default sub mode is web');
pm.setPairingMode('android', null, tmp);
assert.strictEqual(pm.getPairingMode(null, tmp), 'android');
assert.strictEqual(pm.getPairingMode(1, tmp), 'web', 'sub slot unaffected by main mode');
pm.setPairingMode('android', 2, tmp);
assert.strictEqual(pm.getPairingMode(2, tmp), 'android');
assert.strictEqual(pm.getPairingMode(1, tmp), 'web');
pm.setPairingMode('web', null, tmp);
assert.throws(() => pm.setPairingMode('ios', null, tmp), /web.*android/);
assert.strictEqual(pm.normalizeMode('ANDROID'), 'android');
assert.strictEqual(pm.normalizeMode('junk'), null);

// 2. Browser descriptor selection.
const Browsers = { macOS: (b) => ['macOS', b], android: (v) => ['Android', v] };
assert.deepStrictEqual(pm.browserForMode(Browsers, 'web'), ['macOS', 'Chrome']);
assert.deepStrictEqual(pm.browserForMode(Browsers, 'android'), ['Android', '13']);
assert.deepStrictEqual(pm.browserForMode(Browsers, undefined), ['macOS', 'Chrome'], 'unknown -> web default');

// 3. Confirm-flow planner.
assert.strictEqual(pm.planPairingChange('web', 'web', false).action, 'already');
assert.strictEqual(pm.planPairingChange('web', 'android', false).action, 'switch-and-repair');
assert.strictEqual(pm.planPairingChange('android', 'android', true).action, 'repair');
assert.strictEqual(pm.planPairingChange('android', 'web', false).needsConfirm, true);
assert.strictEqual(pm.planPairingChange('web', 'web', false).destructive, false);

// 4. Session archive: renamed, content preserved, data untouched.
const archived = pm.archiveSessionDir(sessionDir, tmp, 'session');
assert.ok(archived && fs.existsSync(path.join(archived, 'creds.json')), 'archive keeps creds');
assert.ok(!fs.existsSync(sessionDir), 'session folder moved out of the way');
assert.strictEqual(fs.readFileSync(path.join(tmp, 'data', 'keep.json'), 'utf8'), '{"keep":true}');
assert.strictEqual(pm.archiveSessionDir(sessionDir, tmp, 'session'), null, 'missing session -> null, no crash');

// 5. Telegram confirm flow with injected temp-root pairingMode.
const sent = [];
const fetchImpl = async (url, opts) => {
    let body = {};
    try { body = JSON.parse(opts.body || '{}'); } catch { body = { form: true }; }
    sent.push({ method: String(url).split('/').pop(), body });
    return { ok: true, json: async () => ({ ok: true, result: { message_id: 99, entities: [{ type: 'custom_emoji' }] } }) };
};
const sock = { user: { name: 'Mahiru Shiina' }, sendMessage: async () => ({ key: { id: 'out1' } }) };
const pmTmp = {
    ...pm,
    getPairingMode: (slot) => pm.getPairingMode(slot, tmp),
    setPairingMode: (mode, slot) => pm.setPairingMode(mode, slot, tmp),
    archiveSessionDir: (dir, _root, label) => pm.archiveSessionDir(path.join(tmp, 'session'), tmp, label)
};
let backupCalls = 0; let backupFails = false; let exits = 0;
const deps = {
    config: { token: 'test-token', chatId: '111', adminIds: ['111'] },
    fetchImpl, getSock: () => sock, pairingMode: pmTmp,
    createBackup: async () => { backupCalls++; if (backupFails) throw new Error('backup boom'); return { buffer: Buffer.from('x'), fileName: 'Mahiru-Backup-test.json.gz' }; },
    exitProcess: () => { exits++; },
    subBots: {
        repairSubBot: async (slot, mode) => ({ slot, code: 'ABCD-EFGH', mode, archived: 'session-sub1-archive-test' }),
        listSubBots: () => [{ slot: 1, number: '8801000000000' }]
    }
};
const cb = (data) => ({ callback_query: { id: 'cb1', from: { id: 111 }, data, message: { message_id: 5, chat: { id: 111, type: 'private' } } } });
const lastText = () => String(sent[sent.length - 1]?.body?.text || '');
const lastKb = () => JSON.stringify(sent[sent.length - 1]?.body?.reply_markup || {});

(async () => {
    // Screen shows current mode + 3 buttons + Back/Main Menu footer.
    let r = await tc.handleTelegramUpdate(cb('pairmode'), deps);
    assert.strictEqual(r.action, 'pairmode-menu');
    assert.ok(lastText().includes('Pairing Mode') && lastText().includes('Web'), 'screen shows web: ' + lastText());
    assert.ok(lastKb().includes('pairmode:android') && lastKb().includes('pairmode:web') && lastKb().includes('pairmode:repair'));
    assert.ok(lastKb().includes('nav:back') && lastKb().includes('"menu"'), 'Back + Main Menu footer');

    // Same mode tap: nothing destructive, no backup, no exit.
    r = await tc.handleTelegramUpdate(cb('pairmode:web'), deps);
    assert.strictEqual(r.action, 'pairmode-already');
    assert.strictEqual(backupCalls, 0); assert.strictEqual(exits, 0);

    // Switch tap: confirm screen only, still nothing destructive.
    r = await tc.handleTelegramUpdate(cb('pairmode:android'), deps);
    assert.strictEqual(r.action, 'pairmode-confirm');
    assert.ok(lastText().includes('archive') && lastText().includes('Linked Devices'), 'confirm explains: ' + lastText());
    assert.ok(lastKb().includes('pairmode:confirm:android'));
    assert.strictEqual(backupCalls, 0); assert.strictEqual(exits, 0);
    assert.strictEqual(pm.getPairingMode(null, tmp), 'web', 'mode unchanged before confirm');

    // Backup failure aborts: mode + session untouched, no exit.
    fs.mkdirSync(sessionDir, { recursive: true });
    fs.writeFileSync(path.join(sessionDir, 'creds.json'), '{"registered":true}');
    backupFails = true;
    r = await tc.handleTelegramUpdate(cb('pairmode:confirm:android'), deps);
    assert.strictEqual(r.action, 'pairmode-backup-failed');
    assert.strictEqual(pm.getPairingMode(null, tmp), 'web', 'mode unchanged on backup failure');
    assert.ok(fs.existsSync(path.join(sessionDir, 'creds.json')), 'session untouched on backup failure');
    assert.strictEqual(exits, 0);

    // Confirm success: backup -> mode saved -> session archived -> exit.
    backupFails = false;
    r = await tc.handleTelegramUpdate(cb('pairmode:confirm:android'), deps);
    assert.strictEqual(r.action, 'pairmode-repairing');
    assert.strictEqual(pm.getPairingMode(null, tmp), 'android', 'mode saved');
    assert.ok(!fs.existsSync(sessionDir), 'session archived out of the way');
    assert.strictEqual(exits, 1, 'restart requested once');

    // Sub-bot screen + confirm returns pairing code.
    r = await tc.handleTelegramUpdate(cb('subpairmode:1'), deps);
    assert.strictEqual(r.action, 'subpairmode-menu');
    r = await tc.handleTelegramUpdate(cb('subpairmode:1:android'), deps);
    assert.strictEqual(r.action, 'pairmode-confirm');
    r = await tc.handleTelegramUpdate(cb('subpairmode:1:confirm:android'), deps);
    assert.strictEqual(r.action, 'subpairmode-repairing');
    assert.ok(sent.some(s => String(s.body.text || '').includes('ABCD-EFGH')), 'sub pairing code sent');

    // Sub-admin allowlist: own slot only.
    assert.strictEqual(tc.isSubAdminActionAllowed('subpairmode:1:android', [1]), true);
    assert.strictEqual(tc.isSubAdminActionAllowed('subpairmode:2:android', [1]), false);
    assert.strictEqual(tc.isSubAdminActionAllowed('pairmode:confirm:android', [1]), false, 'main pairmode denied for sub admin');

    fs.rmSync(tmp, { recursive: true, force: true });
    console.log('check-pairmode: OK');
})().catch((e) => { console.error(e); process.exit(1); });
