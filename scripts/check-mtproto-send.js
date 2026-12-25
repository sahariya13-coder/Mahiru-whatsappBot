'use strict';
// MTProto boro-file poth check (Msk 2026-12-25): env chara off,
// credential argv-te na giye env-e jay, send/download helper response,
// fail hole caller part fallback pabe (ok:false), python helper
// upload-only (no_updates + in-memory) kina.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const mt = require('../lib/mtprotoSend');

const env = { VC_API_ID: '12345', VC_API_HASH: 'hashvalue-abcdef', PATH: process.env.PATH };
assert.strictEqual(mt.mtprotoAvailable(env), true, 'VC env thakle available');
assert.strictEqual(mt.mtprotoAvailable({}), false, 'env na thakle off');
assert.strictEqual(mt.mtprotoAvailable({ CONTROL_TG_API_ID: '999', CONTROL_TG_API_HASH: 'x'.repeat(10) }), true,
    'control env override kaj kore');

function fakeSpawn(captured, reply) {
    return (cmd, args, opts) => {
        captured.cmd = cmd; captured.args = args; captured.env = opts.env;
        const child = new EventEmitter();
        child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
        child.kill = () => {};
        process.nextTick(() => {
            if (args[1] === 'download') fs.writeFileSync(args[3], Buffer.from('boro-backup-data'));
            child.stdout.emit('data', Buffer.from(JSON.stringify(reply) + '\n'));
            child.emit('exit', reply.ok ? 0 : 1);
        });
        return child;
    };
}

(async () => {
    const cap = {};
    const sent = await mt.sendDocumentMtproto({
        token: 'control-token-secret', chatId: '777',
        buffer: Buffer.alloc(1024, 7), fileName: 'Mahiru-Backup.json.gz',
        caption: '🛡️ Mahiru Backup', env,
        spawnImpl: fakeSpawn(cap, { ok: true, message_id: 42, file_id: 'FID1' }),
    });
    assert.strictEqual(sent.ok, true); assert.strictEqual(sent.messageId, 42); assert.strictEqual(sent.fileId, 'FID1');
    assert.strictEqual(cap.args[0].endsWith('send_file.py'), true);
    assert.strictEqual(cap.args[1], 'send');
    assert.ok(!cap.args.join(' ').includes('control-token-secret'), 'token argv-te na');
    assert.ok(!cap.args.join(' ').includes('hashvalue'), 'hash argv-te na');
    assert.strictEqual(cap.env.MT_BOT_TOKEN, 'control-token-secret', 'token env-e');
    assert.strictEqual(cap.env.MT_API_ID, '12345');
    assert.ok(String(cap.env.PYTHONPATH).includes('vc-pylibs'), 'pyrogram path ache');

    const cap2 = {};
    const failed = await mt.sendDocumentMtproto({
        token: 'control-token-secret', chatId: '777', buffer: Buffer.alloc(10),
        fileName: 'x.bin', env,
        spawnImpl: fakeSpawn(cap2, { ok: false, error: 'FloodWait hashvalue-abcdef' }),
    });
    assert.strictEqual(failed.ok, false, 'fail hole ok:false — part fallback');
    assert.ok(!failed.error.includes('hashvalue'), 'error-e credential redacted');

    const noEnv = await mt.sendDocumentMtproto({
        token: 't', chatId: '1', buffer: Buffer.alloc(10), fileName: 'x.bin', env: {},
        spawnImpl: () => { throw new Error('spawn howa uchit na'); },
    });
    assert.strictEqual(noEnv.ok, false, 'env na thakle spawn na, fallback');

    const cap3 = {};
    const buf = await mt.downloadFileMtproto({
        token: 'control-token-secret', fileId: 'FID1', env,
        spawnImpl: fakeSpawn(cap3, { ok: true, bytes: 16 }),
    });
    assert.strictEqual(buf.toString(), 'boro-backup-data', 'download buffer ferot');

    const py = fs.readFileSync(path.join(__dirname, '..', 'telegram-mtproto', 'send_file.py'), 'utf8');
    assert.ok(py.includes('no_updates=True'), 'upload-only: updates nebe na');
    assert.ok(py.includes('in_memory=True'), 'in-memory session: polling conflict nai');
    assert.ok(py.includes('send_document') && py.includes('download_media'));

    // Wiring: boro backup/file pothe MTProto age, part fallback pore.
    for (const f of ['lib/telegramControl.js', 'lib/backupCleanup.js', 'lib/selfHealer.js',
        'lib/sessionTransfer.js', 'lib/backupCard.js']) {
        const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
        assert.ok(src.includes('sendDocumentMtproto'), f + ' MTProto wired');
        assert.ok(src.includes('splitBuffer') || f === 'lib/backupCard.js', f + ' part fallback ache');
    }
    console.log('check-mtproto-send OK');
})().catch((e) => { console.error(e); process.exit(1); });
