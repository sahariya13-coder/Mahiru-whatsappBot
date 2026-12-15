'use strict';
/** Catalog+Order+Invoice WhatsApp (Msk 2026-12-15).
 * Trigger likhlei catalog (.catalog lagbe na), number bollei order. */
const shop = require('../lib/shop');
const { formatUserLabel } = require('../lib/displayName');
const slotOf = sock => sock?.__mahiruBotKind === 'sub' ? Number(sock.__mahiruSlot) || null : null;
async function notify(sock, text, kb) {
  try { return await require('../lib/telegramControl').sendTelegramNotice(text, kb, { sock, force: true }); } catch { return false; }
}
async function sendCatalog(sock, chatId, message, senderId) {
  shop.setPendingSel(senderId, chatId);
  await sock.sendMessage(chatId, { text: shop.catalogText() }, { quoted: message });
  return true;
}
/** Non-command message: trigger -> catalog, pending number -> order.
 * true return korle main AI reply skip korbe. */
async function shopAutoHandle(sock, chatId, message, senderId, text) {
  const t = String(text || '').trim();
  if (!t || t.startsWith('.') || message.key.fromMe) return false;
  if (shop.matchTrigger(t)) { await sendCatalog(sock, chatId, message, senderId); return true; }
  if (shop.getPendingSel(senderId, chatId)) {
    const item = shop.pickItem(t);
    if (item) {
      shop.clearPendingSel(senderId);
      const info = await formatUserLabel(sock, senderId, { chatId, message });
      const order = shop.createOrder({ item, buyerJid: senderId, buyerLabel: info.label, chatId, slot: slotOf(sock) });
      await sock.sendMessage(chatId, { text: shop.orderCardText(order) }, { quoted: message });
      await notify(sock, shop.orderTelegramText(order), shop.orderKeyboard(order));
      return true;
    }
  }
  return false;
}
async function catalogCommand(sock, chatId, message, senderId, argText, isOwner) {
  const send = text => sock.sendMessage(chatId, { text }, { quoted: message });
  const arg = String(argText || '').trim();
  const [sub, ...rest] = arg.split(/\s+/);
  const restText = rest.join(' ');
  if (!arg) return sendCatalog(sock, chatId, message, senderId);
  if (sub === 'trigger' || sub === 'triggers') {
    const [act, ...r2] = rest;
    if (!isOwner) return send('🛒 Trigger word শুধু Bot Owner/Sudo edit করতে পারবে — Telegram control-এও আছে।');
    if (!act || act === 'list') return send('🔤 *Trigger Word* (এগুলা লিখলেই catalog আসবে)\n\n' + shop.listTriggers().map((w, i) => `${i + 1}. ${w}`).join('\n') + '\n\n.catalog trigger add <লেখা>\n.catalog trigger edit <নম্বর> <নতুন লেখা>\n.catalog trigger del <নম্বর>');
    if (act === 'add') { const w = shop.addTrigger(r2.join(' ')); return send(w ? `🔤 Trigger add হইছে: *${w}*\nএখন কেউ এইটা লিখলেই catalog আসবে।` : '🔤 লেখাটা দাও — .catalog trigger add paid file'); }
    if (act === 'edit') { const w = shop.editTrigger(Number(r2[0]) - 1, r2.slice(1).join(' ')); return send(w ? `🔤 Trigger বদলাইছে: *${w}*` : '🔤 হয় নাই — .catalog trigger list দিয়া নম্বর দেখো।'); }
    if (act === 'del' || act === 'delete') return send(shop.deleteTrigger(Number(r2[0]) - 1) ? '🔤 Trigger delete হইছে।' : '🔤 ওই নম্বর নাই — .catalog trigger list দেখো।');
    return send('🔤 .catalog trigger list / add / edit / del');
  }
  if (sub === 'add' || sub === 'edit' || sub === 'del' || sub === 'delete' || sub === 'on' || sub === 'off' || sub === 'payinfo') {
    if (!isOwner) return send('🛒 Catalog item/dam শুধু Bot Owner/Sudo fix করতে পারবে — Telegram control-এও আছে।');
    if (sub === 'add') { const it = shop.addItem(restText); return send(it ? `🛒 Item add হইছে\n• ${it.name} — ${it.price} টাকা${it.duration ? ' • ⏰ ' + it.duration : ''}` : '🛒 এমনভাবে দাও: .catalog add Paid File | 100 | 1 মাস | details'); }
    if (sub === 'edit') { const [n, ...r2] = rest; const it = shop.editItem(Number(n) - 1, r2.join(' ')); return send(it ? `🛒 Item বদলাইছে\n• ${it.name} — ${it.price} টাকা${it.duration ? ' • ⏰ ' + it.duration : ''}` : '🛒 হয় নাই — .catalog দিয়া নম্বর দেখো।'); }
    if (sub === 'del' || sub === 'delete') return send(shop.deleteItem(Number(rest[0]) - 1) ? '🛒 Item delete হইছে।' : '🛒 ওই নম্বর নাই।');
    if (sub === 'payinfo') { shop.setPayInfo(restText); return send('💳 Payment নিয়ম save হইছে — order card-এ দেখবে।'); }
    shop.setAutoCatalog(sub === 'on');
    return send(`🛒 Auto Catalog: ${sub === 'on' ? 'ON ✅ (trigger লিখলেই catalog)' : 'OFF ❌'}`);
  }
  // .catalog 1 -> order
  const item = shop.pickItem(arg);
  if (item) {
    const info = await formatUserLabel(sock, senderId, { chatId, message });
    const order = shop.createOrder({ item, buyerJid: senderId, buyerLabel: info.label, chatId, slot: slotOf(sock) });
    await send(shop.orderCardText(order));
    await notify(sock, shop.orderTelegramText(order), shop.orderKeyboard(order));
    return true;
  }
  return sendCatalog(sock, chatId, message, senderId);
}
async function buyCommand(sock, chatId, message, senderId, argText) {
  return catalogCommand(sock, chatId, message, senderId, argText, false);
}
async function orderCommand(sock, chatId, message, senderId, argText, isOwner) {
  const send = text => sock.sendMessage(chatId, { text }, { quoted: message });
  const arg = String(argText || '').trim();
  const [sub, ...rest] = arg.split(/\s+/);
  if (isOwner && (sub === 'list' || !arg)) {
    const list = shop.listOrders();
    if (!list.length) return send('🛒 কোনো order নাই।');
    return send('🛒 *Order Book*\n\n' + list.slice(0, 20).map(o => `• ${o.id} — ${o.itemName} (${o.price} টাকা) ${shop.statusLabel(o.status)} — ${o.buyerLabel}`).join('\n'));
  }
  if (isOwner && ['paid', 'delivered', 'cancel'].includes(sub)) {
    const o = shop.setOrderStatus(rest[0], sub === 'cancel' ? 'cancelled' : sub, rest.slice(1).join(' '));
    if (!o) return send('🛒 ওই Order ID নাই — .order list দেখো।');
    try { await sock.sendMessage(o.chatId, { text: sub === 'paid' ? shop.invoiceText(o) : shop.orderCardText(o) }); } catch {}
    return send(`🛒 ${o.id} এখন ${shop.statusLabel(o.status)} — buyer-কে জানানো হইছে।`);
  }
  const o = shop.getOrder(arg);
  if (!o) return send('🧾 Order ID দাও — যেমন .order MSK-1024');
  if (!isOwner && shop.cleanJid(o.buyerJid) !== shop.cleanJid(senderId)) return send('🧾 এই order-টা তোমার না। নিজের Order ID দাও।');
  return send(shop.orderCardText(o));
}
async function invoiceCommand(sock, chatId, message, senderId, argText, isOwner) {
  const send = text => sock.sendMessage(chatId, { text }, { quoted: message });
  const o = shop.getOrder(String(argText || '').trim());
  if (!o) return send('🧾 Invoice ID দাও — যেমন .invoice MSK-1024');
  if (!isOwner && shop.cleanJid(o.buyerJid) !== shop.cleanJid(senderId)) return send('🧾 এই invoice-টা তোমার না। নিজের Order ID দাও।');
  return send(shop.invoiceText(o));
}
module.exports = { shopAutoHandle, catalogCommand, buyCommand, orderCommand, invoiceCommand, sendCatalog };
