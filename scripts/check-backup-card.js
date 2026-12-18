const assert = require('assert');
const fs = require('fs');
const { backupCaption, fmtSize, sendBackupCard } = require('../lib/backupCard');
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

// Raw HTML regression (Msk screenshot 2026-12-19 raat 12:00): daily
// backup + inbox document rich card-e giye <h2>/<figure>/tg-button
// raw lekha eshechilo, file ashe nai. Document ekhon classic
// sendDocument-e asol file, caption plain + sohoj tarikh.
(async () => {
    const tc = require('../lib/telegramControl');
    const src = fs.readFileSync('lib/telegramControl.js', 'utf8');
    assert.ok(!src.includes('tg://document'), 'document placeholder rich card-e na');
    let richFetch = 0;
    await assert.rejects(tc.sendRichMedia(async () => { richFetch++; throw new Error('should not fetch'); },
        'tok', '1', { buffer: Buffer.from('x'), type: 'document', caption: 'c', fileName: 'a.json.gz' }),
        /unsupported type: document/);
    assert.strictEqual(richFetch, 0, 'document rich path-e fetch-i hobe na');
    assert.strictEqual(tc.plainTextFromHtml('<h2>Backup</h2><hr><ul><li>1.2 MB</li></ul>'),
        'Backup\n\n1.2 MB');
    const calls = [];
    const fetchImpl = async (url, opts) => { calls.push([url, opts]);
        return { ok: true, json: async () => ({ ok: true, result: { message_id: 7 } }) }; };
    await sendBackupCard(fetchImpl, 'tok', '42',
        { buffer: Buffer.alloc(1200000), fileName: 'Mahiru-Backup-x.json.gz', title: '💾 Mahiru দৈনিক Backup' });
    assert.strictEqual(calls.length, 1, 'ekta-i call: classic sendDocument');
    assert.match(calls[0][0], /\/sendDocument$/);
    const form = calls[0][1].body;
    const caption = form.get('caption');
    assert.ok(!/[<>]/.test(caption), 'caption-e raw HTML na: ' + caption);
    assert.match(caption, /\d{1,2} [A-Z][a-z]{2} \d{4}, \d{1,2}:\d{2} (AM|PM)/, 'sohoj tarikh');
    const doc = form.get('document');
    assert.ok(doc && doc.size === 1200000 && doc.name === 'Mahiru-Backup-x.json.gz', 'asol file document');
    assert.strictEqual(form.get('parse_mode'), null, 'caption plain, parse_mode na');
    console.log('check-backup-card OK');
})().catch(e => { console.error(e); process.exit(1); });
