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
  try { fs.rmSync(path.join(root, 'data', 'sub-96'), { recursive: true, force: true }); } catch {}
  console.log('check-catalog-sub-button PASS');
})().catch(e => { console.error(e); process.exit(1); });
