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
    // Trigger/select kokhonoi proof na (Msk live 2026-12-16 1:12 PM:
    // "Ryze paid file lagbe" trigger-tai ager order-er proof hoye
    // report gelo). Shudhu shokto text signal proof.
    const { isTextProof } = require('../commands/shop');
    assert.strictEqual(isTextProof('Ryze paid file lagbe', 'MSK-1'), false, 'trigger proof na');
    assert.strictEqual(isTextProof('paid file lagbe', 'MSK-1'), false, 'paid file trigger proof na');
    assert.strictEqual(isTextProof('1', 'MSK-1'), false, 'catalog select proof na');
    assert.strictEqual(isTextProof('bKash', 'MSK-1'), false, 'bare bKash proof na');
    assert.strictEqual(isTextProof('payment', 'MSK-1'), false, 'bare payment proof na');
    assert.strictEqual(isTextProof('payment korechi', 'MSK-1'), true, 'payment korechi proof');
    assert.strictEqual(isTextProof('টাকা পাঠাইছি', 'MSK-1'), true, 'taka pathaichi proof');
    assert.strictEqual(isTextProof('TrxID ABC123XYZ9', 'MSK-1'), true, 'trxid proof');
    assert.strictEqual(isTextProof('1234', 'MSK-1'), true, 'shesh 4 digit proof');
    assert.strictEqual(isTextProof('MSK-1 paid', 'MSK-1'), true, 'order id + paid proof');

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
    // Lock (Msk 2026-12-16): Catalog shudhu inbox-e, group-e
    // kono kaj na — trigger/select/proof/command group-e block.
    const shopCmd = require('../commands/shop');
    const fakeSock = { sendMessage: async () => { throw new Error('group-e Catalog send hoise'); } };
    const fakeMsg = { key: { fromMe: false, id: 'X1' }, message: { conversation: 'paid file lagbe' } };
    assert.strictEqual(await shopCmd.shopAutoHandle(fakeSock, '555@g.us', fakeMsg, '222@lid', 'paid file lagbe'), false, 'group trigger Catalog cholche');
    assert.strictEqual(await shopCmd.shopProofHandle(fakeSock, '555@g.us', fakeMsg, '222@lid', 'payment korechi'), false, 'group proof cholche');
    assert.strictEqual(await shopCmd.catalogCommand(fakeSock, '555@g.us', fakeMsg, '222@lid', '', false), false, 'group .catalog cholche');
    // Owner nije trigger likhleo catalog (Msk live 2026-12-16 6:33 PM:
    // "Ryze paid file lagbe" fromMe gate-e atke catalog ashe nai).
    // Bakyer majhe trigger match, group-e fromMe-o silent, bot-er
    // nijer catalog echo loop na.
    assert(shop.matchTrigger('Ryze paid file lagbe'), 'bakyer majhe trigger match nai');
    const ownerSent = [];
    const ownerSock = { user: { id: '999@s.whatsapp.net' },
      sendMessage: async (jid, c) => { ownerSent.push(c); return { key: { id: 'OWN-CAT-1', remoteJid: jid } }; } };
    const ownerMsg = { key: { fromMe: true, id: 'OWN1', remoteJid: '999@s.whatsapp.net' },
      message: { conversation: 'Ryze paid file lagbe' } };
    assert.strictEqual(await shopCmd.shopAutoHandle(ownerSock, '999@s.whatsapp.net', ownerMsg,
      '999@s.whatsapp.net', 'Ryze paid file lagbe'), true, 'owner fromMe trigger-e catalog nai');
    assert(ownerSent.length === 1 && ownerSent[0].text.includes('Catalog'), 'owner catalog send nai');
    const echoMsg = { key: { fromMe: true, id: 'OWN-CAT-1', remoteJid: '999@s.whatsapp.net' },
      message: { conversation: ownerSent[0].text } };
    assert.strictEqual(await shopCmd.shopAutoHandle(ownerSock, '999@s.whatsapp.net', echoMsg,
      '999@s.whatsapp.net', ownerSent[0].text), false, 'bot catalog echo loop hoitache');
    assert.strictEqual(ownerSent.length, 1, 'echo-te abar catalog gelo');
    const ownerGroupMsg = { key: { fromMe: true, id: 'OWN2', remoteJid: '555@g.us' },
      message: { conversation: 'paid file lagbe' } };
    assert.strictEqual(await shopCmd.shopAutoHandle(fakeSock, '555@g.us', ownerGroupMsg,
      '999@s.whatsapp.net', 'paid file lagbe'), false, 'group-e owner trigger Catalog cholche');
    // LID self-chat chinbe (Hi/Kire/Koi reply nai live): chatId @lid,
    // PN remoteJidAlt-e, creds-e lid nai.
    const { isSelfChat } = require('../lib/mahiruCore');
    const selfSock = { user: { id: '8801000000000:5@s.whatsapp.net' } };
    assert(isSelfChat(selfSock, '123456789@lid',
      { key: { fromMe: true, remoteJid: '123456789@lid', remoteJidAlt: '8801000000000@s.whatsapp.net' } }),
      'LID self-chat chine na');
    assert(!isSelfChat(selfSock, '123456789@lid',
      { key: { fromMe: true, remoteJid: '123456789@lid', remoteJidAlt: '8801999999999@s.whatsapp.net' } }),
      'onno manusher LID chat self dhorche');
    assert.strictEqual(await shopCmd.orderCommand(fakeSock, '555@g.us', fakeMsg, '222@lid', '', false), false, 'group .order cholche');
    assert.strictEqual(await shopCmd.invoiceCommand(fakeSock, '555@g.us', fakeMsg, '222@lid', '', false), false, 'group .invoice cholche');
    const picked = shop.pickItem('1');
    assert(picked && picked.price === 120);
    const order = shop.createOrder({ item: picked, buyerJid: '111@s.whatsapp.net', buyerLabel: '@Rahim', chatId: '111@s.whatsapp.net', slot: 97 });
    assert(/^MSK-\d+$/.test(order.id) && order.status === 'pending');
    assert(shop.orderCardText(order).includes('Pending') && shop.orderCardText(order).includes('⏰ Time: 1 মাস'), 'order time nai');
    // Order ID proof-er age buyer-ke na, proof-er pore (Msk 2026-12-16)
    assert(!shop.orderCardText(order).includes(order.id), 'proof-er age order card-e ID geche');
    assert(shop.orderCardText(order).includes('proof দিলেই Order ID পাইবা'), 'proof-e ID line nai');
    assert(!shop.invoiceText(order).includes(order.id), 'proof-er age invoice-e ID geche');
    assert(shop.orderCardText(order, { showId: true }).includes(order.id), 'owner view-e ID nai');
    assert(JSON.stringify(shop.orderKeyboard(order)).includes('shop:paid:' + order.id));
    // payment number + proof -> Pending check
    shop.setPayInfo('bKash Personal: 01712345678\nNagad: 01812345678');
    assert.deepStrictEqual(shop.payNumbers(), ['01712345678', '01812345678'], 'pay number extract nai');
    assert.deepStrictEqual(shop.payEntries().map(e => e.label), ['bKash', 'Nagad'], 'bKash/Nagad alada label nai');
    shop.setPayInfo('BKash Number Personal\n01712345678\nNagad Number Personal\n1234567890123456');
    assert.deepStrictEqual(shop.payEntries().map(e => e.label + ':' + e.number.length), ['bKash:11', 'Nagad:16'], 'lomba Nagad number copy entry nai');
    // Catalog-only manual Copy Button (Msk 2026-12-16)
    assert.deepStrictEqual(shop.orderCopyButtons().map(b => b.text), ['📋 Copy bKash', '📋 Copy Nagad'], 'auto copy button nai');
    const seeded = shop.seedCopyButtonsFromPayInfo();
    assert.strictEqual(seeded.length, 2, 'seed copy button nai');
    shop.editCopyButton(0, { text: '📋 Copy BKash Personal', copy: '01712345678' });
    assert.strictEqual(shop.orderCopyButtons()[0].text, '📋 Copy BKash Personal', 'manual edit order-e jay na');
    shop.toggleCopyButton(1);
    assert.strictEqual(shop.orderCopyButtons().length, 1, 'copy button OFF kaj kore na');
    shop.addCopyButton('📋 Copy Rocket', '01912345678');
    assert.strictEqual(shop.orderCopyButtons().length, 2, 'manual add nai');
    shop.deleteCopyButton(2);
    shop.resetCopyButtons();
    assert.deepStrictEqual(shop.orderCopyButtons().map(b => b.text), ['📋 Copy bKash', '📋 Copy Nagad'], 'reset auto-te fire na');
    shop.setPayInfo('bKash Personal: 01712345678\nNagad: 01812345678');
    assert(shop.findPendingOrderByBuyer('111@s.whatsapp.net')?.id === order.id, 'pending order buyer diye nai');
    const proof = shop.attachProof(order.id, { kind: 'photo', caption: 'payment done' });
    assert(proof.proofAt && proof.status === 'pending', 'proof pending na');
    assert(shop.orderCardText(proof).includes('proof পাইছি, check হইতাছে'), 'buyer pending card nai');
    assert(shop.orderCardText(proof).includes('Order — ' + proof.id) && shop.orderCardText(proof).includes('.order ' + proof.id), 'proof-er pore card-e ID nai');
    assert(shop.invoiceText(proof).includes(proof.id), 'proof-er pore invoice-e ID nai');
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
    // Cancel: ager order message edit, fail hoile notun (Msk 2026-12-16)
    const { updateOrderCard } = require('../commands/shop');
    const o2 = shop.createOrder({ item: shop.listItems()[0], buyerJid: '111@s.whatsapp.net', buyerLabel: '@user', chatId: '111@s.whatsapp.net', slot: 97 });
    shop.setOrderCardKey(o2.id, { id: 'CARDMSG1', remoteJid: '111@s.whatsapp.net', fromMe: true });
    const cancelled = shop.setOrderStatus(o2.id, 'cancelled');
    assert.strictEqual(cancelled.cardKey.id, 'CARDMSG1', 'order card key save nai');
    const calls = [];
    const sockOk = { sendMessage: async (jid, c) => { calls.push(c); return { key: { id: 'NEW1', remoteJid: jid } }; } };
    assert.strictEqual(await updateOrderCard(sockOk, cancelled), 'edited', 'cancel edit hoilo na');
    assert(calls.length === 1 && calls[0].edit.id === 'CARDMSG1' && calls[0].text.includes('Cancelled') && !calls[0].text.includes(o2.id), 'cancel edit payload thik na / proof chara ID geche');
    const calls2 = [];
    const sockFail = { sendMessage: async (jid, c) => { calls2.push(c); if (c.edit) throw new Error('edit limit'); return { key: { id: 'NEW2', remoteJid: jid } }; } };
    assert.strictEqual(await updateOrderCard(sockFail, cancelled), 'sent', 'edit fail-e notun message nai');
    assert(calls2.length === 2 && !calls2[1].edit && calls2[1].text.includes('Cancelled'), 'fallback notun card thik na');
    assert.strictEqual(shop.getOrder(o2.id).cardKey.id, 'NEW2', 'fallback card key save nai');
    // Plain order card age + Copy alada native card-e (Msk live
    // 2026-12-16 5:56 PM: same-message interactive render hoy nai)
    shop.setPayInfo('bKash Personal: 01700000000');
    const o3 = shop.createOrder({ item: shop.listItems()[0], buyerJid: '111@s.whatsapp.net', buyerLabel: '@user', chatId: '111@s.whatsapp.net', slot: 97 });
    const sentMsgs = [], relays = [];
    const sockCard = { user: { id: '999@s.whatsapp.net' },
      sendMessage: async (jid, c) => { sentMsgs.push(c); return { key: { id: 'CARD3', remoteJid: jid } }; },
      relayMessage: async (jid, m, o) => { relays.push([jid, m, o]); } };
    await require('../commands/shop').sendOrderCard(sockCard, '111@s.whatsapp.net', null, o3);
    // Official Baileys: plain card age, Copy alada native
    // cta_copy relay card-e.
    assert.strictEqual(sentMsgs.length, 2, 'plain order + alada Copy gelo na');
    assert(sentMsgs[0].text.includes('*Order*') && !sentMsgs[0].text.includes(o3.id),
      'plain order card age na / proof-er age ID geche');
    assert.strictEqual(relays.length, 0, 'official path-e relay gelo');
    const copyIm = sentMsgs[1].interactive;
    const copyBtns = copyIm.nativeFlow.buttons;
    assert(copyBtns.length >= 1 && copyBtns.every(b => b.type === 'cta_copy' && b.code), 'official cta_copy nai');
    assert.strictEqual(copyIm.nativeFlow.messageVersion, 1, 'messageVersion 1 nai');
    assert(copyIm.header && copyIm.footer, 'official header/footer nai');
    assert(!JSON.stringify(sentMsgs[1]).includes(o3.id), 'separate Copy card-e proof-er age ID geche');
    // Proof identity flip: order PN-e, proof LID candidate-eo match
    const o4 = shop.createOrder({ item: shop.listItems()[0], buyerJid: '222@s.whatsapp.net', buyerLabel: '@user', chatId: '222@s.whatsapp.net', slot: 97, buyerCands: ['333@lid', '222@s.whatsapp.net'] });
    assert.strictEqual(shop.findPendingOrderByBuyer('333@lid', ['222@s.whatsapp.net'], '222@s.whatsapp.net')?.id, o4.id, 'proof identity flip match nai');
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
  for (const a of ['shopProofHandle', 'deliverOrder', 'Copy ', 'orderCopyButtons', 'separate native cta_copy', 'updateOrderCard', 'Pending —', 'catalog delivery'.split(' ')[0]]) assert(shopCmd.includes(a), 'shop cmd-e ' + a + ' nai');
  assert(shopCmd.includes('separate native cta_copy official'), 'order Copy official path-e nai');
  assert(main.includes('Payment proof FIRST') && main.includes('shopProofHandle(sock, chatId, message, senderId, rawText, senderIdentityCandidates)'), 'main-e proof-first hook nai');
  assert(shopCmd.indexOf('WhatsApp report AGE') < shopCmd.indexOf('sendMediaToTelegram'), 'WhatsApp report Telegram-er age na');
  // Proof-er age report na, proof-e Telegram+WhatsApp report, WA reply answer
  assert(!shopCmd.includes('notify(sock, shop.orderTelegramText(order)'), 'order toiritei report jaitache, proof-er age na');
  assert(shopCmd.includes("buyerLabel: info.name || 'একজন member'"), 'buyer label @user generic hobe na, real name');
  assert(shopCmd.includes('orderWhatsappReportText') && shopCmd.includes('setReportReply') && shopCmd.includes('shopReportReplyHandle'), 'WA proof report/reply nai');
  assert(shopCmd.includes('buyerOrderIdVisible') && !shopCmd.includes("'💳 *Payment — ' + order.id"), 'Copy card-e proof-er age ID jaitache');
  assert(shopCmd.includes('Order ID ekhanei prothom buyer-ke'), 'proof-e prothom ID comment/path nai');
  assert(main.includes('shopReportReplyHandle'), 'main-e report reply hook nai');
  assert(shopCmd.includes('Payment নিয়ম save হইছে ✅\\n\\n') && tg.includes('Payment নিয়ম save হইছে ✅\\n\\n'), 'payment save preview nai');
  assert(tg.includes('shop:deliveryskip:') && tg.includes('shop-delivery') && tg.includes('shop:item:delivery:'), 'telegram delivery nai');
  assert(/catalog/.test(read('commands/help.js')) && /invoice/.test(read('commands/help.js')), 'WA Help nai');
  assert(/shop:/.test(read('lib/telegramHelp.js')) && /27\. 🛒/.test(read('lib/telegramHelp.js')), 'TG Help nai');
  try { fs.rmSync(path.join(root, 'data', 'sub-97'), { recursive: true, force: true }); } catch {}
  console.log('check-shop: PASS');
})().catch(e => { console.error(e); process.exit(1); });
