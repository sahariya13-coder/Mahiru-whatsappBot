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
