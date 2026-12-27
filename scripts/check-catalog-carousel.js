'use strict';
/** Catalog carousel (Msk 2026-12-27 live fix): text-only card
 * WhatsApp-e unsupported, tai carousel shudhu sob item-e chhobi
 * thakle (native builder, image header). Chhobi na thakle ager
 * list catalog, default chhobi na. Chunk, tap->order, relay
 * fail->ager catalog, main/sub scope, Telegram item image. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
(async () => {
  for (const d of ['sub-95']) try { fs.rmSync(path.join(root, 'data', d), { recursive: true, force: true }); } catch {}
  const shop = require('../lib/shop');
  const shopCmd = require('../commands/shop');
  const botScope = require('../lib/botScope');
  const be = require('../lib/buttonEngine');

  const relayed = []; const sent = [];
  const sock = { __mahiruBotKind: 'sub', __mahiruSlot: 95, user: { id: '999@s.whatsapp.net' },
    waUploadToServer: async () => ({ url: 'https://example.invalid/up', directPath: '/v/test' }),
    relayMessage: async (jid, message, opts) => { relayed.push({ jid, message, opts }); },
    sendMessage: async (jid, c) => { sent.push(c); return { key: { id: 'S' + sent.length, remoteJid: jid } }; } };
  const buyerMsg = { key: { fromMe: false, id: 'M1', remoteJid: '111@s.whatsapp.net', remoteJidAlt: '222@lid' },
    message: { conversation: 'paid file' } };

  await botScope.runWithScope('sub:95', async () => {
    shop.addItem('Paid File | 100 | 1 মাস | Sob file ekshathe');
    shop.addItem('Bypass File | 200');
    // 2nd item-e nijer chhobi, 1st-e nai (mixed)
    const img = shop.saveBizImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), 'bypass.jpg', 'image/jpeg');
    shop.setItemBizImage(1, img);

    // Mixed (1ta chhobi nai): carousel na, ager list catalog
    await shopCmd.sendCatalog(sock, '111@s.whatsapp.net', buyerMsg, '222@lid', ['222@lid', '111@s.whatsapp.net']);
    assert(!relayed.some(r => r.message?.interactiveMessage?.carouselMessage), 'chhobi chara item thakte carousel geche (unsupported hobe)');
    assert(relayed.length + sent.length > 0, 'no-image fallback catalog jay nai');
    relayed.length = 0;
    assert.strictEqual(shopCmd.catalogCarouselEligible(shop.listItems(true)), false, 'mixed eligible hoyeche');
    // Sob item-e chhobi: native carousel
    shop.setItemBizImage(0, shop.saveBizImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]), 'paid.jpg', 'image/jpeg'));
    assert.strictEqual(shopCmd.catalogCarouselEligible(shop.listItems(true)), true, 'sob chhobi thakteo eligible na');
    await shopCmd.sendCatalog(sock, '111@s.whatsapp.net', buyerMsg, '222@lid', ['222@lid', '111@s.whatsapp.net']);
    assert.strictEqual(relayed.length, 1, 'carousel relay hoy nai');
    const msg = relayed[0].message;
    assert(msg.interactiveMessage && !msg.viewOnceMessage, 'carousel wrapped hoye geche');
    const cards = msg.interactiveMessage.carouselMessage.cards;
    assert.strictEqual(cards.length, 2, 'card 2ta na');
    assert.strictEqual(msg.interactiveMessage.carouselMessage.carouselCardType, 1, 'HSCROLL_CARDS na');
    // Prottek card-e image header (native builder), text-only card nai
    assert(cards.every(c => c.header.imageMessage && c.header.hasMediaAttachment === true), 'card-e image header nai');
    assert(cards[0].header.title.includes('Paid File'), 'header title nai');
    assert(relayed[0].opts.additionalNodes?.[0]?.content?.[0]?.content?.[0]?.attrs?.name === 'mixed', 'biz interactive node nai');
    assert(cards[0].body.text.includes('100 টাকা') && cards[0].body.text.length <= 160, 'card body/price nai');
    // Image item: image header + text body
    assert(cards[1].header.imageMessage && cards[1].header.hasMediaAttachment === true, 'chhobi wala item-e image header nai');
    assert(cards[1].body.text.includes('200 টাকা'), 'image card-e text body nai');
    const btn = JSON.parse(cards[1].nativeFlowMessage.buttons[0].buttonParamsJson);
    assert.strictEqual(cards[1].nativeFlowMessage.buttons[0].name, 'quick_reply', 'button quick_reply na');
    assert.strictEqual(btn.id, 'catalog select 2', 'tap id thik na');

    // Tap routing: paramsJson id -> order, AI na; pending na thakleo
    shop.clearPendingSel('222@lid', '111@s.whatsapp.net', ['222@lid', '111@s.whatsapp.net']);
    const tap = { key: { fromMe: false, id: 'T2', remoteJid: '111@s.whatsapp.net', remoteJidAlt: '222@lid' },
      message: { interactiveResponseMessage: { body: { text: btn.display_text },
        nativeFlowResponseMessage: { name: 'quick_reply', paramsJson: JSON.stringify(btn) } } } };
    assert.strictEqual(be.extractInteractiveCommand(tap), 'catalog select 2', 'tap id extract hoy nai');
    assert.strictEqual(shopCmd.isCatalogBuyerMessage(sock, tap), true, 'silent gate carousel tap atke');
    const before = sent.length; const relayBefore = relayed.length;
    assert.strictEqual(await shopCmd.handleCatalogBuyerSilent(sock, tap), true, 'carousel tap order hoy nai');
    const orderTexts = [...sent.slice(before).map(c => String(c.text || '')),
      ...relayed.slice(relayBefore).map(r => JSON.stringify(r.message))];
    assert(orderTexts.some(t => t.includes('Bypass File')), 'order card-e item nai');

    // Owner self-chat tap (fromMe) + buyer chat-e fromMe tap na
    const selfSock = { ...sock, user: { id: '8801000000999@s.whatsapp.net' } };
    const selfTap = { key: { fromMe: true, id: 'T3', remoteJid: '8801000000999@s.whatsapp.net' },
      message: tap.message };
    assert.strictEqual(shopCmd.isCatalogBuyerMessage(selfSock, selfTap), true, 'self carousel tap atke');
    assert.strictEqual(await shopCmd.shopAutoHandle(selfSock, '8801000000999@s.whatsapp.net', selfTap,
      '8801000000999@s.whatsapp.net', 'catalog select 1', ['8801000000999@s.whatsapp.net']), true, 'self tap order hoy nai');
    const ordersBefore = shop.listOrders().length;
    assert.strictEqual(await shopCmd.shopAutoHandle(selfSock, '111@s.whatsapp.net',
      { key: { fromMe: true, id: 'T4', remoteJid: '111@s.whatsapp.net' }, message: tap.message },
      '111@s.whatsapp.net', 'catalog select 1', ['111@s.whatsapp.net']), false, 'fromMe buyer chat-e order cholche');
    assert.strictEqual(shop.listOrders().length, ordersBefore, 'fromMe buyer order toiri hoyeche');

    // Many items: chunk max 10, shesh chunk-e 1 card na
    for (let i = 3; i <= 13; i++) { shop.addItem('Item ' + i + ' | ' + (i * 10));
      shop.setItemBizImage(i - 1, shop.saveBizImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, i]), 'i' + i + '.jpg', 'image/jpeg')); }
    const chunks = shopCmd.catalogChunks(shop.listItems(true));
    assert(chunks.every(c => c.length <= 10 && c.length !== 1), 'chunk limit bhul: ' + chunks.map(c => c.length));
    assert.strictEqual(chunks.flat().length, 13, 'chunk-e item hariyeche');

    // Relay fail -> ager catalog list/plain, catalog bhangbe na
    const failSock = { ...sock, relayMessage: async () => { throw new Error('relay down'); } };
    const sentBefore = sent.length;
    await shopCmd.sendCatalog(failSock, '111@s.whatsapp.net', buyerMsg, '222@lid', ['222@lid']);
    assert(sent.length > sentBefore, 'fallback catalog jay nai');
  });

  // Single item: carousel na (min 2), list catalog
  await botScope.runWithScope('sub:96', async () => {
    shop.addItem('Ekta | 50');
    shop.setItemBizImage(0, shop.saveBizImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9]), 'ekta.jpg', 'image/jpeg'));
    assert.strictEqual(shopCmd.catalogCarouselEligible(shop.listItems(true)), false, 'single item carousel eligible');
    const r0 = relayed.length;
    await shopCmd.sendCatalog(sock, '111@s.whatsapp.net', buyerMsg, '222@lid', ['222@lid']);
    assert(!relayed.slice(r0).some(r => r.message?.interactiveMessage?.carouselMessage), 'single item carousel relay hoyeche');
  });
  try { fs.rmSync(path.join(root, 'data', 'sub-96'), { recursive: true, force: true }); } catch {}
  // Telegram control item image option (photo + URL + remove, scoped bizImage)
  const tg = fs.readFileSync(path.join(root, 'lib/telegramControl.js'), 'utf8');
  for (const needle of ["shop:item:image:", "shop:item:imagephoto:", "shop:item:imageurl:", "shop:item:imagedel:",
      "'shop-item-image'", "'shop-item-image-url'", 'setItemBizImage(pend.shopIndex', 'setItemBizImage(pendingAll.shopIndex'])
    assert(tg.includes(needle), 'telegram item image path nai: ' + needle);
  // Main scope-e sub-er item nai (data alada)
  await botScope.runWithScope('main', async () => {
    assert(!shop.listItems(true).some(i => i.name === 'Item 13'), 'sub item main-e geche');
  });
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  assert(main.includes('isCatalogSelectTap(rawText)'), 'main carousel tap route nai');
  try { fs.rmSync(path.join(root, 'data', 'sub-95'), { recursive: true, force: true }); } catch {}
  console.log('check-catalog-carousel PASS');
})().catch(e => { console.error(e); process.exit(1); });
