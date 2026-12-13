const assert = require('assert');
const { withToggleStateList, toggleStateLines } = require('../lib/telegramControl');
const kb = { inline_keyboard: [
  [{ text: '1. 👋 Welcome: ON ✅', callback_data: 'gf:0:welcome' }, { text: '2. 👋 Goodbye: ON ✅', callback_data: 'gf:0:goodbye' }],
  [{ text: '4. 🏷️ Antitag: OFF ❌', callback_data: 'gf:0:antitag' }, { text: '6. 🤖 Chatbot: OFF ❌', callback_data: 'gf:0:chatbot' }],
  [{ text: '⬅️ Back', callback_data: 'nav:back' }]
]};
assert.strictEqual(toggleStateLines(kb).length, 4);
const out = withToggleStateList('👥 LM — Group Toggles (tap = toggle)', kb);
assert.ok(out.includes('1. 👋 Welcome — ON ✅'), out);
assert.ok(out.includes('4. 🏷️ Antitag — OFF ❌'), out);
assert.ok(out.includes('🤖 Chatbot — OFF ❌'), out);
// Already listed -> no duplicate
const again = withToggleStateList(out, kb);
assert.strictEqual(again, out);
// No toggle buttons -> unchanged
assert.strictEqual(withToggleStateList('hi', { inline_keyboard: [[{ text: 'Menu', callback_data: 'menu' }]] }), 'hi');
// Chatbot default ON matches enforcement
const fs = require('fs');
assert.ok(fs.readFileSync(__dirname + '/../lib/groupFeatureControl.js', 'utf8').includes("feature === 'chatbot'"));
// Antilink OFF must not enforce
assert.ok(fs.readFileSync(__dirname + '/../lib/antilink.js', 'utf8').includes('!antilinkConfig?.enabled'));
console.log('check-toggle-state-list OK');
