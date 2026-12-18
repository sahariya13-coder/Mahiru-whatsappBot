'use strict';
// Regression (Msk 2026-12-17 live screenshot): sub bot manage
// screen theke Status button chaple ek-i chhoto Connected screen
// abar asto — kichhui ashe na mone hoto. Status ekhon main
// Status-er moto bistarito card (Connection/Mode/Bot Info)
// dekhabe, sub-owner system/number pabe na.
const assert = require('assert');
const tc = require('../lib/telegramControl');
const sent = [];
const fetchImpl = async (url, opts) => {
    const body = JSON.parse(opts.body || '{}');
    sent.push({ method: String(url).split('/').pop(), body });
    return { ok: true, json: async () => ({ ok: true, result: { message_id: 99 } }) };
};
const bot = { slot: 3, status: 'connected', connected: true, number: '8801700000003', name: 'FakeSub' };
const subBots = { listSubBots: () => [bot], ramInfo: () => ({ current: 1, maxSubBots: 26, freeSlots: 25, canAdd: 25 }) };
const sock = { user: { id: '111@s.whatsapp.net', name: 'Mahiru Shiina' }, authState: { creds: { registered: true } }, __mahiruConnectionState: 'open', ws: { readyState: 1 }, groupFetchAllParticipating: async () => ({}) };
const deps = { config: { token: 'test-token', chatId: '111', adminIds: ['111'] }, fetchImpl, getSock: () => sock, subBots, subAdmins: { 3: '222' } };
const cb = (id, data) => ({ callback_query: { id: 'c1', from: { id }, data, message: { message_id: 5, chat: { id, type: 'private' } } } });
const lastHtml = () => String(sent[sent.length - 1]?.body?.rich_message?.html || sent[sent.length - 1]?.body?.text || '');

(async () => {
    // Sub-owner nijer Status: bistarito card, system/number na.
    sent.length = 0;
    let r = await tc.handleTelegramUpdate(cb(222, 'substatus:3'), deps);
    assert.strictEqual(r.action, 'subbot-status', 'sub-owner status action');
    let html = lastHtml();
    for (const t of ['Connection', 'Group Mode', 'Inbox Mode', 'Bot Info', 'Version'])
        assert.ok(html.includes(t), 'sub status-e ' + t + ': ' + html);
    assert.ok(!html.includes('System'), 'sub-owner system data na');
    assert.ok(!html.includes('8801700000003'), 'sub-owner raw number na');
    assert.ok((JSON.stringify(sent[sent.length - 1].body.reply_markup || {}) + String(sent[sent.length - 1].body.rich_message?.html || '')).includes('subrestart:3'),
        'manage button thakbe');

    // Main owner sub Status: bistarito card + Sub-Bot Owner line.
    sent.length = 0;
    r = await tc.handleTelegramUpdate(cb(111, 'substatus:3'), deps);
    assert.strictEqual(r.action, 'subbot-status', 'main owner sub status action');
    html = lastHtml();
    for (const t of ['Connection', 'Group Mode', 'Bot Info', 'Sub-Bot Owner'])
        assert.ok(html.includes(t), 'main-er sub status-e ' + t + ': ' + html);

    // Main bot Status-o bistarito (main/sub dui-i).
    sent.length = 0;
    r = await tc.handleTelegramUpdate(cb(111, 'status'), deps);
    assert.strictEqual(r.action, 'status', 'main status action');
    html = lastHtml();
    for (const t of ['Connection', 'Group Mode', 'Bot Info'])
        assert.ok(html.includes(t), 'main status-e ' + t + ': ' + html);

    console.log('check-sub-status-button OK');
})().catch((e) => { console.error(e); process.exit(1); });
