const assert = require('assert');
const fs = require('fs');
const path = require('path');
const gate = require('../lib/pairingGate');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

// Startup/logout/archive paths: no auto request in index.js
const index = read('index.js');
assert.ok(!/\.requestPairingCode\(/.test(index), 'index.js must never call requestPairingCode');
assert.ok(index.includes('const shouldRequestPairingCode = false'));
assert.ok(!index.includes('saved number diye code'));

// Gate: no authorization -> blocked; explicit number -> allowed
gate._resetForTests();
assert.throws(() => gate.assertPairingAllowed('main', '8801700000000'));
assert.strictEqual(gate.canResend('main'), false);
gate.authorizePairing('main', '8801700000000');
gate.assertPairingAllowed('main', '8801700000000');
assert.throws(() => gate.assertPairingAllowed('main', '8801800000000'), /mismatch/);
assert.strictEqual(gate.canResend('main'), true, 'number dewar por resend eki number-e (codeSent na holeo)');
gate.markCodeSent('main');
assert.strictEqual(gate.canResend('main'), true);
gate.clearPairing('main'); // cancel
assert.throws(() => gate.assertPairingAllowed('main', '8801700000000'));
assert.strictEqual(gate.canResend('main'), false);

// Hold blocks even explicit flow
process.env.MAHIRU_PAIRING_HOLD = '1';
assert.throws(() => gate.authorizePairing('main', '8801700000000'), /hold/);
delete process.env.MAHIRU_PAIRING_HOLD;

// Sub-bot repair prepares only; code paths are gate-guarded
const sub = read('lib/subBots.js');
assert.ok(sub.includes('needsNumber: true'));
assert.ok(!/repairSubBot[\s\S]*?requestPairingCode[\s\S]*?pairSubBotWithNumber/.test(sub.split('async function pairSubBotWithNumber')[0].split('async function repairSubBot')[1] || ''));
for (const f of ['lib/subBots.js', 'lib/telegramControl.js']) {
    const src = read(f);
    const calls = [...src.matchAll(/\.requestPairingCode\(/g)].length;
    const guards = [...src.matchAll(/assertPairingAllowed|canResend/g)].length;
    assert.ok(guards >= calls, `${f}: every code call gate-guarded (${calls} calls, ${guards} guards)`);
}
const tg = read('lib/telegramControl.js');
assert.ok(!tg.includes('Saved Number diye Pair'));
assert.ok(tg.includes("pendingInput = { kind: 'pair-number' }"));
console.log('check-pairing-gate: all assertions passed');
