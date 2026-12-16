// Anti-Edit assert: edit হইলে আগের+নতুন text Telegram report,
// group option OFF থাকলে group-এ যাবে না, ON থাকলে যাবে।
const assert = require('assert');
const path = require('path');
const tgPath = require.resolve('../lib/telegramControl');
const notices = [];
require.cache[tgPath] = { id: tgPath, filename: tgPath, loaded: true,
  exports: { sendTelegramNotice: async (t) => { notices.push(t); } } };
const Module = require('module');
const origLoad = Module._load;
Module._load = function (req, ...a) {
  if (req === '@whiskeysockets/baileys') return { downloadContentFromMessage: async () => { throw new Error('stub'); }, downloadMediaMessage: async () => { throw new Error('stub'); }, jidEncode: (u, s2) => u + '@' + s2, jidDecode: (j) => { const [user, server] = String(j).split('@'); return { user, server }; } };
  return origLoad.call(this, req, ...a);
};
const ae = require('../commands/antidelete');
const sent = [];
const sock = {
  user: { id: '10000000000:1@s.whatsapp.net' },
  groupMetadata: async () => ({ subject: 'Bot test' }),
  sendMessage: async (jid, content) => { sent.push({ jid, content }); return {}; }
};
const gid = '120363000000000000@g.us';
const sender = '20000000000@s.whatsapp.net';
(async () => {
  ae.saveAntieditConfig({ enabled: true, group: false });
  await ae.storeMessage(sock, { key: { id: 'EDIT1', remoteJid: gid, participant: sender, fromMe: false },
    message: { conversation: 'ager lekha' } });
  const edit = { key: { id: 'EDIT2', remoteJid: gid, participant: sender, fromMe: false },
    message: { protocolMessage: { type: 14, key: { id: 'EDIT1', remoteJid: gid, participant: sender },
      editedMessage: { conversation: 'notun lekha' } } } };
  await ae.handleMessageEdit(sock, edit);
  assert.strictEqual(notices.length, 1, 'telegram report 1ta');
  assert.ok(notices[0].includes('ager lekha') && notices[0].includes('notun lekha'), 'ager+notun text');
  assert.ok(!/@\d{8,}/.test(notices[0]), 'number leak nai');
  assert.strictEqual(sent.length, 0, 'group OFF = group-e jabe na');
  await ae.handleMessageEdit(sock, edit);
  assert.strictEqual(notices.length, 1, 'duplicate edit report na');
  ae.saveAntieditConfig({ enabled: true, group: true });
  edit.message.protocolMessage.editedMessage.conversation = 'abar notun';
  await ae.handleMessageEdit(sock, edit);
  assert.strictEqual(notices.length, 2);
  assert.ok(notices[1].includes('notun lekha') && notices[1].includes('abar notun'), 'second edit ager=ager notun');
  assert.strictEqual(sent.length, 1, 'group ON = group-e jabe');
  ae.saveAntieditConfig({ enabled: false, group: false });
  edit.message.protocolMessage.editedMessage.conversation = 'off obostha';
  await ae.handleMessageEdit(sock, edit);
  assert.strictEqual(notices.length, 2, 'OFF thakle report na');
  ae.saveAntieditConfig({ enabled: true, group: false });
  console.log('check-antiedit PASS');
})().catch(e => { console.error(e); process.exit(1); });
