'use strict';
// Pairing-complete login (Msk 2026-12-14 18:56): code WhatsApp-e dewar
// por login hoy na, 401 error. Cause: sub-bot-e main-er sessionGuard
// chilo na — entry.registered update hoto na bole pair-success-er por
// 515/401 close-e just-paired session delete hoye jeto; creds save race;
// implicit Android mode resume-e legacy web flip.
// + time-format live error: repo import thik, zip overlay stale
// file rekhe dito; ekhon stale code archive hoy, error report-e caller
// file/line ashe.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const sub = fs.readFileSync(path.join(__dirname, '..', 'lib', 'subBots.js'), 'utf8');
const idx = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
const tc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');
const upd = fs.readFileSync(path.join(__dirname, '..', 'commands', 'update.js'), 'utf8');

const { _planSubClose } = require('../lib/subBots');
assert.deepStrictEqual(_planSubClose({ code: 515, registered: true }).action, 'reconnect');
assert.strictEqual(_planSubClose({ code: 515, registered: true }).delayMs, 1000, '515 fast reconnect');
assert.strictEqual(_planSubClose({ code: 401, registered: false }).action, 'pairing-failed', 'never registered 401 = pairing failed');
assert.strictEqual(_planSubClose({ code: 401, registered: true, consecutive401: 0 }).action, 'reconnect', 'just-paired 401 delete na, retry');
assert.strictEqual(_planSubClose({ code: 401, registered: true, consecutive401: 2 }).action, 'reconnect');
assert.strictEqual(_planSubClose({ code: 401, registered: true, consecutive401: 3 }).action, 'archive', 'retry seshe archive, delete na');
assert.strictEqual(_planSubClose({ code: 428, registered: true }).action, 'reconnect');
assert.strictEqual(_planSubClose({ code: 403, registered: true }).action, 'forbidden', 'sub 403 loop bondho');

assert.ok(sub.includes('if (state.creds.registered) entry.registered = true'), 'creds.update entry registered update');
assert.ok(sub.includes('entry.credsSavePromise'), 'sub creds save tracked');
assert.ok(sub.includes('const registeredNow = !!(entry.registered || state.creds.registered || diskCreds?.registered)'), 'close-e disk+memory registered check');
assert.ok(sub.includes("plan.action === 'archive'"), 'registered logout archive path');
assert.ok(sub.includes('archiveSessionDir(slotDir(slot), ROOT'), 'paired session hard-delete na');
assert.ok((sub.match(/persistPairingMode\(slot\)/g) || []).length >= 4, 'add/resend/pair mode persist');
assert.ok(tc.includes('pm.setPairingMode(pm.getPairingMode())'), 'main pairing mode persist');
assert.ok(idx.includes('__mahiruCredsSavePromise'), 'main creds save tracked');
assert.ok(idx.includes('caller frame'), 'error report caller file/line fallback');
assert.ok(upd.includes('pruneStaleCodeFiles(srcRoot, root)'), 'zip update stale prune');

// pruneStaleCodeFiles behaviour on temp dirs
const { pruneStaleCodeFiles } = require('../commands/update');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-stale-'));
const src = path.join(tmp, 'src'), dest = path.join(tmp, 'dest');
for (const d of ['lib', 'commands']) {
    fs.mkdirSync(path.join(src, d), { recursive: true });
    fs.mkdirSync(path.join(dest, d), { recursive: true });
}
fs.writeFileSync(path.join(src, 'lib', 'keep.js'), 'x');
fs.writeFileSync(path.join(dest, 'lib', 'keep.js'), 'old');
fs.writeFileSync(path.join(dest, 'lib', 'stale.js'), 'staleCode()');
fs.writeFileSync(path.join(dest, 'commands', 'gone.js'), 'x');
fs.writeFileSync(path.join(dest, 'lib', 'data.json'), '{}');
const pruned = pruneStaleCodeFiles(src, dest).sort();
assert.deepStrictEqual(pruned, ['commands/gone.js', 'lib/stale.js']);
assert.ok(fs.existsSync(path.join(dest, 'lib', 'keep.js')), 'current file thake');
assert.ok(fs.existsSync(path.join(dest, 'lib', 'data.json')), 'non-js thake');
assert.ok(!fs.existsSync(path.join(dest, 'lib', 'stale.js')), 'stale sore geche');
const archived = fs.readdirSync(path.join(dest, '.mahiru-backup'));
assert.strictEqual(archived.length, 1, 'stale archive folder');
assert.ok(fs.existsSync(path.join(dest, '.mahiru-backup', archived[0], 'lib', 'stale.js')), 'stale archive-e ache, delete na');
fs.rmSync(tmp, { recursive: true, force: true });

console.log('check-pairing-complete OK');
