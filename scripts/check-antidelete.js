'use strict';
// Anti-delete report-e deleted message thakbe (Msk 2026-12-15:
// report ase, kon message delete hoise seta ase na). Cause:
// revoke protocol message store hoye ager record khali kore dito
// (sticker/document/media caption chara), document media-i
// download hoto na, report-e Deleted Message line-i chilo na
// content khali hole.
const assert = require('assert');
const tgPath = require.resolve('../lib/telegramControl');
const notices = [];
require.cache[tgPath] = { id: tgPath, filename: tgPath, loaded: true,
  exports: { sendTelegramNotice: async (t) => { notices.push(t); },
             sendMediaToTelegram: async () => {} } };
const Module = require('module');
const origLoad = Module._load;
Module._load = function (req, ...a) {
  if (req === '@whiskeysockets/baileys') return {
    downloadContentFromMessage: async () => { throw new Error('stub'); },
    downloadMediaMessage: async () => Buffer.from('fake-media'),
    jidEncode: (u, s2) => u + '@' + s2,
    jidDecode: (j) => { const [user, server] = String(j).split('@'); return { user, server }; } };
  return origLoad.call(this, req, ...a);
};
const ad = require('../commands/antidelete');
const sent = [];
const sock = {
  user: { id: '10000000000:1@s.whatsapp.net' },
  groupMetadata: async () => ({ subject: 'Bot test' }),
  sendMessage: async (jid, content) => { sent.push({ jid, content }); return {}; }
};
const gid = '120363000000000000@g.us';
const sender = '20000000000@s.whatsapp.net';
const revoke = (id, remoteJid = gid) => ({
  key: { id: 'REV-' + id, remoteJid, participant: sender, fromMe: false },
  message: { protocolMessage: { type: 0, key: { id, remoteJid, participant: sender } } }
});
(async () => {
  // Text message delete: report-e text thakbe.
  await ad.storeMessage(sock, { key: { id: 'DEL1', remoteJid: gid, participant: sender, fromMe: false },
    message: { conversation: 'delete hobe ei lekha' } });
  // Revoke protocol store try (main.js age storeMessage dake):
  // ager record khali hobe na.
  await ad.storeMessage(sock, revoke('DEL1'));
  await ad.handleMessageRevocation(sock, revoke('DEL1'));
  let report = sent.map(x => x.content.text || '').join('\n');
  assert.ok(report.includes('ANTIDELETE REPORT'), 'report geche');
  assert.ok(report.includes('Deleted Message') && report.includes('delete hobe ei lekha'),
    'deleted text report-e ache: ' + report);

  // Sticker (content khali): kind line thakbe, protocol overwrite na.
  sent.length = 0;
  await ad.storeMessage(sock, { key: { id: 'DEL2', remoteJid: gid, participant: sender, fromMe: false },
    message: { stickerMessage: { mimetype: 'image/webp' } } });
  await new Promise(r => setTimeout(r, 50)); // media download settle
  await ad.storeMessage(sock, revoke('DEL2'));
  await ad.handleMessageRevocation(sock, revoke('DEL2'));
  report = sent.map(x => x.content.text || '').join('\n');
  assert.ok(report.includes('Deleted Message') && report.includes('Sticker'),
    'sticker kind report-e ache: ' + report);

  // Document caption shoho: kind + caption + file forward.
  sent.length = 0;
  await ad.storeMessage(sock, { key: { id: 'DEL3', remoteJid: gid, participant: sender, fromMe: false },
    message: { documentMessage: { fileName: 'paid-file.zip', caption: 'ei file ta', mimetype: 'application/zip' } } });
  await new Promise(r => setTimeout(r, 50));
  await ad.handleMessageRevocation(sock, revoke('DEL3'));
  report = sent.map(x => x.content.text || x.content.caption || '').join('\n');
  assert.ok(report.includes('Document') && report.includes('paid-file.zip') && report.includes('ei file ta'),
    'document kind+name+caption report-e: ' + report);
  assert.ok(sent.some(x => x.content.document), 'deleted document file forward hoise');

  // Inbox lid/pn form mismatch: id diye khuje report hobe.
  sent.length = 0;
  await ad.storeMessage(sock, { key: { id: 'DEL4', remoteJid: '333333333333333@lid', fromMe: false },
    message: { extendedTextMessage: { text: 'inbox lekha' } } });
  await ad.handleMessageRevocation(sock, revoke('DEL4', sender));
  report = sent.map(x => x.content.text || '').join('\n');
  assert.ok(report.includes('inbox lekha'), 'lid/pn mismatch-eo deleted text: ' + report);

  console.log('check-antidelete PASS');
})().catch(e => { console.error(e); process.exit(1); });
