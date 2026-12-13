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
assert(buildNewGroupNotice({ jid: '1@g.us', addedByName: 'Murad Hasan', addedByLink: 'https://wa.me/8801712345678' }).text.includes('Added By: <a href="https://wa.me/8801712345678">@Murad Hasan</a>'), 'adder tag must be clickable @name');
assert(buildNewGroupNotice({ jid: '1@g.us' }).text.includes('Added By: একজন member'));
console.log('✅ no-raw-id notice check passed');

// Lead alerts/lists + owner display: username/tag only, never +number or
// owner wa.me link display. Exceptions left: .uid/.gid/welcome ID only.
const fs = require('fs');
const read = (p) => fs.readFileSync(require('path').join(__dirname, '..', p), 'utf8');
for (const [file, bad] of [
  ['lib/mahiruCore.js', ['phoneDisplay', "(+${phone})"]],
  ['lib/knowledgeEngine.js', ['contactDisplay', '`+${l.phone}`']],
  ['commands/chatbot.js', ['(+${l.phone})']],
  ['main.js', ['OWNER_CONTACT_LINK', "'https://wa.me/' + OWNER_CONTACT_USERNAME"]],
  ['commands/owner.js', ['wa.me/${ownerHandle}` },', 'wa.me//']]
]) {
  const src = read(file);
  for (const b of bad) assert(!src.includes(b), `${file} still shows raw number/owner link: ${b}`);
}
assert(read('lib/telegramControl.js').includes('ownerTagText'), 'ownerTagText missing');
// Clickable tags: owner @username -> t.me profile, inbox/lead @name -> wa.me.
assert(read('lib/telegramControl.js').includes('ownerTagLinkHtml'), 'owner tag link missing');
assert(read('lib/telegramControl.js').includes('https://t.me/${OWNER_TG_USERNAME}'), 'owner t.me link missing');
assert(read('lib/telegramControl.js').includes('<a href="https://wa.me/${d}">${label}</a>'), 'inbox person tag link missing');
assert(read('lib/displayName.js').includes('ownerMentionTag'), 'WhatsApp owner mention missing');
assert(read('main.js').includes('ownerMentionTag(sock'), 'main owner mention not wired');
assert(read('commands/owner.js').includes('ownerMentionTag(sock'), 'owner card mention not wired');
assert(read('lib/knowledgeEngine.js').includes('formatLeadsReportPayload'), 'lead mentions payload missing');
assert(read('main.js').includes('OWNER_CONTACT_TAG'), 'OWNER_CONTACT_TAG missing');
console.log('✅ lead/owner tag check passed');
