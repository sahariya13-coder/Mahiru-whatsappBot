'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const tg = fs.readFileSync(path.join(root, 'lib/telegramControl.js'), 'utf8');
const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const help = fs.readFileSync(path.join(root, 'commands/help.js'), 'utf8');
// Status: Group + Inbox alada line, main + sub + short
assert(tg.includes('🤖 Chatbot (Group):'), 'group chatbot line');
assert(tg.includes('📥 Inbox Chatbot:'), 'inbox chatbot line');
assert((tg.match(/chatbotStatusLines\(/g) || []).length >= 5, 'main+sub+short status');
assert(tg.includes('chatbotStatusLines(b.slot)'), 'sub nijer slot');
assert(tg.includes('chatbotStatusLines(null)'), 'main nijer');
// Federation: command, join enforce, telegram, help
assert(main.includes("startsWith('.fban')"), '.fban command');
assert(main.includes("startsWith('.unfban')"), '.unfban command');
assert(main.includes('enforceOnJoin'), 'join auto kick');
assert(tg.includes("'🛡️ Federation Ban','fedban'"), 'telegram menu');
assert(tg.includes("fedban:del:"), 'telegram unban');
assert(help.includes('fban / unfban / fbanlist'), 'help');
// Module behaviour (scoped main file, cleanup after)
const fed = require('../lib/federationBan');
const jid = '8801000000000@s.whatsapp.net';
fed.removeBan(jid);
const rec = fed.addBan(jid, '@Test', 'scammer');
assert(rec && !rec.already, 'add ban');
assert(fed.isFbanned('8801000000000@lid'), 'lid match');
assert(fed.addBan(jid, '@Test', '').already, 'duplicate');
(async () => {
  const kicked = [];
  const sock = {
    user: { id: '8801999999999:1@s.whatsapp.net' },
    groupFetchAllParticipating: async () => ({
      '1@g.us': { id: '1@g.us', participants: [
        { id: '8801999999999@s.whatsapp.net', admin: 'admin' }, { id: jid }] },
      '2@g.us': { id: '2@g.us', participants: [
        { id: '8801999999999@s.whatsapp.net' }, { id: jid }] },
      '3@g.us': { id: '3@g.us', participants: [
        { id: '8801999999999@s.whatsapp.net', admin: 'admin' }] },
    }),
    groupParticipantsUpdate: async (g, users, action) => { kicked.push([g, users[0], action]); },
  };
  const res = await fed.kickFromAllGroups(sock, jid);
  assert.strictEqual(res.present, 2, 'present 2');
  assert.strictEqual(res.kicked, 1, 'bot admin group-ei kick');
  assert.deepStrictEqual(kicked, [['1@g.us', jid, 'remove']]);
  const joinKicked = await fed.enforceOnJoin(sock, '9@g.us', [{ id: jid }, { id: '8801888888888@s.whatsapp.net' }]);
  assert.deepStrictEqual(joinKicked, [jid], 'join auto kick');
  assert(fed.removeBan(jid), 'unban');
  assert(!fed.isFbanned(jid), 'unbanned');
  console.log('check-status-federation: OK');
})().catch(e => { try { fed.removeBan(jid); } catch {} console.error(e); process.exit(1); });
