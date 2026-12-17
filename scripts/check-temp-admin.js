'use strict';
/* Temporary Admin assert (Msk 2026-12-15): group admin NA, shudhu
 * bot admin, somoy monmoto, meyad shesh-e auto remove, main/sub
 * alada, WhatsApp .tempadmin + Telegram control duijayga thekei. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-tempadmin-'));
process.env.MAHIRU_TEMP_ADMIN_FILE = path.join(tmp, 'temp-admin.json');

const ta = require('../lib/tempAdmin');
const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

// Somoy parse: monmoto jekono somoy
assert.strictEqual(ta.parseDuration('30m'), 30 * 60e3);
assert.strictEqual(ta.parseDuration('3h'), 3 * 3600e3);
assert.strictEqual(ta.parseDuration('1d'), 86400e3);
assert.strictEqual(ta.parseDuration('7d'), 7 * 86400e3);
assert.strictEqual(ta.parseDuration('90 minute'), 90 * 60e3);
assert.strictEqual(ta.parseDuration('2'), 2 * 3600e3, 'shudhu number = ghonta');
assert.strictEqual(ta.parseDuration('abc'), 0);
assert.strictEqual(ta.parseDuration('0h'), 0);
assert.strictEqual(ta.parseDuration('9999d'), 0, 'max cap nai');

// Add/list/isolation: main vs sub alada
const now = Date.now();
const e1 = ta.addTempAdmin('main', '8801711111111@s.whatsapp.net', ta.parseDuration('3h'), now);
assert(e1 && e1.expiresAt === now + 3 * 3600e3, 'main add hoilo na');
assert(ta.isTempAdmin('main', '8801711111111@s.whatsapp.net'), 'main-e temp admin na');
assert(!ta.isTempAdmin('sub-1', '8801711111111@s.whatsapp.net'), 'main temp admin sub-e geche');
ta.addTempAdmin('sub-1', '8801722222222@s.whatsapp.net', ta.parseDuration('30m'), now);
assert(ta.isTempAdmin({ __mahiruBotKind: 'sub', __mahiruSlot: 1 }, '8801722222222:5@s.whatsapp.net'), 'sub-e temp admin na');
assert(!ta.isTempAdmin('main', '8801722222222@s.whatsapp.net'), 'sub temp admin main-e geche');
assert(!ta.isTempAdmin('sub-2', '8801722222222@s.whatsapp.net'), 'sub temp admin onno sub-e geche');
assert.strictEqual(ta.listTempAdmins('main').length, 1);
assert(/ঘণ্টা/.test(ta.formatRemaining(now + 3 * 3600e3, now)), 'remaining format nai');

// Somoy bodlano: abar add dile notun meyad
ta.addTempAdmin('main', '8801711111111@s.whatsapp.net', ta.parseDuration('1d'), now);
assert.strictEqual(ta.listTempAdmins('main').length, 1, 'duplicate entry hoise');
assert.strictEqual(ta.listTempAdmins('main')[0].expiresAt, now + 86400e3, 'somoy update hoilo na');

// Remove
assert(ta.removeTempAdmin('sub-1', '8801722222222@s.whatsapp.net'));
assert(!ta.isTempAdmin('sub-1', '8801722222222@s.whatsapp.net'));
assert(!ta.removeTempAdmin('sub-1', '8801722222222@s.whatsapp.net'));

// Meyad shesh: sweep auto remove + alert-er list
ta.addTempAdmin('sub-3', '8801733333333@s.whatsapp.net', 60e3, now - 120e3);
assert(!ta.isTempAdmin('sub-3', '8801733333333@s.whatsapp.net'), 'meyad shesh-eo privilege ache');
const expired = ta.sweepExpired(now);
assert(expired.some(e => e.scope === 'sub-3' && e.jid.startsWith('8801733333333')), 'sweep expired ferot dilo na');
assert.strictEqual(ta.sweepExpired(now).length, 0, 'sweep double alert hobe');

// isOwner hook: temp admin sudo privilege pabe, group admin banano na
const isOwnerSrc = read('lib/isOwner.js');
assert(/tempAdmin\.isTempAdmin/.test(isOwnerSrc), 'isOwner-e temp admin check nai');
assert(!/groupParticipantsUpdate|promote/.test(read('lib/tempAdmin.js')), 'tempAdmin group admin banay');
const sudoSrc = read('commands/sudo.js');
assert(/tempadmin/.test(sudoSrc) && /group admin না/.test(sudoSrc), 'WhatsApp .tempadmin nai');
assert(/startsWith\('\.tempadmin'\)/.test(read('main.js')), 'main dispatch-e .tempadmin nai');

// Telegram control: main owner menu + sub home 23 + handler + pending
const tc = read('lib/telegramControl.js');
assert(/\['⏳ Temporary Admin','tempadmin'\]/.test(tc), 'Owner menu-te Temporary Admin nai');
assert(/⏳ Temporary Admin/.test(tc) && /subctx:' \+ slot \+ ':tempadmin/.test(tc), 'sub home tempadmin nai');
assert(/subtempadd/.test(tc) && /temp-admin-add/.test(tc) && /sub-temp-add/.test(tc), 'Telegram add flow nai');
assert(/sweepExpired/.test(tc) && /মেয়াদ শেষ/.test(tc), 'expiry alert nai');
const roles = read('lib/telegramRoles.js');
assert(/'tempadmin'/.test(roles) && /tempadmindel:/.test(roles), 'Bot Admin tempadmin dekhte parbe (owner-only na)');

// Help auto: WhatsApp help + Telegram help
assert(/tempadmin add \/ del \/ list/.test(read('commands/help.js')), 'WhatsApp Help-e tempadmin nai');
assert(/23\. ⏳ Temporary Admin/.test(read('lib/telegramHelp.js')), 'Telegram Help-e tempadmin nai');
assert(/tempadmin:/.test(read('lib/telegramHelp.js')), 'Telegram Help description nai');

// System command na (sub-e cholbe, sudo-r moto scoped)
const { isSystemCommand } = require('../lib/systemCommands');
assert(!isSystemCommand('.tempadmin add x 3h'), 'tempadmin system command hoise');

console.log('check-temp-admin: PASS');
