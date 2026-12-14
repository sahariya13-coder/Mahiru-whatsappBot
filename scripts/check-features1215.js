'use strict';
/** 1+2+15+Inbox Toggle assert (Msk 2026-12-15). 16 na. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
(async () => {
  try { fs.rmSync(path.join(root, 'data', 'sub-98'), { recursive: true, force: true }); } catch {}
  const f = require('../lib/features1215');
  const botScope = require('../lib/botScope');
  // parse/validate
  const p = f.parsePaymentText('bKash Amount: 500 টাকা TrxID: ABC123XYZ9');
  assert.strictEqual(p.provider, 'bKash'); assert.strictEqual(p.amount, 500); assert.strictEqual(p.trxId, 'ABC123XYZ9');
  assert.strictEqual(f.validatePayment(p).length, 0);
  assert(f.validatePayment({ provider: 'bKash', trxId: 'SHORT', amount: 0 }).length >= 2);
  await botScope.runWithScope('sub:98', async () => {
    const r1 = f.createPayment({ senderLabel: '@Rahim', senderJid: '111@s.whatsapp.net', chatId: '111@s.whatsapp.net', ...p, imageHash: 'h1', slot: 98 });
    assert(r1.status === 'pending' && !r1.duplicateOf);
    const r2 = f.createPayment({ senderLabel: '@Rahim', senderJid: '111@s.whatsapp.net', chatId: '111@s.whatsapp.net', ...p, imageHash: 'h2', slot: 98 });
    assert(r2.duplicateOf === r1.id && r2.issues.some(i => /Duplicate/.test(i)), 'duplicate dhora nai');
    assert(f.paymentCardText(r1).includes('ABC123XYZ9'));
    assert(JSON.stringify(f.paymentKeyboard(r1)).includes('pay:approve:'));
    f.setPaymentStatus(r1.id, 'approved'); assert.strictEqual(f.getPayment(r1.id).status, 'approved');
    // note
    f.setNote('222@s.whatsapp.net', '@Karim', '100MB kinche #vip', 'vip');
    assert(f.getNote('222@s.whatsapp.net').note.includes('100MB'));
    assert(f.shouldNotifyNote('222@s.whatsapp.net'), 'note card notify nai');
    assert(!f.shouldNotifyNote('222@s.whatsapp.net'), 'note spam throttle nai');
    assert(f.noteCardText(f.getNote('222@s.whatsapp.net'), 'hi').includes('@Karim'));
    // shadow
    f.addShadow('333@s.whatsapp.net', '@NewAdmin');
    assert(f.isShadow('333@s.whatsapp.net'));
    const pend = f.createShadowPending({ actorJid: '333@s.whatsapp.net', actorLabel: '@NewAdmin', groupJid: '123@g.us', groupName: 'Bot test', action: 'kick', targets: ['444@s.whatsapp.net'], targetLabels: ['@Bad'], slot: 98 });
    const calls = [];
    const sock = { groupParticipantsUpdate: async (...a) => calls.push(a), sendMessage: async (...a) => calls.push(a) };
    let r = await f.actOnShadow(sock, pend.id, 'reject');
    assert(r.ok && calls.length === 0, 'reject-e kick hoise');
    const pend2 = f.createShadowPending({ actorJid: '333@s.whatsapp.net', actorLabel: '@NewAdmin', groupJid: '123@g.us', groupName: 'Bot test', action: 'kick', targets: ['444@s.whatsapp.net'], targetLabels: ['@Bad'], slot: 98 });
    r = await f.actOnShadow(sock, pend2.id, 'approve');
    assert(r.ok && calls.length === 1, 'approve-e kick hoilo na');
    r = await f.actOnShadow(sock, pend2.id, 'approve');
    assert(!r.ok, 'double approve atkabe');
    // inbox toggle
    assert.strictEqual(f.inboxChatbotOn(), true);
    f.setInboxChatbot(false); assert.strictEqual(f.inboxChatbotOn(), false);
    f.setInboxChatbot(true);
  });
  // isolation: main-e sub data nai
  assert(!f.listPayments().some(x => x.slot === 98), 'main/sub isolation payment');
  assert(!f.getNote('222@s.whatsapp.net'), 'main/sub isolation note');
  assert(!f.isShadow('333@s.whatsapp.net'), 'main/sub isolation shadow');
  // wiring
  const main = read('main.js');
  for (const a of ['payverify', 'noteCommand', 'shadowIntercept', 'inboxchatbot', 'shouldNotifyNote']) assert(main.includes(a), 'main-e ' + a + ' nai');
  assert(/inboxChatbotOn/.test(read('commands/chatbot.js')), 'chatbot inbox gate nai');
  const tg = read('lib/telegramControl.js');
  for (const a of ["'payments'", "'custnotes'", "'shadowadmin'", 'pay:', 'shadow:approve:', '24. 💳 Payment Verify', '25. 📝 Customer Note', '26. 👤 Shadow Admin', 'inboxchatbot', 'payverify-photo'])
    assert(tg.includes(a), 'telegram-e ' + a + ' nai');
  assert(/payverify/.test(read('commands/help.js')) && /shadowadmin/.test(read('commands/help.js')), 'WA Help nai');
  assert(/payments:/.test(read('lib/telegramHelp.js')) && /24\. 💳/.test(read('lib/telegramHelp.js')), 'TG Help nai');
  // 16 Secret Plan Room na
  for (const file of ['lib/features1215.js', 'commands/features1215.js'])
    assert(!/secretplan|planroom/i.test(read(file)), file + '-e 16 roye geche');
  // cleanup test scope
  try { fs.rmSync(path.join(root, 'data', 'sub-98'), { recursive: true, force: true }); } catch {}
  console.log('check-features1215: PASS');
})().catch(e => { console.error(e); process.exit(1); });
