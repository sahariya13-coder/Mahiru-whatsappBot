'use strict';
// Automatic backup file dine ekbar (Msk 2026-12-14 20:39-20:41):
// update / re-pair / pairing-mode change / restore safety — gate,
// Asia/Dhaka date. Scheduled daily EXEMPT (Msk 2026-12-15): raat
// 12:00 AM daily age automatic backup hoileo ashbei.
// Manual Backup button-e gate nai.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const gate = require('../lib/autoBackupGate');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-backup-'));
const file = path.join(tmp, 'marker.json');
// Dhaka date key: 2026-12-14T19:00Z = 15 Dec 01:00 Dhaka
assert.strictEqual(gate.dhakaDateKey(new Date('2026-12-14T19:00:00Z')), '2026-12-15');
assert.strictEqual(gate.dhakaDateKey(new Date('2026-12-14T10:00:00Z')), '2026-12-14');

const day1 = new Date('2026-12-14T10:00:00Z'); // 14 Dec 4 PM Dhaka
const day1Late = new Date('2026-12-14T17:30:00Z'); // 14 Dec 11:30 PM Dhaka
const day2 = new Date('2026-12-14T19:00:00Z'); // 15 Dec Dhaka
assert.strictEqual(gate.autoBackupAlreadySentToday('main', day1, file), false, 'first time sends');
gate.markAutoBackupSent('main', 'update', day1, file);
assert.strictEqual(gate.autoBackupAlreadySentToday('main', day1Late, file), true, 'same Dhaka day skip');
assert.strictEqual(gate.autoBackupAlreadySentToday('main', day2, file), false, 'next Dhaka day sends again');
// Scope alada: sub owner-er safety backup owner-er karone skip na
assert.strictEqual(gate.autoBackupAlreadySentToday('sub:1', day1, file), false, 'sub scope separate');
gate.markAutoBackupSent('sub:1', 're-pair', day1, file);
assert.strictEqual(gate.autoBackupAlreadySentToday('sub:1', day1Late, file), true);
assert.strictEqual(gate.autoBackupAlreadySentToday('sub:2', day1, file), false, 'other slot separate');

// Sob automatic jaygay gate ache
const upd = read('commands/update.js');
assert.ok(upd.includes("autoBackupAlreadySentToday('main')"), 'update gate');
assert.ok(upd.includes("markAutoBackupSent('main', 'update')"), 'update mark after send');
assert.ok(upd.includes('preBackup.skipped'), 'update skipped message');
const tg = read('lib/telegramControl.js');
assert.ok(tg.includes("doBackup({ source: 're-pair'"), 're-pair/pairing-mode gate');
assert.ok(tg.includes("doBackup({ source: 'full-restore' })"), 'full restore safety gate');
assert.ok(tg.includes("markAutoBackupSent('sub:' + slot, 'my-restore')"), 'my restore safety gate');
assert.ok(tg.includes("markAutoBackupSent('main', 'scheduled')"), 'scheduled mark after send');
// Scheduled daily exempt: gate check scheduled block-e nai
assert.ok(!tg.includes("extra.getBackupSchedule().hour !== 0 &&\n        !require('./autoBackupGate')"), 'scheduled daily gate exempt');
// Manual Backup button gate chara
assert.ok(tg.includes('await doBackup(); await send(\'✅ Normal Backup'), 'manual backup no gate');
const bk = read('commands/backup.js');
assert.ok(bk.includes("markAutoBackupSent('main', 'daily')"), 'daily mark after send');
// Daily exempt: midnight daily-te skip gate nai, age backup hoileo ashbe
assert.ok(!bk.includes('Daily backup skip'), 'daily gate exempt — no skip');
assert.ok(bk.includes('Daily exempt (Msk 2026-12-15)'), 'daily exempt documented');
assert.ok(bk.includes("markAutoBackupSent('main', 'pre-restore')"), 'pre-restore gate');
// Help-e rule ache
assert.ok(read('lib/telegramHelp.js').includes('দিনে একবারই আসবে'), 'help rule');
assert.ok(read('lib/telegramHelp.js').includes('Daily auto backup আগে backup হইলেও সবসময় আসবে'), 'help daily exempt');
console.log('check-auto-backup-once OK');
