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
    assert(shop.catalogText().includes('*1. Paid File') && shop.catalogText().includes('100 টাকা') && shop.catalogText().includes('⏰ 1 মাস'), 'catalog time nai');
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
    // Bot login account theke owner nije trigger likhle catalog
    // ashbe na, buyer likhle ashbe (Msk 2026-12-23). Bakyer majhe
    // trigger match, group-e buyer/fromMe duitai silent.
    assert(shop.matchTrigger('Ryze paid file lagbe'), 'bakyer majhe trigger match nai');
    const ownerSent = [];
    const ownerSock = { user: { id: '999@s.whatsapp.net' },
      relayMessage: async (jid, c) => { ownerSent.push(c); return 'OWN-CAT-1'; },
      sendMessage: async (jid, c) => { ownerSent.push(c); return { key: { id: 'OWN-CAT-1', remoteJid: jid } }; } };
    const ownerMsg = { key: { fromMe: true, id: 'OWN1', remoteJid: '999@s.whatsapp.net' },
      message: { conversation: 'Ryze paid file lagbe' } };
    assert.strictEqual(await shopCmd.shopAutoHandle(ownerSock, '999@s.whatsapp.net', ownerMsg,
      '999@s.whatsapp.net', 'Ryze paid file lagbe'), false, 'bot account fromMe trigger-e catalog geche');
    assert.strictEqual(ownerSent.length, 0, 'bot account trigger-e catalog send hoise');
    const buyerSent = [];
    const buyerSock = { user: { id: '999@s.whatsapp.net' },
      relayMessage: async (jid, c) => { buyerSent.push(c); return 'BUYER-CAT-1'; },
      sendMessage: async (jid, c) => { buyerSent.push(c); return { key: { id: 'BUYER-CAT-1', remoteJid: jid } }; } };
    const buyerMsg = { key: { fromMe: false, id: 'BUYER1', remoteJid: '111@s.whatsapp.net' },
      message: { conversation: 'Ryze paid file lagbe' } };
    assert.strictEqual(await shopCmd.shopAutoHandle(buyerSock, '111@s.whatsapp.net', buyerMsg,
      '111@s.whatsapp.net', 'Ryze paid file lagbe'), true, 'buyer trigger-e catalog nai');
    assert(buyerSent.length === 1 && JSON.stringify(buyerSent[0]).includes('Paid File'), 'buyer catalog send nai');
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
    assert(shop.orderCardText(order).includes('proof দিলেই Order ID পাবে'), 'proof-e ID line nai');
    assert(!shop.invoiceText(order).includes(order.id), 'proof-er age invoice-e ID geche');
    assert(shop.orderCardText(order, { showId: true }).includes(order.id), 'owner view-e ID nai');
    // Promito Bangla + Delivered/Invoice in-card button (Msk 2026-12-25)
    const shopSrc = require('fs').readFileSync('commands/shop.js', 'utf8');
    assert(shopSrc.includes('Proof পেয়েছি, check হচ্ছে'), 'pending promito lekha nai');
    assert(shopSrc.includes("orderNoticeButtons(order, ['invoice', 'status'])"), 'delivered card-e invoice button nai');
    assert(!/পাইছি|হইতাছে|কইরা|পাইবা/.test(shopSrc.replace(/\.test\(text\)/g, '')), 'order card-e ancholik lekha roye geche');
    const kbJson = JSON.stringify(shop.orderKeyboard(order));
    assert(kbJson.includes('shop:paid:' + order.id) && kbJson.includes('✅ Payment Approved') && kbJson.includes('🧾 Receipt') && kbJson.includes('📦 Delivery') && kbJson.includes('❌ Cancel Order'), 'owner notice button nai');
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
    // Ek order-e proof ekbar-i (Msk 2026-12-24: ek-i Pending
    // card 4 bar geche) — porer photo/replay-te Pending na.
    assert.strictEqual(shop.attachProof(order.id, { kind: 'photo', caption: 'abar' }), null, 'dwitiyo proof attach hoise');
    const oDup = shop.createOrder({ item: shop.listItems()[0], buyerJid: '222@s.whatsapp.net', buyerLabel: '@dup', chatId: '222@s.whatsapp.net', slot: 97 });
    const dupSent = [];
    const dupSock = { user: { id: '999@s.whatsapp.net' }, __mahiruBotKind: 'sub', __mahiruSlot: 97,
      sendMessage: async (jid, c) => { dupSent.push(c); return { key: { id: 'DUP' + dupSent.length, remoteJid: jid } }; } };
    const photoMsg = id => ({ key: { fromMe: false, id, remoteJid: '222@s.whatsapp.net' },
      message: { imageMessage: { mimetype: 'image/jpeg', caption: '' } } });
    for (const id of ['P1', 'P2', 'P3', 'P1']) {
      assert.strictEqual(await shopCmd.shopProofHandle(dupSock, '222@s.whatsapp.net', photoMsg(id), '222@s.whatsapp.net', ''), true, 'proof handle hoilo na ' + id);
    }
    const pendings = dupSent.filter(c => String(c.text || '').includes('Pending — ' + oDup.id));
    assert.strictEqual(pendings.length, 1, 'Pending card ekbar na, ' + pendings.length + ' bar geche');
    // Proof-er meyad 24 ghonta (Msk 2026-12-24): bhitore chole,
    // pore expired card ekbar, proof attach hoy na.
    const oExp = shop.createOrder({ item: shop.listItems()[0], buyerJid: '444@s.whatsapp.net', buyerLabel: '@exp', chatId: '444@s.whatsapp.net', slot: 97 });
    const expData = shop.load(); expData.orders.find(o => o.id === oExp.id).at = Date.now() - 25 * 3600e3; shop.save(expData);
    assert(!shop.findPendingOrderByBuyer('444@s.whatsapp.net', null, '444@s.whatsapp.net'), 'expired order pending-e ache');
    assert.strictEqual(shop.findExpiredOrderByBuyer('444@s.whatsapp.net', null, '444@s.whatsapp.net')?.id, oExp.id, 'expired order paowa jay na');
    assert.strictEqual(shop.attachProof(oExp.id, { kind: 'photo', caption: '' }), null, 'expired proof attach hoise');
    const expSent = [];
    const expSock = { user: { id: '999@s.whatsapp.net' }, __mahiruBotKind: 'sub', __mahiruSlot: 97,
      sendMessage: async (jid, c) => { expSent.push(c); return { key: { id: 'EXP' + expSent.length, remoteJid: jid } }; } };
    const expPhoto = id => ({ key: { fromMe: false, id, remoteJid: '444@s.whatsapp.net' },
      message: { imageMessage: { mimetype: 'image/jpeg', caption: '' } } });
    assert.strictEqual(await shopCmd.shopProofHandle(expSock, '444@s.whatsapp.net', expPhoto('E1'), '444@s.whatsapp.net', ''), true, 'expired proof handle hoilo na');
    assert.strictEqual(await shopCmd.shopProofHandle(expSock, '444@s.whatsapp.net', expPhoto('E2'), '444@s.whatsapp.net', ''), true, 'expired dwitiyo photo handle hoilo na');
    assert.strictEqual(expSent.filter(c => String(c.text || '').includes('মেয়াদ শেষ')).length, 1, 'expired card ekbar na');
    assert(!shop.getOrder(oExp.id).proofAt, 'expired order-e proofAt bosche');
    // Main scope-eo ek-i guard, data alada file-e.
    await botScope.runWithScope('main', async () => {
      try { fs.rmSync(path.join(root, 'data', 'shop.json'), { force: true }); } catch {}
      shop.addItem('Main Item | 70');
      const oMain = shop.createOrder({ item: shop.listItems()[0], buyerJid: '333@s.whatsapp.net', buyerLabel: '@main', chatId: '333@s.whatsapp.net', slot: null });
      const mainSent = [];
      const mainSock = { user: { id: '999@s.whatsapp.net' },
        sendMessage: async (jid, c) => { mainSent.push(c); return { key: { id: 'MAIN' + mainSent.length, remoteJid: jid } }; } };
      const mainPhoto = id => ({ key: { fromMe: false, id, remoteJid: '333@s.whatsapp.net' },
        message: { imageMessage: { mimetype: 'image/jpeg', caption: '' } } });
      for (const id of ['M1', 'M2', 'M3', 'M1']) {
        assert.strictEqual(await shopCmd.shopProofHandle(mainSock, '333@s.whatsapp.net', mainPhoto(id), '333@s.whatsapp.net', ''), true, 'main proof handle hoilo na ' + id);
      }
      assert.strictEqual(mainSent.filter(c => String(c.text || '').includes('Pending — ' + oMain.id)).length, 1, 'main-e Pending ekbar na');
      try { fs.rmSync(path.join(root, 'data', 'shop.json'), { force: true }); } catch {}
    });
    assert(shop.orderCardText(proof).includes('proof পেয়েছি, check হচ্ছে'), 'buyer pending card nai');
    assert(shop.orderCardText(proof).includes('Order — ' + proof.id) && shop.orderCardText(proof).includes('.order ' + proof.id), 'proof-er pore card-e ID nai');
    assert(shop.invoiceText(proof).includes(proof.id), 'proof-er pore invoice-e ID nai');
    assert(shop.orderTelegramText(proof).includes('Proof: পেয়েছি'), 'telegram proof card nai');
    // WhatsApp proof report + reply mapping (Msk 2026-12-16)
    assert(shop.orderWhatsappReportText(proof).includes('Reply করে'), 'WA proof report reply line nai');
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
    // Default Order Buttons seed (Msk 2026-12-16 7:40 PM)
    const seedBtns = shop.listOrderButtons();
    assert(seedBtns.length === 3 && seedBtns.every(b => b.on !== false), 'default order button seed nai');
    assert(!seedBtns.some(b => /Receipt/.test(b.text)) && seedBtns.some(b => b.text === '✅ Payment Done') && seedBtns.some(b => b.text === '❌ Cancel Order') && seedBtns.some(b => b.type === 'link' && b.value === 'https://t.me/MSKnet0'), 'seed button milse na');
    while (shop.listOrderButtons().length) shop.deleteOrderButton(0);
    assert.strictEqual(shop.listOrderButtons().length, 0, 'seed delete-er por abar seed hoise');
    // Tin nombor: sob ek card-e, Payment Information bhitore,
    // number alada line-e, alada Copy card nai.
    shop.setPayInfo('bKash Personal: 01700000000\nNagad Personal: 01800000000');
    const o3 = shop.createOrder({ item: shop.listItems()[0], buyerJid: '111@s.whatsapp.net', buyerLabel: '@user', chatId: '111@s.whatsapp.net', slot: 97 });
    const sentMsgs = [], relays = [];
    const sockCard = { user: { id: '999@s.whatsapp.net' },
      sendMessage: async (jid, c) => { sentMsgs.push(c); return { key: { id: 'CARD3', remoteJid: jid } }; },
      relayMessage: async (jid, m, o) => { relays.push([jid, m, o]); } };
    await require('../commands/shop').sendOrderCard(sockCard, '111@s.whatsapp.net', null, o3);
    // bKash/Nagad Copy reply button (Msk 2026-12-17): ek card-ei
    // interactive relay, alada plain message na.
    assert.strictEqual(sentMsgs.length, 0, 'alada plain message geche');
    assert.strictEqual(relays.length, 1, 'copy button card relay gelo na');
    const card = shop.orderCardText(o3);
    assert(card.includes('*Order*') && !card.includes(o3.id), 'order card na / proof-er age ID geche');
    assert(card.includes('Payment Information'), 'Payment Information ek card-e nai');
    assert(card.includes('bKash:\n01700000000'), 'bKash number alada line-e nai');
    assert(card.includes('Nagad:\n01800000000'), 'Nagad number alada line-e nai');
    assert(shop.payCopyButtons().length === 2 &&
      shop.payCopyButtons()[0].text.includes('bKash Copy'), 'bKash/Nagad copy button nai');
    // Order Buttons customize (Msk 2026-12-16 7:36 PM): link+reply
    assert(!shop.addOrderButton('link', 'Bad', 'not-a-link'), 'bhul link add hoise');
    assert(shop.addOrderButton('link', '🌐 Website', 'https://example.com'), 'link button add nai');
    assert(shop.addOrderButton('reply', '✅ Payment Done', 'payment korechi'), 'reply button add nai');
    assert(!shop.addOrderButton('reply', '✅ Payment Done', 'x'), 'duplicate button add hoise');
    assert.strictEqual(shop.activeOrderButtons().length, 2, 'active order button nai');
    shop.toggleOrderButton(1);
    assert.strictEqual(shop.activeOrderButtons().length, 1, 'order button OFF kaj kore na');
    shop.toggleOrderButton(1);
    shop.editOrderButton(0, { text: '🌐 Site', value: 'https://example.org' });
    assert.strictEqual(shop.listOrderButtons()[0].value, 'https://example.org', 'order button edit nai');
    const oBtn = shop.createOrder({ item: shop.listItems()[0], buyerJid: '111@s.whatsapp.net', buyerLabel: '@user', chatId: '111@s.whatsapp.net', slot: 97 });
    const relays2 = [], plain2 = [];
    const sockBtn = { user: { id: '999@s.whatsapp.net' },
      sendMessage: async (jid, c) => { plain2.push(c); return { key: { id: 'PLAINB', remoteJid: jid } }; },
      relayMessage: async (jid, m, o) => { relays2.push([jid, m, o]); } };
    await require('../commands/shop').sendOrderCard(sockBtn, '111@s.whatsapp.net', null, oBtn);
    assert.strictEqual(relays2.length, 1, 'order button card relay nai');
    assert.strictEqual(plain2.length, 0, 'button thakteo plain alada gelo');
    const relayJson = JSON.stringify(relays2[0][1]);
    assert(relayJson.includes('cta_url') && relayJson.includes('quick_reply'), 'link+reply button card-e nai');
    assert(!relayJson.includes('cta_copy'), 'cta_copy ekhono ache');
    assert(relayJson.includes('Payment Information') && relayJson.includes('01700000000'), 'payment ek card-e nai');
    assert(!relayJson.includes(oBtn.id), 'proof-er age ID button card-e geche');
    // relay fail -> plain card, order hariye na
    const plain3 = [];
    const sockBtnFail = { user: { id: '999@s.whatsapp.net' },
      sendMessage: async (jid, c) => { plain3.push(c); return { key: { id: 'PLAINF', remoteJid: jid } }; },
      relayMessage: async () => { throw new Error('relay fail'); } };
    await require('../commands/shop').sendOrderCard(sockBtnFail, '111@s.whatsapp.net', null, oBtn);
    assert.strictEqual(plain3.length, 1, 'relay fail-e plain fallback nai');
    shop.deleteOrderButton(1); shop.deleteOrderButton(0);
    assert.strictEqual(shop.activeOrderButtons().length, 0, 'order button delete nai');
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
  // Main/sub/prottek sub-bot ek-i handler, data scope alada:
  // runWithSock prottek sock-er scope bosay, shop scoped file pore.
  assert(main.includes('runWithSock(sock, () => handleMessagesScoped'), 'main/sub ek-i scoped handler nai');
  assert(read('lib/shop.js').includes('readScopedJson') && read('lib/shop.js').includes('writeScopedJson'), 'shop data scoped na');
  assert(read('commands/shop.js').includes('if (!fromMe && shop.matchTrigger(t))'), 'fromMe trigger gate nai');
  const tg = read('lib/telegramControl.js');
  for (const a of ["'shop'", 'shop:items', 'shop:triggers', 'shop:orders', 'shop:item:add', 'shop:trigger:add', 'shop:trigger:edit:', '🛒 Catalog / Order', 'shop-item-add-name', 'shop-item-add-price', 'shop-item-add-desc', 'shop:item:skipdesc', 'shop-trigger-edit'])
    assert(tg.includes(a), 'telegram-e ' + a + ' nai');
  assert(!tg.includes('নাম | দাম | details\\nযেমন'), 'telegram catalog ekhono ek-line');
  assert(tg.includes('ধাপ 1/4') && tg.includes('ধাপ 2/4') && tg.includes('ধাপ 3/4') && tg.includes('ধাপ 4/4') && tg.includes('shop:item:skiptime'), 'telegram catalog time step nai');
  assert(read('main.js').includes('if (await handleTicTacToeMove'), 'tictactoe digit fall-through nai');
  assert(main.indexOf('Catalog number select FIRST') < main.indexOf('// Tic-Tac-Toe moves'),
    'catalog select tictactoe/stepFlow-er age na');
  assert(read('commands/tictactoe.js').includes('if (!room) return false'), 'tictactoe no-game false nai');
  const shopCmd = read('commands/shop.js');
  for (const a of ['shopProofHandle', 'deliverOrder', 'updateOrderCard', 'Pending —', 'catalog delivery'.split(' ')[0], 'one-card', 'alada Copy card nai']) assert(shopCmd.includes(a), 'shop cmd-e ' + a + ' nai');
  assert(!shopCmd.includes('cta_copy'), 'order-e ekhono Copy button ache');
  assert(main.includes('Payment proof FIRST') && main.includes('shopProofHandle(sock, chatId, message, senderId, rawText, senderIdentityCandidates)'), 'main-e proof-first hook nai');
  assert(shopCmd.indexOf('WhatsApp report AGE') < shopCmd.indexOf('sendMediaToTelegram'), 'WhatsApp report Telegram-er age na');
  // Proof-er age report na, proof-e Telegram+WhatsApp report, WA reply answer
  assert(!shopCmd.includes('notify(sock, shop.orderTelegramText(order)'), 'order toiritei report jaitache, proof-er age na');
  assert(shopCmd.includes("buyerLabel: info.name || 'একজন member'"), 'buyer label @user generic hobe na, real name');
  assert(shopCmd.includes('orderWhatsappReportText') && shopCmd.includes('setReportReply') && shopCmd.includes('shopReportReplyHandle'), 'WA proof report/reply nai');
  assert(shopCmd.includes('orderbtn') && shopCmd.includes('activeOrderButtons'), 'WA orderbtn command nai');
  assert(tg.includes('shop:orderbtn') && tg.includes('shop-orderbtn-add-text'), 'TG orderbtn nai');
  assert(shopCmd.includes('buyerOrderIdVisible') && !shopCmd.includes("'💳 *Payment — ' + order.id"), 'Copy card-e proof-er age ID jaitache');
  assert(shopCmd.includes('Order ID ekhanei prothom buyer-ke'), 'proof-e prothom ID comment/path nai');
  assert(main.includes('shopReportReplyHandle'), 'main-e report reply hook nai');
  assert(shopCmd.includes('Payment নিয়ম save হয়েছে ✅\\n\\n') && tg.includes('Payment নিয়ম save হয়েছে ✅\\n\\n'), 'payment save preview nai');
  assert(tg.includes('shop:deliveryskip:') && tg.includes('shop-delivery') && tg.includes('shop:item:delivery:'), 'telegram delivery nai');
  assert(/catalog/.test(read('commands/help.js')) && /invoice/.test(read('commands/help.js')), 'WA Help nai');
  assert(/shop:/.test(read('lib/telegramHelp.js')) && /27\. 🛒/.test(read('lib/telegramHelp.js')), 'TG Help nai');
  try { fs.rmSync(path.join(root, 'data', 'sub-97'), { recursive: true, force: true }); } catch {}
  console.log('check-shop: PASS');
})().catch(e => { console.error(e); process.exit(1); });
