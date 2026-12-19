'use strict';
// Regression (Msk 2026-12-13 08:04): Telegram ✅ confirm ONLY after
// WhatsApp confirms (sendMessage resolves WITH message key).
// Pending first, timeout/failure = Bangla error, never fake success.
const assert = require('assert');
const { sendWithAck } = require('../lib/waAck');
const tc = require('../lib/telegramControl');

const sent = [];
const fetchImpl = async (url, opts) => {
    if (String(url).includes('/file/bot')) return { ok: true, arrayBuffer: async () => Buffer.from('file-bytes') };
    const body = JSON.parse(opts.body || '{}');
    sent.push({ method: String(url).split('/').pop(), body });
    const result = String(url).endsWith('/getFile')
        ? { file_path: 'docs/' + body.file_id }
        : { message_id: 99, entities: [{ type: 'custom_emoji' }] };
    return { ok: true, json: async () => ({ ok: true, result }) };
};
let waBehavior = async () => ({ key: { id: 'out1' } });
const waSent = [];
const sock = {
    // Authenticated + connection open, or the session gate blocks sends.
    user: { id: '111@s.whatsapp.net', name: 'Mahiru Shiina' },
    authState: { creds: { registered: true } },
    __mahiruConnectionState: 'open',
    ws: { readyState: 1 },
    groupFetchAllParticipating: async () => ({ '123@g.us': { subject: 'Bot test' }, '456@g.us': { subject: 'Second' } }),
    sendMessage: async (chatId, content, opts) => { waSent.push({ chatId, content }); return waBehavior(chatId, content, opts); }
};
const chat = { chatId: '123@g.us', isGroup: true, groupName: 'Bot test', name: '', phone: '', lid: '', lastTime: 1, lastPreview: 'hi', unread: 0,
    messages: [{ msgId: 'm1', text: 'hi', senderName: 'Murad', time: 1 }] };
const inbox = {
    listChats: () => [chat], getChat: (id) => (id === chat.chatId ? chat : null),
    get: () => ({ ...chat.messages[0], chatId: chat.chatId, isGroup: true }),
    list: () => [], record: () => {}, markRead: () => {}, getIgnoreOwn: () => false
};
const deps = { mediaGroupDelayMs: 50, broadcastDelayMs: 0, waAckTimeoutMs: 300,
    config: { token: 'test-token', chatId: '111', adminIds: ['111'] }, fetchImpl, getSock: () => sock, telegramInbox: inbox };
const cb = (data) => ({ callback_query: { id: 'cb1', from: { id: 111 }, data, message: { message_id: 5, chat: { id: 111, type: 'private' } } } });
const msg = (text) => ({ message: { message_id: 6, from: { id: 111 }, chat: { id: 111, type: 'private' }, text } });
const tgTexts = () => sent.map(x => String(x.body.text || x.body.rich_message?.html || ''));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
    // Unit: delayed ack resolves only after WhatsApp ack.
    let resolved = false;
    const slowSock = { sendMessage: () => sleep(80).then(() => ({ key: { id: 'k1' } })) };
    const p = sendWithAck(slowSock, '1@g.us', { text: 'x' }).then(() => { resolved = true; });
    await sleep(30); assert.strictEqual(resolved, false, 'no confirm before ack');
    await p; assert.strictEqual(resolved, true);
    // Unit: timeout / no-key / throw are failures, never success.
    await assert.rejects(sendWithAck({ sendMessage: () => new Promise(() => {}) }, '1@g.us', {}, undefined, { timeoutMs: 50 }),
        (e) => e.code === 'WA_ACK_TIMEOUT' && /confirm পাওয়া যায়নি/.test(e.message));
    await assert.rejects(sendWithAck({ sendMessage: async () => ({}) }, '1@g.us', {}),
        (e) => e.code === 'WA_ACK_NO_KEY');
    await assert.rejects(sendWithAck({ sendMessage: async () => { throw new Error('boom'); } }, '1@g.us', {}), /boom/);

    // Integration: preset tap, delayed ack -> pending shown, NO ✅ yet.
    await tc.handleTelegramUpdate(cb('inbox'), deps);
    let releaseAck;
    waBehavior = () => new Promise(res => { releaseAck = () => res({ key: { id: 'ack1' } }); });
    sent.length = 0;
    const pending = tc.handleTelegramUpdate(cb('inboxchatpreset:0:0'), deps);
    await sleep(60);
    assert.ok(tgTexts().some(t => t.includes('পাঠানো হচ্ছে') && t.includes('confirm হলে জানাবো')), 'pending state shown: '+JSON.stringify(tgTexts()));
    assert.ok(!tgTexts().some(t => t.includes('confirm দিছে')), 'no confirm before ack');
    releaseAck();
    let r = await pending;
    assert.strictEqual(r.action, 'inbox-chat-sent');
    assert.ok(tgTexts().some(t => t.includes('confirm দিছে')), 'confirm after ack');

    // Integration: typed reply failure -> no ✅, Bangla error, context kept.
    await tc.handleTelegramUpdate(cb('inbox'), deps);
    await tc.handleTelegramUpdate(cb('inboxchatreply:0'), deps);
    waBehavior = async () => { throw new Error('connection closed'); };
    sent.length = 0;
    r = await tc.handleTelegramUpdate(msg('hello fail'), deps);
    assert.strictEqual(r.action, 'custbtn-screen', 'button preview before send');
    sent.length = 0;
    r = await tc.handleTelegramUpdate(cb('custbtn:send'), deps);
    assert.strictEqual(r.action, 'custbtn-screen', 'failure keeps draft screen');
    assert.ok(!tgTexts().some(t => t.includes('confirm দিছে')), 'failure: no fake confirm');
    assert.ok(tgTexts().some(t => t.includes('confirm হয় নাই')), 'failure: Bangla error');
    // Context kept: retype succeeds once WhatsApp acks.
    waBehavior = async () => ({ key: { id: 'ack2' } });
    r = await tc.handleTelegramUpdate(cb('custbtn:send'), deps);
    assert.strictEqual(r.action, 'custbtn-sent', 'retry with kept context');

    // Integration: ack timeout -> no confirm, timeout message.
    await tc.handleTelegramUpdate(cb('inbox'), deps);
    await tc.handleTelegramUpdate(cb('inboxchatreply:0'), deps);
    waBehavior = () => new Promise(() => {});
    sent.length = 0;
    r = await tc.handleTelegramUpdate(msg('timeout test'), deps);
    assert.strictEqual(r.action, 'custbtn-screen', 'button preview before send');
    sent.length = 0;
    r = await tc.handleTelegramUpdate(cb('custbtn:send'), deps);
    assert.strictEqual(r.action, 'custbtn-screen', 'timeout keeps draft screen');
    assert.ok(tgTexts().some(t => t.includes('confirm পাওয়া যায়নি')), 'timeout wording');
    assert.ok(!tgTexts().some(t => t.includes('confirm দিছে')), 'timeout: no fake confirm');
    waBehavior = async () => ({ key: { id: 'ack3' } });
    r = await tc.handleTelegramUpdate(cb('custbtn:send'), deps);
    assert.strictEqual(r.action, 'custbtn-sent');

    // Album partial: 3 files, middle fails -> confirm 2/3 + failure listed.
    await tc.handleTelegramUpdate(cb('inbox'), deps);
    await tc.handleTelegramUpdate(cb('inboxchatreply:0'), deps);
    waBehavior = async (chatId, content) => {
        if (content.fileName === 'b.pdf') throw new Error('upload failed');
        return { key: { id: 'f-' + content.fileName } };
    };
    sent.length = 0;
    const docMsg = (id, name, caption) => ({ message: { message_id: id, from: { id: 111 }, chat: { id: 111, type: 'private' },
        media_group_id: 'albumAck', ...(caption ? { caption } : {}),
        document: { file_id: 'f' + id, file_name: name, mime_type: 'application/pdf', file_size: 100 } } });
    for (const [id, name, cap] of [[21, 'a.pdf', 'Cap'], [22, 'b.pdf', ''], [23, 'c.pdf', '']]) {
        r = await tc.handleTelegramUpdate(docMsg(id, name, cap), deps);
        assert.strictEqual(r.action, 'media-group-collecting');
    }
    await sleep(900);
    sent.length = 0;
    r = await tc.handleTelegramUpdate(cb('custbtn:send'), deps);
    assert.strictEqual(r.action, 'custbtn-sent', 'album partial still confirms acked');
    const albumText = tgTexts().join('\n');
    assert.ok(albumText.includes('পাঠানো হচ্ছে'), 'album pending shown');
    assert.ok(albumText.includes('2/3'), 'album confirm counts acked only: ' + albumText.slice(-400));
    assert.ok(albumText.includes('b.pdf'), 'album failure listed');

    // Broadcast partial: 2 groups, one fails -> 1/2 acked only.
    waBehavior = async (chatId) => {
        if (chatId === '456@g.us') throw new Error('not participant');
        return { key: { id: 'bc1' } };
    };
    await tc.handleTelegramUpdate(cb('bccustom'), deps);
    await tc.handleTelegramUpdate(msg('broadcast hi'), deps);
    sent.length = 0;
    r = await tc.handleTelegramUpdate(cb('broadcast_yes'), deps);
    assert.strictEqual(r.action, 'broadcast-ok');
    const bcText = tgTexts().join('\n');
    assert.ok(bcText.includes('পাঠানো হচ্ছে'), 'broadcast pending shown');
    assert.ok(bcText.includes('1/2'), 'broadcast counts acked groups only');
    assert.ok(bcText.includes('Second'), 'broadcast failed group named');

    console.log('check-wa-ack: OK');
})().catch((e) => { console.error(e); process.exit(1); });
