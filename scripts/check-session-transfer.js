const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const transfer = require('../lib/sessionTransfer');

function fakeHost() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-transfer-'));
    fs.mkdirSync(path.join(root, 'session'), { recursive: true });
    fs.mkdirSync(path.join(root, 'data'), { recursive: true });
    fs.writeFileSync(path.join(root, 'session', 'creds.json'),
        JSON.stringify({ registered: true, me: { id: 'fake' }, noiseKey: 'FAKE' }));
    fs.writeFileSync(path.join(root, 'session', 'pre-key-1.json'), JSON.stringify({ fake: 1 }));
    fs.writeFileSync(path.join(root, 'session', 'session-fake.json'), JSON.stringify({ fake: 2 }));
    fs.writeFileSync(path.join(root, 'data', 'pairing-mode.json'), JSON.stringify({ mode: 'android' }));
    fs.writeFileSync(path.join(root, 'data', 'owner.json'), JSON.stringify({ fake: true }));
    fs.writeFileSync(path.join(root, 'settings.js'), 'module.exports = {};');
    fs.writeFileSync(path.join(root, '.env'), 'SECRET=should-not-transfer');
    return root;
}

(async () => {
    const src = fakeHost();
    const dst = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-transfer-dst-'));
    fs.mkdirSync(path.join(dst, 'session'), { recursive: true }); // empty, like Altare

    const { bundle, key, header } = transfer.createBundle({ root: src });
    assert(header.fileCount >= 5, 'bundle file count');
    assert(!bundle.toString('latin1').includes('should-not-transfer'), '.env must not be in bundle');
    assert(!bundle.toString('latin1').includes('FAKE'), 'session plaintext must not leak');

    // Wrong key aborts, writes nothing.
    assert.throws(() => transfer.importBundle(bundle, { root: dst, key: Buffer.alloc(32, 9) }), /Decrypt fail/);
    assert.strictEqual(fs.readdirSync(path.join(dst, 'session')).length, 0, 'wrong key wrote files');

    // Corrupt bundle aborts.
    const corrupt = Buffer.from(bundle);
    corrupt[corrupt.length - 5] ^= 0xff;
    assert.throws(() => transfer.importBundle(corrupt, { root: dst, key }), /Decrypt fail|hash/);

    // Roundtrip.
    const result = transfer.importBundle(bundle, { root: dst, key });
    assert.strictEqual(result.status, 'imported');
    const creds = JSON.parse(fs.readFileSync(path.join(dst, 'session', 'creds.json'), 'utf8'));
    assert.strictEqual(creds.registered, true);
    assert(fs.existsSync(path.join(dst, 'session', 'pre-key-1.json')));
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dst, 'data', 'pairing-mode.json'), 'utf8')).mode, 'android');
    assert(!fs.existsSync(path.join(dst, '.env')), '.env must not be imported');

    // Re-import same bundle is a no-op; different bundle over live session aborts.
    assert.strictEqual(transfer.importBundle(bundle, { root: dst, key }).status, 'already-imported');
    const second = transfer.createBundle({ root: src });
    assert.throws(() => transfer.importBundle(second.bundle, { root: dst, key: second.key }), /already registered/);

    // Unregistered session cannot export.
    const bad = fakeHost();
    fs.writeFileSync(path.join(bad, 'session', 'creds.json'), JSON.stringify({ registered: false }));
    assert.throws(() => transfer.createBundle({ root: bad }), /registered na/);

    // Source-stop marker.
    transfer.writeSourceStopMarker(header.bundleId, src);
    assert.strictEqual(transfer.sourceStopActive(src), true);
    const stopped = await transfer.maybeImportOnStartup({ root: src, env: {}, log: () => {} });
    assert.strictEqual(stopped.status, 'source-stopped');

    // Startup import via env URL is covered by importBundle; no-env = none.
    const none = await transfer.maybeImportOnStartup({ root: dst, env: {}, log: () => {} });
    assert.strictEqual(none.status, 'none');


    // --- Data-only cutover (dead session, all persistent data) ---
    const src2 = fakeHost();
    fs.writeFileSync(path.join(src2, 'session', 'creds.json'), JSON.stringify({ registered: false }));
    fs.mkdirSync(path.join(src2, '.mahiru-session-backups', 'session-dead1'), { recursive: true });
    fs.writeFileSync(path.join(src2, '.mahiru-session-backups', 'session-dead1', 'creds.json'),
        JSON.stringify({ registered: true, me: { id: 'fake@s.whatsapp.net' }, platform: 'android', noiseKey: 'DEADKEY' }));
    fs.mkdirSync(path.join(src2, '.mahiru-backup'), { recursive: true });
    fs.writeFileSync(path.join(src2, '.mahiru-backup', 'old.tar.gz'), Buffer.from([1,2,3]));
    fs.writeFileSync(path.join(src2, 'baileys_store.json'), '{"chats":[]}');
    fs.writeFileSync(path.join(src2, 'data', 'media-note.bin'), Buffer.from([9,9,9])); // allData keeps it
    fs.mkdirSync(path.join(src2, 'data', 'cache'), { recursive: true });
    fs.writeFileSync(path.join(src2, 'data', 'cache', 'junk.json'), '{}');
    fs.mkdirSync(path.join(src2, 'session-sub1'), { recursive: true });
    fs.writeFileSync(path.join(src2, 'session-sub1', 'creds.json'), JSON.stringify({ registered: true, me: { id: 'sub' } }));

    let uploads = 0;
    const mockUpload = async () => { uploads++; return { fileId: 'FILEID' + uploads, messageId: 42 + uploads }; };
    const exp = await transfer.runExportOnStartup({
        root: src2, env: { MAHIRU_TRANSFER_EXPORT: '1' }, log: () => {}, upload: mockUpload,
    });
    assert.strictEqual(exp.status, 'exported');
    assert.strictEqual(uploads, 1);
    const resultFile = JSON.parse(fs.readFileSync(path.join(src2, 'transfer-result.json'), 'utf8'));
    assert(resultFile.key && resultFile.file_id === 'FILEID1' && resultFile.sha256 && resultFile.size > 0);
    assert.strictEqual(transfer.sourceStopActive(src2), true);
    // Idempotent: no re-upload.
    const exp2 = await transfer.runExportOnStartup({
        root: src2, env: { MAHIRU_TRANSFER_EXPORT: '1' }, log: () => {}, upload: mockUpload,
    });
    assert.strictEqual(exp2.status, 'export-already-done');
    assert.strictEqual(uploads, 1);
    // Force re-uploads.
    const exp3 = await transfer.runExportOnStartup({
        root: src2, env: { MAHIRU_TRANSFER_EXPORT: '1', MAHIRU_TRANSFER_EXPORT_FORCE: '1' }, log: () => {}, upload: mockUpload,
    });
    assert.strictEqual(exp3.status, 'exported');
    assert.strictEqual(uploads, 2);

    // Import the data-only bundle on a fresh host via hold mode.
    const bundle2 = transfer.createBundle({ root: src2, includeSession: false, allData: true });
    const dst2 = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-transfer-dst2-'));
    const holdRes = await transfer.maybeImportOnStartup({
        root: dst2,
        env: { MAHIRU_PAIRING_HOLD: '1', MAHIRU_TRANSFER_TG_FILE_ID: 'X', MAHIRU_TRANSFER_KEY: bundle2.key.toString('base64') },
        log: () => {},
        download: async () => ({ bundle: bundle2.bundle, source: 'telegram' }),
    });
    assert.strictEqual(holdRes.status, 'pairing-hold');
    assert.strictEqual(holdRes.importStatus, 'imported');
    assert(!fs.existsSync(path.join(dst2, 'session', 'creds.json')), 'dead session must not import');
    assert(fs.existsSync(path.join(dst2, 'data', 'media-note.bin')), 'allData file missing');
    assert(!fs.existsSync(path.join(dst2, 'data', 'cache', 'junk.json')), 'cache must be excluded');
    assert(fs.existsSync(path.join(dst2, '.mahiru-backup', 'old.tar.gz')));
    assert(fs.existsSync(path.join(dst2, 'baileys_store.json')));
    assert(fs.existsSync(path.join(dst2, 'session-sub1', 'creds.json')));
    assert(!fs.existsSync(path.join(dst2, '.env')));
    // Dead archive creds marked exhausted -> sessionGuard will not restore.
    const guard = require('../lib/sessionGuard');
    const deadCreds = JSON.parse(fs.readFileSync(path.join(dst2, '.mahiru-session-backups', 'session-dead1', 'creds.json'), 'utf8'));
    assert.strictEqual(guard.isCredsExhausted(deadCreds, guard.readGuardState(dst2)), true, 'dead archive not exhausted');
    const plan = guard.planArchiveRestore({
        sessionClass: 'empty', candidates: guard.listArchiveCandidates(dst2),
        mode: 'android', restoreMarker: null, guardState: guard.readGuardState(dst2),
    });
    assert.notStrictEqual(plan.action, 'restore', 'dead archive would auto-restore');

    // Hold with nothing to import still holds.
    const holdOnly = await transfer.maybeImportOnStartup({
        root: dst2, env: { MAHIRU_PAIRING_HOLD: '1' }, log: () => {},
    });
    assert.strictEqual(holdOnly.status, 'pairing-hold');

    // Path traversal / secret guards.
    assert.strictEqual(transfer.safeRelPath('../etc/passwd'), null);
    assert.strictEqual(transfer.safeRelPath('data/../../.env'), null);
    assert.strictEqual(transfer.safeRelPath('data/.env'), null);
    assert.strictEqual(transfer.safeRelPath('node_modules/x.js'), null);
    assert.strictEqual(transfer.safeRelPath('transfer-result.json'), null);
    assert.strictEqual(transfer.safeRelPath('.mahiru-backup/a.tar.gz'), '.mahiru-backup/a.tar.gz');

    console.log('check-session-transfer: PASS');
})().catch((error) => { console.error(error); process.exit(1); });
