// Regression (Msk 2026-12-14): connect-notice time split across table
// cells ("date, 1" | "36:24 AM"); @MSKBro0 plain, not clickable.
const assert = require('assert');
const { formatDhaka, formatDhakaTime } = require('../lib/timeFormat');
assert.strictEqual(formatDhaka(new Date('2026-12-14T01:36:24+06:00')), '14 Dec 2026, 1:36 AM');
assert.strictEqual(formatDhaka(new Date('2026-12-14T13:05:00+06:00')), '14 Dec 2026, 1:05 PM');
assert.strictEqual(formatDhaka(new Date('2026-12-14T00:05:00+06:00')), '14 Dec 2026, 12:05 AM');
assert.strictEqual(formatDhakaTime(new Date('2026-12-14T23:59:00+06:00')), '11:59 PM');
assert.ok(!/[০-৯]/.test(formatDhaka()), 'no Bangla digits');

const { richFromText } = require('../lib/telegramControl');
const html = richFromText('✅ Main Bot (Mahiru) WhatsApp connected!\n📱 Main Bot Number: +10000000000\n⚙️ Version: 3.0.11\n🕒 14 Dec 2026, 1:36 AM');
assert.ok(html.includes('14 Dec 2026, 1:36 AM'), 'full datetime in one cell: ' + html);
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
// Recursive scan: root + sob subdir (age shudhu top-level chilo,
// subdir-er file miss hoto). Runtime/backup dir bad.
const files = [];
const skipDirs = new Set(['node_modules', '.git', '.mahiru-backup', 'tmp', 'temp', 'session', 'data']);
(function walk(rel) {
    for (const e of fs.readdirSync(path.join(__dirname, '..', rel), { withFileTypes: true })) {
        if (skipDirs.has(e.name) || e.name.startsWith('session-')) continue;
        const r = path.join(rel, e.name);
        if (e.isDirectory()) walk(r);
        else if (e.name.endsWith('.js')) files.push(r);
    }
})('');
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

// Mixed overlay self-heal: purano index.js formatDhakaTime use kore kintu
// import nai -> update ensureTimeFormatImports inject korbe, stale root
// .js archive hobe (settings.js kokhono na).
const os = require('os');
const upd = require('../commands/update');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-timefmt-'));
try {
    fs.mkdirSync(path.join(tmpRoot, 'lib'), { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, 'lib', 'timeFormat.js'), 'module.exports = {};');
    fs.writeFileSync(path.join(tmpRoot, 'index.js'), "console.log(formatDhakaTime());\n");
    fs.writeFileSync(path.join(tmpRoot, 'settings.js'), 'module.exports = {};');
    const fixed = upd.ensureTimeFormatImports(tmpRoot);
    assert.deepStrictEqual(fixed, ['index.js'], 'stale index.js import inject');
    assert.ok(fs.readFileSync(path.join(tmpRoot, 'index.js'), 'utf8')
        .startsWith("const { formatDhakaTime } = require('./lib/timeFormat');"), 'sothik relative import');
    assert.deepStrictEqual(upd.ensureTimeFormatImports(tmpRoot), [], 'double inject na');
    const srcRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-src-'));
    fs.writeFileSync(path.join(srcRoot, 'index.js'), '// new');
    fs.writeFileSync(path.join(tmpRoot, 'old-stale.js'), '// stale');
    const pruned = upd.pruneStaleCodeFiles(srcRoot, tmpRoot);
    assert.ok(pruned.includes('old-stale.js'), 'stale root js archive');
    assert.ok(fs.existsSync(path.join(tmpRoot, 'settings.js')), 'settings.js thakbe');
    assert.ok(fs.existsSync(path.join(tmpRoot, 'index.js')), 'zip-er index.js thakbe');
    fs.rmSync(srcRoot, { recursive: true, force: true });
} finally { fs.rmSync(tmpRoot, { recursive: true, force: true }); }
console.log('check-time-format overlay self-heal OK');

// Root cause 2026-12-14 21:48: update cwd-te copy korto, running code
// tree alada hole stale index.js cholto. CODE_ROOT repo root-i hobe,
// update.js-e process.cwd() thakbe na, overlay verify thakbe.
assert.strictEqual(upd.CODE_ROOT, path.resolve(__dirname, '..'), 'CODE_ROOT repo root');
const updSrc = fs.readFileSync(path.join(__dirname, '..', 'commands', 'update.js'), 'utf8');
assert.ok(!updSrc.includes('process.cwd()'), 'update cwd-te copy korbe na');
assert.ok(updSrc.includes('Update verify failed'), 'overlay byte verify ache');
const indexSrc = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
assert.ok(indexSrc.includes('_dhakaFallback'), 'index timeFormat fallback ache');
console.log('check-time-format code-root OK');
