'use strict';
// Regression (Msk 2026-12-25): nijer Bot-er (sub-owner view) Reply to
// Chat screen-e file dile bot bolto 'ei input-ta shudhu main
// admin-er jonno' — text cholto, media cholto na. Media gate text
// gate-er SUB_ADMIN_PENDING_KINDS talika manbe: sub-owner nijer
// bot theke text/voice/image/video/file+caption pathate parbe,
// guest parbe na, main owner ager motoi parbe.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const tc = require('../lib/telegramControl');

const sent = [];
const waSent = [];
const fetchImpl = async (url, opts) => {
    if (String(url).includes('/file/bot')) {
        return { ok: true, arrayBuffer: async () => Buffer.from('file-bytes') };
    }
    const body = JSON.parse(opts.body || '{}');
    sent.push({ method: String(url).split('/').pop(), body });
    const result = String(url).endsWith('/getFile')
        ? { file_path: 'docs/' + body.file_id }
        : { message_id: 99, entities: [{ type: 'custom_emoji' }] };
    return { ok: true, json: async () => ({ ok: true, result }) };
};
const sock = {
    user: { id: '999@s.whatsapp.net', name: 'Mahiru Shiina' },
    authState: { creds: { registered: true } },
    __mahiruConnectionState: 'open',
    ws: { readyState: 1 },
    groupFetchAllParticipating: async () => ({ '123@g.us': { subject: 'Bot test' } }),
    sendMessage: async (chatId, content, opts) => { waSent.push({ chatId, content, opts }); return { key: { id: 'out' + waSent.length } }; }
};
const chat = { chatId: '123@g.us', isGroup: true, groupName: 'Bot test', name: '', phone: '', lid: '', lastTime: 1, lastPreview: 'hi', unread: 0,
    messages: [{ msgId: 'm1', text: 'hi', senderName: 'Murad', time: 1 }] };
const inbox = {
    listChats: () => [chat], getChat: (id) => (id === chat.chatId ? chat : null),
    get: () => ({ ...chat.messages[0], chatId: chat.chatId, isGroup: true }),
    list: () => [], record: () => {}, markRead: () => {}, getIgnoreOwn: () => false, setIgnoreOwn: () => {}
};
const deps = {
    mediaGroupDelayMs: 50,
    config: { token: 'test-token', chatId: '111', adminIds: ['111'] },
    mainAdmins: [], subBotAdmins: [], subAdmins: { 1: '444' },
    fetchImpl, getSock: () => sock, telegramInbox: inbox,
    subBots: {
        getSubBotSocket: () => sock, getSubBotMode: () => 'normal',
        listSubBots: () => [{ slot: 1, status: 'connected' }]
    }
};
const cb = (uid, data) => ({ callback_query: { id: 'cb', from: { id: uid }, data, message: { message_id: 5, chat: { id: uid, type: 'private' } } } });
const msg = (uid, extra) => ({ message: { message_id: 6, from: { id: uid }, chat: { id: uid, type: 'private' }, ...extra } });
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const sentText = () => JSON.stringify(sent.map(s => s.body));

async function openReply(uid) {
    await tc.handleTelegramUpdate(cb(uid, 'inbox'), deps);
    const r = await tc.handleTelegramUpdate(cb(uid, 'inboxchatreply:0'), deps);
    assert.strictEqual(r.action, 'inbox-chat-reply-prompt', 'reply prompt uid=' + uid);
    return r;
}
async function sendMediaAndConfirm(uid, extra, label) {
    await openReply(uid);
    const before = waSent.length;
    const r = await tc.handleTelegramUpdate(msg(uid, extra), deps);
    assert.strictEqual(r.action, 'media-group-collecting', label + ' collecting, got ' + r.action);
    await wait(400);
    const c = await tc.handleTelegramUpdate(cb(uid, 'custbtn:send'), deps);
    assert.strictEqual(c.action, 'custbtn-sent', label + ' confirm, got ' + c.action);
    assert.strictEqual(waSent.length, before + 1, label + ' WA-te geche');
    return waSent[waSent.length - 1];
}

(async () => {
    // Sub-owner (444, slot 1): file + caption — screenshot-er case.
    sent.length = 0;
    const doc = await sendMediaAndConfirm(444, {
        caption: 'Free net file',
        document: { file_id: 'f1', file_name: 'net.vdns', mime_type: 'application/octet-stream', file_size: 100 }
    }, 'sub-owner document');
    assert.strictEqual(doc.content.fileName, 'net.vdns');
    assert.strictEqual(doc.content.caption, 'Free net file');
    assert.ok(!sentText().includes('শুধু main admin'), 'sub-owner-ke main admin denial na');

    // Sub-owner: voice, image, video.
    const voice = await sendMediaAndConfirm(444, {
        voice: { file_id: 'v1', mime_type: 'audio/ogg', file_size: 100 }
    }, 'sub-owner voice');
    assert.ok(voice.content.audio && voice.content.ptt, 'voice ptt hoye geche');
    const img = await sendMediaAndConfirm(444, {
        caption: 'chobi', photo: [{ file_id: 'p1', file_size: 100 }]
    }, 'sub-owner image');
    assert.ok(img.content.image && img.content.caption === 'chobi', 'image+caption geche');
    const vid = await sendMediaAndConfirm(444, {
        caption: 'video', video: { file_id: 'vd1', mime_type: 'video/mp4', file_name: 'v.mp4', file_size: 100 }
    }, 'sub-owner video');
    assert.ok(vid.content.video && vid.content.caption === 'video', 'video+caption geche');

    // Sub-owner: typed text reply.
    await openReply(444);
    let r = await tc.handleTelegramUpdate(msg(444, { text: 'hello group' }), deps);
    assert.notStrictEqual(r.action, 'sub-admin-denied', 'sub-owner text denied na');
    const beforeText = waSent.length;
    r = await tc.handleTelegramUpdate(cb(444, 'custbtn:send'), deps);
    assert.strictEqual(r.action, 'custbtn-sent', 'sub-owner text confirm');
    assert.strictEqual(waSent.length, beforeText + 1);
    assert.strictEqual(waSent[waSent.length - 1].content.text, 'hello group');

    // Sub-owner: chanwa mapping add — channel ID likhle owner-only
    // denial na (Msk 2026-12-25 dwitiyo screenshot). ID-r man test-e
    // banano, report-e na.
    r = await tc.handleTelegramUpdate(cb(444, 'subctx:1:chanwa'), deps);
    assert.notStrictEqual(r.action, 'sub-admin-denied', 'sub chanwa screen');
    r = await tc.handleTelegramUpdate(cb(444, 'chanwa:add'), deps);
    assert.notStrictEqual(r.action, 'sub-admin-denied', 'sub chanwa add prompt');
    sent.length = 0;
    r = await tc.handleTelegramUpdate(msg(444, { text: '@testchannel' }), deps);
    assert.notStrictEqual(r.action, 'owner-only-denied', 'sub chanwa channel input owner-only na');
    assert.ok(!sentText().includes('শুধু Bot Owner'), 'chanwa input-e owner denial lekha na');
    await tc.handleTelegramUpdate(msg(444, { text: '/cancel' }), deps);

    // Sub inbox screen-er button + ping screen-er Status.
    for (const a of ['inboxrecent', 'inboxown', 'status']) {
        r = await tc.handleTelegramUpdate(cb(444, a), deps);
        assert.notStrictEqual(r.action, 'sub-admin-denied', 'sub button denied na: ' + a);
    }
    await tc.handleTelegramUpdate(msg(444, { text: '/cancel' }), deps);

    // Main owner (111): document reply ager motoi.
    const ownerDoc = await sendMediaAndConfirm(111, {
        document: { file_id: 'f2', file_name: 'owner.pdf', mime_type: 'application/pdf', file_size: 100 }
    }, 'main owner document');
    assert.strictEqual(ownerDoc.content.fileName, 'owner.pdf');

    // Guest (555): reply screen khultei parbe na, file-o jabe na.
    const beforeGuest = waSent.length;
    r = await tc.handleTelegramUpdate(cb(555, 'inboxchatreply:0'), deps);
    assert.notStrictEqual(r.action, 'inbox-chat-reply-prompt', 'guest reply prompt pay na');
    r = await tc.handleTelegramUpdate(msg(555, {
        document: { file_id: 'f3', file_name: 'guest.pdf', mime_type: 'application/pdf', file_size: 100 }
    }), deps);
    assert.strictEqual(waSent.length, beforeGuest, 'guest file WA-te jay na');

    // Prompt lekha Bangla horofe, Banglish na.
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');
    for (const banned of ['ba voice/image/video/file', 'ekshathe যাবে', 'preset button use করো'])
        assert.ok(!src.includes(banned), 'Banglish roye geche: ' + banned);
    assert.ok(src.includes('অথবা voice/image/video/file পাঠাও'), 'Bangla prompt ache');
    assert.ok(src.includes('SUB_ADMIN_PENDING_KINDS.has(pendingInput?.kind)'), 'media gate text gate-er talika mane');

    console.log('check-reply-media-sub-owner: OK');
})().catch(e => { console.error(e); process.exit(1); });
