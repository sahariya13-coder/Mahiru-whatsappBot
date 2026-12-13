const assert = require('assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const g = require('../lib/sessionGate');
// False-connected: sock.user present but creds unregistered -> NOT auth
assert.strictEqual(g.isAuthenticated({ user: { id: '1@s.whatsapp.net' }, authState: { creds: { registered: false } } }), false);
assert.strictEqual(g.isAuthenticated({ user: { id: '1@s.whatsapp.net' }, authState: { creds: { registered: true } } }), true);
assert.strictEqual(g.isAuthenticated(null), false);
assert.strictEqual(g.isAuthenticated({}), false);
// Session dir check
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sess-'));
assert.strictEqual(g.isAuthenticated({ user: { id: 'x' } }, dir), false);
fs.writeFileSync(path.join(dir, 'creds.json'), JSON.stringify({ registered: true }));
assert.strictEqual(g.isAuthenticated({ user: { id: 'x' } }, dir), true);
// Safe screens stay open, WA actions gated
for (const a of ['menu','status','logs20','backup','pair','pair_resend','subbots','substatus:1','x:backupmenu','nav:back']) assert.ok(g.isSafeAction(a), a);
for (const a of ['wa','inbox','groups:0','wagroups:0','broadcast','fwd:reply:1','x:animu:pat','x:pick:send:0','ngleave:1','subctx:1:groups','subctx:1:wa']) assert.ok(g.isWhatsAppDependent(a), a);
assert.ok(g.isSafeAction('subctx:1:menu'));
// Hold prompt: restriction, no code promise
process.env.MAHIRU_PAIRING_HOLD = '1';
assert.ok(/restriction/.test(g.pairingPromptText()));
delete process.env.MAHIRU_PAIRING_HOLD;
assert.ok(/Pair button/.test(g.pairingPromptText()));
// Wiring present
const root = path.join(__dirname, '..');
const tg = fs.readFileSync(path.join(root, 'lib/telegramControl.js'), 'utf8');
assert.ok(tg.includes("require('./sessionGate')"), 'telegram gate wired');
assert.ok(tg.includes("'session-gate'"), 'gate return wired');
assert.ok(!tg.includes("if (sock.user) { setPairingInfo({ requesting: false })"), 'false-connected pair check removed');
const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
assert.ok(main.includes("require('./lib/sessionGate')"), 'whatsapp command gate wired');
console.log('check-session-gate: all assertions passed');
