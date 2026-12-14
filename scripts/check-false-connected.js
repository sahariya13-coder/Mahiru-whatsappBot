'use strict';
// Pairing na hoileo login/connected dekhato (Msk 2026-12-14 19:11):
// pair success creds.registered=true kore connection open-er AGE (515
// restart majhe), ar requestPairingCode sock.user/creds.me bosay.
// Connected/login shudhu socket open + registered hoilei.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { isWaAuthenticated, connectedBotNumber, botNumberLine } = require('../lib/waAuth');
const gate = require('../lib/sessionGate');
const mk = (over = {}) => ({
  user: { id: '8801700000001:3@s.whatsapp.net' },
  authState: { creds: { registered: true, me: { id: '8801700000001:3@s.whatsapp.net' } } },
  ws: { readyState: 1 },
  __mahiruConnectionState: 'open',
  ...over,
});
assert.equal(isWaAuthenticated(mk()), true, 'open+registered = connected');
// Pairing pending: registered but not open yet -> NOT login/connected
for (const st of ['connecting', 'close', undefined]) {
  const s = mk({ __mahiruConnectionState: st });
  assert.equal(isWaAuthenticated(s), false, 'state ' + st);
  assert.equal(connectedBotNumber(s), null, 'no number state ' + st);
  assert.equal(botNumberLine('Main Bot', s), '📱 Main Bot: Not connected ❌');
  assert.equal(gate.isAuthenticated(s), false, 'gate state ' + st);
}
// Code generated, not registered, ws open -> NOT connected
const pairing = mk({ __mahiruConnectionState: 'connecting',
  authState: { creds: { registered: false, me: { id: '8801700000001@s.whatsapp.net' }, pairingCode: 'ABCD1234' } } });
assert.equal(isWaAuthenticated(pairing), false, 'pairing code != login');
assert.equal(gate.isAuthenticated(pairing), false);
assert.equal(gate.isAuthenticated(mk()), true, 'gate open+registered');
// Wiring: every display path uses the same truth, sub sock tracks state
const root = path.join(__dirname, '..');
const tc = fs.readFileSync(path.join(root, 'lib/telegramControl.js'), 'utf8');
assert.ok(!/sock\?\.user \? 'Connected/.test(tc), 'health/daily sock.user connected removed');
assert.ok(!tc.includes('const connected = !!deps.getSock?.()?.user;'), 'power screen false-connected removed');
assert.ok(!tc.includes('const connected = !!sock?.user;'), 'health alert false-connected removed');
const sb = fs.readFileSync(path.join(root, 'lib/subBots.js'), 'utf8');
assert.ok(sb.includes("sock.__mahiruConnectionState = connection"), 'sub sock tracks connection state');
assert.ok(sb.includes("live.status === 'connected' && !require('./waAuth').isWaAuthenticated(live.sock)"), 'sub status downgrade when not open');
const idx = fs.readFileSync(path.join(root, 'index.js'), 'utf8');
assert.ok(!idx.includes('const connected = !!activeSocket?.user;'), 'restart false-connected removed');
assert.ok(idx.includes("XeonBotInc.__mahiruConnectionState = 'connecting'"), 'main tracks connecting');
console.log('check-false-connected OK');
