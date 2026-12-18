'use strict';
// Pairing Mode (Msk 2026-12-13): Android companion pairing for view-once.
//  - default is 'web' for every new pairing (Msk 2026-12-14 20:20);
//    a registered session keeps its paired identity on resume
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
// Auto-backup gate marker test-er tmp-te: repo data/-te aajker marker
// thakle safety backup skip hoye backup-fail test-i kaj kore na
// (CI 2026-12-17: pairmode-backup-failed-er bodle repairing).
process.env.MAHIRU_AUTO_BACKUP_MARKER = path.join(tmp, 'auto-backup-sent.json');
const sessionDir = path.join(tmp, 'session');
fs.mkdirSync(sessionDir, { recursive: true });
fs.writeFileSync(path.join(sessionDir, 'creds.json'), '{"registered":true}');
fs.mkdirSync(path.join(tmp, 'data'), { recursive: true });
fs.writeFileSync(path.join(tmp, 'data', 'keep.json'), '{"keep":true}');

// 1. Defaults + persistence (main + sub slot independent).
assert.strictEqual(pm.DEFAULT_MODE, 'web');
assert.strictEqual(pm.getPairingMode(null, tmp), 'web', 'default main mode is web');
assert.strictEqual(pm.getPairingMode(1, tmp), 'web', 'default sub mode is web');
assert.strictEqual(pm.explicitPairingMode(null, tmp), null, 'nothing set yet');
// Socket identity: new pairing = Web default; registered session
// keeps paired identity (platform wins, legacy no-config = web).
assert.strictEqual(pm.effectiveSocketMode({ registered: false }, null, tmp), 'web', 'new main pair web default');
assert.strictEqual(pm.effectiveSocketMode({ registered: false }, 1, tmp), 'web', 'new sub/self pair web default');
assert.strictEqual(pm.effectiveSocketMode(null, 1, tmp), 'web');
assert.strictEqual(pm.effectiveSocketMode({ registered: true, platform: 'android' }, null, tmp), 'android');
assert.strictEqual(pm.effectiveSocketMode({ registered: true, platform: 'web' }, null, tmp), 'web', 'web-paired session resumes web');
assert.strictEqual(pm.effectiveSocketMode({ registered: true }, null, tmp), 'web', 'legacy registered, no config -> web resume');
pm.setPairingMode('web', null, tmp);
assert.strictEqual(pm.getPairingMode(null, tmp), 'web', 'explicit web respected');
assert.strictEqual(pm.getPairingMode(1, tmp), 'web', 'sub slot unaffected by main mode');
assert.strictEqual(pm.effectiveSocketMode({ registered: false }, null, tmp), 'web', 'explicit web new pair');
pm.setPairingMode('android', null, tmp);
assert.strictEqual(pm.effectiveSocketMode({ registered: true, platform: 'web' }, null, tmp), 'web', 'default flip never breaks connected web session');
pm.setPairingMode('web', 2, tmp);
assert.strictEqual(pm.getPairingMode(2, tmp), 'web');
assert.strictEqual(pm.getPairingMode(1, tmp), 'web', 'explicit android choice persist check niche');
pm.setPairingMode('web', null, tmp);
assert.throws(() => pm.setPairingMode('ios', null, tmp), /web.*android/);
assert.strictEqual(pm.normalizeMode('ANDROID'), 'android');
assert.strictEqual(pm.normalizeMode('junk'), null);

// 2. Browser descriptor selection. Mock mirrors REAL Baileys 7.2.1
// shapes: macOS(b)=['Mac OS',b,'14.4.1'], android(b)=[b,'Android',''].
// (The old mock had android(v)=['Android',v], which hid the bug where
// Browsers.android('13') sent display "Android (13)" -> 400 bad-request.)
const Browsers = { macOS: (b) => ['Mac OS', b, '14.4.1'], android: (b) => [b, 'Android', ''] };
assert.deepStrictEqual(pm.browserForMode(Browsers, 'web'), ['Mac OS', 'Chrome', '14.4.1']);
assert.deepStrictEqual(pm.browserForMode(Browsers, undefined), ['Mac OS', 'Chrome', '14.4.1'], 'unknown -> web default');
// Android identity MUST be identical pairing + resume (2026-12-13
// restore loop: ['Android','Chrome'] pairing registered CHROME/WEB,
// resume ['Chrome','Android'] presented ANDROID_PHONE -> 401 loop).
assert.deepStrictEqual(pm.browserForMode(Browsers, 'android', false), ['Chrome', 'Android', '']);
assert.deepStrictEqual(pm.browserForMode(Browsers, 'android', true), ['Chrome', 'Android', ''],
    'pairing and resume tuples identical');
// companion_hello carries canonical web-companion fields separately:
// platform_id '1' (Chrome) + display "Chrome (Mac OS)" — 'e'/Android
// was accepted at hello but rejected by the phone at link time
// ("Couldn't link device", Msk screenshot 2026-12-14 19:03).
{
    const node = pm.buildCompanionHelloNode({
        jid: '8801000000000@s.whatsapp.net', tagId: 't1',
        wrappedEphemeralPub: Buffer.alloc(80), noiseKeyPub: Buffer.alloc(32) });
    const reg = node.content[0];
    const byTag = Object.fromEntries(reg.content.map(c => [c.tag, c.content]));
    assert.strictEqual(byTag.companion_platform_id, '1');
    assert.strictEqual(byTag.companion_platform_display, 'Chrome (Mac OS)');
    assert.strictEqual(byTag.link_code_pairing_wrapped_companion_ephemeral_pub.length, 80);
}
// installAndroidPairingCode: mock sock, code returned, creds set,
// failure reverts creds; web mode is a no-op.
(async () => {
    const creds = { pairingEphemeralKeyPair: { public: Buffer.alloc(32, 1) },
        noiseKey: { public: Buffer.alloc(32, 2) }, me: null, pairingCode: null };
    let queried = null;
    const mockSock = { authState: { creds }, ev: { emit: () => {} },
        generateMessageTag: () => 'tag1',
        query: async (node) => { queried = node; return {}; },
        requestPairingCode: async () => 'NATIVE00' };
    pm.installAndroidPairingCode(mockSock, 'web');
    assert.strictEqual(await mockSock.requestPairingCode('8801000000000'), 'NATIVE00', 'web keeps native');
    pm.installAndroidPairingCode(mockSock, 'android');
    const code = await mockSock.requestPairingCode('8801000000000');
    assert.strictEqual(code.length, 8);
    assert.strictEqual(creds.pairingCode, code);
    assert.strictEqual(creds.me.id, '8801000000000@s.whatsapp.net');
    assert.ok(queried, 'companion_hello queried');
    const failSock = { authState: { creds: { ...creds, me: null, pairingCode: null } },
        ev: { emit: () => {} }, generateMessageTag: () => 't',
        query: async () => { throw new Error('bad-request'); },
        requestPairingCode: async () => 'NATIVE00' };
    pm.installAndroidPairingCode(failSock, 'android');
    await assert.rejects(() => failSock.requestPairingCode('8801000000000'), /bad-request/);
    assert.strictEqual(failSock.authState.creds.me, null, 'creds reverted on hello failure');
})().catch(e => { console.error(e); process.exit(1); });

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
        repairSubBot: async (slot, mode) => ({ slot, code: null, needsNumber: true, mode, archived: 'session-sub1-archive-test' }),
        listSubBots: () => [{ slot: 1, number: '8801000000000' }]
    }
};
const cb = (data) => ({ callback_query: { id: 'cb1', from: { id: 111 }, data, message: { message_id: 5, chat: { id: 111, type: 'private' } } } });
const bodyText = (b) => String(b?.text || b?.rich_message?.html || '').replace(/<[^>]+>/g, '');
const lastText = () => bodyText(sent[sent.length - 1]?.body);
const lastKb = () => JSON.stringify(sent[sent.length - 1]?.body?.reply_markup || {}) + String(sent[sent.length - 1]?.body?.rich_message?.html || '');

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

    // Switch tap: mode save only — next pairing theke kaj, connected
    // session untouched, no backup/exit/re-pair.
    r = await tc.handleTelegramUpdate(cb('pairmode:android'), deps);
    assert.strictEqual(r.action, 'pairmode-saved');
    assert.strictEqual(backupCalls, 0); assert.strictEqual(exits, 0);
    assert.strictEqual(pm.getPairingMode(null, tmp), 'android', 'mode saved for next pairing');
    assert.ok(lastText().includes('পরের pairing'), 'next-pairing note: ' + lastText());
    // Re-pair Now: confirm screen only, still nothing destructive.
    r = await tc.handleTelegramUpdate(cb('pairmode:repair'), deps);
    assert.strictEqual(r.action, 'pairmode-confirm');
    assert.ok(lastText().includes('archive') && lastText().includes('Linked Devices'), 'confirm explains: ' + lastText());
    assert.ok(lastKb().includes('pairmode:confirm:android'));
    assert.strictEqual(backupCalls, 0); assert.strictEqual(exits, 0);

    // Backup failure aborts: mode + session untouched, no exit.
    fs.mkdirSync(sessionDir, { recursive: true });
    fs.writeFileSync(path.join(sessionDir, 'creds.json'), '{"registered":true}');
    backupFails = true;
    r = await tc.handleTelegramUpdate(cb('pairmode:confirm:android'), deps);
    assert.strictEqual(r.action, 'pairmode-backup-failed');
    assert.strictEqual(pm.getPairingMode(null, tmp), 'android', 'saved mode stays on backup failure');
    assert.ok(fs.existsSync(path.join(sessionDir, 'creds.json')), 'session untouched on backup failure');
    assert.strictEqual(exits, 0);

    // Confirm success: backup -> mode saved -> session archived -> exit.
    backupFails = false;
    r = await tc.handleTelegramUpdate(cb('pairmode:confirm:android'), deps);
    assert.strictEqual(r.action, 'pairmode-repairing');
    assert.strictEqual(pm.getPairingMode(null, tmp), 'android', 'mode saved');
    assert.ok(!fs.existsSync(sessionDir), 'session archived out of the way');
    assert.strictEqual(exits, 1, 'restart requested once');

    // Sub-bot screen + confirm returns pairing code. Slot 1 was set
    // explicit web above? No — default android; set web to test switch.
    pm.setPairingMode('web', 1, tmp);
    r = await tc.handleTelegramUpdate(cb('subpairmode:1'), deps);
    assert.strictEqual(r.action, 'subpairmode-menu');
    r = await tc.handleTelegramUpdate(cb('subpairmode:1:android'), deps);
    assert.strictEqual(r.action, 'pairmode-saved');
    r = await tc.handleTelegramUpdate(cb('subpairmode:1:repair'), deps);
    assert.strictEqual(r.action, 'pairmode-confirm');
    r = await tc.handleTelegramUpdate(cb('subpairmode:1:confirm:android'), deps);
    assert.strictEqual(r.action, 'subpairmode-repairing');
    assert.ok(!sent.some(s => bodyText(s.body).includes('ABCDEFGH')), 'no sub code before number');
    assert.ok(lastText().includes('number-টা type'), 'sub repair asks number first');

    // Sub-admin allowlist: own slot only.
    assert.strictEqual(tc.isSubAdminActionAllowed('subpairmode:1:android', [1]), true);
    assert.strictEqual(tc.isSubAdminActionAllowed('subpairmode:2:android', [1]), false);
    assert.strictEqual(tc.isSubAdminActionAllowed('pairmode:confirm:android', [1]), false, 'main pairmode denied for sub admin');

    // 6. In-process repair hook (2026-12-13 dead-end fix): confirm must use
    //    the hook, never process.exit (hosting does not auto-restart it).
    let hookCalls = []; let hookFails = false;
    const depsHook = { ...deps, repairMainBot: async (target) => {
        hookCalls.push(target);
        if (hookFails) throw new Error('hook boom');
        return { archived: 'session-archive-test', mode: target };
    } };
    const exitsBefore = exits;
    r = await tc.handleTelegramUpdate(cb('pairmode:confirm:web'), depsHook);
    assert.strictEqual(r.action, 'pairmode-repairing');
    assert.deepStrictEqual(hookCalls, ['web'], 'repair hook called with target mode');
    assert.strictEqual(exits, exitsBefore, 'no process.exit when hook exists');
    assert.ok(lastText().includes('number-টা type'), 'owner asked number before code');
    assert.ok(lastKb().includes('pair_cancel'), 'final message has Cancel, no Resend before code');
    hookFails = true;
    r = await tc.handleTelegramUpdate(cb('pairmode:confirm:web'), depsHook);
    assert.strictEqual(r.action, 'pairmode-failed');
    assert.ok(lastText().includes('Re-pair start হয় নাই'), 'hook failure reported in Bangla');
    assert.ok(lastKb().includes('pairmode:confirm:web'), 'retry button present on failure');

    // 7. Text code beats stale QR; QR-only never sent when saved number set.
    process.env.TELEGRAM_BOT_TOKEN = 'test-token';
    process.env.BACKUP_TG_CHAT_ID = '111';
    const tgSent = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
        tgSent.push({ method: String(url).split('/').pop(), body: JSON.parse(opts.body || '{}') });
        return { ok: true, json: async () => ({ ok: true, result: { message_id: 1 } }) };
    };
    try {
        tc.setPairingInfo({ qr: 'stale-qr', code: null, qrNoticeAt: 0, codeMessageId: null, sentCode: null });
        await tc.sendPairingToTelegram({ code: 'ABCD-EFGH', registered: false });
        assert.ok(!tgSent.some(s => bodyText(s.body).includes('ABCDEFGH')), 'auto code before number never sent');
        require('../lib/pairingGate').authorizePairing('main', '8801700000000');
        await tc.sendPairingToTelegram({ code: 'ABCD-EFGH', registered: false, number: '8801700000000' });
        assert.ok(tgSent.some(s => (s.method === 'sendMessage' || s.method === 'sendRichMessage') && bodyText(s.body).includes('ABCDEFGH')),
            'text pairing code sent despite stale QR');
        assert.ok(!tgSent.some(s => s.method === 'sendPhoto'), 'no QR photo when code exists');
        // Same code again: deduped, no new message. New code: edit in place.
        tgSent.length = 0;
        await tc.sendPairingToTelegram({ code: 'ABCD-EFGH', registered: false, number: '8801700000000' });
        assert.strictEqual(tgSent.length, 0, 'same code not re-sent');
        await tc.sendPairingToTelegram({ code: 'WXYZ-1234', registered: false, force: true, number: '8801700000000' });
        assert.ok(tgSent.some(s => (s.method === 'editMessageText' || s.method === 'editEphemeralMessageText') && bodyText(s.body).includes('WXYZ1234')),
            'resend edits the one code message');
        assert.ok(!tgSent.some(s => s.method === 'sendMessage' || s.method === 'sendRichMessage'), 'resend sends no new message');
        tgSent.length = 0;
        tc.setPairingInfo({ qr: 'fresh-qr', code: null, qrNoticeAt: 0, codeMessageId: null, sentCode: null });
        await tc.sendPairingToTelegram({ qr: 'fresh-qr', registered: false });
        assert.ok(!tgSent.some(s => s.method === 'sendPhoto'), 'QR photo never sent');
        assert.ok(tgSent.some(s => bodyText(s.body).includes('Pair button')), 'pair-button notice instead of QR/code');
        // QR spam debounce: repeated qr events inside 5 min send nothing.
        tgSent.length = 0;
        for (let i = 0; i < 5; i++) await tc.sendPairingToTelegram({ qr: 'qr-' + i, registered: false });
        assert.strictEqual(tgSent.length, 0, 'repeated QR events debounced, no spam');
        tgSent.length = 0;
        await tc.sendPairingToTelegram({ error: 'boom' });
        assert.ok(tgSent.some(s => bodyText(s.body).includes('Pairing code generate হয় নাই')), 'error notice sent');
        assert.ok((JSON.stringify(tgSent[0].body.reply_markup || {}) + String(tgSent[0].body.rich_message?.html || '')).includes('pair'), 'error has Pair button');
    } finally { globalThis.fetch = realFetch; }

    fs.rmSync(tmp, { recursive: true, force: true });
    console.log('check-pairmode: OK');
})().catch((e) => { console.error(e); process.exit(1); });
