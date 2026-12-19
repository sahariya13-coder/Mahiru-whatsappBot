'use strict';
// 🌹 Shayari: default Bangla script, hindi in Bangla script, hindi-script Devanagari.
// No Devanagari (U+0900–U+097F) in bangla/hindi outputs. Telegram language buttons.
const assert = require('assert');
const sh = require('../commands/shayari');
const DEVANAGARI = /[\u0900-\u0963\u0965-\u097F]/;
const BANGLA = /[\u0980-\u09FF]/;

(async () => {
    // Every entry in collection respects script rule.
    for (const t of sh.BANGLA) { assert.ok(BANGLA.test(t) && !DEVANAGARI.test(t), 'bangla entry script'); }
    for (const t of sh.HINDI) {
        assert.ok(!DEVANAGARI.test(t), 'hinglish zero Devanagari');
        assert.ok(/^[\x00-\x7F\n]+$/.test(t), 'hinglish Roman/ASCII only: ' + t);
    }
    assert.strictEqual(sh.normalizeMode(''), 'bangla');
    assert.strictEqual(sh.normalizeMode('bangla'), 'bangla');
    assert.strictEqual(sh.normalizeMode('hindi'), 'hinglish');
    assert.strictEqual(sh.normalizeMode('hinglish'), 'hinglish');
    assert.strictEqual(sh.normalizeMode('hindi-script'), null, 'no Devanagari mode');
    assert.strictEqual(sh.normalizeMode('banglish'), 'banglish');
    assert.strictEqual(sh.normalizeMode('english'), null, 'no English mode');
    for (const t of sh.BANGLISH) assert.ok(!DEVANAGARI.test(t) && /^[\x00-\x7F\n]+$/.test(t), 'banglish Roman, zero Devanagari');
    assert.strictEqual(sh.normalizeMode('xyz'), null);

    const sent = [];
    const sock = { sendMessage: async (chatId, payload) => { sent.push(payload); return { key: { id: 'wa' } }; } };
    for (const args of [[], ['bangla'], ['hindi'], ['hinglish'], ['banglish']]) {
        sent.length = 0;
        assert.strictEqual(await sh.shayariCommand(sock, 'g@g.us', null, args), true);
        if (!['hindi','hinglish','banglish'].includes(args[0])) assert.ok(BANGLA.test(sent[0].text), 'Bangla script for ' + args);
        assert.ok(!DEVANAGARI.test(sent[0].text), 'NO Devanagari for ' + (args[0] || 'default') + ': ' + sent[0].text);
    }
    sent.length = 0;
    await sh.shayariCommand(sock, 'g@g.us', null, ['hindi-script']);
    assert.ok(!DEVANAGARI.test(sent[0].text), 'hindi-script rejected, usage, zero Devanagari');
    sent.length = 0;
    await sh.shayariCommand(sock, 'g@g.us', null, ['xyz']);
    assert.ok(sent[0].text.includes('.shayari hindi'), 'usage on bad mode');
    console.log('check-shayari: OK (bangla default, hinglish Roman, zero Devanagari)');

    // Telegram buttons.
    const tc = require('../lib/telegramControl');
    const tgSent = []; const waSent = [];
    const fetchImpl = async (url, opts) => {
        tgSent.push({ body: JSON.parse(opts.body || '{}') });
        return { ok: true, json: async () => ({ ok: true, result: { message_id: 99, entities: [{ type: 'custom_emoji' }] } }) };
    };
    const waSock = { user: { id: '999@s.whatsapp.net', name: 'Mahiru Shiina' }, authState: { creds: { registered: true } }, __mahiruConnectionState: 'open', ws: { readyState: 1 }, 
        groupFetchAllParticipating: async () => ({}), groupMetadata: async () => ({ participants: [] }),
        sendMessage: async (chatId, payload) => { waSent.push({ chatId, payload }); return { key: { id: 'wa1' } }; } };
    const chat = { chatId: '120363@g.us', isGroup: true, groupName: 'Bot test', name: '', phone: '', lid: '', lastTime: 1, messages: [] };
    const deps = { config: { token: 'test-token', chatId: '111', adminIds: ['111'] }, fetchImpl,
        getSock: () => waSock, telegramInbox: { listChats: () => [chat], getChat: () => chat } };
    const cb = (data) => ({ callback_query: { id: 'cb1', from: { id: 111 }, data, message: { message_id: 5, chat: { id: 111, type: 'private' } } } });
    const lastKb = () => { const b = tgSent[tgSent.length - 1].body; if (b.reply_markup?.inline_keyboard) return b.reply_markup.inline_keyboard; const html = String(b.rich_message?.html || ''); const btns = [...html.matchAll(/<tg-button[^>]*?(?:data|callback_data)="([^"]*)"[^>]*>([^<]*)<\/tg-button>/g)].map(m => ({ callback_data: m[1], text: m[2], style: (m[0].match(/style="([^"]*)"/) || [])[1] })); return [btns]; };
    const lastText = () => String(tgSent[tgSent.length - 1].body.text || tgSent[tgSent.length - 1].body.rich_message?.html || '');

    // Fun menu Shayari is index 13.
    let r = await tc.handleTelegramUpdate(cb('x:funpick:13'), deps);
    assert.strictEqual(r.action, 'x-shayari-menu');
    const flat = lastKb().flat();
    assert.ok(flat.some(b => b.callback_data === 'x:shayari:bangla' && b.text.includes('বাংলা')), 'bangla button');
    assert.ok(flat.some(b => b.callback_data === 'x:shayari:hinglish' && b.text.includes('Hinglish')), 'hinglish button');
    assert.ok(!flat.some(b => String(b.callback_data).includes('hindi-script')), 'no hindi-script button');
    assert.ok(flat.some(b => b.callback_data === 'x:shayari:banglish' && b.text.includes('Banglish')), 'banglish button');
    assert.ok(!flat.some(b => String(b.callback_data).includes('english')), 'no english button');
    assert.ok(new Set(flat.map(b => b.style).filter(Boolean)).size >= 2, 'varied colors');
    // Hindi (Bangla script): picker -> send, no Devanagari, ack confirm.
    r = await tc.handleTelegramUpdate(cb('x:shayari:hinglish'), deps);
    assert.strictEqual(r.action, 'x-chat-picker');
    r = await tc.handleTelegramUpdate(cb('x:chat:shayarirun:0'), deps);
    assert.strictEqual(r.action, 'x-shayari-menu');
    assert.strictEqual(waSent.length, 1);
    assert.ok(!DEVANAGARI.test(waSent[0].payload.text), 'WA hinglish zero Devanagari');
    assert.ok(tgSent.some(m => String(m.body.text || m.body.rich_message?.html || '').includes('পাঠানো হচ্ছে')), 'pending before confirm');
    assert.ok(lastText().includes('✅') && lastText().includes('WhatsApp confirm'), 'confirm after ack');
    // Context retained: bangla sends directly.
    r = await tc.handleTelegramUpdate(cb('x:shayari:bangla'), deps);
    assert.strictEqual(waSent.length, 2, 'direct send with context');
    assert.ok(!DEVANAGARI.test(waSent[1].payload.text), 'bangla no Devanagari');
    console.log('check-shayari telegram: OK (3 language buttons + picker + ack)');
})().catch((e) => { console.error(e); process.exit(1); });
