'use strict';
// 😂 Joke: ONLY Bangla jokes in Bangla script, no English joke output.
// Telegram Joke button: picker + ack confirm.
const assert = require('assert');
const jokeCommand = require('../commands/joke');
const BANGLA = /[\u0980-\u09FF]/g;

(async () => {
    assert.ok(jokeCommand.JOKES.length >= 20, 'joke collection size');
    for (const j of jokeCommand.JOKES) {
        const bn = (j.match(BANGLA) || []).length;
        const latin = (j.match(/[A-Za-z]/g) || []).length;
        assert.ok(bn > 20, 'Bangla joke: ' + j);
        assert.strictEqual(latin, 0, 'no English letters in joke: ' + j);
    }
    const sent = [];
    const sock = { sendMessage: async (c, p) => { sent.push(p); return { key: { id: 'wa' } }; } };
    for (let i = 0; i < 10; i++) {
        sent.length = 0;
        assert.strictEqual(await jokeCommand(sock, 'g@g.us', null), true);
        assert.ok(!sent[0].text.includes('বাংলা জোকস') && sent[0].text.length > 5, 'bangla joke content only, no label');
        assert.strictEqual((sent[0].text.match(/[A-Za-z]/g) || []).length, 0, 'no English output');
    }
    for (const j of jokeCommand.BANGLISH_JOKES) assert.ok(/^[\x00-\x7F\n]+$/.test(j), 'banglish Roman: ' + j);
    assert.strictEqual(jokeCommand.normalizeJokeMode('banglish'), 'banglish');
    assert.strictEqual(jokeCommand.normalizeJokeMode('english'), null, 'no English mode');
    sent.length = 0;
    await jokeCommand(sock, 'g@g.us', null, { args: ['banglish'] });
    assert.ok(!sent[0].text.includes('Banglish Joke') && sent[0].text.length > 5, 'banglish joke content only, no label');
    console.log('check-joke: OK (Bangla + Banglish, zero English jokes)');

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
    const lastText = () => String(tgSent[tgSent.length - 1].body.text || tgSent[tgSent.length - 1].body.rich_message?.html || '');

    let r = await tc.handleTelegramUpdate(cb('x:funpick:0'), deps); // Joke: no language buttons
    assert.strictEqual(r.action, 'x-chat-picker');
    r = await tc.handleTelegramUpdate(cb('x:chat:jokerun:0'), deps);
    assert.strictEqual(r.action, 'x-joke-ok');
    assert.strictEqual(waSent.length, 1);
    assert.ok(!waSent[0].payload.text.includes('বাংলা জোকস'), 'WA bangla joke no label');
    assert.strictEqual((waSent[0].payload.text.match(/[A-Za-z]/g) || []).length, 0, 'WA zero English');
    assert.ok(tgSent.some(m => String(m.body.text || m.body.rich_message?.html || '').includes('পাঠানো হচ্ছে')), 'pending before confirm');
    assert.ok(lastText().includes('✅') && lastText().includes('WhatsApp confirm'), 'confirm after ack');
    r = await tc.handleTelegramUpdate(cb('x:joke:banglish'), deps);
    assert.strictEqual(r.action, 'x-joke-ok');
    assert.strictEqual(waSent.length, 2, 'banglish direct with context');
    assert.ok(!waSent[1].payload.text.includes('Banglish Joke'), 'WA banglish joke no label');
    console.log('check-joke telegram: OK (Bangla joke + picker + ack)');
})().catch((e) => { console.error(e); process.exit(1); });
