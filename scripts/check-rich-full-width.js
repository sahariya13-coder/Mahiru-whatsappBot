'use strict';
// Full-width card system (Msk 2026-12-17): Telegram status card bubble
// ordhek width chilo, button full width. Central rich builder-e lomba
// divider line thakay sob screen (main+sub, notun command shoho) auto
// full width-er kachakachi jay. Ei test system-ta central-e ache kina
// ar status/list/caption sob jaygay line jay kina dhore rakhe.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const tc = require('../lib/telegramControl');

assert.strictEqual(tc.RICH_FULL_WIDTH_LINE.length, 40, 'width line 40 char');
assert.ok(/^─+$/.test(tc.RICH_FULL_WIDTH_LINE), 'width line divider char');

// Status card (screenshot-er screen): heading-er porei width line
const status = tc.richFromText([
    '🤖 MSKBRO — Status', '', '🔌 Connection', '📱 MSKBRO: Connected ✅',
    '', '🔐 Mode', '👥 Group Mode: Private 🔴', '📥 Inbox Mode: Public 🟢',
    '', '📊 Bot Info', '⚙️ Version: 3.0.11', '🕒 Time: 17/12/2026, 4:05 PM',
].join('\n'));
assert.ok(status.includes('<h2>🤖 MSKBRO — Status</h2><p>' + tc.RICH_FULL_WIDTH_LINE + '</p>'),
    'status card-e full width line nai');
assert.ok(status.includes('<table bordered striped compact>'), 'status table thakbe');

// Jekono notun screen: richFromText diye gelei auto width line
const anyScreen = tc.richFromText('🆕 Notun Command\nLabel: value');
assert.ok(anyScreen.includes(tc.RICH_FULL_WIDTH_LINE), 'notun screen auto full width na');

// List/help screen
const list = tc.richListHtml('📋 List', [{ items: ['ek', 'dui'] }]);
assert.ok(list.includes('<h2>📋 List</h2><p>' + tc.RICH_FULL_WIDTH_LINE + '</p>'),
    'list screen-e full width line nai');

// Notice caption card
const cap = tc.richCaptionHtml('✅ Done\nLabel: value');
assert.ok(cap.split('\n')[1] === tc.RICH_FULL_WIDTH_LINE, 'caption-e width line nai');

// Central system: send() rich default, tai sob command/screen auto pay
const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');
assert.ok(src.includes('richFromText(text, { open: !!opts.richOpen'), 'send() central rich na');
assert.ok((src.match(/richWidthHtml\(\)/g) || []).length >= 2, 'richFromText+richListHtml duitatei width system nai');

console.log('check-rich-full-width OK');
