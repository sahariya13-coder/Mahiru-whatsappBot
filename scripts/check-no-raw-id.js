// Regression: rendered notices must never contain raw LID/JID for a person.
// Adder is tagged by name on WhatsApp and shown as name+wa.me on Telegram.
process.env.NODE_PATH = process.env.NODE_PATH || '';
const assert = require('assert');
const { buildNewGroupNotice } = require('../lib/telegramControl');
const lid = '123456789012345';
for (const info of [
  { jid: '120363@g.us', name: 'Bot test', memberCount: 7, addedByName: 'Murad Hasan', addedByLink: 'https://wa.me/8801712345678' },
  { jid: '120363@g.us', name: 'Bot test', addedBy: '@' + lid },
  { jid: '120363@g.us', name: 'Bot test', addedBy: lid + '@lid' },
  { jid: '120363@g.us', name: 'Bot test' }
]) {
  const { text } = buildNewGroupNotice(info);
  assert(!text.includes(lid), 'raw LID leaked: ' + text);
  assert(!/@lid|@s\.whatsapp\.net/.test(text), 'raw JID leaked: ' + text);
  assert(/Added By: /.test(text), 'Added By missing');
}
assert(buildNewGroupNotice({ jid: '1@g.us', addedByName: 'Murad Hasan', addedByLink: 'https://wa.me/8801712345678' }).text.includes('Added By: Murad Hasan (https://wa.me/8801712345678)'));
assert(buildNewGroupNotice({ jid: '1@g.us' }).text.includes('Added By: একজন member'));
console.log('✅ no-raw-id notice check passed');
