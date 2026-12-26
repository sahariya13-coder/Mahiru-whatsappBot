'use strict';
// Full Backup (Msk 2026-12-14): two Telegram buttons Normal + Full,
// Full = session+data encrypted owner-only manual, daily auto = Normal only.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const full = require('../lib/fullBackup');
const transfer = require('../lib/sessionTransfer');
const tc = require('../lib/telegramControl');

function fakeHost() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-full-'));
    const w = (rel, content) => {
        const f = path.join(root, rel);
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f, content);
    };
    w('session/creds.json', JSON.stringify({ registered: true, me: { id: 'fake' }, noiseKey: 'FAKESECRET' }));
    w('session/pre-key-1.json', '{"fake":1}');
    w('session-sub1/creds.json', JSON.stringify({ registered: true, me: { id: 'sub' } }));
    w('data/userGroupData.json', '{"toggles":{"antilink":false}}'); // Group Toggles
    w('data/note.bin', Buffer.from([1, 2, 3])); // all data, any extension
    w('data/cache/junk.json', '{}');
    w('data/tmp/junk.json', '{}');
    w('data/backups/old.json.gz', 'old');
    w('data/ryze-pylibs/pkg.py', 'x');
    w('.mahiru-backup/old.json.gz', 'old');
    w('.mahiru-session-backups/session-old/creds.json', '{"registered":true}');
    w('settings.js', 'module.exports = {};');
    w('.env', 'SECRET=should-not-ride');
    return root;
}

(async () => {
    // --- Include/exclude + encryption round-trip on dummy host ---
    const src = fakeHost();
    const files = transfer.collectTransferFiles(src, { allData: true, includeBackupDirs: false });
    for (const rel of ['session/creds.json', 'session-sub1/creds.json', 'data/userGroupData.json', 'data/note.bin', 'settings.js']) {
        assert.ok(files[rel], 'full backup must include ' + rel);
    }
    for (const rel of Object.keys(files)) {
        assert.ok(!/(^|\/)(cache|caches|tmp|temp|node_modules|backups|backup|snapshots|ryze-pylibs)\//.test(rel), 'excluded dir leaked: ' + rel);
        assert.ok(!rel.startsWith('.mahiru-backup/') && !rel.startsWith('.mahiru-session-backups/'), 'backup folder leaked: ' + rel);
        assert.notStrictEqual(path.posix.basename(rel), '.env', '.env must never ride');
    }
    const made = full.createFullBackup({ root: src });
    assert.match(made.fileName, /^Mahiru-FullBackup-\d{2}-[A-Z][a-z]{2}-\d{4}-\d{1,2}-\d{2}-(AM|PM)\.bin$/, 'sohoj tarikher nam: ' + made.fileName);
    assert.ok(!made.buffer.toString('latin1').includes('FAKESECRET'), 'session plaintext leaked');
    assert.ok(!made.buffer.toString('latin1').includes('should-not-ride'), '.env leaked');
    assert.ok(!made.buffer.toString('latin1').includes(made.key), 'key must not be inside bundle');
    const info = full.inspectFullBackup(made.buffer, made.key);
    assert.strictEqual(info.fileCount, made.fileCount);
    assert.throws(() => full.inspectFullBackup(made.buffer, Buffer.alloc(32, 7).toString('base64')), /Decrypt fail/);
    const dst = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-full-dst-'));
    const restored = full.restoreFullBackup(made.buffer, made.key, { root: dst });
    assert.strictEqual(restored.status, 'imported');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dst, 'session/creds.json'), 'utf8')).registered, true);
    assert.ok(fs.existsSync(path.join(dst, 'session-sub1/creds.json')), 'sub session restored');
    assert.ok(fs.existsSync(path.join(dst, 'data/userGroupData.json')), 'group toggles restored');
    assert.ok(!fs.existsSync(path.join(dst, '.env')), '.env must not restore');
    assert.ok(!fs.existsSync(path.join(dst, 'data/cache/junk.json')), 'cache must not restore');

    // --- Daily/scheduled auto backup stays Normal only ---
    const backupSrc = fs.readFileSync('commands/backup.js', 'utf8');
    assert.ok(/Daily auto backup is ALWAYS Normal/.test(backupSrc), 'daily=normal rule documented');
    assert.ok(!/require\([^)]*fullBackup|createFullBackup\(/.test(backupSrc), 'daily/normal backup must not touch full backup');
    const tgSrc = fs.readFileSync('lib/telegramControl.js', 'utf8');
    const sched = tgSrc.slice(tgSrc.indexOf('Backup schedule = Normal'));
    assert.ok(sched.slice(0, 1200).includes('createTelegramBackup'), 'scheduled backup uses Normal');
    assert.ok(!sched.slice(0, 1200).includes('createFullBackup'), 'scheduled backup must not be Full');

    // --- Telegram two-button screen + owner gate ---
    const sent = [];
    const fetchImpl = async (url, opts) => {
        const method = String(url).split('/').pop();
        let body = {};
        try { body = JSON.parse(opts.body || '{}'); } catch { body = { form: true }; }
        sent.push({ method, body });
        return { ok: true, json: async () => ({ ok: true, result: { message_id: 99, document: { file_id: 'F1' } } }) };
    };
    const baseDeps = {
        config: { token: 'test-token', chatId: '111', adminIds: ['111'] },
        fetchImpl,
        getSock: () => ({ user: { id: '999@s.whatsapp.net' }, sendMessage: async () => {} }),
        createBackup: async () => ({ buffer: Buffer.from('normal'), fileName: 'Mahiru-Backup-x.json.gz' }),
        createFullBackup: async () => ({ buffer: Buffer.from('enc'), key: 'DUMMYKEY', fileName: 'Mahiru-FullBackup-x.bin', fileCount: 42 }),
        sendFullBackupKey: async () => ({ sent: ['owner'], failed: [] }),
        mainAdmins: ['222'],
        subAdmins: {},
    };
    const cb = (data, from = 111) => ({ callback_query: { id: 'cb' + Math.random(), from: { id: from }, data, message: { message_id: 5, chat: { id: from, type: 'private' } } } });
    const buttonsOf = () => [
        ...sent.flatMap(x => (x.body.reply_markup?.inline_keyboard || []).flat()).map(b => b.callback_data + '|' + b.text),
        ...sent.flatMap(x => [...String(x.body.rich_message?.html || x.body.text || '').matchAll(/data="([^"]+)"/g)].map(m => m[1] + '|rich')),
    ];

    let r = await tc.handleTelegramUpdate(cb('backup'), baseDeps);
    assert.strictEqual(r.action, 'backup-menu');
    assert.ok(buttonsOf().some(b => b.startsWith('backup_normal|')), 'Normal button present');
    assert.ok(buttonsOf().some(b => b.startsWith('backup_full|')), 'Full button present for owner');

    // Owner/Admin alada (2026-12-14): Bot Admin (222) backup-i parbe na.
    sent.length = 0;
    r = await tc.handleTelegramUpdate(cb('backup', 222), baseDeps);
    assert.strictEqual(r.action, 'owner-only-denied', 'admin backup denied (owner-only)');
    assert.ok(!buttonsOf().some(b => b.startsWith('backup_normal|')), 'admin must NOT see Normal');
    assert.ok(!buttonsOf().some(b => b.startsWith('backup_full|')), 'admin must NOT see Full');
    r = await tc.handleTelegramUpdate(cb('backup_full_yes', 222), baseDeps);
    assert.strictEqual(r.action, 'owner-only-denied', 'admin full backup denied');
    r = await tc.handleTelegramUpdate(cb('fullrestore', 222), baseDeps);
    assert.strictEqual(r.action, 'owner-only-denied', 'admin full restore denied');

    // Owner full flow: confirm screen -> yes -> ok, key never in Telegram texts.
    sent.length = 0;
    r = await tc.handleTelegramUpdate(cb('backup_full'), baseDeps);
    assert.strictEqual(r.action, 'backup-full-confirm');
    r = await tc.handleTelegramUpdate(cb('backup_full_yes'), baseDeps);
    assert.strictEqual(r.action, 'backup-full-ok');
    assert.ok(!JSON.stringify(sent).includes('DUMMYKEY'), 'WhatsApp-e key gele Telegram-e na');
    assert.ok(JSON.stringify(sent).includes('WhatsApp owner inbox'), 'card-e sotti jayga lekha');
    // Main WhatsApp session na thakle key hariye jabe na: control
    // bot-ei alada fresh card-e Copy button-soho asbe (Msk 2026-12-26).
    sent.length = 0;
    r = await tc.handleTelegramUpdate(cb('backup_full_yes'),
        { ...baseDeps, getSock: () => null });
    assert.strictEqual(r.action, 'backup-full-ok', 'session charao full backup hobe');
    const keyCall = sent.find(c => JSON.stringify(c.body).includes('DUMMYKEY'));
    assert.ok(keyCall && keyCall.method === 'sendMessage', 'key control bot-e fresh message-e');
    assert.ok(JSON.stringify(keyCall.body).includes('copy_text'), 'key card-e Copy button');
    assert.ok(JSON.stringify(sent).includes('এই chat-এই দেওয়া হয়েছে'), 'card-e sotti jayga lekha');

    // Amar Bot backup Full Restore-e dile fail na, bot nije kind
    // chine oi Bot-er restore pothe confirm screen anbe (2026-12-26).
    {
        const ub = require('../lib/userBotBackup');
        const uroot = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-ub-'));
        fs.mkdirSync(path.join(uroot, 'session-sub1'), { recursive: true });
        fs.writeFileSync(path.join(uroot, 'session-sub1', 'creds.json'),
            JSON.stringify({ registered: true, me: { id: 'fake' } }));
        fs.writeFileSync(path.join(uroot, 'session-sub1', 'pre-key-1.json'), '{}');
        const madeUb = ub.createUserBotBackup({ root: uroot, slot: 1, ownerTgId: '111', includeSession: true });
        const sent2 = [];
        const fetch2 = async (url, opts) => {
            const u = String(url);
            if (u.includes('/file/bot')) return { ok: true, arrayBuffer: async () =>
                madeUb.buffer.buffer.slice(madeUb.buffer.byteOffset, madeUb.buffer.byteOffset + madeUb.buffer.length) };
            const method = u.split('/').pop();
            let body = {}; try { body = JSON.parse(opts.body || '{}'); } catch {}
            sent2.push({ method, body });
            const result = method === 'getFile' ? { file_path: 'docs/x.bin' } : { message_id: 42 };
            return { ok: true, json: async () => ({ ok: true, result }) };
        };
        const deps2 = { ...baseDeps, fetchImpl: fetch2, subAdmins: { 1: '111' } };
        let r2 = await tc.handleTelegramUpdate(cb('fullrestore'), deps2);
        assert.strictEqual(r2.action, 'full-restore-prompt');
        r2 = await tc.handleTelegramUpdate({ message: { message_id: 9, from: { id: 111 },
            chat: { id: 111, type: 'private' },
            document: { file_id: 'F9', file_name: madeUb.fileName, file_size: madeUb.buffer.length } } }, deps2);
        assert.strictEqual(r2.action, 'full-restore-awaiting-key');
        const keyPrompt = JSON.stringify(sent2);
        assert.ok(!keyPrompt.includes('\\\\n'), 'literal \\n screen-e na');
        assert.ok(!keyPrompt.includes('paoa'), 'Banglish paoa na');
        r2 = await tc.handleTelegramUpdate({ message: { message_id: 10, from: { id: 111 },
            chat: { id: 111, type: 'private' }, text: madeUb.key } }, deps2);
        assert.strictEqual(r2.action, 'full-restore-routed-mybackup', 'kind chine mybackup pothe: ' + r2.action);
        assert.ok(JSON.stringify(sent2).includes('mybackup:1:restore_yes'), 'confirm button oi Bot-er');
        assert.ok(!JSON.stringify(sent2).includes('full backup না'), 'fail lekha na');
        fs.rmSync(uroot, { recursive: true, force: true });
    }

    // Guest: no backup at all, no Main/Sub labels.
    sent.length = 0;
    r = await tc.handleTelegramUpdate(cb('backup', 333), baseDeps);
    assert.strictEqual(r.action, 'subbot-type-number-prompt');
    assert.ok(!buttonsOf().some(b => b.startsWith('backup_full|')), 'guest must NOT see Full');
    assert.ok(!JSON.stringify(sent).includes('Full Backup'), 'guest sees no full backup');

    // Session restore blocker (2026-12-26): source-stop marker, power
    // OFF, exhausted ledger thakleo restore-e segulo sore jabe.
    {
        const dst2 = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-full-dst2-'));
        fs.mkdirSync(path.join(dst2, 'data'), { recursive: true });
        fs.writeFileSync(path.join(dst2, 'data/.transfer-source-stopped.json'), '{}');
        fs.writeFileSync(path.join(dst2, 'data/main-bot-power.local.json'), JSON.stringify({ mode: 'off', enabled: false }));
        const guard = require('../lib/sessionGuard');
        guard.markCredsExhausted({ registered: true, me: { id: 'fake' }, noiseKey: 'FAKESECRET' }, dst2);
        const r3 = full.restoreFullBackup(made.buffer, made.key, { root: dst2 });
        assert.strictEqual(r3.sessionVerified, true, 'session verified on disk');
        assert.ok(!fs.existsSync(path.join(dst2, 'data/.transfer-source-stopped.json')), 'source-stop marker removed');
        assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dst2, 'data/main-bot-power.local.json'), 'utf8')).mode, 'on', 'power OFF cleared');
        assert.ok(!guard.isCredsExhausted({ me: { id: 'fake' }, noiseKey: 'FAKESECRET' }, guard.readGuardState(dst2)), 'exhausted ledger cleared');
        fs.rmSync(dst2, { recursive: true, force: true });
        // Incomplete session (pre-key nai) backup-ei reject.
        const bad = fakeHost();
        fs.rmSync(path.join(bad, 'session/pre-key-1.json'));
        assert.throws(() => full.createFullBackup({ root: bad }), /incomplete/, 'incomplete session backup reject');
        fs.rmSync(bad, { recursive: true, force: true });
    }

    console.log('check-full-backup OK');
})().catch((e) => { console.error(e); process.exit(1); });
