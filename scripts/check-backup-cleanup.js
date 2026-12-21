const fs = require('fs'); const os = require('os'); const path = require('path');
const assert = require('assert');
const { cleanupLocalBackups, sendBackupToTelegram } = require('../lib/backupCleanup');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-bk-'));
const mk = (rel, content = 'x') => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content); };
mk('session/creds.json', '{}'); mk('session-sub1/creds.json', '{}'); mk('data/users.json', '{}');
mk('prepull-aa3899b-2026.tar.gz'); mk('backup-session-data-0905.tar.gz'); mk('archive.tar.gz');
mk('.mahiru-session-backups/session-1/creds.json', '{}');
mk('.mahiru-backup/session-archive-1/creds.json', '{}');
mk('.mahiru-backup/data/users.json', '{}'); mk('.mahiru-backup/baileys_store.json', '{}');
mk('.mahiru-backup/Mahiru-Backup-1.json.gz'); mk('.mahiru-backup/telegram-state.json', '{}');
mk('.mahiru-backup/last-backup.json', '{}'); mk('data/backups/old.json.gz'); mk('index.js');
const removed = cleanupLocalBackups(root);
for (const gone of ['prepull-aa3899b-2026.tar.gz', '.mahiru-backup/data', 'data/backups'])
    assert(!fs.existsSync(path.join(root, gone)), gone + ' thaka uchit na');
// Archived sessions never auto-delete (401 logout archive, rollback)
for (const keep of ['session/creds.json', 'session-sub1/creds.json', 'data/users.json', '.mahiru-backup/telegram-state.json', 'index.js',
    '.mahiru-session-backups/session-1/creds.json', '.mahiru-backup/session-archive-1/creds.json'])
    assert(fs.existsSync(path.join(root, keep)), keep + ' thakte hobe');
assert(removed.length >= 7);
(async () => {
    let sent = false;
    const ok = await sendBackupToTelegram(Buffer.from('x'), 'b.json.gz', 'cap',
        { BACKUP_TG_BOT_TOKEN: 't', BACKUP_TG_CHAT_ID: '1' },
        async () => { sent = true; return { ok: true }; });
    assert(ok && sent);
    assert.strictEqual(await sendBackupToTelegram(Buffer.from('x'), 'b', '', {}, async () => ({ ok: true })), false);
    console.log('check-backup-cleanup OK');
})();
