const assert = require('assert');
const fs = require('fs');
const { backupCaption, fmtSize } = require('../lib/backupCard');
const cap = backupCaption('🛡️ Pre-Update Backup', Buffer.alloc(792600));
assert.match(cap, /^🛡️ Pre-Update Backup\n📏 774.0 KB\n🕒 \d{1,2} [A-Z][a-z]{2} \d{4}, \d{1,2}:\d{2} (AM|PM)$/);
assert.ok(!cap.includes('.json.gz'), 'filename must not duplicate in caption');
assert.strictEqual(fmtSize(2048), '2.0 KB');
for (const f of ['commands/update.js','lib/telegramControl.js','lib/backupCleanup.js','commands/backup.js']) {
    const src = fs.readFileSync(f, 'utf8');
    assert.ok(!/caption[^\n]*📁[^\n]*fileName/.test(src), f + ' caption duplicates filename');
    assert.ok(!src.includes('Restore korte parba'), f + ' filler');
}
assert.ok(fs.readFileSync('commands/update.js','utf8').includes('sendBackupCard'));
console.log('check-backup-card OK');
