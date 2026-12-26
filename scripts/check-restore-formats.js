'use strict';
// Sob backup format restore (Msk 2026-12-14 17:44 screenshot):
// normal user /restore-e Mahiru-Backup-....json.gz dile reject na,
// content diye chine confirm screen asbe. .bin/.json.gz/.json/.gz/.zip.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const Module = require('module');
const origLoad = Module._load;
Module._load = function (req, ...rest) {
    if (req === '@whiskeysockets/baileys') return {};
    return origLoad.call(this, req, ...rest);
};
const bf = require('../lib/backupFormats');
const ub = require('../lib/userBotBackup');

const payload = {
    app: 'Mahiru WhatsApp Bot', format: 1, createdAt: '2026-12-14T10:02:09.000Z',
    files: {
        'data/subbots.json': Buffer.from(JSON.stringify({ 1: { number: '111', name: 'Mine' } })).toString('base64'),
        'data/pairing-mode.json': Buffer.from(JSON.stringify({ subModes: { 1: 'android' } })).toString('base64'),
        'data/antibot.json': Buffer.from('{}').toString('base64'),
        '.env': Buffer.from('SECRET=1').toString('base64'),
        'settings.js': Buffer.from('module.exports={}').toString('base64'),
    },
};
const jsonBuf = Buffer.from(JSON.stringify(payload));
const gzBuf = zlib.gzipSync(jsonBuf);

// Minimal zip (store) builder for test.
function makeZip(entries) {
    const locals = [], centrals = [];
    let offset = 0;
    for (const [name, data] of Object.entries(entries)) {
        const nameBuf = Buffer.from(name);
        const crcTable = makeZip.crcTable || (makeZip.crcTable = (() => {
            const t = [];
            for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
            return t;
        })());
        let crc = 0xFFFFFFFF;
        for (const b of data) crc = crcTable[(crc ^ b) & 0xFF] ^ (crc >>> 8);
        crc = (crc ^ 0xFFFFFFFF) >>> 0;
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4);
        local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        locals.push(local, nameBuf, data);
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
        central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24);
        central.writeUInt16LE(nameBuf.length, 28); central.writeUInt32LE(offset, 42);
        centrals.push(central, nameBuf);
        offset += 30 + nameBuf.length + data.length;
    }
    const centralSize = centrals.reduce((a, b) => a + b.length, 0);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(Object.keys(entries).length, 8); eocd.writeUInt16LE(Object.keys(entries).length, 10);
    eocd.writeUInt32LE(centralSize, 12); eocd.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, ...centrals, eocd]);
}
const zipBuf = makeZip({ 'Mahiru-Backup-x.json.gz': gzBuf });
const zipDirect = makeZip({
    'data/subbots.json': Buffer.from(JSON.stringify({ 1: { number: '111', name: 'Mine' } })),
    'session-sub1/creds.json': Buffer.from(JSON.stringify({ registered: true, me: { id: '111@s.whatsapp.net' } })),
    'session-sub1/pre-key-1.json': Buffer.from('{}'),
    '.env': Buffer.from('SECRET=1'),
});

// Format detection — content, extension na
assert.strictEqual(bf.detectBackup(gzBuf).format, '.json.gz');
assert.strictEqual(bf.detectBackup(jsonBuf).format, '.json');
assert.strictEqual(bf.detectBackup(zipBuf).kind, 'plain');
assert.strictEqual(bf.detectBackup(zipDirect).kind, 'plain');
assert.throws(() => bf.detectBackup(Buffer.from('not a backup')), /backup না/);
assert.throws(() => bf.detectBackup(zlib.gzipSync(Buffer.from('{"x":1}'))), /backup না/);
assert.ok(bf.isBackupFileName('Mahiru-Backup-2026-12-14.json.gz'));
assert.ok(bf.isBackupFileName('AmarBot-Backup-x.bin'));
assert.ok(bf.isRestoreFileName('backup.zip'));

// Encrypted .bin + onner backup reject (ownership maintain)
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-restore-fmt-'));
fs.mkdirSync(path.join(root, 'session-sub1'), { recursive: true });
fs.writeFileSync(path.join(root, 'session-sub1/creds.json'), JSON.stringify({ registered: true, me: { id: '111@s.whatsapp.net' } }));
fs.writeFileSync(path.join(root, 'session-sub1/pre-key-1.json'), '{}');
fs.mkdirSync(path.join(root, 'data'), { recursive: true });
fs.writeFileSync(path.join(root, 'data/subbots.json'), JSON.stringify({ 1: { number: '111', name: 'Mine' }, 2: { number: '222', name: 'Other' } }));
const enc = ub.createUserBotBackup({ root, slot: 1, ownerTgId: '1001', includeSession: true });
assert.strictEqual(bf.detectBackup(enc.buffer).kind, 'encrypted');
assert.strictEqual(bf.detectBackup(makeZip({ 'AmarBot-Backup-x.bin': enc.buffer })).kind, 'encrypted', 'zip-e .bin unwrap');
assert.throws(() => ub.inspectUserBotBackup(enc.buffer, enc.key, { ownerTgId: '2002' }), /অন্য কারো/);

// Plain scoped restore: registry/pairing fire, .env/settings/main data na
const info = ub.inspectUserBotPlainBackup(gzBuf, { slot: 1 });
assert.strictEqual(info.format, '.json.gz');
assert.strictEqual(info.includeSession, false);
const r = ub.restoreUserBotPlainBackup(gzBuf, { root, slot: 1, ownerTgId: '1001' });
assert.strictEqual(r.includeSession, false);
const reg = JSON.parse(fs.readFileSync(path.join(root, 'data/subbots.json'), 'utf8'));
assert.strictEqual(reg[1].name, 'Mine');
assert.strictEqual(reg[2].name, 'Other', 'onno slot untouched');
assert.ok(!fs.existsSync(path.join(root, '.env')), '.env restore na');
assert.ok(!fs.existsSync(path.join(root, 'settings.js')), 'settings restore na (normal user)');
// Zip direct session restore
const r2 = ub.restoreUserBotPlainBackup(zipDirect, { root, slot: 1, ownerTgId: '1001' });
assert.strictEqual(r2.includeSession, true);
assert.ok(fs.existsSync(path.join(root, 'session-sub1/creds.json')));

// Owner plain inspect sob format
const backupCmd = require('../commands/backup');
assert.strictEqual(backupCmd.inspectBackupBuffer(gzBuf).kind, 'plain');
assert.strictEqual(backupCmd.inspectBackupBuffer(jsonBuf).format, '.json');
assert.strictEqual(backupCmd.inspectBackupBuffer(zipBuf).format, '.zip');
assert.strictEqual(backupCmd.inspectBackupBuffer(enc.buffer).kind, 'encrypted');

// Telegram flow: guest /restore -> .json.gz document -> confirm (pair/reject na)
const tc = require('../lib/telegramControl');
const stateFile = path.join(__dirname, '..', '.mahiru-backup', 'telegram-state.json');
const stateBefore = fs.existsSync(stateFile) ? fs.readFileSync(stateFile) : null;
(async () => {
    const sent = [];
    const fetchImpl = async (url, opts) => {
        const u = String(url);
        if (u.includes('/file/bot')) return { ok: true, arrayBuffer: async () => gzBuf.buffer.slice(gzBuf.byteOffset, gzBuf.byteOffset + gzBuf.length) };
        let body = {}; try { body = JSON.parse(opts.body || '{}'); } catch {}
        sent.push({ method: u.split('/').pop(), body });
        if (u.endsWith('/getFile')) return { ok: true, json: async () => ({ ok: true, result: { file_path: 'documents/backup.json.gz' } }) };
        return { ok: true, json: async () => ({ ok: true, result: { message_id: 7 } }) };
    };
    const deps = {
        config: { token: 't', chatId: '111', adminIds: ['111'] }, fetchImpl,
        subAdmins: {}, mainAdmins: [], subBotAdmins: [],
        subBots: {
            listSubBots: () => [{ slot: 1, status: 'empty' }],
            getSubBotSocket: () => null,
            ramInfo: () => ({ current: 0, maxSubBots: 5, canAdd: 5, usedMb: 200, limitMb: 4096 }),
        },
    };
    const msg = (m, from) => ({ message: { message_id: 5, from: { id: from }, chat: { id: from, type: 'private' }, ...m } });
    let res = await tc.handleTelegramUpdate(msg({ text: '/restore' }, 999), deps);
    assert.strictEqual(res.action, 'guest-restore-prompt');
    assert.ok(JSON.stringify(sent).includes('.json.gz'), 'screen-e format list');
    res = await tc.handleTelegramUpdate(msg({
        document: { file_id: 'f1', file_name: 'Mahiru-Backup-2026-12-14T10-02-09-956Z.json.gz', file_size: gzBuf.length },
    }, 999), deps);
    assert.strictEqual(res.action, 'mybackup-restore-confirm-prompt', 'json.gz confirm: ' + res.action);
    assert.ok(JSON.stringify(sent).includes('Confirm Restore'));
    assert.ok(!JSON.stringify(sent).includes('শুধু আমার Bot Backup file (.bin)'), 'bin-only reject nai');

    if (stateBefore) fs.writeFileSync(stateFile, stateBefore);
    else { try { fs.rmSync(stateFile, { force: true }); } catch {} }
    fs.rmSync(root, { recursive: true, force: true });
    console.log('RESTORE FORMATS CHECK PASS');
})().catch((e) => { console.error(e); process.exit(1); });
