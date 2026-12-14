// Regression (Msk 2026-12-14): connect-notice time split across table
// cells ("date, 1" | "36:24 AM"); @MSKBro0 plain, not clickable.
const assert = require('assert');
const { formatDhaka, formatDhakaTime } = require('../lib/timeFormat');
assert.strictEqual(formatDhaka(new Date('2026-12-14T01:36:24+06:00')), '14/12/2026, 1:36 AM');
assert.strictEqual(formatDhaka(new Date('2026-12-14T13:05:00+06:00')), '14/12/2026, 1:05 PM');
assert.strictEqual(formatDhaka(new Date('2026-12-14T00:05:00+06:00')), '14/12/2026, 12:05 AM');
assert.strictEqual(formatDhakaTime(new Date('2026-12-14T23:59:00+06:00')), '11:59 PM');
assert.ok(!/[০-৯]/.test(formatDhaka()), 'no Bangla digits');

const { richFromText } = require('../lib/telegramControl');
const html = richFromText('✅ Main Bot (Mahiru) WhatsApp connected!\n📱 Main Bot Number: +10000000000\n⚙️ Version: 3.0.10\n🕒 14/12/2026, 1:36 AM');
assert.ok(html.includes('14/12/2026, 1:36 AM'), 'full datetime in one cell: ' + html);
assert.ok(!/<td>[^<]*, 1<\/td>/.test(html), 'hour not split into label cell');
// Old Bangla-digit shape must not split either.
const html2 = richFromText('✅ Connected!\n🕒 ১৪/১২/২০২৬, ১:৩৬:২৪ AM');
assert.ok(html2.includes('১৪/১২/২০২৬, ১:৩৬:২৪ AM'), 'bangla datetime intact: ' + html2);

const { applyOwnerMention } = require('../lib/channelToWhatsApp');
const fake = { ownerJid: '10000000000@lid', ownerUsername: 'MSKBro0' };
const r = applyOwnerMention('Admin :@MSKBro0\nHi @someone_else', fake);
assert.strictEqual(r.text, 'Admin :@10000000000\nHi @someone_else');
assert.deepStrictEqual(r.mentions, ['10000000000@lid']);
// Phone JID dile mention hobe na — raw number display risk nai.
assert.deepStrictEqual(applyOwnerMention('Admin :@MSKBro0', { ownerJid: '10000000000@s.whatsapp.net' }),
    { text: 'Admin :@MSKBro0', mentions: [] });
const r2 = applyOwnerMention('no username here', fake);
assert.deepStrictEqual(r2, { text: 'no username here', mentions: [] });
console.log('check-time-format OK');

// Regression (error report 2026-12-14 18:21): "formatDhakaTime is not
// defined" — je file-i formatDhaka/formatDhakaTime use korbe, take
// lib/timeFormat theke import kortei hobe. Scan kore assert.
const fs = require('fs');
const path = require('path');
const scanDirs = ['lib', 'commands', 'scripts'];
const files = ['index.js', 'main.js'];
for (const d of scanDirs) {
    for (const f of fs.readdirSync(path.join(__dirname, '..', d))) {
        if (f.endsWith('.js')) files.push(path.join(d, f));
    }
}
for (const rel of files) {
    const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    for (const fn of ['formatDhakaTime', 'formatDhaka']) {
        const uses = new RegExp('\\b' + fn + '\\s*\\(').test(src);
        if (!uses) continue;
        const imported = new RegExp('\\b' + fn + '\\b[^\\n]*require\\([^)]*timeFormat').test(src)
            || new RegExp('require\\([^)]*timeFormat[^)]*\\)[^\\n]*\\b' + fn + '\\b').test(src)
            || src.includes('const ' + fn + ' =');
        assert.ok(imported, rel + ' uses ' + fn + ' but does not import/declare it');
    }
}
console.log('check-time-format import scan OK');
