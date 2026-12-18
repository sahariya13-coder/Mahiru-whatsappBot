'use strict';
// Pairing connect -> home (Msk 2026-12-14 19:14): connect hole pairing
// message-tai edit hoye home inline screen-e chole jabe — main Main
// Menu home, sub-bot tar home, normal user nijer Bot home. Fail hole
// error + Resend oi message-ei thakbe. Fake number/code only.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
process.env.BACKUP_TG_BOT_TOKEN = 'fake-token';
process.env.BACKUP_TG_CHAT_ID = '111';
delete process.env.BACKUP_TG_ADMIN_ID;
delete process.env.TELEGRAM_ADMIN_ID;

const stateFile = path.join(__dirname, '..', '.mahiru-backup', 'telegram-state.json');
const stateBackup = fs.existsSync(stateFile) ? fs.readFileSync(stateFile) : null;
const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
    sent.push({ method: String(url).split('/').pop(), body: JSON.parse(opts.body || '{}') });
    return { ok: true, json: async () => ({ ok: true, result: { message_id: 999 } }) };
};
const callbacks = (call) => JSON.stringify(call.body.reply_markup || {}) + String(call.body.rich_message?.html || '');
const bodyText = (call) => JSON.stringify(call.body);
const editFor = (chatId, messageId) => sent.find(c =>
    c.method === 'editMessageText' && String(c.body.chat_id) === String(chatId) && c.body.message_id === messageId);

(async () => {
    try {
        const tc = require('../lib/telegramControl');
        // Home keyboards: subctx menu + pairing-connect ek helper-i.
        // Sub home main-er moto category (Msk 2026-12-17): home-e
        // category row, feature category-r bhitore.
        assert.ok(callbacks({ body: { reply_markup: tc.subHomeKeyboard(7, true) } }).includes('subctx:7:cat-bots'), 'own Bot home category');
        assert.ok(callbacks({ body: { reply_markup: tc.subCatKeyboard(7, true, 'bots').keyboard } }).includes('mybackup:7'), 'own backup category-te');
        assert.ok(callbacks({ body: { reply_markup: tc.subCatKeyboard(7, false, 'whatsapp').keyboard } }).includes('subctx:7:inbox'), 'sub whatsapp category');
        assert.ok(callbacks({ body: { reply_markup: tc.mainHomeKeyboard() } }).includes('mcat:'), 'main home categories');

        // 1. Main pairing connect: pairing message edit -> Main Menu home, alada card na.
        tc.setPairingInfo({ code: 'FAKECODE', requesting: true, codeMessageId: 42, number: '8801700000000' });
        await tc.notifyConnectionEvent({ type: 'open', number: '8801700000000' });
        const mainEdit = editFor('111', 42);
        assert.ok(mainEdit, 'main pairing message edit hoise');
        assert.ok(callbacks(mainEdit).includes('mcat:') && callbacks(mainEdit).includes('"help"'), 'main home inline button');
        assert.ok(!sent.some(c => c.method === 'sendMessage' || c.method === 'sendRichMessage'), 'main alada Connected card na');

        // 2. Sub-bot (main chat) pairing connect: oi message edit -> sub home.
        fs.mkdirSync(path.dirname(stateFile), { recursive: true });
        fs.writeFileSync(stateFile, JSON.stringify({
            subPairMessages: {
                7: { messageId: 43, number: '8801700000001', name: 'Fake', chatId: '111', pairing: true },
                8: { messageId: 44, number: '8801700000002', name: 'Fake', chatId: '222', pairing: true },
                9: { messageId: 45, number: '8801700000003', name: 'Fake', chatId: '222', pairing: true },
                10: { messageId: 46, number: '8801700000004', name: 'Fake', chatId: '111', pairing: true }
            },
            subAdmins: { 7: '111', 8: '222', 9: '222' }
        }));
        sent.length = 0;
        await tc.notifySubBotEvent({ type: 'connected', slot: 7, number: '8801700000001', name: 'Fake' });
        const subEdit = editFor('111', 43);
        assert.ok(subEdit, 'sub pairing message edit hoise');
        assert.ok(callbacks(subEdit).includes('subctx:7:cat-whatsapp') && callbacks(subEdit).includes('"menu"'), 'sub home inline button');
        assert.ok(!callbacks(subEdit).includes('subresend'), 'home-e Resend na');

        // 3. Normal user nijer Bot connect: oi message edit -> nijer Bot home, slot label na.
        sent.length = 0;
        await tc.notifySubBotEvent({ type: 'connected', slot: 8, number: '8801700000002', name: 'Fake' });
        const ownEdit = editFor('222', 44);
        assert.ok(ownEdit, 'normal user pairing message edit hoise');
        assert.ok(callbacks(ownEdit).includes('subctx:8:cat-bots') && callbacks(ownEdit).includes('subctx:8:cat-whatsapp'), 'nijer Bot home inline button');
        assert.ok(!bodyText(ownEdit).includes('Sub-Bot 8'), 'normal user slot label na');

        // 4. Pairing fail: error + Resend oi message-ei.
        sent.length = 0;
        await tc.notifySubBotEvent({ type: 'pairing-failed', slot: 9 });
        const failEdit = editFor('222', 45);
        assert.ok(failEdit, 'fail pairing message-ei edit');
        assert.ok(callbacks(failEdit).includes('subresend:9') && callbacks(failEdit).includes('subedit:9'), 'fail-e Resend + Edit Number');
        assert.ok(bodyText(failEdit).includes('pairing'), 'fail error text ache');

        // 5. Bot Owner nije subbot pair (subAdmin entry nai): pairing
        // message edit hoye Connected lekha asbe (Msk 2026-12-17).
        sent.length = 0;
        await tc.notifySubBotEvent({ type: 'connected', slot: 10, number: '8801700000004', name: 'Fake' });
        const ownerEdit = editFor('111', 46);
        assert.ok(ownerEdit, 'owner subbot pairing message edit hoise');
        assert.ok(bodyText(ownerEdit).includes('Connected'), 'Connected lekha ache');

        console.log('check-pairing-home-edit OK');
    } finally {
        globalThis.fetch = realFetch;
        if (stateBackup) fs.writeFileSync(stateFile, stateBackup);
        else fs.rmSync(stateFile, { force: true });
    }
})().catch((e) => { console.error(e); process.exit(1); });
