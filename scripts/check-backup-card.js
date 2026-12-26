const assert = require('assert');
const fs = require('fs');
const { backupCaption, fmtSize, fmtCount, backupFileName, sendBackupCard } = require('../lib/backupCard');
const cap = backupCaption('🛡️ Pre-Update Backup', Buffer.alloc(792600));
assert.match(cap, /^🛡️ Pre-Update Backup\n📏 774.0 KB\n🕒 \d{1,2} [A-Z][a-z]{2} \d{4}, \d{1,2}:\d{2} (AM|PM)$/);
assert.ok(!cap.includes('.json.gz'), 'filename must not duplicate in caption');
assert.strictEqual(fmtSize(2048), '2.0 KB');
// Compact songkhya + sohoj tarikher file name (Msk 2026-12-26)
assert.strictEqual(fmtCount(13118), '13.1K');
assert.strictEqual(fmtCount(999), '999');
assert.strictEqual(fmtCount(1500000), '1.5M');
assert.strictEqual(fmtCount(2000000000), '2B');
assert.strictEqual(backupFileName('AmarBot-Backup', '.bin', new Date('2026-12-26T06:36:00Z')),
    'AmarBot-Backup-26-Dec-2026-12-36-PM.bin');
const bf = require('../lib/backupFormats');
assert.ok(bf.isBackupFileName('AmarBot-Backup-26-Dec-2026-12-36-PM.bin'), 'notun nam restore chene');
assert.ok(bf.isBackupFileName('AmarBot-Backup-2026-12-26T06-36-52-710Z.bin'), 'purano ISO nam-o restore chene');
assert.ok(bf.isBackupFileName('Mahiru-Backup-26-Dec-2026-12-36-PM.json.gz'));
for (const f of ['lib/telegramControl.js','lib/telegramHelp.js','commands/update.js']) {
    const src = fs.readFileSync(f, 'utf8');
    assert.ok(!src.includes('duitai save'), f + ' Banglish duitai save nai');
    assert.ok(!src.includes('key আলাদা save'), f + ' Banglish key save nai');
}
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
