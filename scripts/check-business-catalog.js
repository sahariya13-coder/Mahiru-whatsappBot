'use strict';
/** Official WhatsApp Business Catalog sync assert (Msk 2026-12-16).
 * Al-Jin reference getCatalog (price x1000); add/update Baileys
 * 7.2.1 productCreate/productUpdate, duplicate na. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
(async () => {
  const biz = require('../lib/businessCatalog');
  const item = { id: 'iabc1234', name: 'Robi Bypass File', price: 60, duration: '1 মাস', desc: 'Paid file', on: true };
  const payload = biz.productPayload(item, Buffer.from('jpg'));
  assert.strictEqual(payload.price, 60000, 'official price x1000 na');
  assert.strictEqual(payload.currency, 'BDT', 'currency BDT na');
  assert.strictEqual(payload.originCountryCode, 'BD', 'origin BD na');
  assert.strictEqual(payload.retailerId, 'mahiru-iabc1234', 'retailerId nai');
  assert(payload.description.includes('1 মাস'), 'duration description-e nai');
  assert.strictEqual(payload.images.length, 1, 'image payload-e nai');
  assert.strictEqual(biz.priceFromOfficial(60000), 60, 'official price ferot na');
  assert(biz.defaultImageBuffer()?.length > 1000, 'default catalog chhobi nai');
  assert(biz.friendlyError(new Error('403 not-authorized')).includes('Business account'), 'business error clear na');

  // Create, tarpor eki item abar sync = update, duplicate na.
  const calls = [];
  const sock = {
    getCatalog: async () => ({ products: calls.created ? [{
      id: 'P1', name: item.name, retailerId: 'mahiru-iabc1234', price: 60000, currency: 'BDT' }] : [] }),
    productCreate: async (p) => { calls.push(['create', p]); calls.created = true;
      return { id: 'P1', name: p.name, price: p.price, currency: p.currency, reviewStatus: { whatsapp: 'approved' } }; },
    productUpdate: async (id, p) => { calls.push(['update', id, p]);
      return { id, name: p.name, price: p.price, currency: p.currency, reviewStatus: { whatsapp: 'approved' } }; },
    productDelete: async (ids) => { calls.push(['delete', ids]); return { deleted: 1 }; },
  };
  const r1 = await biz.syncItem(sock, item, Buffer.from('jpg'));
  assert(r1.created && r1.product.id === 'P1', 'productCreate hoilo na');
  const r2 = await biz.syncItem(sock, { ...item, biz: { productId: 'P1' } }, Buffer.from('jpg'));
  assert(!r2.created && calls.filter(c => c[0] === 'create').length === 1, 'duplicate product banailo');
  assert(calls.some(c => c[0] === 'update' && c[1] === 'P1'), 'productUpdate hoilo na');
  await biz.deleteOfficial(sock, 'P1');
  assert(calls.some(c => c[0] === 'delete'), 'productDelete hoilo na');
  assert(biz.officialLine({ name: 'X', price: 60000, currency: 'BDT' }, 0).includes('60 BDT'), 'official list price bhul');

  // Wiring: WhatsApp command + Telegram button/screen + Help.
  const shopCmd = read('commands/shop.js');
  for (const a of ["sub === 'biz'", 'syncBusinessCatalog', 'bizResultsText', 'catalog biz sync', 'catalog biz image', 'catalog biz list', 'catalog biz del'])
    assert(shopCmd.includes(a), 'WA biz wiring nai: ' + a);
  const tg = read('lib/telegramControl.js');
  for (const a of ['shop:biz', 'shop:biz:syncall', 'shop:biz:list', 'shop:biz:image:', 'shop-biz-image', '🛍️ Business Catalog'])
    assert(tg.includes(a), 'Telegram biz wiring nai: ' + a);
  assert(read('commands/help.js').includes('catalog biz sync'), 'WA Help-e biz nai');
  assert(read('lib/telegramHelp.js').includes('Business Catalog'), 'TG Help-e biz nai');
  assert(read('lib/shop.js').includes('setItemBizProduct') && read('lib/shop.js').includes('saveBizImage'), 'shop biz state nai');
  console.log('check-business-catalog: PASS');
})().catch(e => { console.error(e); process.exit(1); });
