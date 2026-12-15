// Copy button sob jaygay (Msk screenshot 2026-12-15): jekhane copy
// system, sekhane 📋 Copy <jinish> button, click-ei copy.
const assert = require('assert');
const fs = require('fs');
const tg = fs.readFileSync('lib/telegramControl.js', 'utf8');
const tc = require('../lib/telegramControl');
assert.deepStrictEqual(tc.copyButton('Key', 'abc'),
    { text: '📋 Copy Key', copy_text: { text: 'abc' } });
assert.deepStrictEqual(tc.copyCodeButton('1234'),
    { text: '📋 Copy Code', copy_text: { text: '1234' } });
// Backup key (Telegram + WhatsApp), short link, invite link, TG ID
assert.ok(tg.includes("copyButton('Key', r.key)"), 'TG backup Copy Key nai');
assert.ok(tg.includes("copyCode: String(r.key)"), 'WA backup Copy Key nai');
assert.ok(tg.includes("copyCode: String(key)"), 'Full backup Copy Key nai');
assert.ok(tg.includes("copyButton('Link', short)"), 'Short link Copy nai');
assert.ok(tg.includes("copyButton('Link', 'https://chat.whatsapp.com/' + code)"), 'Invite Copy Link nai');
assert.ok(tg.includes("copyButton('TG ID', auth.senderId)"), 'Copy TG ID nai');
assert.ok(!tg.includes('TG ID Copy'), 'puran TG ID Copy label roye geche');
// WhatsApp: resetlink + transfer env
assert.ok(fs.readFileSync('commands/resetlink.js', 'utf8').includes("'📋 Copy Link'"));
assert.ok(fs.readFileSync('commands/transfer.js', 'utf8').includes("'📋 Copy Env'"));
// Pairing code age thekei duijaygay
assert.ok(fs.readFileSync('lib/waPairSystem.js', 'utf8').includes("'📋 Copy Code'"));
assert.ok(fs.readFileSync('lib/subPairCommand.js', 'utf8').includes("'📋 Copy Code'"));
console.log('check-copy-button ok');
// Ryze: same Copy button design + 2 style
const ryze = fs.readFileSync('ryze/ryze_bot.py', 'utf8');
assert.ok(ryze.includes('def copy_btn') && ryze.includes('"📋 Copy " + label'));
assert.ok((ryze.match(/copy_btn\("Link", ref_link\)/g) || []).length >= 2, 'Ryze referral Copy Link nai');
assert.ok(ryze.includes('"copy_text"'), 'Ryze markup-e copy_text nai');
assert.ok(ryze.includes('rich_card(text)') && ryze.includes('_gridify') && ryze.includes('nav_back'), 'Ryze 2 style nai');
console.log('check-copy-button ryze ok');
// Dropdown step-click expand (Msk screenshot): heading + ⌄ row
assert.ok(tg.includes("'⌄ 📋 Full Details'") && tg.includes('<details'));
assert.ok(ryze.includes('"⌄ 📋 Full Details"') && ryze.includes('<details><summary>'));
console.log('check-copy-button dropdown ok');
// Help TelebotCreator style (Msk video 2026-12-16): heading +
// category heading + ⌄ dropdown (ekta khulle baki bondho) +
// Rich card, Copy Help BAD, Next/Prev PURA BAD (Msk 2026-12-16
// "Next button thakbe nh"): category button -> ⌄ dropdown scroll.
const help = require('../lib/telegramHelp');
const rp = help.helpRichPages('owner', [{ title: '🏠 Main', items: [['📊 Status', 'status'], ['💾 Backup', 'backup']] }]);
assert.ok(rp[0].html.includes('<h2>❓ Help'), 'Help heading nai');
assert.ok(rp[0].html.includes('<h3>🏠 Main</h3>'), 'category heading nai');
assert.ok(rp[0].html.includes('<details name="mahiru-help"><summary>⌄ 📊 Status</summary>'),
    'dropdown row nai');
assert.ok((rp[0].html.match(/name="mahiru-help"/g) || []).length >= 2,
    'accordion group nai (ekta khulle baki bondho)');
assert.ok(rp[0].copyText.includes('Status'), 'Copy pill text nai');
assert.ok(!tg.includes("copyButton('Help'") && tg.includes('helpScreen'), 'Help-e Copy Help button thakbe na');
assert.ok(!tg.includes("const rows = [[copyButton"), 'Help-e boro Copy row thakbe na');
assert.ok(!tg.includes("callback_data: 'help:page:'"), 'Help-e Next/Prev page button thakbe na');
assert.ok(!tg.includes("text: 'Next ➡️', callback_data: 'help:"), 'Help-e Next button thakbe na');
assert.ok(tg.includes("'help:cat:' + b.path.join('.')"), 'Help category button nai');
assert.ok(rp[0].html.includes('<table bordered striped compact>'), 'Help table ghor nai');
for (const lb of ['Work — কী কাজ করে', 'Path — কিভাবে যাবা', 'Who — কে পারবে'])
    assert.ok(rp[0].html.includes(`<td>${lb}</td>`), 'Help EN/BN label ghor nai: ' + lb);
assert.ok(fs.readFileSync('STYLE.md', 'utf8').includes('একটা খুললে বাকি বন্ধ'), 'STYLE note nai');
assert.ok(fs.readFileSync('STYLE.md', 'utf8').includes('ঘর/table'), 'STYLE table note nai');
// Next pura bad regression (Msk 2026-12-16): Help noNavFooter,
// footer shudhu Back/Main Menu; category/dropdown scroll-e sob.
assert.ok(tg.includes('noNavFooter: true, richHtml: scr.html'), 'Help noNavFooter nai');
assert.ok(tg.includes('opts.noNavFooter ? keyboard : withNavFooter(keyboard)'), 'send noNavFooter mane na');
console.log('check-copy-button help-style ok');

// Help Next chara sob item dropdown-e paowa jay kina (sob role):
// root category button dhore ghure prottek screen rich limit-e,
// plain text Telegram limit-e, summary count = total item.
{
    const tc2 = require('../lib/telegramControl');
    for (const role of ['owner', 'admin', 'sub', 'guest']) {
        let occ = 0;
        const walk = (path) => {
            const scr = help.helpScreen(role, tc2.helpTgCats(), path);
            assert.ok(scr.html.length <= help.HELP_RICH_BUDGET, role + ' help html boro: ' + path);
            assert.ok(scr.text.length < 4096, role + ' help text boro: ' + path);
            assert.ok(!/Next ➡|⬅️ Prev/.test(scr.html + scr.text), role + ' help-e Next/Prev: ' + path);
            occ += (scr.html.match(/<summary>⌄ /g) || []).length;
            for (const b of scr.buttons) {
                assert.ok(!/Next|Prev/.test(b.label), role + ' help button-e Next/Prev');
                walk(b.path);
            }
        };
        walk([]);
        assert.strictEqual(occ, help.helpCounts(role, tc2.helpTgCats()).items,
            role + ' help-e sob item dropdown-e nai');
    }
    // Version sob jaygay ek (Msk 2026-12-16: 3.0.10 -> porerta)
    const settings = require('../settings');
    assert.strictEqual(settings.version, '3.0.11', 'version bump hoy nai');
    for (const f of ['settings.js', 'commands/help.js', 'commands/owner.js',
        'commands/rules.js', 'commands/settings.js', 'commands/anime.js',
        'lib/buttonEngine.js', 'lib/aiOrchestrator.js'])
        assert.ok(!fs.readFileSync(f, 'utf8').includes('3.0.10'), f + '-e purano version');
    console.log('check-copy-button help-no-next + version ok');
}
