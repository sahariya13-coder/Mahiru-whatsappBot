'use strict';
// Sub-bot error report routing (Msk final 2026-12-14 22:02): error
// report SHUDHU Bot Owner-er Telegram-e; sub-owner/admin keu na.
// WhatsApp-e sub user-ke na.
const assert = require('assert');
const { slotFromError, errorRecipients, errorRoute } = require('../lib/errorRouting');

// Slot detection: scope na thakle log/source prefix theke
assert.strictEqual(slotFromError('[SUBBOT 2] creds save failed: x'), 2);
assert.strictEqual(slotFromError('boom', 'Sub-Bot 3 Message Handler Error'), 3);
assert.strictEqual(slotFromError('Sub-Bot pairing failed'), null);
assert.strictEqual(slotFromError('TypeError in .video'), null);

// Recipients isolation
const ownerChatIds = ['100', '101'];
const mainNoticeIds = ['100', '101', '200', '201']; // + Bot Admins
assert.deepStrictEqual(
    errorRecipients({ slot: 2, subOwnerId: '300', ownerChatIds, mainNoticeIds }),
    ['100', '101'], 'sub error: shudhu Bot Owner, sub owner na');
assert.deepStrictEqual(
    errorRecipients({ slot: 2, subOwnerId: '101', ownerChatIds, mainNoticeIds }),
    ['100', '101'], 'sub owner = Bot Owner hole duplicate na');
assert.deepStrictEqual(
    errorRecipients({ slot: 2, subOwnerId: null, ownerChatIds, mainNoticeIds }),
    ['100', '101'], 'unassigned sub: shudhu Bot Owner, admin na');
assert.deepStrictEqual(
    errorRecipients({ slot: null, ownerChatIds, mainNoticeIds }),
    ['100', '101'], 'main error-o shudhu Bot Owner');

// Telegram error Telegram-ei, WhatsApp-e na (ager rule)
assert.deepStrictEqual(errorRoute('[TG CONTROL] callback failed', 'Console'),
    { telegram: true, whatsapp: false });

// telegramControl recipient resolution (config/subAdmins inject)
const tc = require('../lib/telegramControl');
assert.strictEqual(typeof tc.sendErrorReportNotice, 'function');
const config = { chatId: '100', adminIds: ['101'] };
const subAdmins = { 2: '300', 3: '400' };
// getMainAdmins state file theke aste pare — main case-e shudhu
// owner+sub-owner isolation check kori, exact main list na.
const subRcpts = tc.errorReportChatIds(2, config, subAdmins);
assert.deepStrictEqual(subRcpts, ['100', '101']);
assert.ok(!subRcpts.includes('300'), 'sub owner error pelo');
assert.ok(!subRcpts.includes('400'), 'onno sub owner error pelo');
const mainRcpts = tc.errorReportChatIds(null, config, subAdmins);
assert.ok(mainRcpts.includes('100') && mainRcpts.includes('101'));
assert.ok(!mainRcpts.includes('300') && !mainRcpts.includes('400'),
    'main error sub owner-er kache gelo');

// ownerNotify: sub socket error report WhatsApp-e jabe na
(async () => {
    let waSent = 0;
    const sock = {
        __mahiruBotKind: 'sub', __mahiruSlot: 2,
        user: { id: '1@s.whatsapp.net' },
        sendMessage: async () => { waSent++; },
    };
    const { notifyOwner, sendToBotInboxAndOwner } = require('../lib/ownerNotify');
    // Telegram token env-e na thakle send false hobe, kintu WhatsApp
    // socket-e error report kokhonoi jabe na.
    await notifyOwner(sock, '🚨 MAHIRU ERROR REPORT Sub-Bot 2 boom');
    const r = await sendToBotInboxAndOwner(sock, { text: '🚨 MAHIRU ERROR REPORT boom' });
    assert.strictEqual(waSent, 0, 'sub error report WhatsApp-e gelo');
    assert.strictEqual(r.blocked, true);
    console.log('check-sub-error-report OK');
})().catch(e => { console.error(e); process.exit(1); });
