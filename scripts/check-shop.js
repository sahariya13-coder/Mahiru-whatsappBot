'use strict';
/** Catalog+Order+Invoice assert (Msk 2026-12-15). */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
(async () => {
  try { fs.rmSync(path.join(root, 'data', 'sub-97'), { recursive: true, force: true }); } catch {}
  const shop = require('../lib/shop');
  const botScope = require('../lib/botScope');
  await botScope.runWithScope('sub:97', async () => {
    // trigger default + edit/add/delete (Msk nije)
    assert(shop.matchTrigger('আমার paid file লাগবে'), 'paid file trigger nai');
    assert(shop.matchTrigger('bypass file নিতে চাই'), 'bypass trigger nai');
    assert(shop.matchTrigger('পেইড ফাইল আছে?'), 'bangla trigger nai');
    assert(!shop.matchTrigger('আজকে class আছে'), 'false trigger');
    shop.addTrigger('config lagbe');
    assert(shop.matchTrigger('vai config lagbe'), 'notun trigger kaj kore na');
    const idx = shop.listTriggers().indexOf('config lagbe');
    shop.editTrigger(idx, 'vip file');
    assert(shop.matchTrigger('vip file chai') && !shop.matchTrigger('config lagbe'), 'trigger edit nai');
    shop.deleteTrigger(idx);
    assert(!shop.matchTrigger('vip file chai'), 'trigger delete nai');
    // item/dam Msk fix
    assert.strictEqual(shop.parseDuration('1 মাস'), '1 মাস'); assert.strictEqual(shop.parseDuration('7 din'), '7 দিন'); assert.strictEqual(shop.parseDuration('12 ঘণ্টা'), '12 ঘণ্টা'); assert.strictEqual(shop.parseDuration('1month'), '1 মাস'); assert.strictEqual(shop.parseDuration('30 মিনিট'), '30 মিনিট'); assert.strictEqual(shop.parseDuration('45 minute'), '45 মিনিট'); assert.strictEqual(shop.parseDuration('30min'), '30 মিনিট');
    const it = shop.addItem('Paid File | 100 | 1 মাস | Bypass সহ'); assert.strictEqual(it.duration, '1 মাস', 'duration save nai');
    assert(it && it.price === 100 && it.name.includes('Paid File'));
    shop.addItem('Bypass File | 50');
    assert(shop.catalogText().includes('1. *Paid File') && shop.catalogText().includes('100 টাকা') && shop.catalogText().includes('⏰ 1 মাস'), 'catalog time nai');
    const edited = shop.editItem(0, 'Paid File | 120 | 1 মাস | Bypass সহ');
    assert.strictEqual(edited.price, 120, 'dam edit nai');
    // buyer number pick -> order pending
    shop.setPendingSel('111@s.whatsapp.net', '111@s.whatsapp.net');
    assert(shop.getPendingSel('111@s.whatsapp.net', '111@s.whatsapp.net'));
    // LID/PN identity flip trigger->number (Msk 2026-12-16 '1' reply nai)
    shop.setPendingSel('999@lid', '111@s.whatsapp.net', ['999@lid', '111@s.whatsapp.net']);
    assert(shop.getPendingSel('111@s.whatsapp.net', '999@lid', ['111@s.whatsapp.net']),
      'pending sel identity flip-e hariye jay');
    shop.clearPendingSel('111@s.whatsapp.net', '999@lid', ['999@lid']);
    assert(!shop.getPendingSel('999@lid', '111@s.whatsapp.net'), 'pending sel clear nai');
    const picked = shop.pickItem('1');
    assert(picked && picked.price === 120);
    const order = shop.createOrder({ item: picked, buyerJid: '111@s.whatsapp.net', buyerLabel: '@Rahim', chatId: '111@s.whatsapp.net', slot: 97 });
    assert(/^MSK-\d+$/.test(order.id) && order.status === 'pending');
    assert(shop.orderCardText(order).includes('Pending') && shop.orderCardText(order).includes('⏰ Time: 1 মাস'), 'order time nai');
    assert(JSON.stringify(shop.orderKeyboard(order)).includes('shop:paid:' + order.id));
    // payment number + proof -> Pending check
    shop.setPayInfo('bKash Personal: 01712345678\nNagad: 01812345678');
    assert.deepStrictEqual(shop.payNumbers(), ['01712345678', '01812345678'], 'pay number extract nai');
    assert.deepStrictEqual(shop.payEntries().map(e => e.label), ['bKash', 'Nagad'], 'bKash/Nagad alada label nai');
    shop.setPayInfo('BKash Number Personal\n01712345678\nNagad Number Personal\n1234567890123456');
    assert.deepStrictEqual(shop.payEntries().map(e => e.label + ':' + e.number.length), ['bKash:11', 'Nagad:16'], 'lomba Nagad number copy entry nai');
    shop.setPayInfo('bKash Personal: 01712345678\nNagad: 01812345678');
    assert(shop.findPendingOrderByBuyer('111@s.whatsapp.net')?.id === order.id, 'pending order buyer diye nai');
    const proof = shop.attachProof(order.id, { kind: 'photo', caption: 'payment done' });
    assert(proof.proofAt && proof.status === 'pending', 'proof pending na');
    assert(shop.orderCardText(proof).includes('proof পাইছি, check হইতাছে'), 'buyer pending card nai');
    assert(shop.orderTelegramText(proof).includes('Proof: পাইছি'), 'telegram proof card nai');
    // WhatsApp proof report + reply mapping (Msk 2026-12-16)
    assert(shop.orderWhatsappReportText(proof).includes('Reply কইরা'), 'WA proof report reply line nai');
    shop.setReportReply('REPORTMSG1', proof);
    assert.strictEqual(shop.getReportReply('REPORTMSG1')?.orderId, proof.id, 'report reply mapping nai');
    assert(!shop.getReportReply('NOPE'), 'report reply false mapping');
    // delivery preset text + file
    shop.setItemDelivery(0, { kind: 'text', text: 'https://example.com/file' });
    assert(shop.itemDelivery(shop.listItems()[0]).text.includes('example.com'), 'delivery preset nai');
    const df = shop.saveDeliveryFile(Buffer.from('hello'), 'paid.txt', 'text/plain');
    shop.setItemDelivery(0, df);
    assert(require('fs').existsSync(shop.deliveryFilePath(shop.itemDelivery(shop.listItems()[0]))), 'delivery file nai');
    shop.setItemDelivery(0, null);
    assert(!shop.itemDelivery(shop.listItems()[0]), 'delivery clear nai');
    // paid -> invoice, delivered
    const paid = shop.setOrderStatus(order.id, 'paid', 'bKash');
    assert(paid.paidAt && shop.invoiceText(paid).includes('Invoice — ' + order.id) && shop.invoiceText(paid).includes('120 টাকা') && shop.invoiceText(paid).includes('bKash') && shop.invoiceText(paid).includes('⏰ Time: 1 মাস'), 'invoice time nai');
    const del = shop.setOrderStatus(order.id, 'delivered');
    assert(del.deliveredAt && del.status === 'delivered');
    assert.strictEqual(shop.getOrder(order.id.toLowerCase()).id, order.id);
    // auto off
    shop.setAutoCatalog(false); assert(!shop.matchTrigger('paid file')); shop.setAutoCatalog(true);
    // item off/delete
    shop.toggleItem(1); assert.strictEqual(shop.listItems(true).length, 1);
    assert(shop.deleteItem(1));
  });
  // isolation
  assert(!shop.listOrders().some(o => o.slot === 97), 'main/sub isolation order');
  assert(!shop.listItems().some(i => i.name.includes('Paid File 1')), 'main/sub isolation item');
  // wiring
  const main = read('main.js');
  for (const a of ['shopAutoHandle', 'catalogCommand', 'orderCommand', 'invoiceCommand']) assert(main.includes(a), 'main-e ' + a + ' nai');
  const tg = read('lib/telegramControl.js');
  for (const a of ["'shop'", 'shop:items', 'shop:triggers', 'shop:orders', 'shop:item:add', 'shop:trigger:add', 'shop:trigger:edit:', '27. 🛒 Catalog / Order', '23. 🛒 Catalog / Order', 'shop-item-add-name', 'shop-item-add-price', 'shop-item-add-desc', 'shop:item:skipdesc', 'shop-trigger-edit'])
    assert(tg.includes(a), 'telegram-e ' + a + ' nai');
  assert(!tg.includes('নাম | দাম | details\\nযেমন'), 'telegram catalog ekhono ek-line');
  assert(tg.includes('ধাপ 1/4') && tg.includes('ধাপ 2/4') && tg.includes('ধাপ 3/4') && tg.includes('ধাপ 4/4') && tg.includes('shop:item:skiptime'), 'telegram catalog time step nai');
  assert(read('main.js').includes('if (await handleTicTacToeMove'), 'tictactoe digit fall-through nai');
  assert(main.indexOf('Catalog number select FIRST') < main.indexOf('// Tic-Tac-Toe moves'),
    'catalog select tictactoe/stepFlow-er age na');
  assert(read('commands/tictactoe.js').includes('if (!room) return false'), 'tictactoe no-game false nai');
  const shopCmd = read('commands/shop.js');
  for (const a of ['shopProofHandle', 'deliverOrder', 'Copy ', 'payEntries', 'Plain card age', 'Pending —', 'catalog delivery'.split(' ')[0]]) assert(shopCmd.includes(a), 'shop cmd-e ' + a + ' nai');
  // Proof-er age report na, proof-e Telegram+WhatsApp report, WA reply answer
  assert(!shopCmd.includes('notify(sock, shop.orderTelegramText(order)'), 'order toiritei report jaitache, proof-er age na');
  assert(shopCmd.includes('orderWhatsappReportText') && shopCmd.includes('setReportReply') && shopCmd.includes('shopReportReplyHandle'), 'WA proof report/reply nai');
  assert(main.includes('shopReportReplyHandle'), 'main-e report reply hook nai');
  assert(shopCmd.includes('Payment নিয়ম save হইছে ✅\\n\\n') && tg.includes('Payment নিয়ম save হইছে ✅\\n\\n'), 'payment save preview nai');
  assert(tg.includes('shop:deliveryskip:') && tg.includes('shop-delivery') && tg.includes('shop:item:delivery:'), 'telegram delivery nai');
  assert(/catalog/.test(read('commands/help.js')) && /invoice/.test(read('commands/help.js')), 'WA Help nai');
  assert(/shop:/.test(read('lib/telegramHelp.js')) && /27\. 🛒/.test(read('lib/telegramHelp.js')), 'TG Help nai');
  try { fs.rmSync(path.join(root, 'data', 'sub-97'), { recursive: true, force: true }); } catch {}
  console.log('check-shop: PASS');
})().catch(e => { console.error(e); process.exit(1); });
