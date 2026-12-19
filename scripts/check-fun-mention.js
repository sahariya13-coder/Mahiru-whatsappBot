'use strict';
// Compliment/Fact Bangla+Banglish, no English. Member mention picker + Skip
// for fun commands (compliment/fact/shayari/joke/animu/hangman/generic fun).
const assert = require('assert');
const comp = require('../commands/compliment');
const fact = require('../commands/fact');
const BANGLA = /[\u0980-\u09FF]/;

(async () => {
    for (const t of comp.BANGLA) assert.ok(BANGLA.test(t) && !(t.match(/[A-Za-z]/g) || []).length, 'compliment bangla: ' + t);
    for (const t of comp.BANGLISH) assert.ok(/^[\x00-\x7F]+$/.test(t), 'compliment banglish: ' + t);
    for (const t of fact.BANGLA) assert.ok(BANGLA.test(t), 'fact bangla');
    for (const t of fact.BANGLISH) assert.ok(/^[\x00-\x7F]+$/.test(t), 'fact banglish: ' + t);
    assert.strictEqual(comp.normalizeMode('english'), null);
    assert.strictEqual(fact.normalizeMode('english'), null);

    const sent = [];
    const sock = { sendMessage: async (c, p) => { sent.push(p); return { key: { id: 'wa' } }; },
        groupMetadata: async () => ({ participants: [] }) };
    await comp.complimentCommand(sock, 'g@g.us', null, { args: [], targetJid: '111@lid', targetTag: '@111' });
    assert.ok(sent[0].text.includes('@111') && BANGLA.test(sent[0].text), 'compliment bangla + tag');
    assert.deepStrictEqual(sent[0].mentions, ['111@lid']);
    sent.length = 0;
    await comp.complimentCommand(sock, 'g@g.us', null, { args: ['banglish'], targetJid: '111@lid', targetTag: '@111' });
    assert.ok(!BANGLA.test(sent[0].text.replace('@111', '')), 'compliment banglish roman');
    sent.length = 0;
    await fact(sock, 'g@g.us', null, { args: ['banglish'] });
    assert.ok(!sent[0].text.includes('Banglish Fact') && sent[0].text.length > 5, 'fact banglish content only, no label');
    console.log('check-fun-mention: compliment/fact language OK');

    const tc = require('../lib/telegramControl');
    const tgSent = []; const waSent = [];
    const fetchImpl = async (url, opts) => {
        tgSent.push({ body: JSON.parse(opts.body || '{}') });
        return { ok: true, json: async () => ({ ok: true, result: { message_id: 99, entities: [{ type: 'custom_emoji' }] } }) };
    };
    const waSock = { user: { id: '999@s.whatsapp.net', name: 'Mahiru Shiina' }, authState: { creds: { registered: true } }, __mahiruConnectionState: 'open', ws: { readyState: 1 }, 
        groupFetchAllParticipating: async () => ({}),
        groupMetadata: async () => ({ subject: 'Bot test', participants: [
            { id: '111111@lid', notify: 'Murad Hasan' }, { id: '222222@lid', notify: 'Rahim Uddin' }] }),
        sendMessage: async (chatId, payload) => { waSent.push({ chatId, payload }); return { key: { id: 'wa1' } }; } };
    const chat = { chatId: '120363@g.us', isGroup: true, groupName: 'Bot test', name: '', phone: '', lid: '', lastTime: 1, messages: [] };
    const deps = { config: { token: 'test-token', chatId: '111', adminIds: ['111'] }, fetchImpl,
        getSock: () => waSock, telegramInbox: { listChats: () => [chat], getChat: () => chat } };
    const cb = (data) => ({ callback_query: { id: 'cb1', from: { id: 111 }, data, message: { message_id: 5, chat: { id: 111, type: 'private' } } } });
    const lastKb = () => { const b = tgSent[tgSent.length - 1].body; if (b.reply_markup?.inline_keyboard) return b.reply_markup.inline_keyboard; const html = String(b.rich_message?.html || ''); const btns = [...html.matchAll(/<tg-button[^>]*?(?:data|callback_data)="([^"]*)"[^>]*>([^<]*)<\/tg-button>/g)].map(m => ({ callback_data: m[1], text: m[2], style: (m[0].match(/style="([^"]*)"/) || [])[1] })); return [btns]; };
    const lastText = () => String(tgSent[tgSent.length - 1].body.text || tgSent[tgSent.length - 1].body.rich_message?.html || '');

    // Compliment is FUN index 11, Fact index 9.
    let r = await tc.handleTelegramUpdate(cb('x:funpick:11'), deps);
    assert.strictEqual(r.action, 'x-chat-picker', 'no language buttons, direct chat picker');
    r = await tc.handleTelegramUpdate(cb('x:chat:complimentrun:0'), deps);
    assert.strictEqual(r.action, 'x-mention-picker', 'member picker after chat select');
    const kb = JSON.stringify(lastKb());
    assert.ok(kb.includes('Murad Hasan') && kb.includes('Rahim Uddin'), 'real member names');
    assert.ok(kb.includes('x:mention:skip'), 'skip option');
    assert.ok(!kb.includes('111111@lid'), 'no raw LID in buttons');
    r = await tc.handleTelegramUpdate(cb('x:mention:0'), deps);
    assert.strictEqual(r.action, 'x-compliment-ok');
    assert.strictEqual(waSent.length, 1);
    assert.deepStrictEqual(waSent[0].payload.mentions, ['111111@lid'], 'proper mention');
    assert.ok(BANGLA.test(waSent[0].payload.text), 'bangla compliment sent');
    assert.ok(lastText().includes('✅'), 'ack confirm');

    // Fact with Skip.
    r = await tc.handleTelegramUpdate(cb('x:funpick:9'), deps);
    assert.strictEqual(r.action, 'x-chat-picker');
    r = await tc.handleTelegramUpdate(cb('x:chat:factrun:0'), deps);
    assert.strictEqual(r.action, 'x-mention-picker');
    const before = waSent.length;
    r = await tc.handleTelegramUpdate(cb('x:mention:skip'), deps);
    assert.strictEqual(waSent.length, before + 1, 'fact sent after skip');
    assert.ok(!waSent[waSent.length - 1].payload.text.includes('মজার তথ্য') && BANGLA.test(waSent[waSent.length - 1].payload.text), 'bangla fact content only, no label');
    assert.ok(!waSent[waSent.length - 1].payload.mentions, 'skip = no mention');

    // Generic fun (Quote index 2): mention picker too.
    r = await tc.handleTelegramUpdate(cb('x:funpick:2'), deps);
    assert.strictEqual(r.action, 'x-chat-picker');
    r = await tc.handleTelegramUpdate(cb('x:chat:funrun:0'), deps);
    assert.strictEqual(r.action, 'x-mention-picker', 'generic fun mention picker');
    console.log('check-fun-mention telegram: OK (member picker + skip + tag)');
})().catch((e) => { console.error(e); process.exit(1); });
