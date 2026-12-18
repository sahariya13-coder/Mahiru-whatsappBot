// In-card real coloring buttons (Msk 2026-12-18, watchdog style):
// tg-button-row/tg-button card-er bhitore, niche inline keyboard na,
// click callback_query -> same message edit, typed command notun reply,
// previous-choice tag upore, tarikh sohoj (18 Dec 2026, 4:30 PM).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { richButtonsHtml, choiceTagHtml } = require('../lib/telegramControl');
const { formatDhaka } = require('../lib/timeFormat');

const kb = { inline_keyboard: [
    [{ text: '📊 Status', callback_data: 'status' }, { text: '✅ Accept', callback_data: 'accept:1' }],
    [{ text: '🗑️ Delete', callback_data: 'delete:1' }, { text: '⬅️ Back', callback_data: 'nav:back' }, { text: '🏠 Main Menu', callback_data: 'menu' }],
    [{ text: '🌐 Channel', url: 'https://t.me/example' }, { text: '📋 Copy Code', copy_text: { text: 'ABC123' } }],
]};
const html = richButtonsHtml(kb);
assert.ok(html.includes('<tg-button-row>'), 'button row inside card: ' + html);
assert.ok(/<tg-button type="callback_data"[^>]*data="status">/.test(html), 'callback button: ' + html);
assert.ok(/style="(primary|success|danger)"/.test(html), 'coloring style ache: ' + html);
assert.ok(/data="delete:1"/.test(html) && /style="danger"[^>]*data="delete:1"|data="delete:1"/.test(html), 'delete button: ' + html);
assert.ok(html.includes('type="url"') && html.includes('https://t.me/example'), 'url button: ' + html);
assert.ok(html.includes('type="copy_text"') && html.includes('ABC123'), 'copy button: ' + html);
assert.strictEqual(richButtonsHtml(null), '', 'keyboard na thakle khali');
assert.strictEqual(richButtonsHtml({ inline_keyboard: [] }), '', 'khali keyboard-e khali');
// Escaping: label/data-te <>&" thakleo card bhangbe na.
const esc = richButtonsHtml({ inline_keyboard: [[{ text: '<b>"x"</b>', callback_data: 'a:"<1>' }]] });
assert.ok(!esc.includes('<b>"x"</b>'), 'label escaped: ' + esc);
assert.ok(esc.includes('&quot;'), 'data quote escaped: ' + esc);
// Previous-choice tag
assert.ok(choiceTagHtml('📊 Status').includes('📊 Status'), 'choice tag');
assert.strictEqual(choiceTagHtml(null), '', 'tag na thakle khali');
// Tarikh sohoj
assert.strictEqual(formatDhaka(new Date('2026-12-18T16:30:00+06:00')), '18 Dec 2026, 4:30 PM');
// Central wiring: rich path-e reply_markup na, plain fallback-e keyboard thake.
const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');
assert.ok(src.includes('richButtonsHtml(keyboard)'), 'sendRaw rich path-e in-card button');
assert.ok(src.includes('richButtonsHtml(kb)'), 'notice path-e in-card button');
assert.ok(!/rich_message: richMessage,\s*\n\s*\.\.\.\(keyboard \? \{ reply_markup/.test(src), 'rich send-e niche keyboard na');
assert.ok(src.includes("let editMessageId = update?.callback_query?.message?.message_id || null;"),
    'button click-e same message edit (typed command-e editMessageId nai = notun reply)');
// Lomba label kata bondho: mode button row venge sajbe, puro label thakbe.
const modes = richButtonsHtml({ inline_keyboard: [[
    { text: '👑 Admin Mode', callback_data: 'mode:admin' },
    { text: '🤖 Sub-Bot Mode', callback_data: 'mode:sub' },
    { text: '👤 Normal User Mode', callback_data: 'mode:normal' },
]] });
assert.strictEqual((modes.match(/<tg-button-row>/g) || []).length, 2, 'mode row vangbe: ' + modes);
assert.ok(modes.includes('Normal User Mode'), 'puro label: ' + modes);
const cat = richButtonsHtml({ inline_keyboard: [[
    { text: '1. 📊 Status & Info (8)', callback_data: 'cat:status' },
    { text: '2. 💬 WhatsApp (23)', callback_data: 'cat:wa' },
]] });
assert.strictEqual((cat.match(/<tg-button-row>/g) || []).length, 2, 'lomba category alada row: ' + cat);
// Help row-er nam alada: ek-i namer row bar bar na.
const { helpChunks } = require('../lib/telegramHelp');
const helpHtml = helpChunks('guest')[0].html;
const summaries = [...helpHtml.matchAll(/<summary><small>([^<]+)<\/small><\/summary>/g)].map(m => m[1]);
assert.strictEqual(new Set(summaries).size, summaries.length, 'help row nam duplicate: ' + summaries.join(' | '));
assert.ok(summaries.some(t => t.includes('অংশ 1/')), 'help ongsher nam: ' + summaries.join(' | '));
console.log('check-rich-card-buttons OK');
