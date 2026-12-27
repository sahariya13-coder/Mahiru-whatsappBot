'use strict';
/** Msk 2026-12-15 — Catalog + Order Book + Invoice.
 * Trigger word (paid file / bypass file / পেইড ফাইল...) likhlei
 * .catalog charai catalog ashbe. Trigger Msk nije edit/add/delete
 * korte parbe Telegram control-e. Dam/item Msk fix korbe.
 * Order Pending -> Paid -> Delivered, Paid hoilei Invoice card.
 * Main/sub alada scoped data, tag not number. */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const crypto2 = crypto;
const { readScopedJson, writeScopedJson, runWithScope, slotOfScope, currentScope, scopedDataDir } = require('./botScope');
const { formatDhaka } = require('./timeFormat');
const FILE = 'shop.json';
const DEFAULT_TRIGGERS = ['paid file', 'bypass file', 'paidfile', 'bypassfile', 'পেইড ফাইল', 'বাইপাস ফাইল', 'paid ফাইল', 'bypass ফাইল'];
/* Default Order Buttons seed (Msk 2026-12-16 7:40 PM: age thekei
 * motamuti button add koira rakho; Telegram pill style emoji shoho
 * nam, WhatsApp order card-eo oi koytai). List khali thakle ekbar
 * seed, nijer button thakle overwrite na, delete korle abar seed
 * na (orderButtonsSeeded flag). Reply value proof flow check:
 * Payment Done tap-e "payment korechi" text proof hishebe jabe
 * (buyer payment kore tap korlei proof report), Cancel/Receipt
 * reply proof trigger kore na. */
const DEFAULT_ORDER_BUTTONS = () => ([
  // Payment Receipt seed bad (Msk 2026-12-17 correction: receipt
  // kaitta jaibo); Payment Done thakbe — chaple screenshot chaibo.
  { id: 'obseed1', type: 'reply', text: '✅ Payment Done', value: 'payment done', on: true },
  { id: 'obseed3', type: 'reply', text: '❌ Cancel Order', value: 'cancel order', on: true },
  { id: 'obseed4', type: 'link', text: '🔗 Telegram Channel', value: 'https://t.me/MSKnet0', on: true },
]);
const DEFAULTS = () => ({ items: [], triggers: [...DEFAULT_TRIGGERS], orders: [], seq: 1023, autoCatalog: true, payInfo: '', copyButtons: [], orderButtons: DEFAULT_ORDER_BUTTONS(), orderButtonsSeeded: true, pendingSel: {}, reportReplies: {} });
function load() {
  const d = readScopedJson(FILE, DEFAULTS());
  const out = { ...DEFAULTS(), ...(d && typeof d === 'object' ? d : {}) };
  if (!Array.isArray(out.items)) out.items = [];
  if (!Array.isArray(out.triggers)) out.triggers = [...DEFAULT_TRIGGERS];
  if (!Array.isArray(out.orders)) out.orders = [];
  if (!Array.isArray(out.copyButtons)) out.copyButtons = [];
  if (!Array.isArray(out.orderButtons)) out.orderButtons = [];
  if (!out.orderButtonsSeeded) {
    if (!out.orderButtons.length) out.orderButtons = DEFAULT_ORDER_BUTTONS();
    out.orderButtonsSeeded = true;
    try { writeScopedJson(FILE, out); } catch {}
  }
  if (!out.pendingSel || typeof out.pendingSel !== 'object') out.pendingSel = {};
  if (!out.reportReplies || typeof out.reportReplies !== 'object') out.reportReplies = {};
  if (typeof out.seq !== 'number' || out.seq < 1000) out.seq = 1023;
  if (typeof out.autoCatalog !== 'boolean') out.autoCatalog = true;
  return out;
}
function save(d) { writeScopedJson(FILE, d); return d; }
const cleanText = (s, n = 300) => String(s || '').replace(/@\d{8,}/g, '@user').trim().slice(0, n);
const cleanJid = v => { const [u, dom] = String(v || '').trim().toLowerCase().split('@'); const dig = (u || '').split(':')[0].replace(/\D/g, ''); return dig && dom ? dig + '@' + dom : ''; };
const norm = s => String(s || '').toLowerCase().replace(/[।.!?,;:]+/g, ' ').replace(/\s+/g, ' ').trim();

/* ---------- Catalog item (dam/item Msk fix kore) ---------- */
const listItems = (onlyOn) => load().items.filter(i => !onlyOn || i.on !== false);
const DUR_UNITS = [['মাস', /^(মাস|mas|month|months|mo)$/i], ['দিন', /^(দিন|din|day|days|d)$/i],
  ['ঘণ্টা', /^(ঘণ্টা|ঘন্টা|ghonta|hour|hours|hr|hrs|h)$/i], ['সপ্তাহ', /^(সপ্তাহ|week|weeks|w)$/i], ['বছর', /^(বছর|year|years|y)$/i], ['মিনিট', /^(মিনিট|minit|minute|minutes|min|mins|m)$/i]];
function parseDuration(text) {
  // "1 মাস" / "7 din" / "12 ঘণ্টা" / "1month" -> normalized "1 মাস"; na mille ''
  const t = String(text || '').trim().replace(/[০-৯]/g, d => '০১২৩৪৫৬৭৮৯'.indexOf(d));
  const m = t.match(/^(\d+(?:\.\d+)?)\s*([a-zA-Z\u0980-\u09FF]+)$/);
  if (!m) return '';
  const unit = DUR_UNITS.find(([, re]) => re.test(m[2]));
  return unit ? `${Number(m[1])} ${unit[0]}` : '';
}
function parseItemInput(text) {
  // "Paid File | 100 | 1 মাস | details" (time optional; purano "নাম | দাম | details"-o chole)
  const raw = String(text || '').trim();
  if (!raw) return null;
  const parts = raw.split('|').map(s => s.trim());
  let name = parts[0], price = 0, desc = '', duration = '';
  if (parts.length >= 4) { duration = parseDuration(parts[2]); desc = parts.slice(3).join(' | '); if (!duration && parts[2] && parts[2] !== '-') desc = parts.slice(2).join(' | '); }
  else if (parts[2]) { duration = parseDuration(parts[2]); if (!duration) desc = parts[2]; }
  if (parts[1]) price = Number(parts[1].replace(/[^\d.]/g, '')) || 0;
  if (!price) { const m = name.match(/([\d,]+(?:\.\d+)?)\s*(?:টাকা|tk\.?|৳|bdt)?\s*$/i); if (m && /\d/.test(m[1])) { price = Number(m[1].replace(/,/g, '')) || 0; name = name.slice(0, m.index).trim(); } }
  name = cleanText(name, 80);
  if (!name) return null;
  return { name, price, desc: cleanText(desc, 200), duration: parseDuration(duration) };
}
function addItem(input) {
  const p = typeof input === 'string' ? parseItemInput(input) : input;
  if (!p || !p.name) return null;
  const d = load();
  const item = { id: 'i' + crypto.randomBytes(4).toString('hex'), name: cleanText(p.name, 80), price: Number(p.price) || 0, duration: parseDuration(p.duration), desc: cleanText(p.desc, 200), on: true, at: Date.now() };
  d.items.push(item); save(d); return item;
}
function editItem(idOrIndex, input) {
  const d = load();
  const idx = typeof idOrIndex === 'number' ? idOrIndex : d.items.findIndex(i => i.id === idOrIndex);
  if (idx < 0 || !d.items[idx]) return null;
  const p = typeof input === 'string' ? parseItemInput(input) : input;
  if (!p || !p.name) return null;
  d.items[idx] = { ...d.items[idx], name: cleanText(p.name, 80), price: Number(p.price) || 0, duration: parseDuration(p.duration), desc: cleanText(p.desc, 200) };
  save(d); return d.items[idx];
}
function deleteItem(idOrIndex) {
  const d = load();
  const idx = typeof idOrIndex === 'number' ? idOrIndex : d.items.findIndex(i => i.id === idOrIndex);
  if (idx < 0 || !d.items[idx]) return false;
  d.items.splice(idx, 1); save(d); return true;
}
function toggleItem(idOrIndex) {
  const d = load();
  const idx = typeof idOrIndex === 'number' ? idOrIndex : d.items.findIndex(i => i.id === idOrIndex);
  if (idx < 0 || !d.items[idx]) return null;
  d.items[idx].on = d.items[idx].on === false; save(d); return d.items[idx];
}
/* ---------- Delivery preset (item-e age thekei file/text/link) ---------- */
function saveDeliveryFile(buffer, fileName, mime) {
  if (!buffer?.length) return null;
  const safe = String(fileName || 'delivery.bin').replace(/[^\w.\- ]+/g, '_').slice(0, 80) || 'delivery.bin';
  const store = 'd' + crypto2.randomBytes(6).toString('hex') + '-' + safe;
  fs.writeFileSync(path.join(scopedDataDir('shop-files'), store), buffer);
  return { kind: 'file', fileStore: store, fileName: safe, mime: mime || 'application/octet-stream', caption: '' };
}
function deliveryFilePath(delivery) {
  return delivery?.fileStore ? path.join(scopedDataDir('shop-files'), path.basename(delivery.fileStore)) : '';
}
function setItemDelivery(idOrIndex, delivery) {
  const d = load();
  const idx = typeof idOrIndex === 'number' ? idOrIndex : d.items.findIndex(i => i.id === idOrIndex);
  if (idx < 0 || !d.items[idx]) return null;
  if (delivery && delivery.kind === 'text') delivery = { kind: 'text', text: cleanText(delivery.text, 1000) };
  d.items[idx].delivery = delivery && (delivery.text || delivery.fileStore) ? delivery : null;
  save(d); return d.items[idx];
}
const itemDelivery = (item) => item?.delivery && (item.delivery.text || item.delivery.fileStore) ? item.delivery : null;
/* Official WhatsApp Business Catalog (Msk 2026-12-16): Mahiru item-er
 * official product id/review + nijer chhobi scoped data-tei thakbe,
 * main/sub alada, backup/restore-eo jabe (shop.json + shop-files). */
function saveBizImage(buffer, fileName, mime) {
  const d = saveDeliveryFile(buffer, fileName || 'catalog.jpg', mime || 'image/jpeg');
  return d ? { fileStore: d.fileStore, fileName: d.fileName, mime: d.mime } : null;
}
function bizImagePath(item) {
  return item?.bizImage?.fileStore ? path.join(scopedDataDir('shop-files'), path.basename(item.bizImage.fileStore)) : '';
}
function setItemBizImage(idOrIndex, image) {
  const d = load();
  const idx = typeof idOrIndex === 'number' ? idOrIndex : d.items.findIndex(i => i.id === idOrIndex);
  if (idx < 0 || !d.items[idx]) return null;
  d.items[idx].bizImage = image?.fileStore ? image : null;
  save(d); return d.items[idx];
}
function setItemBizProduct(idOrIndex, product) {
  const d = load();
  const idx = typeof idOrIndex === 'number' ? idOrIndex : d.items.findIndex(i => i.id === idOrIndex);
  if (idx < 0 || !d.items[idx]) return null;
  d.items[idx].biz = product ? { productId: String(product.id || ''), at: Date.now(),
    review: cleanText(product.reviewStatus?.whatsapp || '', 60), hidden: !!product.isHidden } : null;
  save(d); return d.items[idx];
}
const bizLabel = (item) => item?.biz?.productId
  ? '🛍️ Business Catalog: sync হয়েছে' + (item.biz.review ? ' • Review: ' + item.biz.review : '')
  : '🛍️ Business Catalog: sync হয়নি';
const deliveryLabel = (item) => { const d = itemDelivery(item); return !d ? '' : d.kind === 'file' ? '📦 Delivery file set' : '📦 Delivery text/link set'; };
function catalogText() {
  const items = listItems(true);
  if (!items.length) return '🛒 *Catalog*\n\nএখন কোনো item নেই। Admin item add করলেই এখানে দেখবে।';
  return ['🛒 *Catalog*', '━━━━━━━━━━━━━━',
    ...items.flatMap((i, n) => [
      `*${n + 1}. ${i.name}*`,
      `💰 ${i.price ? i.price + ' টাকা' : 'দাম জানতে message দাও'}${i.duration ? '  •  ⏰ ' + i.duration : ''}`,
      ...(i.desc ? [`📝 ${i.desc}`] : []), '']),
    '━━━━━━━━━━━━━━',
    '👇 নিতে চাইলে নিচের *Item বাছুন* চাপুন,',
    'অথবা শুধু number-টা লিখুন — যেমন *1*'].join('\n');
}

/* ---------- Trigger word (Msk edit/add/delete) ---------- */
const listTriggers = () => load().triggers;
function addTrigger(word) {
  const w = cleanText(word, 60); if (!w) return null;
  const d = load();
  if (d.triggers.some(t => norm(t) === norm(w))) return w;
  d.triggers.push(w); save(d); return w;
}
function editTrigger(index, word) {
  const w = cleanText(word, 60); const d = load();
  if (!w || index < 0 || index >= d.triggers.length) return null;
  d.triggers[index] = w; save(d); return w;
}
function deleteTrigger(index) {
  const d = load();
  if (index < 0 || index >= d.triggers.length) return false;
  d.triggers.splice(index, 1); save(d); return true;
}
const autoCatalogOn = () => load().autoCatalog !== false;
function setAutoCatalog(on) { const d = load(); d.autoCatalog = !!on; save(d); return d.autoCatalog; }
function matchTrigger(text) {
  if (!autoCatalogOn()) return null;
  const t = ' ' + norm(text) + ' ';
  if (!t.trim()) return null;
  for (const trig of listTriggers()) {
    const n = norm(trig);
    if (n && t.includes(n)) return trig;
  }
  return null;
}

/* ---------- Buyer selection (catalog dekhar por number) ---------- */
// Pending selection keyed by EVERY identity form (LID + PN + chat):
// Baileys flips sender between @lid and @s.whatsapp.net between the
// trigger message and the number reply, and a single-form key made
// '1' silently miss (Msk 2026-12-16: Catalog ashe, 1 reply nai).
const selKeys = (jid, chatId, extra) => [...new Set([jid, chatId, ...(extra || [])]
  .map(cleanJid).filter(Boolean))];
function setPendingSel(jid, chatId, extra) {
  const d = load(); const at = Date.now();
  for (const k of selKeys(jid, chatId, extra)) d.pendingSel[k] = { chatId, at };
  save(d);
}
function getPendingSel(jid, chatId, extra) {
  const d = load();
  for (const k of selKeys(jid, chatId, extra)) {
    const p = d.pendingSel[k];
    if (p && Date.now() - p.at <= 10 * 60e3) return p;
  }
  return null;
}
function clearPendingSel(jid, chatId, extra) {
  const d = load();
  for (const k of selKeys(jid, chatId, extra)) delete d.pendingSel[k];
  save(d);
}
function pickItem(text) {
  const items = listItems(true);
  const t = norm(text);
  const num = t.match(/^(\d{1,2})$/) || t.match(/^catalog select (\d{1,3})$/) || t.match(/আমি এটা নিবো:?\s*(\d{1,3})\b/);
  if (num) return items[Number(num[1]) - 1] || null;
  return items.find(i => norm(i.name) === t) || null;
}

/* ---------- Order Book ---------- */
function createOrder({ item, buyerJid, buyerLabel, chatId, slot, buyerCands }) {
  if (!item) return null;
  const d = load();
  d.seq += 1;
  const order = { id: 'MSK-' + d.seq, itemId: item.id, itemName: item.name, price: Number(item.price) || 0, duration: parseDuration(item.duration),
    buyerJid: cleanJid(buyerJid), buyerKeys: selKeys(buyerJid, chatId, buyerCands),
    buyerLabel: cleanText(buyerLabel, 80), chatId, slot: slot || null,
    status: 'pending', at: Date.now(), paidAt: 0, deliveredAt: 0, paymentMethod: '', proofAt: 0, proofKind: '', proofCaption: '' };
  d.orders = [order, ...d.orders].slice(0, 500); save(d); return order;
}
// Screenshot/proof-er age order list-e thakbe na (Msk 2026-12-17):
// proof dilei order list-e ashbe.
const listOrders = st => load().orders.filter(o => o.proofAt && (!st || o.status === st));
const getOrder = oid => load().orders.find(o => o.id.toLowerCase() === String(oid || '').trim().toLowerCase()) || null;
// Proof dewar meyad 24 ghonta (Msk 2026-12-24): order toirir
// 24 ghontar bhitore proof na dile order expired, proof nibe na.
// Proof ekbar diye dile meyad ar lage na — approval opekkha.
const PROOF_WINDOW_MS = 24 * 3600e3;
const proofExpired = o => o?.status === 'pending' && !o.proofAt && Date.now() - o.at >= PROOF_WINDOW_MS;
function findOrderByBuyer(jid, extra, chatId, pred) {
  // Identity flip (LID/PN) proof-eo hoy: sob candidate form + order-e
  // save kora buyerKeys + same chat diye match, naile proof miss hoiya
  // WhatsApp report-i ashe na (Msk 2026-12-16).
  const isGroup = String(chatId || '').endsWith('@g.us');
  const keys = new Set(selKeys(jid, isGroup ? null : chatId, extra));
  const orders = load().orders;
  return orders.find(o => pred(o) &&
    [o.buyerJid, ...(isGroup ? [] : [o.chatId]), ...(o.buyerKeys || [])]
      .map(cleanJid).some(k => k && keys.has(k) && !(isGroup && k === cleanJid(chatId)))) || null;
}
const findPendingOrderByBuyer = (jid, extra, chatId) =>
  findOrderByBuyer(jid, extra, chatId, o => o.status === 'pending' && !proofExpired(o) && Date.now() - o.at < 7 * 24 * 3600e3);
const findExpiredOrderByBuyer = (jid, extra, chatId) =>
  findOrderByBuyer(jid, extra, chatId, o => proofExpired(o) && Date.now() - o.at < 7 * 24 * 3600e3);
function markExpiredNotice(oid) {
  const d = load(); const o = d.orders.find(x => x.id === oid);
  if (!o || o.expiredNoticeAt) return null;
  o.expiredNoticeAt = Date.now(); save(d); return o;
}
function attachProof(oid, { kind, caption } = {}) {
  const d = load(); const o = d.orders.find(x => x.id.toLowerCase() === String(oid || '').trim().toLowerCase());
  if (!o || o.status !== 'pending') return null;
  // Ek order-e proof ekbar-i (Msk 2026-12-24: ek-i Pending card
  // 4 bar geche) — proofAt thakle abar attach na, tai Pending
  // reply/report-o abar jabe na.
  if (o.proofAt) return null;
  if (proofExpired(o)) return null;
  o.proofAt = Date.now(); o.proofKind = cleanText(kind || 'photo', 20); o.proofCaption = cleanText(caption, 300);
  save(d); return o;
}
function setOrderStatus(oid, status, paymentMethod) {
  const d = load(); const o = d.orders.find(x => x.id.toLowerCase() === String(oid || '').trim().toLowerCase());
  if (!o) return null;
  o.status = status;
  if (status === 'paid') { o.paidAt = Date.now(); if (paymentMethod) o.paymentMethod = cleanText(paymentMethod, 40); }
  if (status === 'delivered') { o.deliveredAt = Date.now(); if (!o.paidAt) o.paidAt = o.deliveredAt; }
  save(d); return o;
}
/* Order card message key (Msk 2026-12-16): Cancel korle ager order
 * message-tai edit hoibo, edit na hoile notun message ashbe. */
function setOrderCardKey(oid, key) {
  if (!key?.id) return null;
  const d = load(); const o = d.orders.find(x => x.id.toLowerCase() === String(oid || '').trim().toLowerCase());
  if (!o) return null;
  o.cardKey = { id: String(key.id), remoteJid: key.remoteJid || o.chatId, fromMe: true,
    ...(key.participant ? { participant: key.participant } : {}) };
  save(d); return o;
}
const statusLabel = s => ({ pending: '⏳ Pending', paid: '✅ Paid', delivered: '📦 Delivered', cancelled: '❌ Cancelled' }[s] || s);
/* Order ID buyer-ke shudhu proof-er pore (Msk 2026-12-16):
 * proof-er age order card/Copy card/invoice-e kono Order ID na,
 * proof ashle Pending message + card-e ID ashbe. Owner view-e
 * opts.showId dile ID dekhbe (Order Book/report owner-er). */
const buyerOrderIdVisible = o => !!o?.proofAt;
/* Tin nombor (Msk 2026-12-16 7:31 PM): official Copy button
 * kaj na korle sob ek card-er bhitore — Payment Information
 * order card-ei, bKash/Nagad number protita alada line-e
 * jate buyer long press-e shohoje copy korte pare. Alada
 * Copy card/button nai. */
function paymentInfoText() {
  const entries = payEntries();
  if (!entries.length) return load().payInfo ? '💳 *Payment Information*\n' + load().payInfo + '\n' : '';
  return ['💳 *Payment Information*',
    ...entries.flatMap(e => [(e.label || 'Number') + ':', e.number]),
    '📋 Number-এ long press করলেই copy হবে', ''].join('\n');
}
function orderCardText(o, opts) {
  const showId = opts?.showId ?? buyerOrderIdVisible(o);
  return ['🧾 *Order' + (showId ? ' — ' + o.id : '') + '*', '',
    `• Item: ${o.itemName}`, `• দাম: ${o.price ? o.price + ' টাকা' : 'Admin জানাবে'}`, ...(o.duration ? [`• ⏰ Time: ${o.duration}`] : []),
    `• অবস্থা: ${statusLabel(o.status)}`, `🕒 ${formatDhaka(o.at)}`, '',
    o.status === 'pending'
      ? paymentInfoText() +
        (o.proofAt ? '⏳ Pending — proof পেয়েছি, check হচ্ছে।\nStatus দেখতে: .order ' + o.id
          : 'Payment করে ২৪ ঘণ্টার মধ্যে screenshot (proof) পাঠাও — proof দিলেই Order ID পাবে।')
      : showId ? 'Status দেখতে: .order ' + o.id + ' • Invoice: .invoice ' + o.id : ''].join('\n').trimEnd();
}
function orderTelegramText(o) {
  return ['🛒 নতুন Order — ' + o.id, '',
    `👤 Buyer: ${o.buyerLabel && o.buyerLabel !== '@user' ? o.buyerLabel : 'একজন member'}`, `• Item: ${o.itemName}`,
    `• দাম: ${o.price ? o.price + ' টাকা' : '—'}`, ...(o.duration ? [`• ⏰ Time: ${o.duration}`] : []), `• অবস্থা: ${statusLabel(o.status)}`,
    ...(o.proofAt ? [`🧾 Proof: পেয়েছি (${o.proofKind || 'photo'}) ${formatDhaka(o.proofAt)}${o.proofCaption ? ' • ' + o.proofCaption : ''}`] : []),
    `🕒 ${formatDhaka(o.at)}`].join('\n');
}
/* Owner notice button (Msk 2026-12-16 7:42 PM correction: card-e
 * na, owner notice-ei sob kajer button) — Payment Approved=Paid,
 * Receipt=Invoice, existing callback-i, duplicate na. */
const orderKeyboard = o => ({ inline_keyboard: [
  [{ text: '✅ Payment Approved', callback_data: 'shop:paid:' + o.id, style: 'success' }, { text: '📦 Delivery', callback_data: 'shop:deliver:' + o.id, style: 'primary' }],
  [{ text: '🧾 Receipt পাঠাও', callback_data: 'shop:invoice:' + o.id }, { text: '❌ Cancel Order', callback_data: 'shop:cancel:' + o.id, style: 'danger' }],
  [{ text: '🛒 Order Book', callback_data: 'shop', style: 'primary' }, { text: '🏠 Main Menu', callback_data: o.slot ? 'subctx:' + o.slot + ':menu' : 'menu' }]] });

/* ---------- Invoice ---------- */
function invoiceText(o, opts) {
  const showId = opts?.showId ?? buyerOrderIdVisible(o);
  return ['🧾 *Invoice' + (showId ? ' — ' + o.id : '') + '*', '',
    `• Item: ${o.itemName}`, `• দাম: ${o.price ? o.price + ' টাকা' : '—'}`, ...(o.duration ? [`• ⏰ Time: ${o.duration}`] : []),
    `• Payment: ${o.paymentMethod || '—'} ${o.paidAt ? '✅ Paid' : '⏳ Pending'}`,
    `• অবস্থা: ${statusLabel(o.status)}`,
    `• তারিখ: ${formatDhaka(o.paidAt || o.at)}`,
    ...(showId ? ['', 'এই invoice-টাই প্রমাণ — পরে .invoice ' + o.id + ' দিলেই আবার পাবে।'] : [])].join('\n');
}
const payInfo = () => load().payInfo || '';
function payEntries() {
  // bKash/Nagad alada Copy button (Msk 2026-12-16): label shoho number,
  // lomba account-style number-o dhora porbe, shudhu BD mobile na.
  const raw = String(payInfo()).replace(/[০-৯]/g, d => '০১২৩৪৫৬৭৮৯'.indexOf(d));
  const out = []; const seen = new Set();
  const re = /\+?8801[3-9]\d{8}|01[3-9]\d{8}|\d{12,17}/g;
  let m;
  while ((m = re.exec(raw)) && out.length < 4) {
    const num = m[0].replace(/^\+?880/, '0');
    if (seen.has(num)) continue; seen.add(num);
    const before = raw.slice(Math.max(0, m.index - 60), m.index);
    const labs = [...before.matchAll(/bKash|Nagad|Rocket|Upay|বিকাশ|নগদ|রকেট/gi)];
    let lab = labs.length ? labs[labs.length - 1][0] : '';
    lab = { 'বিকাশ': 'bKash', 'নগদ': 'Nagad', 'রকেট': 'Rocket' }[lab] || lab;
    if (/^bkash$/i.test(lab)) lab = 'bKash';
    else if (lab) lab = lab[0].toUpperCase() + lab.slice(1).toLowerCase();
    out.push({ label: lab, number: num });
  }
  return out;
}
function payNumbers() { return payEntries().map(e => e.number); }
/* Catalog-only manual Copy Button (Msk 2026-12-16): automatic
 * payment-number button-e na hoile nije add/edit korte parbe.
 * Manual list thakle order-e shudhu manual ON button jabe, na
 * thakle ager auto bKash/Nagad. Reset = manual muche auto fire. */
const listCopyButtons = () => load().copyButtons;
function addCopyButton(text, copy) {
  const t = cleanText(text, 40), c = cleanText(copy, 200);
  if (!t || !c) return null;
  const d = load();
  if (d.copyButtons.length >= 6) return null;
  const b = { id: 'cb' + crypto.randomBytes(4).toString('hex'), text: t, copy: c, on: true };
  d.copyButtons.push(b); save(d); return b;
}
function editCopyButton(index, { text, copy } = {}) {
  const d = load(); const b = d.copyButtons[index];
  if (!b) return null;
  if (text !== undefined) { const t = cleanText(text, 40); if (!t) return null; b.text = t; }
  if (copy !== undefined) { const c = cleanText(copy, 200); if (!c) return null; b.copy = c; }
  save(d); return b;
}
function deleteCopyButton(index) {
  const d = load();
  if (index < 0 || index >= d.copyButtons.length) return false;
  d.copyButtons.splice(index, 1); save(d); return true;
}
function toggleCopyButton(index) {
  const d = load(); const b = d.copyButtons[index];
  if (!b) return null;
  b.on = b.on === false; save(d); return b;
}
function seedCopyButtonsFromPayInfo() {
  const entries = payEntries();
  if (!entries.length) return [];
  const d = load();
  d.copyButtons = entries.slice(0, 6).map(e => ({
    id: 'cb' + crypto.randomBytes(4).toString('hex'),
    text: '📋 Copy ' + (e.label || 'Number'), copy: e.number, on: true }));
  save(d); return d.copyButtons;
}
function resetCopyButtons() { const d = load(); d.copyButtons = []; save(d); return []; }
function orderCopyButtons() {
  const manual = listCopyButtons();
  if (manual.length) return manual.filter(b => b.on !== false && b.text && b.copy)
    .map(b => ({ text: b.text, copyCode: b.copy }));
  return payEntries().map(e => ({ text: '📋 Copy ' + (e.label || 'Number'), copyCode: e.number }));
}
/* Order Buttons customize (Msk 2026-12-16 7:36 PM): order card-er
 * bhitore nije link/reply button add/edit/ON-OFF/delete korte
 * parbe. cta_copy bad (DM render hoy na promanito) — link tap-e
 * link khulbe, reply tap-e reply jabe. Main/sub scoped alada. */
const ORDER_BTN_MAX = 6;
const cleanBtnUrl = v => { const u = String(v || '').trim().slice(0, 500);
  return /^https?:\/\/[^\s]+\.[^\s]+/i.test(u) ? u : ''; };
const listOrderButtons = () => load().orderButtons;
function addOrderButton(type, text, value) {
  const t = cleanText(text, 40);
  const ty = type === 'link' ? 'link' : type === 'reply' ? 'reply' : '';
  const v = ty === 'link' ? cleanBtnUrl(value) : cleanText(value, 200);
  if (!t || !ty || !v) return null;
  const d = load();
  if (d.orderButtons.length >= ORDER_BTN_MAX) return null;
  if (d.orderButtons.some(b => b.text.toLowerCase() === t.toLowerCase())) return null;
  const b = { id: 'ob' + crypto.randomBytes(4).toString('hex'), type: ty, text: t, value: v, on: true };
  d.orderButtons.push(b); save(d); return b;
}
function editOrderButton(index, { text, value, type } = {}) {
  const d = load(); const b = d.orderButtons[index];
  if (!b) return null;
  if (type !== undefined) { if (!['link','reply'].includes(type)) return null; b.type = type; }
  if (text !== undefined) { const t = cleanText(text, 40); if (!t) return null;
    if (d.orderButtons.some((x, n) => n !== index && x.text.toLowerCase() === t.toLowerCase())) return null;
    b.text = t; }
  if (value !== undefined) { const v = b.type === 'link' ? cleanBtnUrl(value) : cleanText(value, 200);
    if (!v) return null; b.value = v; }
  save(d); return b;
}
function deleteOrderButton(index) {
  const d = load();
  if (index < 0 || index >= d.orderButtons.length) return false;
  d.orderButtons.splice(index, 1); save(d); return true;
}
function toggleOrderButton(index) {
  const d = load(); const b = d.orderButtons[index];
  if (!b) return null;
  b.on = b.on === false; save(d); return b;
}
/* bKash/Nagad copy button (Msk 2026-12-17 screenshot: buyer-er
 * card-e number button nai): cta_copy DM-e chole na, tai reply
 * button — tap-e "copy bkash number" ashe, bot number-tai alada
 * message-e pathay, sekhan theke copy shohoj. */
const payCopyButtons = () => {
  // Telegram-e nijer moto sajano Copy Button thakle oitai (Msk
  // 2026-12-17: Telegram-e control korte parbo), na thakle auto.
  const manual = listCopyButtons().filter(b => b.on !== false && b.text && b.copy);
  if (manual.length) return manual.slice(0, 2).map(b => ({
    type: 'reply', text: b.text, id: 'copybtn ' + b.id }));
  return payEntries().slice(0, 2).map(e => ({
    type: 'reply', text: '📋 ' + (e.label || 'Number') + ' Copy',
    id: 'copy ' + String(e.label || 'number').toLowerCase() + ' number' }));
};
const activeOrderButtons = () => listOrderButtons()
  // Owner Telegram theke change korle card-eo tai asbe (Msk
  // 2026-12-17); sudhu purono default Receipt lekha thakle
  // Payment Done hobe, custom lekha/link-e haat na.
  .map(b => b.id === 'obseed1' && /receipt|approved/i.test(b.text || '')
    ? { ...b, text: '✅ Payment Done', value: 'payment done' } : b)
  .filter(b => b.id !== 'obseed2')
  .filter(b => b.on !== false && b.text && b.value && ['link','reply'].includes(b.type))
  .slice(0, ORDER_BTN_MAX)
  .map(b => b.type === 'link' ? { type: 'link', text: b.text, url: b.value }
    : { type: 'reply', text: b.text, id: b.value });
function setPayInfo(t) { const d = load(); d.payInfo = cleanText(t, 1000); save(d); return d.payInfo; }
/* WhatsApp proof report reply (Msk 2026-12-16): report message-e reply
 * dile answer buyer-er kache jabe — report msg id -> order mapping. */
function setReportReply(msgId, order) {
  if (!msgId || !order) return;
  const d = load();
  d.reportReplies[String(msgId)] = { orderId: order.id, chatId: order.chatId, at: Date.now() };
  const keys = Object.keys(d.reportReplies);
  if (keys.length > 200) for (const k of keys.slice(0, keys.length - 200)) delete d.reportReplies[k];
  save(d);
}
function getReportReply(msgId) {
  const r = load().reportReplies[String(msgId || '')];
  return r && Date.now() - r.at < 30 * 24 * 3600e3 ? r : null;
}
function orderWhatsappReportText(o) {
  return ['🧾 *Payment Proof — ' + o.id + '*', '',
    `👤 Buyer: ${o.buyerLabel && o.buyerLabel !== '@user' ? o.buyerLabel : 'একজন member'}`, `• Item: ${o.itemName}`,
    `• দাম: ${o.price ? o.price + ' টাকা' : '—'}`, ...(o.duration ? [`• ⏰ Time: ${o.duration}`] : []),
    `• অবস্থা: ${statusLabel(o.status)}`,
    `🧾 Proof: পেয়েছি (${o.proofKind || 'photo'}) ${formatDhaka(o.proofAt || Date.now())}${o.proofCaption ? ' • ' + o.proofCaption : ''}`,
    '', '↩️ এই report-এ Reply করে লিখলেই answer buyer-এর কাছে যাবে।',
    'Paid/Cancel Telegram control card-এ।'].join('\n');
}

module.exports = { load, save, cleanText, cleanJid, norm, currentScope, runWithScope, slotOfScope,
  listItems, parseItemInput, parseDuration, addItem, editItem, deleteItem, toggleItem, catalogText,
  listTriggers, addTrigger, editTrigger, deleteTrigger, autoCatalogOn, setAutoCatalog, matchTrigger,
  setPendingSel, getPendingSel, clearPendingSel, pickItem,
  createOrder, listOrders, getOrder, findPendingOrderByBuyer, findExpiredOrderByBuyer, markExpiredNotice, proofExpired, PROOF_WINDOW_MS, attachProof, setOrderStatus, setOrderCardKey, statusLabel, buyerOrderIdVisible, orderCardText, orderTelegramText, orderKeyboard,
  invoiceText, payInfo, setPayInfo, setReportReply, getReportReply, orderWhatsappReportText, payNumbers, payEntries, listCopyButtons, addCopyButton, editCopyButton, deleteCopyButton, toggleCopyButton, seedCopyButtonsFromPayInfo, resetCopyButtons, orderCopyButtons, listOrderButtons, addOrderButton, editOrderButton, deleteOrderButton, toggleOrderButton, activeOrderButtons, payCopyButtons, ORDER_BTN_MAX, saveDeliveryFile, deliveryFilePath, setItemDelivery, itemDelivery, deliveryLabel, saveBizImage, bizImagePath, setItemBizImage, setItemBizProduct, bizLabel, DEFAULT_TRIGGERS };
