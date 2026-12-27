'use strict';
/** Sub catalog button (Msk 2026-12-19): Silent-e buyer catalog tap
 * gate-e atke jeto. Main/sub ek-i helper, pending thaklei cholbe. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
(async () => {
  try { fs.rmSync(path.join(root, 'data', 'sub-96'), { recursive: true, force: true }); } catch {}
  const shop = require('../lib/shop');
  const shopCmd = require('../commands/shop');
  const botScope = require('../lib/botScope');
  const sent = [];
  const sock = { __mahiruBotKind: 'sub', __mahiruSlot: 96, user: { id: '999@s.whatsapp.net' },
    sendMessage: async (jid, c) => { sent.push(c); return { key: { id: 'S' + sent.length, remoteJid: jid } }; } };
  const buyerMsg = (text, extra = {}) => ({ key: { fromMe: false, id: 'B' + Math.random(),
    remoteJid: '111@s.whatsapp.net', remoteJidAlt: '222@lid' },
    message: { conversation: text }, ...extra });
  await botScope.runWithScope('sub:96', async () => {
    shop.addItem('Paid File | 100');
    // Pending nai -> silent exception na (silence bhangbe na)
    assert.strictEqual(shopCmd.isCatalogBuyerMessage(sock, buyerMsg('1')), false, 'pending chara select cholche');
    // Catalog dekhar por pending select -> number tap + row title tap
    shop.setPendingSel('222@lid', '111@s.whatsapp.net', ['222@lid', '111@s.whatsapp.net']);
    assert.strictEqual(shopCmd.isCatalogBuyerMessage(sock, buyerMsg('1')), true, 'sub silent select tap atke');
    assert.strictEqual(shopCmd.isCatalogBuyerMessage(sock, buyerMsg('আমি এটা নিবো: 1. Paid File')), true, 'row title tap atke');
    assert.strictEqual(shop.pickItem('আমি এটা নিবো: 1. Paid File')?.name, 'Paid File', 'row title pick nai');
    // Interactive response body label (paramsJson id nai)
    const tap = { key: { fromMe: false, id: 'T1', remoteJid: '111@s.whatsapp.net', remoteJidAlt: '222@lid' },
      message: { interactiveResponseMessage: { body: { text: 'আমি এটা নিবো: 1. Paid File' },
        nativeFlowResponseMessage: { name: 'single_select', paramsJson: '{}' } } } };
    assert.strictEqual(shopCmd.isCatalogBuyerMessage(sock, tap), true, 'interactive label tap atke');
    // Silent handler: select -> order card
    assert.strictEqual(await shopCmd.handleCatalogBuyerSilent(sock, buyerMsg('1')), true, 'silent select order nai');
    assert(sent.some(c => String(c.text || '').includes('Paid File')), 'order card nai');
    // Pending order -> Payment Done / Cancel tap exception
    assert.strictEqual(shopCmd.isCatalogBuyerMessage(sock, buyerMsg('✅ Payment Done')), true, 'payment done tap atke');
    assert.strictEqual(shopCmd.isCatalogBuyerMessage(sock, buyerMsg('❌ Cancel Order')), true, 'cancel tap atke');
    assert.strictEqual(await shopCmd.handleCatalogBuyerSilent(sock, buyerMsg('✅ Payment Done')), true, 'payment done handle nai');
    assert(sent.some(c => String(c.text || '').includes('screenshot')), 'screenshot chaowa nai');
    // Order-card tap regression (Msk 2026-12-27 screenshot):
    // paramsJson id thakle label na, id-i cholbe; label-only
    // "Copy bKash"-o number dibe, AI-te jabe na.
    const be = require('../lib/buttonEngine');
    const tapMsg = (id, label, fromMe = false, remoteJid = '111@s.whatsapp.net') => ({
      key: { fromMe, id: 'TAP' + Math.random(), remoteJid, remoteJidAlt: fromMe ? remoteJid : '222@lid' },
      message: { interactiveResponseMessage: { body: { text: label },
        nativeFlowResponseMessage: { name: 'quick_reply',
          paramsJson: JSON.stringify(id ? { display_text: label, id } : { display_text: label }) } } } });
    shop.setPayInfo('bKash Personal: 01700000000\nNagad: 01800000000');
    const manual = shop.addCopyButton('📋 Copy bKash', '01700000000');
    assert(manual?.id, 'manual copy button nai');
    assert.strictEqual(be.extractInteractiveCommand(tapMsg('copybtn ' + manual.id, '📋 Copy bKash')), 'copybtn ' + manual.id, 'copybtn id harai geche');
    assert.strictEqual(be.extractInteractiveCommand(tapMsg('', '📋 Copy bKash')), 'copy bkash number', 'label-only copy tap mile na');
    assert.strictEqual(be.extractInteractiveCommand(tapMsg('cancel order', '❌ Cancel Order')), 'cancel order', 'cancel id harai geche');
    // Buyer copy tap -> number alada message
    let before = sent.length;
    assert.strictEqual(await shopCmd.shopAutoHandle(sock, '111@s.whatsapp.net',
      tapMsg('copybtn ' + manual.id, '📋 Copy bKash'), '222@lid', 'copybtn ' + manual.id,
      ['222@lid', '111@s.whatsapp.net']), true, 'buyer copy tap handle nai');
    assert(sent.slice(before).some(c => c.text === '01700000000'), 'buyer copy number jay nai');
    // Owner self-chat (fromMe, sock.user = chat) Payment Done +
    // Cancel: pending order buyer = owner nijei.
    const selfSock = { __mahiruBotKind: 'sub', __mahiruSlot: 96, user: { id: '8801000000999@s.whatsapp.net' },
      sendMessage: sock.sendMessage };
    const item = shop.listItems()[0];
    const selfOrder = shop.createOrder({ item, buyerJid: '8801000000999@s.whatsapp.net',
      buyerLabel: 'Owner', chatId: '8801000000999@s.whatsapp.net', slot: 96, buyerCands: ['8801000000999@s.whatsapp.net'] });
    assert.strictEqual(shopCmd.isCatalogBuyerMessage(selfSock,
      tapMsg('payment done', '✅ Payment Done', true, '8801000000999@s.whatsapp.net')), true, 'silent self payment tap atke');
    before = sent.length;
    assert.strictEqual(await shopCmd.shopAutoHandle(selfSock, '8801000000999@s.whatsapp.net',
      tapMsg('payment done', '✅ Payment Done', true, '8801000000999@s.whatsapp.net'),
      '8801000000999@s.whatsapp.net', 'payment done', ['8801000000999@s.whatsapp.net']), true, 'self payment done handle nai');
    assert(sent.slice(before).some(c => String(c.text || '').includes('screenshot')), 'self screenshot chaowa nai');
    before = sent.length;
    assert.strictEqual(await shopCmd.shopAutoHandle(selfSock, '8801000000999@s.whatsapp.net',
      tapMsg('', '📋 Copy bKash', true, '8801000000999@s.whatsapp.net'),
      '8801000000999@s.whatsapp.net', '📋 Copy bKash', ['8801000000999@s.whatsapp.net']), true, 'self copy label handle nai');
    assert(sent.slice(before).some(c => c.text === '01700000000'), 'self copy number jay nai');
    before = sent.length;
    assert.strictEqual(await shopCmd.shopAutoHandle(selfSock, '8801000000999@s.whatsapp.net',
      tapMsg('cancel order', '❌ Cancel Order', true, '8801000000999@s.whatsapp.net'),
      '8801000000999@s.whatsapp.net', 'cancel order', ['8801000000999@s.whatsapp.net']), true, 'self cancel handle nai');
    assert.strictEqual(shop.getOrder(selfOrder.id)?.status, 'cancelled', 'self order cancel hoy nai');
    assert(sent.slice(before).some(c => String(c.text || '').includes('Order cancel')), 'cancel confirmation nai');
    // fromMe buyer inbox-e tap cholbe na (owner onner chat-e likhle
    // buyer order cancel hobe na, loop-o na)
    const buyerOrder = shop.createOrder({ item, buyerJid: '111@s.whatsapp.net',
      buyerLabel: 'Buyer', chatId: '111@s.whatsapp.net', slot: 96, buyerCands: ['222@lid', '111@s.whatsapp.net'] });
    assert.strictEqual(await shopCmd.shopAutoHandle(selfSock, '111@s.whatsapp.net',
      tapMsg('cancel order', '❌ Cancel Order', true), '111@s.whatsapp.net',
      'cancel order', ['111@s.whatsapp.net']), false, 'fromMe buyer chat cancel cholche');
    assert.strictEqual(shop.getOrder(buyerOrder.id)?.status, 'pending', 'buyer order bhul cancel');
    // Buyer cancel tap -> cancel + confirmation
    assert.strictEqual(await shopCmd.shopAutoHandle(sock, '111@s.whatsapp.net',
      tapMsg('cancel order', '❌ Cancel Order'), '222@lid', 'cancel order',
      ['222@lid', '111@s.whatsapp.net']), true, 'buyer cancel handle nai');
    assert.strictEqual(shop.getOrder(buyerOrder.id)?.status, 'cancelled', 'buyer order cancel hoy nai');
    // Group / dot command exception na
    const grp = buyerMsg('1'); grp.key.remoteJid = '555@g.us';
    assert.strictEqual(shopCmd.isCatalogBuyerMessage(sock, grp), false, 'group catalog cholche');
    assert.strictEqual(shopCmd.isCatalogBuyerMessage(sock, buyerMsg('.catalog')), false, 'dot command exception');
  });
  // Main-eo ek-i gate (main.js silent exception + subBots gate)
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  const sub = fs.readFileSync(path.join(root, 'lib/subBots.js'), 'utf8');
  assert(main.includes('isCatalogBuyerMessage') && main.includes('handleCatalogBuyerSilent'), 'main silent catalog gate nai');
  assert(sub.includes('silentCatalogTap'), 'sub silent catalog gate nai');
  assert(main.includes('isOrderButtonTap(orderTapText)'), 'main order tap AI-age route nai');
  try { fs.rmSync(path.join(root, 'data', 'sub-96'), { recursive: true, force: true }); } catch {}
  console.log('check-catalog-sub-button PASS');
})().catch(e => { console.error(e); process.exit(1); });
