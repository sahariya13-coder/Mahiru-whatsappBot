'use strict';
/** Catalog+Order+Invoice WhatsApp (Msk 2026-12-15).
 * Trigger likhlei catalog (.catalog lagbe na), number bollei order. */
const shop = require('../lib/shop');
const { formatUserLabel } = require('../lib/displayName');
const slotOf = sock => sock?.__mahiruBotKind === 'sub' ? Number(sock.__mahiruSlot) || null : null;
// Lock (Msk 2026-12-16): Catalog shudhu inbox-e kaj korbe,
// group-e kono kaj korbe na — trigger/select/proof/command sob
// group-e silent block, group catalog add bad.
const isGroupChat = chatId => String(chatId || '').endsWith('@g.us');
// Order-card button tap (Msk 2026-12-27 screenshot): Copy bKash /
// Cancel Order tap AI-te jachhilo. Button id (copybtn <id>) ba
// label-only tap (Copy bKash) duitai ekhane normalize hobe; ei
// tap kokhono AI/owner-agent-er kache jabe na.
function normalizeOrderTap(text) {
  const t = String(text || '').trim().replace(/^[^\p{L}\p{N}.]+/u, '').trim();
  const copyLabel = t.match(/^(?:copy\s+(bkash|nagad|rocket|upay|number)|(bkash|nagad|rocket|upay|number)\s+copy)$/i);
  if (copyLabel) return 'copy ' + String(copyLabel[1] || copyLabel[2]).toLowerCase() + ' number';
  return t;
}
const isOrderButtonTap = text => /^(payment done|payment korechi|cancel order|copybtn\s+\S+|copy\s+(bkash|nagad|rocket|upay|number)\s+number)$/i.test(normalizeOrderTap(text));
const isCopyButtonTap = text => /^(copybtn\s+\S+|copy\s+(bkash|nagad|rocket|upay|number)\s+number)$/i.test(normalizeOrderTap(text));
const isCatalogSelectTap = text => /^catalog select \d{1,3}$/i.test(String(text || '').trim());
function isSelfOrderChat(sock, chatId, message) {
  try { return require('../lib/mahiruCore').isSelfChat(sock, chatId, message); } catch { return false; }
}
async function notify(sock, text, kb) {
  try { return await require('../lib/telegramControl').sendTelegramNotice(text, kb, { sock, force: true }); } catch { return false; }
}
/** Tin nombor (Msk 2026-12-16 7:31 PM): sob ek card-er
 * bhitore — plain order card-ei Payment Information,
 * bKash/Nagad number protita alada line-e long press copy,
 * alada Copy card/button nai. Proof age Order ID nai,
 * inbox-only, group button unchanged. */
// Order notice card-e in-card button (Msk 2026-12-25): Pending/
// Delivered/Invoice card-e button thakbe, tap-e command cholbe.
// Relay na thakle/fail hole plain card — khobor hariye na.
async function sendOrderNoticeCard(sock, chatId, body, buttons, message) {
  if (buttons?.length && sock?.relayMessage) {
    try {
      const cw = require('../lib/channelToWhatsApp');
      const quotedContext = message?.key ? { stanzaId: message.key.id,
        participant: message.key.participant || message.key.remoteJid,
        quotedMessage: message.message } : {};
      const interactive = cw.buildInteractiveMessage(body, buttons, [], null, { quotedContext });
      const sent = await cw.sendInteractiveButtons(sock, chatId, interactive);
      try { require('../lib/mahiruCore').trackBotMessage(sent); } catch {}
      return sent;
    } catch (e) { console.error('[SHOP] order notice button fail, plain:', e?.message || e); }
  }
  return sock.sendMessage(chatId, { text: body }, message ? { quoted: message } : {});
}
const orderNoticeButtons = (o, kinds) => kinds.map(k => k === 'invoice'
  ? { type: 'reply', text: '🧾 Invoice', id: '.invoice ' + o.id }
  : { type: 'reply', text: '📋 Order Status', id: '.order ' + o.id });
async function sendOrderCard(sock, chatId, message, order) {
  const body = shop.orderCardText(order);
  // Order Buttons (Msk 2026-12-16 7:36 PM): Msk customize koira
  // link/reply button order card-er bhitorei add korte parbe.
  // ON button thakle ek-i card interactive (body-te Payment
  // Information number alada line-e, niche button), na thakle
  // plain card. Relay fail hoile plain card — order hariye na.
  const buttons = [...shop.payCopyButtons(), ...shop.activeOrderButtons()].slice(0, 6);
  let sent = null;
  if (buttons.length && sock?.relayMessage) {
    try {
      const cw = require('../lib/channelToWhatsApp');
      const quotedContext = message?.key ? { stanzaId: message.key.id,
        participant: message.key.participant || message.key.remoteJid,
        quotedMessage: message.message } : {};
      const interactive = cw.buildInteractiveMessage(body, buttons, [], null, { quotedContext });
      sent = await cw.sendInteractiveButtons(sock, chatId, interactive);
      console.log('[SHOP] order card one-card buttons sent:', order.id,
        sent?.key?.id || 'no-key', 'buttons', buttons.length,
        buttons.map(b => b.type).join('+'));
    } catch (e) {
      console.error('[SHOP] order button card fail, plain card:', e?.message || e);
      sent = null;
    }
  }
  if (!sent) {
    sent = await sock.sendMessage(chatId, { text: body }, message ? { quoted: message } : {});
    console.log('[SHOP] order card one-card sent:', order.id, sent?.key?.id || 'no-key',
      'Payment Information ek card-e, alada Copy card nai');
  }
  try { require('../lib/mahiruCore').trackBotMessage(sent); } catch {}
  try { if (sent?.key) shop.setOrderCardKey(order.id, sent.key); } catch {}
  return sent;
}
/** Cancel (Msk 2026-12-16): ager order message-tai edit, edit na
 *  hoile (key nai / WhatsApp edit limit / reject) notun message. */
async function updateOrderCard(sock, order) {
  const text = shop.orderCardText(order);
  if (order?.cardKey?.id) {
    try { await sock.sendMessage(order.chatId, { text, edit: order.cardKey }); return 'edited'; }
    catch (e) { console.error('[SHOP] order card edit failed, notun message:', e?.message || e); }
  }
  const sent = await sock.sendMessage(order.chatId, { text });
  try { if (sent?.key) shop.setOrderCardKey(order.id, sent.key); } catch {}
  return 'sent';
}
const unwrap = m => m?.message?.ephemeralMessage?.message || m?.message?.viewOnceMessage?.message ||
  m?.message?.viewOnceMessageV2?.message || m?.message || {};
function mediaOf(message) {
  const u = unwrap(message);
  if (u.imageMessage) return { kind: 'photo', type: 'image', mime: u.imageMessage.mimetype || 'image/jpeg', caption: u.imageMessage.caption || '' };
  if (u.documentMessage) return { kind: 'document', type: 'document', mime: u.documentMessage.mimetype || 'application/octet-stream', fileName: u.documentMessage.fileName || 'proof', caption: u.documentMessage.caption || '' };
  if (u.videoMessage) return { kind: 'video', type: 'video', mime: u.videoMessage.mimetype || 'video/mp4', caption: u.videoMessage.caption || '' };
  return null;
}
async function downloadWa(message, sock) {
  let dl = null;
  try { ({ downloadMediaMessage: dl } = require('@whiskeysockets/baileys')); }
  catch { try { ({ downloadMediaMessage: dl } = require('baileys')); } catch {} }
  if (!dl) return null;
  return Promise.race([dl(message, 'buffer', {}, { reuploadRequest: sock?.updateMediaMessage }),
    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 60000))]);
}

/** Text proof = shudhu shokto signal. Ager regex-e bare
 *  paid/payment/bKash/Nagad thaklei proof dhora hoito — trigger
 *  text ("Ryze paid file lagbe")-tai ager pending order-er proof
 *  hoye report chole gelo, catalog-o aslo na (Msk live 2026-12-16
 *  1:12 PM, proof-first hook catalog-er age chole). Trigger word
 *  ba catalog select number kokhonoi proof na; screenshot/file
 *  media proof ager motoi. Text-e lagbe: payment korechi/done,
 *  taka pathaichi, TrxID, shesh 4 digit, ba order id shoho paid. */
function isTextProof(t, orderId) {
  const text = String(t || '').trim();
  if (!text) return false;
  if (shop.matchTrigger(text)) return false;
  if (/^\d{1,2}$/.test(text)) return false; // catalog select
  if (/^\d{4}$/.test(text)) return true; // payInfo: shesh 4 digit
  if (orderId && text.toUpperCase().includes(String(orderId).toUpperCase()) &&
      /(paid|payment|proof|পেমেন্ট|টাকা)/i.test(text)) return true;
  if (/(payment|পেমেন্ট)\s*(করছি|করলাম|করে|korechi|korlam|kore|done|complete|হইছে|হয়ে গেছে|sent)/i.test(text)) return true;
  if (/paid\s*(করছি|করলাম|korechi|korlam|done|complete)/i.test(text)) return true;
  if (/(টাকা|taka)\s*(পাঠাইছি|পাঠালাম|পাঠানো হইছে|দিছি|দিলাম|দিয়ে দিছি|pathaichi|pathalam|disi|dilam)/i.test(text)) return true;
  if (/(trx\s*id|trxid|transaction\s*id|লেনদেন)/i.test(text)) return true;
  if (/(শেষ|last)\s*\d{3,4}/i.test(text)) return true;
  if (/\b[A-Z0-9]{8,}\b/.test(text) && /(trx|bkash|nagad|payment|paid|বিকাশ|নগদ)/i.test(text)) return true;
  return false;
}
/** Buyer proof (screenshot/file) -> order-e link, buyer Pending,
 *  Telegram-e proof shoho card Paid/Cancel. */
async function shopProofHandle(sock, chatId, message, senderId, text, senderCands) {
  if (isGroupChat(chatId)) return false;
  const media = mediaOf(message);
  const t = normalizeOrderTap(text || media?.caption || '');
  // fromMe proof/trigger ager motoi bondho (loop na); shudhu owner
  // self-chat-e order-card button tap cholbe, jate nijer test-e
  // Copy/Cancel kaj kore. Buyer inbox-e fromMe tap cholbe na.
  if (message.key.fromMe && !(isOrderButtonTap(t) && !media && isSelfOrderChat(sock, chatId, message))) return false;
  // bKash/Nagad Copy button tap (Msk 2026-12-17): number-tai
  // alada message-e, proof hishebe dhora hobe na.
  const copyBtnMatch = t.match(/^copybtn\s+(\S+)$/i);
  if (copyBtnMatch && !media) {
    const cb = shop.listCopyButtons().find(b => b.id === copyBtnMatch[1]);
    if (cb) { await sock.sendMessage(chatId, { text: cb.copy }, { quoted: message }); return true; }
    await sock.sendMessage(chatId, { text: '📋 এই Copy button-টা আর চালু নেই। নতুন order card থেকে আবার চেষ্টা করুন।' }, { quoted: message });
    return true;
  }
  const copyMatch = t.match(/^copy\s+(bkash|nagad|rocket|upay|number)\s+number$/i);
  if (copyMatch && !media) {
    const entry = shop.payEntries().find(e =>
      String(e.label || 'number').toLowerCase() === copyMatch[1].toLowerCase())
      || shop.payEntries()[0];
    if (entry) {
      await sock.sendMessage(chatId, { text: entry.number }, { quoted: message });
      return true;
    }
    await sock.sendMessage(chatId, { text: '📋 Payment নম্বর এখনো set করা হয়নি।' }, { quoted: message });
    return true;
  }
  // Cancel Order button tap (Msk 2026-12-17: click korle order
  // cancel hoibo) — buyer-er pending order cancel, card update.
  if (/^cancel order$/i.test(t) && !media) {
    const mine0 = shop.findPendingOrderByBuyer(senderId, senderCands, chatId);
    if (mine0) {
      const cancelled = shop.setOrderStatus(mine0.id, 'cancelled');
      await updateOrderCard(sock, cancelled);
      await sock.sendMessage(chatId, { text: '❌ Order cancel করা হয়েছে।' }, { quoted: message });
      // Proof/receipt-er age admin notice na (Msk 2026-12-17).
      return true;
    }
    await sock.sendMessage(chatId, { text: '❌ Cancel করার মতো pending order পাওয়া যায়নি।' }, { quoted: message });
    return true;
  }
  // Payment Done button tap (Msk 2026-12-17 correction): payment-er
  // screenshot chaibo.
  if (/^(payment done|payment korechi)$/i.test(t) && !media) {
    const mine1 = shop.findPendingOrderByBuyer(senderId, senderCands, chatId);
    if (mine1) {
      await sock.sendMessage(chatId, { text: '✅ Payment-এর screenshot পাঠান, তাহলেই order confirm হবে।' }, { quoted: message });
      return true;
    }
    await sock.sendMessage(chatId, { text: '✅ Payment নেওয়ার মতো pending order পাওয়া যায়নি।' }, { quoted: message });
    return true;
  }
  const idMatch = t.match(/MSK-\d+/i);
  let order = idMatch ? shop.getOrder(idMatch[0]) : null;
  const mine = shop.findPendingOrderByBuyer(senderId, senderCands, chatId);
  if (order && mine?.id !== order.id) order = null;
  if (!order) order = mine;
  if (!order || order.status !== 'pending') {
    // Meyad sesh (Msk 2026-12-24): 24 ghonta par hole proof
    // nibe na, buyer-ke ekbar sohoj card-e janabe.
    const expired = shop.findExpiredOrderByBuyer(senderId, senderCands, chatId);
    if (expired && (media || isTextProof(t, expired.id))) {
      if (shop.markExpiredNotice(expired.id)) {
        await sock.sendMessage(chatId, { text: '⏰ *মেয়াদ শেষ*\n\nএই order-এর payment proof দেওয়ার ২৪ ঘণ্টা শেষ হয়ে গেছে, তাই proof নেওয়া যাচ্ছে না।\nআবার order করতে trigger word লিখে নতুন করে order করো।' }, { quoted: message });
      }
      return true;
    }
    return false;
  }
  if (!media && !isTextProof(t, order.id)) return false;
  // Proof agei paowa (Msk 2026-12-24): porer photo/replay-te
  // notun Pending card ba report na, chupchap kheye nao — naile
  // ek-i Pending message bar bar jay.
  if (order.proofAt) return true;
  const updated = shop.attachProof(order.id, { kind: media ? media.kind : 'text', caption: t });
  if (!updated) return false;
  // Order ID ekhanei prothom buyer-ke (Msk 2026-12-16: proof-er
  // pore ID, age na) — attachProof-er por proofAt set thakay
  // order card/Copy/invoice-eo ekhon ID dekhbe.
  await sendOrderNoticeCard(sock, chatId, `⏳ *Pending — ${updated.id}*\n\nProof পেয়েছি, check হচ্ছে।\n• Item: ${updated.itemName}\n• দাম: ${updated.price} টাকা`, orderNoticeButtons(updated, ['status']), message);
  // Report shudhu proof-er porei (Msk 2026-12-16): order toirite
  // kono report na. Proof ashle Telegram card + WhatsApp report,
  // WhatsApp report-e reply dile answer buyer-er kache jabe.
  const card = '🧾 Payment Proof — ' + updated.id + '\n\n' + shop.orderTelegramText(updated);
  let buffer = null;
  if (media) { try { buffer = await downloadWa(message, sock); } catch {} }
  // WhatsApp report AGE (Msk 2026-12-16: report ashe na): Telegram
  // media/notice slow ba fail hoileo WhatsApp inbox report atke na.
  // Silent-e WhatsApp report na, Telegram card-i jabe (double na).
  let silent = false;
  try { silent = require('../lib/botMode').isWhatsAppSilentSock(sock); } catch {}
  if (!silent) {
    try {
      const waText = shop.orderWhatsappReportText(updated);
      const content = buffer?.length && media
        ? (media.type === 'image' ? { image: buffer, caption: waText }
          : media.type === 'video' ? { video: buffer, caption: waText }
          : { document: buffer, mimetype: media.mime, fileName: media.fileName || 'proof', caption: waText })
        : { text: waText };
      const ownerNotify = require('../lib/ownerNotify');
      let r = await ownerNotify.sendToBotInboxAndOwner(sock, content);
      if (!r?.sent?.length) {
        // Media/target fail: text report direct bot inbox-e retry,
        // report jeno hariye na jay.
        console.error('[SHOP] WhatsApp proof report first try fail:', JSON.stringify(r?.failed || []));
        const inbox = ownerNotify.getBotInbox(sock);
        if (inbox) {
          const sentMsg = await sock.sendMessage(inbox, { text: waText });
          r = { sent: [inbox], sentDetails: [{ target: inbox, key: sentMsg?.key || null }] };
        }
      }
      for (const d of (r?.sentDetails || [])) if (d.key?.id) shop.setReportReply(d.key.id, updated);
      console.log('[SHOP] WhatsApp proof report:', updated.id, 'sent', (r?.sent || []).length);
    } catch (e) { console.error('[SHOP] WhatsApp proof report failed:', e?.message || e); }
  }
  // Owner notice WhatsApp owner inbox-eo button shoho, shudhu
  // Boss-er jonno (Msk 2026-12-16 7:43 PM). Telegram notice-o
  // thakbe. Tap-e reply command jabe, owner command hishebe cholbe.
  if (!silent && sock?.__mahiruBotKind !== 'sub') {
    try {
      const ownerInbox = require('../lib/ownerNotify').getOwnerInbox();
      if (ownerInbox && sock?.relayMessage) {
        const cw = require('../lib/channelToWhatsApp');
        const btns = [
          { type: 'reply', text: '✅ Payment Approved', id: '.order paid ' + updated.id },
          { type: 'reply', text: '🧾 Receipt', id: '.invoice ' + updated.id },
          { type: 'reply', text: '📦 Delivery', id: '.order delivered ' + updated.id },
          { type: 'reply', text: '❌ Cancel Order', id: '.order cancel ' + updated.id },
        ];
        const interactive = cw.buildInteractiveMessage(
          '👑 *Owner Notice — ' + updated.id + '*\nButton-এ tap করলেই কাজ হবে, শুধু আপনার জন্য।', btns, [], null, {});
        await cw.sendInteractiveButtons(sock, ownerInbox, interactive);
        console.log('[SHOP] owner inbox button notice:', updated.id);
      }
    } catch (e) { console.error('[SHOP] owner inbox button notice failed:', e?.message || e); }
  }
  let sent = false;
  if (buffer?.length) {
    try {
      sent = await require('../lib/telegramControl').sendMediaToTelegram({
        sock, buffer, type: media.type, caption: card, chatId, msgId: message.key.id,
        senderName: updated.buyerLabel, text: t, participant: senderId, fromMe: false,
        fileName: media.fileName, mimetype: media.mime, keyboard: shop.orderKeyboard(updated) });
    } catch {}
  }
  if (!sent) await notify(sock, card, shop.orderKeyboard(updated));
  // Watchdog order/payment notice (Msk 2026-12-18): proof-er porei,
  // bot nam shoho; watchdog /orderbots-e sub bondho thakle oikhanei
  // filter hobe. Buyer number jay na.
  try {
    void require('../lib/watchdogBridge').notifyOrderProof(updated, { sock, buffer, media })
      .catch(e => console.warn('[SHOP] watchdog order notice warning:', e.message));
  } catch {}
  return true;
}
/** Delivery: file/media/text/link buyer-er kache, na dile shudhu
 *  Delivered. Item-e preset thakle auto. */
async function deliverOrder(sock, order, delivery) {
  const item = shop.listItems().find(i => i.id === order.itemId);
  const d = delivery || shop.itemDelivery(item);
  const target = String(order.buyerJid || '').endsWith('@s.whatsapp.net') ? order.buyerJid : order.chatId;
  const idSuffix = shop.buyerOrderIdVisible(order) ? ' — ' + order.id : '';
  let sentWhat = 'none';
  if (d?.kind === 'file' && d.fileStore) {
    const fs = require('fs'); const filePath = shop.deliveryFilePath(d);
    if (fs.existsSync(filePath)) {
      const buffer = fs.readFileSync(filePath);
      const mime = d.mime || 'application/octet-stream';
      const payload = mime.startsWith('image/') ? { image: buffer, caption: d.caption || `📦 Delivery${idSuffix}` }
        : mime.startsWith('video/') ? { video: buffer, caption: d.caption || `📦 Delivery${idSuffix}` }
        : mime.startsWith('audio/') ? { audio: buffer, mimetype: mime }
        : { document: buffer, mimetype: mime, fileName: d.fileName || 'delivery', caption: d.caption || `📦 Delivery${idSuffix}` };
      await sock.sendMessage(target, payload); sentWhat = 'file';
    }
  } else if (d?.text) {
    await sock.sendMessage(target, { text: `📦 *Delivery${idSuffix}*\n\n${d.text}` }); sentWhat = 'text';
  }
  const done = shop.setOrderStatus(order.id, 'delivered');
  await sendOrderNoticeCard(sock, order.chatId,
    `📦 *Order Delivered${idSuffix}*\n• Item: ${order.itemName}` +
    (shop.buyerOrderIdVisible(order) ? '\nধন্যবাদ! Invoice দেখতে নিচের button-এ tap করুন।' : ''),
    shop.buyerOrderIdVisible(order) ? orderNoticeButtons(order, ['invoice', 'status']) : [], null);
  return { order: done, sentWhat };
}

/** Official WhatsApp Business Catalog sync (Msk 2026-12-16):
 *  Mahiru Catalog item official catalog-e add/update. Chhobi na
 *  thakle Mahiru default chhobi, nijer chhobi set korle oitai.
 *  Telegram control-o ei helper-i use kore (duplicate path na). */
async function syncBusinessCatalog(sock, indexOrAll, imageBuffer) {
  const biz = require('../lib/businessCatalog');
  const fs = require('fs');
  const items = shop.listItems();
  const targets = indexOrAll === 'all' || indexOrAll === undefined
    ? items.map((item, n) => ({ item, n }))
    : (items[indexOrAll] ? [{ item: items[indexOrAll], n: indexOrAll }] : []);
  const results = [];
  for (const { item, n } of targets) {
    try {
      let img = imageBuffer?.length ? imageBuffer : null;
      if (!img && item.bizImage?.fileStore) {
        const fp = shop.bizImagePath(item);
        if (fp && fs.existsSync(fp)) img = fs.readFileSync(fp);
      }
      const r = await biz.syncItem(sock, item, img);
      const saved = shop.setItemBizProduct(n, r.product);
      results.push({ ok: true, n, item: saved || item, created: r.created, product: r.product });
      console.log('[SHOP] business catalog sync:', item.name, r.created ? 'created' : 'updated', r.product?.id || 'no-id');
    } catch (e) {
      results.push({ ok: false, n, item, error: biz.friendlyError(e) });
      console.error('[SHOP] business catalog sync fail:', item.name, e?.message || e);
    }
  }
  return results;
}
function bizResultsText(results) {
  if (!results.length) return '🛍️ কোনো Catalog item নেই — আগে item add করো।';
  const ok = results.filter(r => r.ok).length;
  return ['🛍️ *Business Catalog Sync*', '',
    ...results.map(r => r.ok
      ? `${r.n + 1}. ✅ ${r.item.name} — official catalog-এ ${r.created ? 'add' : 'update'} হয়েছে${r.product?.reviewStatus?.whatsapp ? ' • Review: ' + r.product.reviewStatus.whatsapp : ''}`
      : `${r.n + 1}. ❌ ${r.item.name} — ${r.error}`),
    '', `সফল: ${ok}/${results.length}টা`].join('\n');
}

/* Catalog carousel (Msk 2026-12-27, live fix): text-only card
 * WhatsApp-e "doesn't support it" dekhay (owner live test,
 * WhatsApp latest thakleo). Tai carousel shudhu sob item-e
 * owner-er deowa chhobi thakle; Baileys 7.3.1 native
 * buildInteractiveMessage diye image header card, unwrapped.
 * Kono item-e chhobi na thakle / 1ta item hole unsupported
 * message na pathiye ager list catalog. Default chhobi na. */
const CAROUSEL_MAX_CARDS = 10;
function catalogChunks(items) {
  const chunks = [];
  let rest = items.map((item, n) => ({ item, n }));
  while (rest.length) {
    let size = Math.min(CAROUSEL_MAX_CARDS, rest.length);
    if (rest.length - size === 1 && size > 2) size -= 1; // shesh chunk-e 1 card na
    chunks.push(rest.slice(0, size)); rest = rest.slice(size);
  }
  return chunks;
}
function catalogCardBody(item, n) {
  const price = item.price ? item.price + ' টাকা' : 'দাম জানতে message দাও';
  const lines = [`*${n + 1}. ${item.name}*`, `💰 ${price}${item.duration ? '  •  ⏰ ' + item.duration : ''}`];
  if (item.desc) lines.push('📝 ' + String(item.desc).replace(/\s+/g, ' ').trim());
  let body = lines.join('\n');
  if (body.length > 160) body = body.slice(0, 157).trimEnd() + '…';
  return body;
}
function itemImageBuffer(item) {
  try {
    if (!item?.bizImage?.fileStore) return null;
    const fs = require('fs');
    const fp = shop.bizImagePath(item);
    if (fp && fs.existsSync(fp)) { const b = fs.readFileSync(fp); return b.length ? b : null; }
  } catch {}
  return null;
}
const catalogCarouselEligible = (items) =>
  Array.isArray(items) && items.length >= 2 && items.every(i => itemImageBuffer(i));
async function buildCatalogCarousel(sock, chunk, page, pages, message) {
  let baileys = null;
  try { baileys = require('@whiskeysockets/baileys'); } catch { try { baileys = require('baileys'); } catch {} }
  if (!baileys?.buildInteractiveMessage || !baileys?.prepareWAMessageMedia || !sock?.waUploadToServer)
    throw new Error('carousel native builder/upload path nai');
  const cards = chunk.map(({ item, n }) => {
    const img = itemImageBuffer(item);
    if (!img) throw new Error('carousel item-e chhobi nai: ' + item.name);
    return {
      header: { title: `${n + 1}. ${item.name}`.slice(0, 60),
        subtitle: item.price ? item.price + ' টাকা' : 'দাম জানতে message দাও',
        image: img },
      body: catalogCardBody(item, n),
      footer: 'Mahiru Shiina • MSK',
      buttons: [{ type: 'quick_reply', id: 'catalog select ' + (n + 1),
        text: `আমি এটা নিবো: ${n + 1}` }] };
  });
  const interactive = await baileys.buildInteractiveMessage({
    body: '🛒 *Catalog*\nপাশে সরিয়ে item দেখুন, নিতে card-এর button চাপুন অথবা number লিখুন।'
      + (pages > 1 ? ` (${page}/${pages})` : ''),
    carousel: { cards, cardType: 1, messageVersion: 1 } },
    async ({ image }) => baileys.prepareWAMessageMedia(
      { image, mimetype: image?.[0] === 0x89 ? 'image/png'
        : image?.toString('ascii', 0, 4) === 'RIFF' ? 'image/webp' : 'image/jpeg' },
      { upload: sock.waUploadToServer }));
  if (message?.key?.id) interactive.contextInfo = {
    stanzaId: message.key.id,
    participant: message.key.participant || message.key.remoteJid,
    quotedMessage: message.message };
  return interactive;
}
async function sendCatalogCarousel(sock, chatId, message, items) {
  if (!sock?.relayMessage) throw new Error('relayMessage nai');
  if (!catalogCarouselEligible(items)) throw new Error('carousel-e sob item-e chhobi lage');
  let baileys = null;
  try { baileys = require('@whiskeysockets/baileys'); } catch { try { baileys = require('baileys'); } catch {} }
  const chunks = catalogChunks(items);
  let sent = null;
  for (let i = 0; i < chunks.length; i++) {
    const interactive = await buildCatalogCarousel(sock, chunks[i], i + 1, chunks.length, message);
    let waMessage;
    if (baileys?.generateWAMessageFromContent) {
      waMessage = baileys.generateWAMessageFromContent(chatId,
        { interactiveMessage: interactive }, { userJid: sock?.user?.id });
    } else {
      waMessage = { key: { id: 'CAR' + Date.now().toString(36).toUpperCase() + i,
        remoteJid: chatId, fromMe: true }, message: { interactiveMessage: interactive } };
    }
    await sock.relayMessage(chatId, waMessage.message, { messageId: waMessage.key.id,
      additionalNodes: [{ tag: 'biz', attrs: {}, content: [{ tag: 'interactive',
        attrs: { type: 'native_flow', v: '1' },
        content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }] }] }] });
    sent = { key: waMessage.key, message: waMessage.message };
    try { require('../lib/mahiruCore').trackBotMessage(sent); } catch {}
  }
  return sent;
}

async function sendCatalog(sock, chatId, message, senderId, senderCands) {
  shop.setPendingSel(senderId, chatId, senderCands);
  // Catalog list select (Msk 2026-12-17 screenshot: menu-r moto
  // radio list, button na): Select chaple item list, select
  // korlei number reply -> order card.
  let sent = null;
  const items = shop.listItems(true);
  if (catalogCarouselEligible(items)) {
    try { sent = await sendCatalogCarousel(sock, chatId, message, items); }
    catch (e) { console.error('[SHOP] catalog carousel fail, ager catalog:', e?.message || e); sent = null; }
  } else if (items.length) {
    console.log('[SHOP] catalog list: sob item-e chhobi nai ba 1ta item, carousel na');
  }
  if (!sent && items.length) {
    try {
      const { sendInteractiveCard } = require('../lib/buttonEngine');
      sent = await sendInteractiveCard(sock, chatId, {
        body: shop.catalogText().replace(/^🛒 \*Catalog\*\n/, ''),
        footer: 'Mahiru Shiina • MSK',
        headerTitle: '🛒 Catalog',
        headerSubtitle: 'Item select করুন',
        buttons: [{ text: '📋 Item বাছুন', type: 'single_select', sections: [{
          title: '🛒 Catalog Item',
          rows: items.slice(0, 10).map((i, n) => ({
            header: '', title: `আমি এটা নিবো: ${n + 1}. ${i.name}`,
            description: '',
            id: String(n + 1) })) }] }],
        quoted: message });
    } catch (e) { console.error('[SHOP] catalog list fail, plain:', e?.message || e); sent = null; }
  }
  if (!sent) sent = await sock.sendMessage(chatId, { text: shop.catalogText() }, { quoted: message });
  // Bot-er nijer catalog message-e item name (Paid File) thake —
  // fromMe echo trigger hishebe dhora porle loop hobe, tai track.
  try { require('../lib/mahiruCore').trackBotMessage(sent); } catch {}
  console.log('[SHOP] catalog sent:', String(chatId).endsWith('@lid') ? 'lid' : 'pn', sent?.key?.id || 'no-key');
  return true;
}
/** Non-command message: trigger -> catalog, pending number -> order.
 * true return korle main AI reply skip korbe. */
async function shopAutoHandle(sock, chatId, message, senderId, text, senderCands) {
  if (isGroupChat(chatId)) return false;
  const t = String(text || '').trim();
  if (t.startsWith('.')) return false;
  // Bot login account theke owner nije inbox-e trigger likhle
  // catalog ashbe na (Msk 2026-12-23: "ami likhle kaj korbe na,
  // buyer likhle kaj korbe"). Buyer-er incoming trigger ager
  // motoi. fromMe proof-o na — proof shudhu buyer-er. Pending
  // number select path bodlano hoy nai.
  const fromMe = Boolean(message.key.fromMe);
  // Order tap proof-handler-ei jabe (fromMe self-chat gate tar
  // bhitorei); trigger fromMe-te ager motoi bondho.
  if (await shopProofHandle(sock, chatId, message, senderId, t, senderCands)) return true;
  if (!t) return false;
  // Carousel card tap: pending thakuk ba na thakuk, nijer item-i
  // order hobe, AI-te jabe na. fromMe shudhu owner self-chat-e.
  if (isCatalogSelectTap(t)) {
    if (fromMe && !isSelfOrderChat(sock, chatId, message)) return false;
    const item = shop.pickItem(t);
    if (!item) return false;
    shop.clearPendingSel(senderId, chatId, senderCands);
    const info = await formatUserLabel(sock, senderId, { chatId, message });
    const order = shop.createOrder({ item, buyerJid: senderId, buyerLabel: info.name || 'একজন member', chatId, slot: slotOf(sock), buyerCands: senderCands });
    await sendOrderCard(sock, chatId, message, order);
    return true;
  }
  if (!fromMe && shop.matchTrigger(t)) {
    console.log('[SHOP] trigger match: buyer inbox');
    await sendCatalog(sock, chatId, message, senderId, senderCands); return true;
  }
  if (shop.getPendingSel(senderId, chatId, senderCands)) {
    const item = shop.pickItem(t);
    if (item) {
      shop.clearPendingSel(senderId, chatId, senderCands);
      const info = await formatUserLabel(sock, senderId, { chatId, message });
      const order = shop.createOrder({ item, buyerJid: senderId, buyerLabel: info.name || 'একজন member', chatId, slot: slotOf(sock), buyerCands: senderCands });
      await sendOrderCard(sock, chatId, message, order);
      // Proof-er age report na (Msk 2026-12-16) — proof ashle report.
      return true;
    }
  }
  return false;
}
async function catalogCommand(sock, chatId, message, senderId, argText, isOwner) {
  if (isGroupChat(chatId)) return false;
  const send = text => sock.sendMessage(chatId, { text }, { quoted: message });
  const arg = String(argText || '').trim();
  const [sub, ...rest] = arg.split(/\s+/);
  const restText = rest.join(' ');
  if (!arg) return sendCatalog(sock, chatId, message, senderId);
  if (sub === 'trigger' || sub === 'triggers') {
    const [act, ...r2] = rest;
    if (!isOwner) return send('🛒 Trigger word শুধু Bot Owner/Sudo edit করতে পারবে — Telegram control-এও আছে।');
    if (!act || act === 'list') return send('🔤 *Trigger Word* (এগুলো লিখলেই catalog আসবে)\n\n' + shop.listTriggers().map((w, i) => `${i + 1}. ${w}`).join('\n') + '\n\n.catalog trigger add <লেখা>\n.catalog trigger edit <নম্বর> <নতুন লেখা>\n.catalog trigger del <নম্বর>');
    if (act === 'add') { const w = shop.addTrigger(r2.join(' ')); return send(w ? `🔤 Trigger add হয়েছে: *${w}*\nএখন কেউ এটি লিখলেই catalog আসবে।` : '🔤 লেখাটা দাও — .catalog trigger add paid file'); }
    if (act === 'edit') { const w = shop.editTrigger(Number(r2[0]) - 1, r2.slice(1).join(' ')); return send(w ? `🔤 Trigger বদলেছে: *${w}*` : '🔤 হয়নি — .catalog trigger list দিয়ে নম্বর দেখো।'); }
    if (act === 'del' || act === 'delete') return send(shop.deleteTrigger(Number(r2[0]) - 1) ? '🔤 Trigger delete হয়েছে।' : '🔤 ওই নম্বর নেই — .catalog trigger list দেখো।');
    return send('🔤 .catalog trigger list / add / edit / del');
  }
  if (sub === 'orderbtn' || sub === 'orderbutton' || sub === 'buttons') {
    if (!isOwner) return send('🔘 Order Button শুধু Bot Owner/Sudo edit করতে পারবে — Telegram control-এও আছে।');
    const [act, ...r2] = rest; const arg2 = r2.join(' ');
    const listText = () => {
      const list = shop.listOrderButtons();
      const lines = ['🔘 *Order Button* (order card-এর ভিতরে)', '',
        list.length ? 'ON button order card-এ যাবে:' : 'কোনো button নেই — order card plain যাবে।'];
      list.forEach((b, n) => lines.push(`${n + 1}. ${b.on === false ? '🔴 OFF' : '🟢 ON'} ${b.type === 'link' ? '🔗' : '↩️'} ${b.text} → ${b.value}`));
      lines.push('', '.catalog orderbtn add link <button লেখা> | <link>',
        '.catalog orderbtn add reply <button লেখা> | <reply লেখা>',
        '.catalog orderbtn edit <নম্বর> <button লেখা> | <link/reply লেখা>',
        '.catalog orderbtn on/off/del <নম্বর>');
      return lines.join('\n');
    };
    if (!act || act === 'list') return send(listText());
    if (act === 'add') { const ty = (r2[0] || '').toLowerCase();
      const [t, v] = r2.slice(1).join(' ').split('|').map(s => s?.trim());
      const b = shop.addOrderButton(ty, t, v);
      return send(b ? `🔘 Order Button add হয়েছে ✅\n${b.type === 'link' ? '🔗' : '↩️'} ${b.text} → ${b.value}` : '🔘 এমনভাবে দাও:\n.catalog orderbtn add link 🌐 Website | https://example.com\n.catalog orderbtn add reply ✅ Payment Done | payment korechi'); }
    if (act === 'edit') { const [t, v] = r2.slice(1).join(' ').split('|').map(s => s?.trim());
      const b = shop.editOrderButton(Number(r2[0]) - 1, { text: t, value: v });
      return send(b ? `🔘 Order Button বদলেছে ✅\n${b.text} → ${b.value}` : '🔘 হয়নি — .catalog orderbtn list দেখো।'); }
    if (act === 'del' || act === 'delete') return send(shop.deleteOrderButton(Number(r2[0]) - 1) ? '🔘 Order Button delete হয়েছে।' : '🔘 ওই নম্বর নেই।');
    if (act === 'on' || act === 'off') { const idx = Number(r2[0]) - 1;
      if (!shop.listOrderButtons()[idx]) return send('🔘 আগে add করো, তারপর ON/OFF।');
      if ((shop.listOrderButtons()[idx].on !== false) !== (act === 'on')) shop.toggleOrderButton(idx);
      return send(listText()); }
    return send(listText());
  }
  if (sub === 'copybtn' || sub === 'copybutton') {
    if (!isOwner) return send('📋 Copy Button শুধু Bot Owner/Sudo edit করতে পারবে — Telegram control-এও আছে।');
    const [act, ...r2] = rest; const arg2 = r2.join(' ');
    const listText = () => {
      const manual = shop.listCopyButtons();
      const lines = ['📋 *Catalog Copy Button*', '',
        manual.length ? 'Manual button order card-এ যাবে:' : 'Manual নেই — Payment নিয়ম থেকে auto button যাবে।'];
      (manual.length ? manual : shop.orderCopyButtons().map(b => ({ text: b.text, copy: b.copyCode, on: true })))
        .forEach((b, n) => lines.push(`${n + 1}. ${b.on === false ? '🔴 OFF' : '🟢 ON'} ${b.text} → ${b.copy}`));
      lines.push('', '.catalog copybtn add <button লেখা> | <copy হবে যেটা>',
        '.catalog copybtn edit <নম্বর> <button লেখা> | <copy হবে যেটা>',
        '.catalog copybtn on/off/del <নম্বর> • seed (auto থেকে নাও) • reset (auto-তে ফিরো)',
        '.catalog copybtn diag <PN number> <LID> — eki Copy card PN+LID duijaygay test');
      return lines.join('\n');
    };
    if (!act || act === 'list') return send(listText());
    if (act === 'add') { const [t, c] = arg2.split('|').map(s => s?.trim());
      const b = shop.addCopyButton(t, c); return send(b ? `📋 Copy Button add হয়েছে ✅\n${b.text} → ${b.copy}` : '📋 এমনভাবে দাও: .catalog copybtn add 📋 Copy bKash | 01XXXXXXXXX'); }
    if (act === 'edit') { const [t, c] = r2.slice(1).join(' ').split('|').map(s => s?.trim());
      const b = shop.editCopyButton(Number(r2[0]) - 1, { text: t, copy: c });
      return send(b ? `📋 Copy Button বদলেছে ✅\n${b.text} → ${b.copy}` : '📋 হয়নি — .catalog copybtn list দেখো।'); }
    if (act === 'del' || act === 'delete') return send(shop.deleteCopyButton(Number(r2[0]) - 1) ? '📋 Copy Button delete হয়েছে।' : '📋 ওই নম্বর নেই।');
    if (act === 'on' || act === 'off') { const idx = Number(r2[0]) - 1;
      if (!shop.listCopyButtons()[idx]) return send('📋 আগে seed/add করো, তারপর ON/OFF।');
      if ((shop.listCopyButtons()[idx].on !== false) !== (act === 'on')) shop.toggleCopyButton(idx);
      return send(listText()); }
    if (act === 'seed') { const s = shop.seedCopyButtonsFromPayInfo();
      return send(s.length ? '📋 Auto button manual list-এ এসেছে — এখন edit করতে পারবে।\n\n' + listText() : '📋 Payment নিয়মে number নেই, seed হয়নি।'); }
    if (act === 'diag') {
      const r = await require('../lib/waPairSystem').sendCopyDiagnostic(sock, r2[0], r2[1]);
      return send('📋 *Copy Diagnostic pathano হয়েছে*\n' +
        r.map(x => `• ${x.kind.toUpperCase()}: ${x.mode}${x.via ? ' (via ' + x.via + ')' : ''}`).join('\n') +
        '\nDuita chat-ei button dekhle tap koira dekho konta copy hoy। Log-e [COPYDIAG] ache।');
    }
    if (act === 'reset') { shop.resetCopyButtons(); return send('📋 Manual button বাদ — আবার auto button যাবে।\n\n' + listText()); }
    return send(listText());
  }

  if (sub === 'biz' || sub === 'business' || sub === 'official') {
    if (!isOwner) return send('🛍️ Business Catalog শুধু Bot Owner/Sudo sync করতে পারবে — Telegram control-এও আছে।');
    const biz = require('../lib/businessCatalog');
    const [act, ...r2] = rest;
    const items = shop.listItems();
    const statusText = () => ['🛍️ *Official Business Catalog*', '',
      items.length ? items.map((i, n) => `${n + 1}. ${i.on === false ? '🔴 OFF' : '🟢 ON'} ${i.name} — ${i.price} টাকা\n   ${shop.bizLabel(i)}${i.bizImage ? ' • 🖼️ নিজের ছবি set' : ' • 🖼️ default ছবি'}`).join('\n')
        : 'কোনো Mahiru Catalog item নেই।',
      '', '.catalog biz sync — সব item official catalog-এ add/update',
      '.catalog biz sync <নম্বর> — একটা item (ছবিতে reply দিলে ওই ছবিই set+sync)',
      '.catalog biz image <নম্বর> — ছবিতে reply দিয়ে item-এর ছবি set+sync',
      '.catalog biz list — official catalog-এ এখন যা আছে',
      '.catalog biz del <নম্বর> — official catalog থেকে বাদ'].join('\n');
    if (!act || act === 'status') return send(statusText());
    if (act === 'list') {
      try {
        const products = await biz.listOfficial(sock, 50);
        return send(products.length
          ? '🛍️ *Official Business Catalog* (' + products.length + 'টা)\n\n' + products.map((x, n) => biz.officialLine(x, n)).join('\n')
          : '🛍️ Official catalog খালি — Business account না হইলে, বা কোনো product add না থাকলে এমন দেখায়।\n\n' + statusText());
      } catch (e) { return send('🛍️ Official catalog আনা যায়নি: ' + biz.friendlyError(e) + '\n\n' + statusText()); }
    }
    if (act === 'sync' || act === 'image') {
      const all = act === 'sync' && (!r2[0] || /^all$/i.test(r2[0]));
      const n = all ? 'all' : Number(r2[0]) - 1;
      if (!all && !items[n]) return send('🛍️ এমনভাবে দাও:\n.catalog biz sync — সব item\n.catalog biz sync 1 — একটা item\nছবিতে reply দিয়ে .catalog biz image 1 — ছবি set+sync');
      let img = null;
      const quoted = message.message?.extendedTextMessage?.contextInfo?.quotedMessage;
      const ownMedia = mediaOf(message);
      const qm = quoted ? { key: message.key, message: quoted } : (ownMedia?.type === 'image' ? message : null);
      if (qm && mediaOf(qm)?.type === 'image') {
        const buf = await downloadWa(qm, sock).catch(() => null);
        if (buf?.length && !all) {
          const savedImg = shop.saveBizImage(buf, items[n].name + '.jpg', 'image/jpeg');
          if (savedImg) shop.setItemBizImage(n, savedImg);
          img = buf;
        }
      }
      if (act === 'image' && !img) return send('🖼️ ছবিতে reply দিয়ে লিখো: .catalog biz image ' + (n + 1));
      await send('🛍️ Business Catalog sync হচ্ছে...');
      return send(bizResultsText(await syncBusinessCatalog(sock, n, img)));
    }
    if (act === 'del' || act === 'delete') {
      const n = Number(r2[0]) - 1; const item = items[n];
      if (!item) return send('🛍️ .catalog biz del <নম্বর>');
      if (!item.biz?.productId) return send('🛍️ এই item official catalog-এ sync হয়নি।');
      try {
        await biz.deleteOfficial(sock, item.biz.productId);
        shop.setItemBizProduct(n, null);
        return send('🛍️ Official catalog থেকে বাদ হয়েছে ✅\n• ' + item.name + '\nMahiru Catalog item আগের মতোই আছে।');
      } catch (e) { return send('🛍️ বাদ হয়নি: ' + biz.friendlyError(e)); }
    }
    return send(statusText());
  }
  if (sub === 'add' || sub === 'edit' || sub === 'del' || sub === 'delete' || sub === 'on' || sub === 'off' || sub === 'payinfo' || sub === 'delivery') {
    if (!isOwner) return send('🛒 Catalog item/dam শুধু Bot Owner/Sudo fix করতে পারবে — Telegram control-এও আছে।');
    if (sub === 'add') { const it = shop.addItem(restText); return send(it ? `🛒 Item add হয়েছে\n• ${it.name} — ${it.price} টাকা${it.duration ? ' • ⏰ ' + it.duration : ''}` : '🛒 এমনভাবে দাও: .catalog add Paid File | 100 | 1 মাস | details'); }
    if (sub === 'edit') { const [n, ...r2] = rest; const it = shop.editItem(Number(n) - 1, r2.join(' ')); return send(it ? `🛒 Item বদলেছে\n• ${it.name} — ${it.price} টাকা${it.duration ? ' • ⏰ ' + it.duration : ''}` : '🛒 হয়নি — .catalog দিয়ে নম্বর দেখো।'); }
    if (sub === 'del' || sub === 'delete') return send(shop.deleteItem(Number(rest[0]) - 1) ? '🛒 Item delete হয়েছে।' : '🛒 ওই নম্বর নেই।');
    if (sub === 'payinfo') { const saved = shop.setPayInfo(restText); return send('💳 Payment নিয়ম save হয়েছে ✅\n\n' + saved + '\n\nOrder card-এ payment number 📋 Copy button সহ দেখবে।'); }
    if (sub === 'delivery') {
      const n = Number(rest[0]) - 1; const item = shop.listItems()[n];
      if (!item) return send('📦 .catalog delivery <item নম্বর> <text/link> — অথবা file-এ reply দিয়ে .catalog delivery <নম্বর>');
      const quoted = message.message?.extendedTextMessage?.contextInfo?.quotedMessage;
      if (quoted) {
        const qm = { key: message.key, message: quoted };
        const media = mediaOf(qm);
        if (media) { const buf = await downloadWa(qm, sock).catch(() => null);
          if (buf?.length) { const d = shop.saveDeliveryFile(buf, media.fileName || item.name, media.mime);
            shop.setItemDelivery(n, d); return send(`📦 Delivery file set হয়েছে — *${item.name}*\nPaid হলেই auto buyer-এর কাছে যাবে।`); } }
      }
      const txt = rest.slice(1).join(' ').trim();
      if (/^(clear|del|delete|off)$/i.test(txt)) { shop.setItemDelivery(n, null); return send('📦 Delivery preset বাদ হয়েছে — Paid-এর পর নিজে দিতে পারবে, Skip-ও চলবে।'); }
      if (!txt) return send('📦 .catalog delivery ' + (n + 1) + ' <text/link> — অথবা file-এ reply দিয়ে এই command');
      shop.setItemDelivery(n, { kind: 'text', text: txt });
      return send(`📦 Delivery set হয়েছে — *${item.name}*\nPaid হলেই auto buyer-এর কাছে যাবে।`);
    }
    shop.setAutoCatalog(sub === 'on');
    return send(`🛒 Auto Catalog: ${sub === 'on' ? 'ON ✅ (trigger লিখলেই catalog)' : 'OFF ❌'}`);
  }
  // .catalog 1 -> order
  const item = shop.pickItem(arg);
  if (item) {
    const info = await formatUserLabel(sock, senderId, { chatId, message });
    const mk = message?.key || {};
    const order = shop.createOrder({ item, buyerJid: senderId, buyerLabel: info.name || 'একজন member', chatId, slot: slotOf(sock), buyerCands: mk.fromMe ? [] : [mk.participantAlt, mk.remoteJidAlt, mk.participant, mk.remoteJid].filter(Boolean) });
    await sendOrderCard(sock, chatId, message, order);
    // Proof-er age report na (Msk 2026-12-16) — proof ashle report.
    return true;
  }
  return sendCatalog(sock, chatId, message, senderId);
}
async function buyCommand(sock, chatId, message, senderId, argText) {
  return catalogCommand(sock, chatId, message, senderId, argText, false);
}
async function orderCommand(sock, chatId, message, senderId, argText, isOwner) {
  if (isGroupChat(chatId)) return false;
  const send = text => sock.sendMessage(chatId, { text }, { quoted: message });
  const arg = String(argText || '').trim();
  const [sub, ...rest] = arg.split(/\s+/);
  if (isOwner && (sub === 'list' || !arg)) {
    const list = shop.listOrders();
    if (!list.length) return send('🛒 কোনো order নেই।');
    return send('🛒 *Order Book*\n\n' + list.slice(0, 20).map(o => `• ${o.id} — ${o.itemName} (${o.price} টাকা) ${shop.statusLabel(o.status)} — ${o.buyerLabel}`).join('\n'));
  }
  if (isOwner && ['paid', 'delivered', 'cancel'].includes(sub)) {
    const o = shop.setOrderStatus(rest[0], sub === 'cancel' ? 'cancelled' : sub, rest.slice(1).join(' '));
    if (!o) return send('🛒 ওই Order ID নেই — .order list দেখো।');
    try { if (sub === 'cancel') await updateOrderCard(sock, o);
      else await sock.sendMessage(o.chatId, { text: sub === 'paid' ? shop.invoiceText(o) : shop.orderCardText(o) }); } catch {}
    if (sub === 'paid') {
      const item = shop.listItems().find(i => i.id === o.itemId);
      if (shop.itemDelivery(item)) { const r = await deliverOrder(sock, o);
        return send(`🛒 ${o.id} Paid ✅ — Delivery auto গেছে, এখন ${shop.statusLabel(r.order.status)}।`); }
      return send(`🛒 ${o.id} Paid ✅ — invoice গেছে। Delivery দিতে Telegram card-এ 📦 Delivery, না দিলেও .order delivered ${o.id} চলবে।`);
    }
    if (sub === 'delivered') return send(`🛒 ${o.id} এখন ${shop.statusLabel(o.status)} — buyer-কে জানানো হয়েছে।`);
    return send(`🛒 ${o.id} এখন ${shop.statusLabel(o.status)} — buyer-কে জানানো হয়েছে।`);
  }
  const o = shop.getOrder(arg);
  if (!o) return send('🧾 Order ID দাও — যেমন .order MSK-1024');
  if (!isOwner && shop.cleanJid(o.buyerJid) !== shop.cleanJid(senderId)) return send('🧾 এই order-টা তোমার না। নিজের Order ID দাও।');
  // Proof-er age buyer-ke ID confirm na (guess koirao na).
  if (!isOwner && !shop.buyerOrderIdVisible(o)) return send('🧾 Payment করে screenshot (proof) পাঠাও — proof দিলেই Order ID পাবে।');
  return send(shop.orderCardText(o, { showId: isOwner || undefined }));
}
async function invoiceCommand(sock, chatId, message, senderId, argText, isOwner) {
  if (isGroupChat(chatId)) return false;
  const send = text => sock.sendMessage(chatId, { text }, { quoted: message });
  const o = shop.getOrder(String(argText || '').trim());
  if (!o) return send('🧾 Invoice ID দাও — যেমন .invoice MSK-1024');
  if (!isOwner && shop.cleanJid(o.buyerJid) !== shop.cleanJid(senderId)) return send('🧾 এই invoice-টা তোমার না। নিজের Order ID দাও।');
  if (!isOwner && !shop.buyerOrderIdVisible(o)) return send('🧾 Payment করে screenshot (proof) পাঠাও — proof দিলেই Order ID পাবে।');
  const body = shop.invoiceText(o, { showId: isOwner || undefined });
  if (shop.buyerOrderIdVisible(o) || isOwner)
    return sendOrderNoticeCard(sock, chatId, body, orderNoticeButtons(o, ['status']), message);
  return send(body);
}
/** WhatsApp proof report-e owner reply -> answer buyer-er kache. */
async function shopReportReplyHandle(sock, chatId, message, text) {
  const t = String(text || '').trim();
  if (!t || !message?.key?.fromMe) return false;
  const u = unwrap(message);
  const ctx = u.extendedTextMessage?.contextInfo || u.imageMessage?.contextInfo ||
    u.videoMessage?.contextInfo || u.documentMessage?.contextInfo || {};
  const ref = ctx.stanzaId ? shop.getReportReply(ctx.stanzaId) : null;
  if (!ref) return false;
  const order = shop.getOrder(ref.orderId);
  const target = order?.chatId || ref.chatId;
  if (!target) return false;
  await sock.sendMessage(target, { text: t });
  await sock.sendMessage(chatId, { text: `✅ Buyer-কে answer গেছে — ${ref.orderId}` }, { quoted: message });
  return true;
}

/** Silent mode catalog exception (Msk 2026-12-19: sub-bot catalog
 * button kaj kore na): Silent-e buyer-er catalog tap (item select
 * number / Payment Done / Cancel / Copy) command na boila silent
 * gate-e atke jeto, button chapleo kichu hoito na. Pending select
 * ba pending order thaklei shudhu oi buyer-er catalog tap cholbe;
 * baki silent niyom ager motoi. Main/sub ek-i helper. */
function catalogTapText(message) {
  let t = '';
  try { t = require('../lib/buttonEngine').extractInteractiveCommand(message) || ''; } catch {}
  if (!t) { try { t = require('../lib/silentOwner').messageText(message) || ''; } catch {} }
  return normalizeOrderTap(t);
}
function isCatalogBuyerMessage(sock, message) {
  try {
    const key = message?.key || {};
    const chatId = String(key.remoteJid || '');
    if (!chatId || isGroupChat(chatId)) return false;
    // Silent-eo owner self-chat order tap cholbe; onno fromMe na.
    const t0 = catalogTapText(message);
    if (key.fromMe && !((isOrderButtonTap(t0) || isCatalogSelectTap(t0)) && isSelfOrderChat(sock, chatId, message))) return false;
    const t = t0;
    if (!t || t.startsWith('.')) return false;
    const cands = [key.participantAlt, key.remoteJidAlt, key.participantPn,
      key.senderPn, key.participant, key.remoteJid].filter(Boolean);
    const senderId = cands.find(v => String(v).toLowerCase().endsWith('@lid')) || cands[0] || chatId;
    if (isCatalogSelectTap(t)) return Boolean(shop.pickItem(t));
    const isSelect = /^\d{1,2}$/.test(t) || /আমি এটা নিবো/.test(t);
    if (isSelect) return Boolean(shop.getPendingSel(senderId, chatId, cands));
    if (isCopyButtonTap(t)) return true;
    if (isOrderButtonTap(t)) return Boolean(shop.findPendingOrderByBuyer(senderId, cands, chatId));
    return false;
  } catch { return false; }
}
async function handleCatalogBuyerSilent(sock, message) {
  const key = message?.key || {};
  const chatId = String(key.remoteJid || '');
  const cands = [key.participantAlt, key.remoteJidAlt, key.participantPn,
    key.senderPn, key.participant, key.remoteJid].filter(Boolean);
  const senderId = cands.find(v => String(v).toLowerCase().endsWith('@lid')) || cands[0] || chatId;
  return shopAutoHandle(sock, chatId, message, senderId, catalogTapText(message), cands);
}
module.exports = { isCatalogBuyerMessage, handleCatalogBuyerSilent, catalogTapText, normalizeOrderTap, isOrderButtonTap, isCopyButtonTap, isCatalogSelectTap, buildCatalogCarousel, sendCatalogCarousel, catalogChunks, catalogCarouselEligible, itemImageBuffer, CAROUSEL_MAX_CARDS, isTextProof, shopAutoHandle, shopReportReplyHandle, shopProofHandle, deliverOrder, sendOrderCard, updateOrderCard, catalogCommand, buyCommand, orderCommand, invoiceCommand, sendCatalog, syncBusinessCatalog, bizResultsText };
