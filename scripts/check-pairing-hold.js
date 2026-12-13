/**
 * Pairing-hold hard gate regression (Altare 2026-12-13 bypass):
 * hold ON at 15:24:50, delayed WhatsApp init at BOOT+186.5s created a
 * socket + pairing codes 15:28/15:31 despite MAHIRU_PAIRING_HOLD=1.
 * Simulates delayed init + reconnect timers under hold: the socket
 * factory must never be invoked, no pairing code may be generated.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const gate = require('../lib/pairingGate');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

(async () => {
    // --- Factory gate: delayed init + reconnect under hold ---
    let factoryCalls = 0;
    let codeCalls = 0;
    const fakeFactory = () => {
        factoryCalls++;
        return { requestPairingCode: async () => { codeCalls++; return 'ABCD1234'; } };
    };
    process.env.MAHIRU_PAIRING_HOLD = '1';
    gate._resetForTests();
    const gated = gate.gateSocketFactory(fakeFactory, 'main');
    // Delayed startup init firing long after boot (the BOOT+186s path):
    await new Promise((r) => setTimeout(r, 30));
    assert.throws(() => gated({}), (e) => gate.isHoldError(e), 'delayed init blocked');
    // Reconnect timer firing under hold (401/408 loop):
    await new Promise((r) => setTimeout(r, 30));
    assert.throws(() => gated({}), (e) => gate.isHoldError(e), 'reconnect blocked');
    assert.throws(() => gate.assertSocketAllowed('sub:1'), /hold/);
    assert.throws(() => gate.authorizePairing('main', '8801700000000'), /hold/);
    assert.strictEqual(factoryCalls, 0, 'Baileys factory never invoked under hold');
    assert.strictEqual(codeCalls, 0, 'no pairing code under hold');

    // --- Android install replacement must also refuse under hold ---
    const pm = require('../lib/pairingMode');
    const androidSock = {
        authState: { creds: { pairingEphemeralKeyPair: { public: Buffer.alloc(32, 1) }, noiseKey: { public: Buffer.alloc(32, 2) } } },
        query: async () => { codeCalls++; },
        ev: { emit() {} },
        requestPairingCode: async () => { codeCalls++; return 'NATIVE00'; },
    };
    pm.installAndroidPairingCode(androidSock, 'android');
    await assert.rejects(() => androidSock.requestPairingCode('8801700000000'), /hold/);
    assert.strictEqual(codeCalls, 0, 'android companion_hello never sent under hold');

    // --- Transfer startup: undownloadable bundle under hold != 'none' ---
    const transfer = require('../lib/sessionTransfer');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-hold-'));
    const st = await transfer.maybeImportOnStartup({
        root: tmp,
        env: { MAHIRU_PAIRING_HOLD: '1', MAHIRU_TRANSFER_TG_FILE_ID: 'X', MAHIRU_TRANSFER_KEY: Buffer.alloc(32).toString('base64') },
        log: () => {},
        download: async () => null, // bundle message deleted after 1st import
    });
    assert.strictEqual(st.status, 'pairing-hold', 'null download under hold stays blocked');
    const st2 = await transfer.maybeImportOnStartup({
        root: tmp, env: { MAHIRU_PAIRING_HOLD: '1' }, log: () => {},
    });
    assert.strictEqual(st2.status, 'pairing-hold');

    // --- Sub-bots: init/add/repair/restart/enable under hold ---
    const subBots = require('../lib/subBots');
    const list = await subBots.initSubBots({});
    assert.ok(Array.isArray(list), 'initSubBots returns list without restoring sockets');
    await assert.rejects(() => subBots.addSubBot('8801700000000'), /hold/);
    await assert.rejects(() => subBots.repairSubBot(1, 'android'), /hold/);
    await assert.rejects(() => subBots.restartSubBot(1), /hold/);
    await assert.rejects(() => subBots.pairSubBotWithNumber(1, '8801700000000'), /hold/);
    await assert.rejects(() => subBots.resendSubBotCode(1), /hold/);
    await assert.rejects(() => subBots.setSubBotEnabled(1, true), /hold/);

    // --- Hold OFF: factory works, number-first still enforced ---
    delete process.env.MAHIRU_PAIRING_HOLD;
    gate._resetForTests();
    const sock = gated({});
    assert.strictEqual(factoryCalls, 1);
    await assert.rejects(() => sock.requestPairingCode('8801700000000'), /number/);
    assert.strictEqual(codeCalls, 0, 'no code before number entry');
    gate.authorizePairing('main', '8801700000000');
    assert.strictEqual(await sock.requestPairingCode('8801700000000'), 'ABCD1234');
    assert.strictEqual(codeCalls, 1);

    // --- Source audit: every makeWASocket site is factory-gated ---
    for (const f of ['index.js', 'lib/subBots.js']) {
        const src = read(f);
        const sites = [...src.matchAll(/(?<!gateSocketFactory\()(?<!default: )\bmakeWASocket\(/g)].length;
        const gatedSites = [...src.matchAll(/gateSocketFactory\(makeWASocket/g)].length;
        assert.strictEqual(sites, 0, `${f}: ungated makeWASocket call remains`);
        assert.ok(gatedSites >= 1, `${f}: gated factory used`);
        assert.ok(src.includes('guardPairingCodeMethod'), `${f}: re-guard after android install`);
    }
    const index = read('index.js');
    for (const needle of [
        'Pairing hold ON — reconnect schedule hobe na',
        'Pairing hold ON — WhatsApp socket create hobe na',
        'Pairing hold ON — WhatsApp start hobe na',
        "assertSocketAllowed('main')", // restart + repair hooks
        'pairingHoldActive()) return null', // ensurePairingSocket
    ]) assert.ok(index.includes(needle), 'index.js gate: ' + needle);
    assert.ok(read('lib/telegramControl.js').includes("return 'reconnect-hold'"));
    assert.ok(read('lib/selfHealer.js').includes("!require('./pairingGate').pairingHoldActive()"));
    console.log('check-pairing-hold: all assertions passed');
})().catch((e) => { console.error(e); process.exit(1); });
