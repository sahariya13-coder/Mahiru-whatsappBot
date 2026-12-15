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
    const it = shop.addItem('Paid File 1 মাস | 100 | Bypass সহ');
    assert(it && it.price === 100 && it.name.includes('Paid File'));
    shop.addItem('Bypass File | 50');
    assert(shop.catalogText().includes('1. *Paid File') && shop.catalogText().includes('100 টাকা'));
    const edited = shop.editItem(0, 'Paid File 1 মাস | 120 | Bypass সহ');
    assert.strictEqual(edited.price, 120, 'dam edit nai');
    // buyer number pick -> order pending
    shop.setPendingSel('111@s.whatsapp.net', '111@s.whatsapp.net');
    assert(shop.getPendingSel('111@s.whatsapp.net', '111@s.whatsapp.net'));
    const picked = shop.pickItem('1');
    assert(picked && picked.price === 120);
    const order = shop.createOrder({ item: picked, buyerJid: '111@s.whatsapp.net', buyerLabel: '@Rahim', chatId: '111@s.whatsapp.net', slot: 97 });
    assert(/^MSK-\d+$/.test(order.id) && order.status === 'pending');
    assert(shop.orderCardText(order).includes('Pending'));
    assert(JSON.stringify(shop.orderKeyboard(order)).includes('shop:paid:' + order.id));
    // paid -> invoice, delivered
    const paid = shop.setOrderStatus(order.id, 'paid', 'bKash');
    assert(paid.paidAt && shop.invoiceText(paid).includes('Invoice — ' + order.id) && shop.invoiceText(paid).includes('120 টাকা') && shop.invoiceText(paid).includes('bKash'));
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
  assert(tg.includes('ধাপ 1/3') && tg.includes('ধাপ 2/3') && tg.includes('ধাপ 3/3'), 'telegram catalog step nai');
  assert(/catalog/.test(read('commands/help.js')) && /invoice/.test(read('commands/help.js')), 'WA Help nai');
  assert(/shop:/.test(read('lib/telegramHelp.js')) && /27\. 🛒/.test(read('lib/telegramHelp.js')), 'TG Help nai');
  try { fs.rmSync(path.join(root, 'data', 'sub-97'), { recursive: true, force: true }); } catch {}
  console.log('check-shop: PASS');
})().catch(e => { console.error(e); process.exit(1); });
