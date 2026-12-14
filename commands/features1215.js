'use strict';
/** 1+2+15+Inbox Toggle WhatsApp command (Msk 2026-12-15). 16 na. */
const crypto = require('crypto');
const f = require('../lib/features1215');
const { formatUserLabel } = require('../lib/displayName');
const quotedCtx = m => m?.message?.extendedTextMessage?.contextInfo || m?.message?.imageMessage?.contextInfo || null;
const slotOf = sock => sock?.__mahiruBotKind === 'sub' ? Number(sock.__mahiruSlot) || null : null;
async function notify(sock, text, kb) {
  try { return await require('../lib/telegramControl').sendTelegramNotice(text, kb, { sock, force: true }); } catch { return false; }
}
function targetOf(message, args) {
  const ctx = quotedCtx(message);
  const mentioned = ctx?.mentionedJid || [];
  if (mentioned.length) return mentioned[0];
  if (ctx?.participant) return ctx.participant;
  const num = String(args || '').match(/\+?\d[\d\s-]{8,}\d/);
  return num ? num[0].replace(/\D/g, '') + '@s.whatsapp.net' : '';
}

/* 1. .payverify — screenshot-e reply / caption / text */
async function payVerifyCommand(sock, chatId, message, senderId, argText) {
  const send = text => sock.sendMessage(chatId, { text }, { quoted: message });
  const ctx = quotedCtx(message);
  const img = message?.message?.imageMessage || ctx?.quotedMessage?.imageMessage || null;
  const caption = img?.caption || '';
  const textIn = [argText, caption].filter(Boolean).join(' ');
  if (!img && !textIn) return send('💳 Payment screenshot পাঠাও, অথবা screenshot-টায় reply দিয়া .payverify লিখো।\nAmount/TrxID check কইরা Admin-এর Telegram-এ Approve card যাবে।');
  await send('💳 Payment check করতাছি...');
  let buffer = null;
  if (img) {
    try {
      const { downloadMediaMessage } = require('@whiskeysockets/baileys');
      const target = message?.message?.imageMessage ? message
        : { key: { remoteJid: chatId, id: ctx.stanzaId, participant: ctx.participant }, message: ctx.quotedMessage };
      buffer = await downloadMediaMessage(target, 'buffer', {}, { logger: console, reuploadRequest: sock.updateMediaMessage });
    } catch {}
  }
  const parsed = await f.extractPayment(buffer, img?.mimetype, textIn);
  const info = await formatUserLabel(sock, senderId, { chatId, message });
  const rec = f.createPayment({ senderLabel: info.label, senderJid: senderId, chatId,
    ...parsed, imageHash: buffer?.length ? crypto.createHash('sha256').update(buffer).digest('hex') : '',
    slot: slotOf(sock), raw: textIn });
  const delivered = await notify(sock, f.paymentCardText(rec), f.paymentKeyboard(rec));
  const warn = rec.issues.length ? '\n⚠️ ' + rec.issues.join('\n⚠️ ') : '\n✅ Format ঠিক আছে, duplicate নাই।';
  return send(`💳 Payment check হইছে\n• Provider: ${rec.provider}\n• Amount: ${rec.amount ? rec.amount + ' টাকা' : 'পাওয়া যায় নাই'}\n• TrxID: ${rec.trxId || 'পাওয়া যায় নাই'}${warn}\n${delivered ? 'Admin Approve করলেই confirm হবে।' : 'Admin-এর Telegram-এ পাঠানো যায় নাই — Admin check করুক।'}`);
}

/* 2. .note — customer private note (owner/sudo main-e check hoy) */
async function noteCommand(sock, chatId, message, senderId, argText) {
  const send = (text, extra = {}) => sock.sendMessage(chatId, { text, ...extra }, { quoted: message });
  const arg = String(argText || '').trim();
  const [sub, ...rest] = arg.split(/\s+/);
  if (!arg || sub === 'list') {
    const list = f.listNotes();
    if (!list.length) return send('📝 কোনো Customer Note নাই।\nCustomer-এর message-এ reply দিয়া .note <লেখা> লিখলেই note save হবে।');
    return send('📝 *Customer Note List*\n\n' + list.slice(0, 20).map((n, i) =>
      `${i + 1}. ${n.label}${n.tag ? ' 🏷️ ' + n.tag : ''}\n   📌 ${n.note}`).join('\n'));
  }
  if (sub === 'del' || sub === 'delete') {
    const target = targetOf(message, rest.join(' ')) || (f.listNotes()[Number(rest[0]) - 1]?.jid || '');
    return send(target && f.deleteNote(target) ? '📝 Note delete হইছে।' : '📝 ওই note পাওয়া যায় নাই। .note list দিয়া দেখো।');
  }
  const noteText = (sub === 'add' ? rest.join(' ') : arg).replace(/@\d{8,}/g, '').trim();
  const target = targetOf(message, arg) || (!chatId.endsWith('@g.us') ? chatId : '');
  if (!target) return send('📝 Customer-এর message-এ reply দিয়া বা @mention কইরা .note <লেখা> লিখো।');
  if (!noteText) return send('📝 Note-এর লেখাটা দাও — যেমন .note 100MB কিনছে, মেয়াদ ৩০ দিন');
  const info = await formatUserLabel(sock, target, { chatId });
  const tagM = noteText.match(/#(\S+)/);
  const n = f.setNote(target, info.label, noteText, tagM ? tagM[1] : '');
  return send(`📝 Note save হইছে — ${n.label}\n📌 ${n.note}\nপরেরবার message দিলেই Telegram-এ card আসবে।`, { mentions: info.mentions || [] });
}

/* 15. .shadowadmin — notun admin approval list */
async function shadowCommand(sock, chatId, message, senderId, argText) {
  const send = (text, extra = {}) => sock.sendMessage(chatId, { text, ...extra }, { quoted: message });
  const arg = String(argText || '').trim();
  const [sub, ...rest] = arg.split(/\s+/);
  if (!arg || sub === 'list') {
    const list = f.listShadow(); const pending = f.listShadowPending('pending');
    return send(['👤 *Shadow Admin*', '',
      list.length ? list.map((s, i) => `${i + 1}. ${s.label}`).join('\n') : 'কোনো Shadow Admin নাই।',
      '', `⏳ Pending approval: ${pending.length}টা`,
      'নতুন Admin-এর kick/delete আগে তোমার approval লাগবে।',
      '.shadowadmin add (reply/@mention) • .shadowadmin del'].join('\n'));
  }
  if (sub === 'add' || sub === 'del' || sub === 'delete') {
    const target = targetOf(message, rest.join(' ')) || (sub !== 'add' ? f.listShadow()[Number(rest[0]) - 1]?.jid || '' : '');
    if (!target) return send('👤 যাকে Shadow Admin করবা তার message-এ reply দিয়া বা @mention কইরা .shadowadmin add লিখো।');
    const info = await formatUserLabel(sock, target, { chatId });
    if (sub === 'add') { f.addShadow(target, info.label); return send(`👤 ${info.label} এখন Shadow Admin — kick/delete-এ তোমার approval লাগবে।`, { mentions: info.mentions || [] }); }
    return send(f.removeShadow(target) ? `👤 ${info.label} Shadow Admin থাইকা বাদ — এখন full ক্ষমতা।` : '👤 ওইজন Shadow Admin list-এ নাই।');
  }
  return send('👤 .shadowadmin list / add / del');
}

/* Shadow intercept: .kick/.del age approval */
async function shadowIntercept(sock, chatId, message, senderId, action) {
  if (message.key.fromMe || !chatId.endsWith('@g.us')) return false;
  if (!f.isShadow(senderId, message.key.participant, message.key.participantAlt)) return false;
  const ctx = quotedCtx(message);
  const targets = ctx?.mentionedJid?.length ? ctx.mentionedJid : ctx?.participant ? [ctx.participant] : [];
  let groupName = 'Group';
  try { groupName = (await sock.groupMetadata(chatId))?.subject || groupName; } catch {}
  const actor = await formatUserLabel(sock, senderId, { chatId, message });
  const labels = [];
  for (const t of targets) labels.push((await formatUserLabel(sock, t, { chatId })).label);
  const rec = f.createShadowPending({ actorJid: senderId, actorLabel: actor.label, groupJid: chatId, groupName,
    action, targets, targetLabels: labels, msgId: ctx?.stanzaId || '', participant: ctx?.participant || targets[0] || '', slot: slotOf(sock) });
  await notify(sock, f.shadowCardText(rec), f.shadowKeyboard(rec));
  await sock.sendMessage(chatId, { text: '👤 Shadow Admin: এই কাজটা Bot Owner-এর approval-এর জন্য পাঠানো হইছে। Approve হইলেই হবে।' }, { quoted: message });
  return true;
}

/* Inbox toggle WA command */
async function inboxChatbotCommand(sock, chatId, message, argText) {
  const send = text => sock.sendMessage(chatId, { text }, { quoted: message });
  const a = String(argText || '').trim().toLowerCase();
  if (a === 'on' || a === 'off') f.setInboxChatbot(a === 'on');
  const on = f.inboxChatbotOn();
  return send(`📥 Inbox Chatbot: ${on ? 'ON ✅' : 'OFF ❌'}\nGroup Chatbot আলাদা — এইটা শুধু inbox-এর AI reply।\n.inboxchatbot on/off দিয়া বদলাও, Telegram Toggles-এও আছে।`);
}
module.exports = { payVerifyCommand, noteCommand, shadowCommand, shadowIntercept, inboxChatbotCommand };
