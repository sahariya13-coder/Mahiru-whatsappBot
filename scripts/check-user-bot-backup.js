'use strict';
// Normal user nijer Bot backup/restore (Msk 2026-12-14): scoped,
// encrypted, onner backup reject, onno slot untouched.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-user-backup-'));
const write = (rel, data) => {
    const f = path.join(root, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, data);
};
write('session-sub1/creds.json', JSON.stringify({ registered: true, me: { id: '111@s.whatsapp.net' } }));
write('session-sub1/pre-key-1.json', '{}');
write('session-sub1/key.json', 'slot1-secret');
write('session-sub2/creds.json', JSON.stringify({ registered: true, me: { id: '222@s.whatsapp.net' } }));
write('session-sub2/pre-key-1.json', '{}');
write('data/subbots.json', JSON.stringify({ 1: { number: '111', name: 'Mine' }, 2: { number: '222', name: 'Other' } }));
write('data/pairing-mode.json', JSON.stringify({ mode: 'web', subModes: { 1: 'android', 2: 'web' } }));
write('.env', 'SHOULD_NOT_TRAVEL=1');

const ub = require('../lib/userBotBackup');
const full = ub.createUserBotBackup({ root, slot: 1, ownerTgId: '1001', includeSession: true });
assert.ok(full.fileName.startsWith('AmarBot-Backup-'));
assert.ok(!full.buffer.includes('slot1-secret'), 'session plain na — encrypted');
assert.ok(!full.buffer.includes('SHOULD_NOT_TRAVEL'), '.env nai');

const info = ub.inspectUserBotBackup(full.buffer, full.key, { slot: 1, ownerTgId: '1001' });
assert.strictEqual(info.meta.slot, 1);
// Onno user / onno slot / bhul key reject
assert.throws(() => ub.inspectUserBotBackup(full.buffer, full.key, { slot: 1, ownerTgId: '2002' }), /অন্য কারো/);
assert.throws(() => ub.inspectUserBotBackup(full.buffer, full.key, { slot: 2, ownerTgId: '1001' }), /অন্য কারো/);
// Meta owner alada holeo slot-er assigned malik / Bot Owner nijer
// Bot restore parbe (Msk 2026-12-15: nijer file+key-teo verify fail).
assert.strictEqual(ub.inspectUserBotBackup(full.buffer, full.key,
    { ownerTgId: '2002', assignedOwnerTgId: '2002' }).meta.slot, 1, 'assigned malik pass');
assert.strictEqual(ub.inspectUserBotBackup(full.buffer, full.key,
    { ownerTgId: '2002', isBotOwner: true }).meta.slot, 1, 'bot owner normal mode pass');
// Key copy-te code fence/label thakleo asol key ber hobe.
assert.strictEqual(ub.inspectUserBotBackup(full.buffer,
    '🔐 Key:\n```\n' + full.key + '\n```', { ownerTgId: '1001' }).meta.slot, 1, 'key fence shoho pass');
const other = ub.createUserBotBackup({ root, slot: 1, ownerTgId: '9999', includeSession: false });
assert.throws(() => ub.inspectUserBotBackup(other.buffer, full.key, { slot: 1, ownerTgId: '1001' }));

// Restore: slot1 fire, slot2 + registry onno entry untouched
write('session-sub1/key.json', 'changed-after-backup');
write('data/subbots.json', JSON.stringify({ 1: { number: '999', name: 'Changed' }, 2: { number: '222', name: 'Other' } }));
const r = ub.restoreUserBotBackup(full.buffer, full.key, { root, slot: 1, ownerTgId: '1001' });
assert.ok(r.fileCount >= 2);
assert.strictEqual(fs.readFileSync(path.join(root, 'session-sub1/key.json'), 'utf8'), 'slot1-secret');
assert.strictEqual(JSON.parse(fs.readFileSync(path.join(root, 'session-sub2/creds.json'), 'utf8')).me.id, '222@s.whatsapp.net', 'onno slot untouched');
const reg = JSON.parse(fs.readFileSync(path.join(root, 'data/subbots.json'), 'utf8'));
assert.strictEqual(reg[1].name, 'Mine');
assert.strictEqual(reg[2].name, 'Other', 'registry onno entry untouched');
assert.strictEqual(JSON.parse(fs.readFileSync(path.join(root, 'data/sub-1/pairing-mode.json'), 'utf8')).mode, 'android', 'pairing mode scoped file-e restore');
assert.strictEqual(JSON.parse(fs.readFileSync(path.join(root, 'data/pairing-mode.json'), 'utf8')).subModes[2], 'web', 'legacy onno slot untouched');

// Normal (session chara) backup-o scoped + encrypted
const normal = ub.createUserBotBackup({ root, slot: 1, ownerTgId: '1001', includeSession: false });
assert.ok(ub.inspectUserBotBackup(normal.buffer, normal.key, { slot: 1, ownerTgId: '1001' }).fileCount >= 1, 'scoped data file backup-e ache');

// Telegram allowlist: nijer slot parbe, onner slot na, guest na
const tc = require('../lib/telegramControl');
assert.strictEqual(tc.isSubAdminActionAllowed('mybackup:1', [1]), true);
assert.strictEqual(tc.isSubAdminActionAllowed('mybackup:1:full', [1]), true);
assert.strictEqual(tc.isSubAdminActionAllowed('mybackup:2', [1]), false, 'onner bot backup block');
assert.strictEqual(tc.isSubAdminActionAllowed('mybackup:2:restore_yes', [1]), false);
assert.strictEqual(tc.isGuestActionAllowed('mybackup:1'), false);
assert.strictEqual(tc.isOwnerOnlyAction('mybackup:1'), false, 'owner-only na, user nijer ta parbe');
assert.strictEqual(tc.isOwnerOnlyAction('backup_full'), true, 'owner full backup ager motoi');

// Help: normal user nijer backup details, admin leak nai; owner help-eo ache
const help = require('../lib/telegramHelp');
const normalHelp = help.helpPages('sub', tc.helpTgCats()).join('\n');
assert.ok(normalHelp.includes('আমার Bot Backup / Restore'), 'normal help backup');
for (const banned of ['Main Bot', 'Sub-Bot', 'Owner Commands']) assert.ok(!normalHelp.includes(banned), 'leak: ' + banned);
const ownerHelp = help.helpPages('owner', tc.helpTgCats()).join('\n');
assert.ok(ownerHelp.includes('আমার Bot Backup / Restore (user নিজের Bot)'), 'owner help backup');

(async () => {
    // Telegram flow: malik nijer ta parbe, onner ta / Sub-Bot Admin parbe na
    const sent = [];
    const fetchImpl = async (url, opts) => {
        let body = {}; try { body = JSON.parse(opts.body || '{}'); } catch { body = { form: true }; }
        sent.push({ method: String(url).split('/').pop(), body });
        return { ok: true, json: async () => ({ ok: true, result: { message_id: 7 } }) };
    };
    const deps = {
        config: { token: 't', chatId: '111', adminIds: ['111'] }, fetchImpl,
        subAdmins: { 1: '444', 2: '555' }, mainAdmins: [], subBotAdmins: ['666'],
        createUserBotBackup: async ({ slot, ownerTgId, includeSession }) => {
            assert.strictEqual(String(ownerTgId), '444'); assert.strictEqual(slot, 1);
            return { buffer: Buffer.from('enc'), key: 'DUMMYKEY', fileName: 'AmarBot-Backup-x.bin', fileCount: 3, includeSession };
        },
        subBots: { listSubBots: () => [{ slot: 1, status: 'connected' }, { slot: 2, status: 'connected' }], getSubBotSocket: () => null, ramInfo: () => ({ current: 2, maxSubBots: 5, canAdd: 3 }) },
    };
    const cb = (data, from) => ({ callback_query: { id: 'cb' + Math.random(), from: { id: from }, data, message: { message_id: 5, chat: { id: from, type: 'private' } } } });
    let r = await tc.handleTelegramUpdate(cb('mybackup:1', 444), deps);
    assert.strictEqual(r.action, 'mybackup-menu');
    assert.ok(JSON.stringify(sent).includes('আমার Bot Backup'));
    assert.ok(!JSON.stringify(sent).includes('Sub-Bot'), 'normal screen-e Sub label nai');
    r = await tc.handleTelegramUpdate(cb('mybackup:1:full', 444), deps);
    assert.strictEqual(r.action, 'mybackup-ok');
    // Backup key (Msk 2026-12-15): disconnected bot -> key Telegram-e
    // ALADA notun message (sendMessage), edit-in-place na; porer ✅
    // confirm key message overwrite kore na.
    const keyCall = sent.find(c => JSON.stringify(c.body).includes('DUMMYKEY'));
    assert.ok(keyCall, 'key message geche');
    assert.strictEqual(keyCall.method, 'sendMessage', 'key fresh notun message, edit na: ' + keyCall.method);
    const afterKey = sent.slice(sent.indexOf(keyCall) + 1);
    assert.ok(afterKey.some(c => JSON.stringify(c.body).includes('✅ Backup')), '✅ confirm asche');
    assert.ok(!afterKey.some(c => c.method === 'editMessageText' && c.body.message_id === 7),
        '✅ key message (id 7) overwrite kore nai');
    // Stale/disconnected socket: WhatsApp-e key pathano hobe na,
    // Telegram fresh message-ei asbe.
    let waKeySent = false;
    deps.subBots.getSubBotSocket = () => ({ user: { id: '999@s.whatsapp.net' },
        sendMessage: async () => { waKeySent = true; } });
    const before = sent.length;
    r = await tc.handleTelegramUpdate(cb('mybackup:1:normal', 444), deps);
    assert.strictEqual(r.action, 'mybackup-ok');
    assert.strictEqual(waKeySent, false, 'disconnected socket-e WhatsApp key na');
    const key2 = sent.slice(before).find(c => JSON.stringify(c.body).includes('DUMMYKEY'));
    assert.ok(key2 && key2.method === 'sendMessage', 'key Telegram fresh message-e');
    deps.subBots.getSubBotSocket = () => null;
    r = await tc.handleTelegramUpdate(cb('mybackup:2', 444), deps);
    assert.ok(['mybackup-denied', 'sub-admin-denied'].includes(r.action), 'onner bot denied: ' + r.action);
    r = await tc.handleTelegramUpdate(cb('mybackup:1', 666), deps);
    assert.strictEqual(r.action, 'mybackup-denied', 'Sub-Bot Admin onner backup parbe na');
    r = await tc.handleTelegramUpdate(cb('mybackup:1:restore', 444), deps);
    assert.strictEqual(r.action, 'mybackup-restore-prompt');
    fs.rmSync(root, { recursive: true, force: true });
    console.log('USER BOT BACKUP CHECK PASS');
})().catch((e) => { console.error(e); process.exit(1); });
