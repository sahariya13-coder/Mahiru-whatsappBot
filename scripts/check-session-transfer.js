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

    console.log('check-session-transfer: PASS');
})().catch((error) => { console.error(error); process.exit(1); });
