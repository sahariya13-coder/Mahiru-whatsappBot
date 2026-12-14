// Resend bug (Msk 2026-12-14 18:43): pairing Resend chap dile abar
// number chaito. Cause: canResend codeSent na hole false (first attempt
// fail / socket ready na), restart-e gate in-memory khali + pending
// registry delete. Expected: Resend = eki number-e notun code, number
// abar chaibe na. Edit Number alada button-ei number bodlabe.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const gate = require('../lib/pairingGate');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const NUM = '8801700000000';

// Number type korar por code ekhono na geleo Resend eki number-e cholbe
gate._resetForTests();
assert.strictEqual(gate.canResend('main'), false, 'number chara resend na');
gate.authorizePairing('main', NUM);
assert.strictEqual(gate.canResend('main'), true, 'number dewar por codeSent na holeo resend eki number-e');
assert.strictEqual(gate.authorizedNumber('main'), NUM);

// Restart: gate khali, kintu stored number thakle explicit Resend tap-e
// eki number reauthorize hobe, number abar chaibe na
gate._resetForTests();
assert.strictEqual(typeof gate.reauthorizeResend, 'function', 'reauthorizeResend ache');
assert.strictEqual(gate.reauthorizeResend('sub:1', NUM), NUM, 'stored number diye resend reauthorize');
assert.strictEqual(gate.canResend('sub:1'), true);
gate.assertPairingAllowed('sub:1', NUM);
assert.throws(() => gate.assertPairingAllowed('sub:1', '8801800000000'), /mismatch/, 'onno number resend-e na');
assert.strictEqual(gate.reauthorizeResend('sub:2', null), null, 'stored number na thakle null');
assert.strictEqual(gate.canResend('sub:2'), false);

// Hold thakle resend reauthorize-o bondho
process.env.MAHIRU_PAIRING_HOLD = '1';
gate._resetForTests();
assert.throws(() => gate.reauthorizeResend('main', NUM), /hold/);
delete process.env.MAHIRU_PAIRING_HOLD;

// Main Resend: stored number (gate/pairingInfo) thakle number prompt na
const tg = read('lib/telegramControl.js');
const mainResend = tg.split("if (action === 'pair_resend')")[1].split('return null;')[0];
assert.ok(mainResend.includes('pairingInfo.number'), 'main resend stored number use kore');
assert.ok(mainResend.includes('reauthorizeResend'), 'main resend reauthorize kore');
assert.ok(mainResend.indexOf('reauthorizeResend') < mainResend.indexOf('pair-resend-needs-number'),
    'number prompt shudhu stored number na thakle');

// Sub Resend: registry/tracked number diye, entry na thakleo fresh socket
const sub = read('lib/subBots.js');
const resendFn = sub.split('async function resendSubBotCode')[1].split('async function repairSubBot')[0];
assert.ok(resendFn.includes('reauthorizeResend'), 'sub resend stored number reauthorize kore');
assert.ok(resendFn.includes('readRegistry()'), 'sub resend registry number dekhe');
assert.ok(resendFn.includes('createSubSocket'), 'entry na thakle fresh socket-e resend');
assert.ok(!resendFn.includes('আবার add করো'), 'resend-e abar add/number chaibe na');

// Restart-e pending pairing registry delete hobe na (number/slot thakbe,
// auto socket/code hobe na — Resend tap-ei code)
const init = sub.split('async function initSubBots')[1].split('function getSubBotSocket')[0];
assert.ok(!/pending[\s\S]{0,200}delete reg\[slot\]/.test(init), 'pending registry restart-e delete na');

// Sub Resend screen: tracked number pass, code + number line, Copy keyboard
const subResend = tg.split("if (action.startsWith('subresend:'))")[1].split('sublogout:')[0];
assert.ok(subResend.includes('subPairState()'), 'tracked number resend-e pass hoy');
assert.ok(subResend.includes('pairingNumberLine'), 'code screen-e number line thake');
assert.ok(subResend.includes('subPairKeyboard'), 'Copy/Resend keyboard thake');

console.log('check-pairing-resend: all assertions passed');
