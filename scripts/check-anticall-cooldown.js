'use strict';
/* Anticall cooldown regression (Msk 2026-12-17 screenshot):
 * ekই caller bar bar call dile message 1 ghontay ekbar,
 * reject protibar (handler-e claim-er age reject — source assert).
 * Main/sub alada file, restart-eo mone thake (file theke pore). */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'anticall-cd-'));
process.env.MAHIRU_ANTICALL_COOLDOWN_FILE = path.join(tmp, 'data', 'anticall-cooldown.json');
const cd = require('../lib/anticallCooldown');
const t0 = 1797500000000;
const A = '8801000000001@s.whatsapp.net';
const B = '8801000000002@s.whatsapp.net';

assert.strictEqual(cd.COOLDOWN_MS, 60 * 60 * 1000, 'cooldown 1 ghonta na');
assert.strictEqual(cd.claimAnticallNotice('main', A, t0), true, 'prothom call-e message jabe na');
assert.strictEqual(cd.claimAnticallNotice('main', A, t0 + 60000), false, 'porer call-e abar message');
assert.strictEqual(cd.claimAnticallNotice('main', A, t0 + 59 * 60 * 1000), false, '59 minute-e abar message');
assert.strictEqual(cd.claimAnticallNotice('main', B, t0 + 60000), true, 'onno caller message pabe na');
assert.strictEqual(cd.claimAnticallNotice('main', A, t0 + cd.COOLDOWN_MS), true, 'cooldown seshe abar jabe na');
// Device suffix alada holeo ekই caller
assert.strictEqual(cd.claimAnticallNotice('main', '8801000000001:5@s.whatsapp.net', t0 + cd.COOLDOWN_MS + 1000), false, 'device jid alada caller hoye gelo');
// Sub alada: main-e claim thakleo sub-e prothombar jabe, file alada
assert.strictEqual(cd.claimAnticallNotice('sub:7', A, t0 + 60000), true, 'sub main-er cooldown pelo');
assert.strictEqual(cd.claimAnticallNotice('sub:7', A, t0 + 120000), false, 'sub-e abar message');
assert.strictEqual(cd.claimAnticallNotice('sub:8', A, t0 + 120000), true, 'onno sub cooldown pelo');
assert(fs.existsSync(path.join(tmp, 'data', 'anticall-cooldown.json')), 'main file nai');
assert(fs.existsSync(path.join(tmp, 'data', 'sub-7', 'anticall-cooldown.json')), 'sub-7 file nai');
assert(fs.existsSync(path.join(tmp, 'data', 'sub-8', 'anticall-cooldown.json')), 'sub-8 file nai');
// Send fail hole release -> porer call-e abar try
cd.releaseAnticallNotice('sub:8', A);
assert.strictEqual(cd.claimAnticallNotice('sub:8', A, t0 + 180000), true, 'release-er por claim na');
// Wiring: tin jaygay-i claim, reject claim-er age
const root = path.join(__dirname, '..');
for (const [file, scope] of [['index.js', "'main'"], ['lib/subBots.js', "'sub:' + slot"]]) {
    const src = fs.readFileSync(path.join(root, file), 'utf8');
    assert(src.includes('claimAnticallNotice(' + scope), file + ' cooldown wiring nai');
    assert(!src.includes('antiCallNotified'), file + ' purano 60s set roye geche');
}
const sub = fs.readFileSync(path.join(root, 'lib', 'subBots.js'), 'utf8');
assert.strictEqual((sub.match(/claimAnticallNotice\('sub:' \+ slot/g) || []).length, 1, 'sub ektai call handler-e cooldown na'); // 2026-12-24 duplicate handler sorano
console.log('check-anticall-cooldown OK');
