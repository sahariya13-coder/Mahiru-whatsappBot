'use strict';
// Customize Button (Msk 2026-12-17 raat): Telegram theke WhatsApp
// group/inbox/broadcast-e pathanor age link + copy button jog, proti
// bar notun, chaile set save. Save data main/sub alada file-e.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
// CI/local-e baileys install nai — button card shape check-er jonno
// proto/generate stub (check-copy-button pattern).
{
    const Module = require('module');
    const origLoad = Module._load;
    const create = (o) => o;
    const baileysStub = {
        proto: { Message: { InteractiveMessage: {
            create, Header: { create }, Body: { create },
            NativeFlowMessage: { create } } } },
        generateWAMessageFromContent: (target, content) =>
            ({ key: { id: 'TESTKEY', remoteJid: target }, message: content })
    };
    Module._load = function (request, ...args) {
        if (request === '@whiskeysockets/baileys') return baileysStub;
        return origLoad.call(this, request, ...args);
    };
}
const cb = require('../lib/customButtons');

// Unit: normalize + per-bot alada file
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'custbtn-'));
assert.strictEqual(cb.normalizeButton({ text: 'Site', url: 'https://example.com' }).url, 'https://example.com');
assert.strictEqual(cb.normalizeButton({ text: 'Site', url: 'example.com' }), null, 'https chara link na');
assert.strictEqual(cb.normalizeButton({ text: 'Copy', copyCode: '123' }).copyCode, '123');
assert.strictEqual(cb.normalizeButtons(Array(9).fill({ text: 'x', copyCode: 'y' })).length, 6, 'max 6');
assert(cb.saveSet(null, 'Main Set', [{ text: 'A', url: 'https://a.com' }], tmp).ok);
assert(cb.saveSet(7, 'Sub Set', [{ text: 'B', copyCode: '999' }], tmp).ok);
assert.strictEqual(cb.loadSets(null, tmp)[0].name, 'Main Set');
assert.strictEqual(cb.loadSets(7, tmp)[0].name, 'Sub Set', 'sub set alada file-e');
assert(fs.existsSync(path.join(tmp, 'data', 'sub-7', 'customButtons.json')));
assert(!cb.saveSet(null, '', [{ text: 'A', copyCode: '1' }], tmp).ok);

// Flow: broadcast preview -> button jog (link+copy) -> save -> send
const tc = require('../lib/telegramControl');
const dataFile = path.join(__dirname, '..', 'data', 'customButtons.json');
const had = fs.existsSync(dataFile);
const old = had ? fs.readFileSync(dataFile, 'utf8') : null;
const sent = [], waSent = [], relayed = [];
const fetchImpl = async (url, opts) => {
    sent.push({ method: String(url).split('/').pop(), body: JSON.parse(opts.body || '{}') });
    return { ok: true, json: async () => ({ ok: true, result: { message_id: 99, entities: [{ type: 'custom_emoji' }] } }) };
};
const sock = {
    user: { id: '111@s.whatsapp.net', name: 'Mahiru Shiina' },
    authState: { creds: { registered: true } }, __mahiruConnectionState: 'open', ws: { readyState: 1 },
    groupFetchAllParticipating: async () => ({ '123@g.us': { subject: 'Test Group' } }),
    sendMessage: async (jid, content) => { waSent.push({ jid, content }); return { key: { id: 'out' + waSent.length } }; },
    relayMessage: async (jid, message, opts) => { relayed.push({ jid, message, opts }); }
};
const deps = { config: { token: 'test-token', chatId: '111', adminIds: ['111'] }, fetchImpl, getSock: () => sock, broadcastDelayMs: 0 };
const tap = (data) => ({ callback_query: { id: 'cb1', from: { id: 111 }, data, message: { message_id: 5, chat: { id: 111, type: 'private' } } } });
const msg = (text) => ({ message: { message_id: 6, from: { id: 111 }, chat: { id: 111, type: 'private' }, text } });
const lastKb = () => JSON.stringify(sent[sent.length - 1]?.body?.reply_markup || {}) + String(sent[sent.length - 1]?.body?.rich_message?.html || ''); // in-card tg-button-o button-i

(async () => {
    try {
        if (had) fs.unlinkSync(dataFile);
        let r = await tc.handleTelegramUpdate(tap('bccustom'), deps);
        r = await tc.handleTelegramUpdate(msg('Hello group'), deps);
        assert.strictEqual(r.action, 'broadcast-confirm');
        assert(lastKb().includes('custbtn:open'), 'preview-te Button jog option: ' + lastKb());
        r = await tc.handleTelegramUpdate(tap('custbtn:open'), deps);
        assert.strictEqual(r.action, 'custbtn-screen');
        r = await tc.handleTelegramUpdate(tap('custbtn:addlink'), deps);
        r = await tc.handleTelegramUpdate(msg('🌐 Website'), deps);
        r = await tc.handleTelegramUpdate(msg('https://example.com'), deps);
        assert.strictEqual(r.action, 'custbtn-screen');
        r = await tc.handleTelegramUpdate(tap('custbtn:addcopy'), deps);
        r = await tc.handleTelegramUpdate(msg('📋 Code Copy'), deps);
        r = await tc.handleTelegramUpdate(msg('MAHIRU-123'), deps);
        assert.strictEqual(r.action, 'custbtn-screen');
        // Save set, tarpor send
        r = await tc.handleTelegramUpdate(tap('custbtn:save'), deps);
        r = await tc.handleTelegramUpdate(msg('Test Set'), deps);
        assert.strictEqual(cb.loadSets(null)[0].name, 'Test Set', 'set save hoise');
        assert.strictEqual(cb.loadSets(null)[0].buttons.length, 2);
        r = await tc.handleTelegramUpdate(tap('custbtn:send'), deps);
        assert.strictEqual(r.action, 'broadcast-ok', 'broadcast button shoho: ' + r.action);
        assert.strictEqual(relayed.length, 1, 'button card relay hoise');
        const flow = JSON.stringify(relayed[0].message);
        assert(flow.includes('cta_url') && flow.includes('cta_copy'), 'link+copy button card-e: ' + flow.slice(0, 300));
        // Button chara pathano ager motoi (skip)
        relayed.length = 0; waSent.length = 0;
        r = await tc.handleTelegramUpdate(tap('bccustom'), deps);
        r = await tc.handleTelegramUpdate(msg('Plain hello'), deps);
        r = await tc.handleTelegramUpdate(tap('broadcast_yes'), deps);
        assert.strictEqual(r.action, 'broadcast-ok');
        assert.strictEqual(relayed.length, 0, 'button chara relay nai');
        assert.strictEqual(waSent[0].content.text, 'Plain hello');
        // Save kora set beche neya
        r = await tc.handleTelegramUpdate(tap('bccustom'), deps);
        r = await tc.handleTelegramUpdate(msg('Again'), deps);
        r = await tc.handleTelegramUpdate(tap('custbtn:open'), deps);
        r = await tc.handleTelegramUpdate(tap('custbtn:saved'), deps);
        assert.strictEqual(r.action, 'custbtn-saved-list');
        r = await tc.handleTelegramUpdate(tap('custbtn:use:0'), deps);
        assert.strictEqual(r.action, 'custbtn-screen');
        r = await tc.handleTelegramUpdate(tap('custbtn:send'), deps);
        assert.strictEqual(r.action, 'broadcast-ok');
        assert.strictEqual(relayed.length, 1, 'save set diye button card geche');
        console.log('check-custom-buttons PASS');
    } finally {
        if (had) fs.writeFileSync(dataFile, old); else try { fs.unlinkSync(dataFile); } catch {}
        fs.rmSync(tmp, { recursive: true, force: true });
    }
})().catch(e => { console.error(e); process.exit(1); });
