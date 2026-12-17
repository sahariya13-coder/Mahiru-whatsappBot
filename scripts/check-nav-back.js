'use strict';
// Regression (Msk 2026-12-13 08:06): toggle OFF -> Back showed ON again,
// 2-3 Back clicks to return. Same-screen refresh must not push history;
// one Back = previous DISTINCT screen with current real state.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const tc = require('../lib/telegramControl');

const file = path.join(__dirname, '..', 'data', 'anticall.json');
const had = fs.existsSync(file);
const old = had ? fs.readFileSync(file, 'utf8') : null;

const sent = [];
const fetchImpl = async (url, opts) => {
    const body = JSON.parse(opts.body || '{}');
    sent.push({ method: String(url).split('/').pop(), body });
    return { ok: true, json: async () => ({ ok: true, result: { message_id: 99, entities: [{ type: 'custom_emoji' }] } }) };
};
const sock = { user: { id: '111@s.whatsapp.net', name: 'Mahiru Shiina' }, authState: { creds: { registered: true } }, __mahiruConnectionState: 'open', ws: { readyState: 1 },  groupFetchAllParticipating: async () => ({}),
    sendMessage: async () => ({ key: { id: 'out1' } }) };
const deps = { config: { token: 'test-token', chatId: '111', adminIds: ['111'] }, fetchImpl, getSock: () => sock };
const cb = (data) => ({ callback_query: { id: 'cb1', from: { id: 111 }, data, message: { message_id: 5, chat: { id: 111, type: 'private' } } } });
const msg = (text) => ({ message: { message_id: 6, from: { id: 111 }, chat: { id: 111, type: 'private' }, text } });
const shopFile = path.join(__dirname, '..', 'data', 'shop.json');
const hadShop = fs.existsSync(shopFile);
const oldShop = hadShop ? fs.readFileSync(shopFile, 'utf8') : null;
const lastText = () => String(sent[sent.length - 1]?.body?.text || sent[sent.length - 1]?.body?.rich_message?.html || '').replace(/&amp;/g, '&');

(async () => {
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify({ enabled: true }));
        // Cold start / old message theke soja list screen (Msk
        // 2026-12-17 live: Shadow Admin, Payment Verify Back soja
        // main menu): history nai tobu Back category list-e jabe.
        let r = await tc.handleTelegramUpdate(cb('shadowadmin'), deps);
        assert.strictEqual(r.action, 'shadowadmin-list');
        r = await tc.handleTelegramUpdate(cb('nav:back'), deps);
        assert.strictEqual(r.action, 'mcat-whatsapp', 'shadow Back = WhatsApp list, main na: ' + lastText());
        r = await tc.handleTelegramUpdate(cb('payments'), deps);
        assert.strictEqual(r.action, 'payments-list');
        r = await tc.handleTelegramUpdate(cb('nav:back'), deps);
        assert.ok(lastText().includes('WhatsApp') && !lastText().includes('Payment Screenshot'),
            'payment Back = WhatsApp list, main na: ' + lastText());
        // Deep navigation: Main -> Control -> All Toggles -> Call & PM
        r = await tc.handleTelegramUpdate(cb('menu'), deps);
        r = await tc.handleTelegramUpdate(cb('mcat:control'), deps);
        assert.ok(lastText().includes('Control'), 'control category: ' + lastText());
        r = await tc.handleTelegramUpdate(cb('toggles'), deps);
        assert.strictEqual(r.action, 'toggles');
        r = await tc.handleTelegramUpdate(cb('togcat:call'), deps);
        assert.strictEqual(r.action, 'toggle-cat');
        assert.ok(lastText().includes('Call & PM'), 'toggle cat screen');
        // Toggle several times (same screen refresh each time).
        for (let i = 0; i < 4; i++) {
            r = await tc.handleTelegramUpdate(cb('tg:anticall:call'), deps);
            assert.strictEqual(r.action, 'toggle-ok');
        }
        // ONE Back -> All Toggles list (not old ON/OFF state of same screen).
        r = await tc.handleTelegramUpdate(cb('nav:back'), deps);
        assert.strictEqual(r.action, 'nav-back');
        assert.ok(lastText().includes('All On/Off Toggles'), 'one Back = previous screen, got: ' + lastText());
        // Back chain stays correct: Control, then Main Menu.
        r = await tc.handleTelegramUpdate(cb('nav:back'), deps);
        assert.ok(lastText().includes('Control') && !lastText().includes('All On/Off'), 'back to Control: ' + lastText());
        r = await tc.handleTelegramUpdate(cb('nav:back'), deps);
        assert.ok(JSON.stringify(sent[sent.length - 1].body.reply_markup).includes('mcat:'), 'back to Main Menu');
        // Add flow complete -> ONE Back = item list, prompt na,
        // main list-eo na (Msk 2026-12-17 back audit).
        r = await tc.handleTelegramUpdate(cb('shop'), deps);
        r = await tc.handleTelegramUpdate(cb('shop:items'), deps);
        assert.ok(lastText().includes('Catalog Item'), 'items list: ' + lastText());
        r = await tc.handleTelegramUpdate(cb('shop:item:add'), deps);
        r = await tc.handleTelegramUpdate(msg('Back Test Item'), deps);
        r = await tc.handleTelegramUpdate(msg('50'), deps);
        r = await tc.handleTelegramUpdate(cb('shop:item:skiptime'), deps);
        r = await tc.handleTelegramUpdate(cb('shop:item:skipdesc'), deps);
        assert.ok(lastText().includes('add হইছে'), 'add complete: ' + lastText());
        r = await tc.handleTelegramUpdate(cb('nav:back'), deps);
        assert.strictEqual(r.action, 'shop-items');
        assert.ok(lastText().includes('Catalog Item') && lastText().includes('Back Test Item')
            && !lastText().includes('ধাপ'), 'one Back = item list, got: ' + lastText());
        console.log('check-nav-back: OK');
    } finally {
        if (had) fs.writeFileSync(file, old); else { try { fs.unlinkSync(file); } catch {} }
        if (hadShop) fs.writeFileSync(shopFile, oldShop); else { try { fs.unlinkSync(shopFile); } catch {} }
    }
})().catch((e) => { console.error(e); process.exit(1); });
