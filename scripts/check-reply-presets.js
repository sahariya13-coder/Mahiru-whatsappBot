'use strict';
// Regression (Msk 2026-12-13 07:49): reply preset options must show on
// reply screens, and Msk can add his own options (Reply Options screen),
// stored in data/replyPresets.json, shown beside defaults, tap sends.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const tc = require('../lib/telegramControl');

const file = path.join(__dirname, '..', 'data', 'replyPresets.json');
const hadFile = fs.existsSync(file);
const oldContent = hadFile ? fs.readFileSync(file, 'utf8') : null;

const sent = [];       // telegram api bodies
const waSent = [];     // whatsapp sends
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
    // Authenticated + connection open, or the session gate (correctly)
    // blocks WhatsApp-dependent reply screens before presets show.
    user: { id: '111@s.whatsapp.net', name: 'Mahiru Shiina' },
    authState: { creds: { registered: true } },
    __mahiruConnectionState: 'open',
    ws: { readyState: 1 },
    groupFetchAllParticipating: async () => ({ '123@g.us': { subject: 'Bot test' } }),
    sendMessage: async (chatId, content, opts) => { waSent.push({ chatId, content, opts }); return { key: { id: 'out1' } }; }
};
const chat = { chatId: '123@g.us', isGroup: true, groupName: 'Bot test', name: '', phone: '', lid: '', lastTime: 1, lastPreview: 'hi', unread: 0,
    messages: [{ msgId: 'm1', text: 'hi', senderName: 'Murad', time: 1 }] };
const inbox = {
    listChats: () => [chat], getChat: (id) => (id === chat.chatId ? chat : null),
    get: () => ({ ...chat.messages[0], chatId: chat.chatId, isGroup: true }),
    list: () => [], record: () => {}, markRead: () => {}, getIgnoreOwn: () => false
};
const deps = { mediaGroupDelayMs: 50, config: { token: 'test-token', chatId: '111', adminIds: ['111'] }, fetchImpl, getSock: () => sock, telegramInbox: inbox };
const cb = (data) => ({ callback_query: { id: 'cb1', from: { id: 111 }, data, message: { message_id: 5, chat: { id: 111, type: 'private' } } } });
const msg = (text) => ({ message: { message_id: 6, from: { id: 111 }, chat: { id: 111, type: 'private' }, text } });
const lastKeyboardText = () => JSON.stringify(sent[sent.length - 1]?.body?.reply_markup || {}) + String(sent[sent.length - 1]?.body?.rich_message?.html || '');

(async () => {
    try {
        tc.saveCustomReplyPresets([]);
        // Defaults: 4 options, 2 per row, coordinated colors.
        const rows = tc.replyPresetRows('x');
        assert.strictEqual(rows.length, 2);
        assert.strictEqual(rows[0][0].style, 'success');
        assert.strictEqual(rows[1][0].style, 'primary');

        // Reply Options screen lists defaults + Add button.
        let r = await tc.handleTelegramUpdate(cb('replyopts'), deps);
        assert.strictEqual(r.action, 'replyopts-menu');
        assert.ok(lastKeyboardText().includes('Add Option'));

        // Add custom option by typing.
        r = await tc.handleTelegramUpdate(cb('replyoptadd'), deps);
        assert.strictEqual(r.action, 'replyopt-add-prompt');
        r = await tc.handleTelegramUpdate(msg('Hya, pore kotha hobe.'), deps);
        assert.strictEqual(r.action, 'replyopt-added');
        assert.deepStrictEqual(tc.loadCustomReplyPresets(), ['Hya, pore kotha hobe.']);
        assert.strictEqual(tc.allReplyPresets().length, 5);
        assert.strictEqual(tc.replyPresetText(4), 'Hya, pore kotha hobe.');

        // Inbox chat reply screen shows defaults + custom + Cancel + footer.
        await tc.handleTelegramUpdate(cb('inbox'), deps); // sets chat index
        r = await tc.handleTelegramUpdate(cb('inboxchatreply:0'), deps);
        assert.strictEqual(r.action, 'inbox-chat-reply-prompt');
        const kb = lastKeyboardText();
        for (const label of ['ধন্যবাদ', 'ঠিক আছে', 'একটু পরে', 'Maintenance', 'Hya, pore kotha hobe.', 'Cancel', 'Back', 'Main Menu']) {
            assert.ok(kb.includes(label), 'reply screen missing: ' + label);
        }

        // Tap custom preset -> sends that exact text to WhatsApp chat.
        r = await tc.handleTelegramUpdate(cb('inboxchatpreset:0:4'), deps);
        assert.strictEqual(r.action, 'inbox-chat-sent');
        assert.strictEqual(waSent[waSent.length - 1].content.text, 'Hya, pore kotha hobe.');

        // Delete custom option.
        r = await tc.handleTelegramUpdate(cb('replyoptdel:0'), deps);
        assert.strictEqual(r.action, 'replyopt-deleted');
        assert.deepStrictEqual(tc.loadCustomReplyPresets(), []);

        // Other reply/send screens carry presets in source (wa-send + fwd).
        const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');
        assert.ok(src.includes("replyPresetRows('wasendpreset')"), 'wa-send presets');
        assert.ok(src.includes("replyPresetRows('fwdpreset:' + fid)"), 'fwd reply presets');
        assert.ok(src.includes("presetRows(`inboxmsgpreset:"), 'msg reply presets');
        assert.ok(src.includes("presetRows(`inboxpreset:"), 'inbox reply presets');

        // Album/media-group (Telegram album max 10; collector has no count cap).
        await tc.handleTelegramUpdate(cb('inbox'), deps);
        r = await tc.handleTelegramUpdate(cb('inboxchatreply:0'), deps);
        assert.strictEqual(r.action, 'inbox-chat-reply-prompt');
        const before = waSent.length;
        const docMsg = (id, name, caption, groupId) => ({ message: { message_id: id, from: { id: 111 }, chat: { id: 111, type: 'private' },
            ...(groupId ? { media_group_id: groupId } : {}), ...(caption ? { caption } : {}),
            document: { file_id: 'f' + id, file_name: name, mime_type: 'application/pdf', file_size: 100 } } });
        // 12 files together (Msk: 10-12 file dileo sobgula jabe): Telegram
        // album max 10, so they arrive as TWO media groups (10 + 2),
        // caption on item 11 -> merged batch, ALL 12 arrive, caption on
        // first file, confirmation 12/12.
        for (let i = 0; i < 12; i++) {
            r = await tc.handleTelegramUpdate(docMsg(10 + i, 'f' + (i + 1) + '.pdf', i === 10 ? 'Album caption' : '', i < 10 ? 'albumA' : 'albumB'), deps);
            assert.strictEqual(r.action, 'media-group-collecting');
        }
        await new Promise(res => setTimeout(res, 800));
        // Customize button dhap (Msk 2026-12-17): album age preview,
        // 'Button charai pathao' tap-ei 12 file jabe.
        assert.ok(JSON.stringify(sent[sent.length - 1].body).includes('12/12'), 'preview shows 12/12');
        r = await tc.handleTelegramUpdate(cb('custbtn:send'), deps);
        assert.strictEqual(r.action, 'custbtn-sent');
        const albumSent = waSent.slice(before);
        assert.strictEqual(albumSent.length, 12, 'all 12 files sent');
        assert.deepStrictEqual(albumSent.map(x => x.content.fileName),
            Array.from({ length: 12 }, (_, i) => 'f' + (i + 1) + '.pdf'));
        assert.strictEqual(albumSent[0].content.caption, 'Album caption', 'caption on first file');
        assert.ok(JSON.stringify(sent[sent.length - 1].body).includes('পাঠানো হয়েছে'), 'confirmation sent');

        // Rapid sequential single files (no media_group_id) also merge.
        await tc.handleTelegramUpdate(cb('inbox'), deps);
        r = await tc.handleTelegramUpdate(cb('inboxchatreply:0'), deps);
        assert.strictEqual(r.action, 'inbox-chat-reply-prompt');
        const before2 = waSent.length;
        for (let i = 0; i < 3; i++) {
            r = await tc.handleTelegramUpdate(docMsg(30 + i, 'r' + (i + 1) + '.pdf', i === 1 ? 'Rapid caption' : '', null), deps);
            assert.strictEqual(r.action, 'media-group-collecting');
        }
        await new Promise(res => setTimeout(res, 600));
        assert.ok(JSON.stringify(sent[sent.length - 1].body).includes('3/3'), 'preview shows 3/3');
        r = await tc.handleTelegramUpdate(cb('custbtn:send'), deps);
        assert.strictEqual(r.action, 'custbtn-sent');
        const rapidSent = waSent.slice(before2);
        assert.strictEqual(rapidSent.length, 3, 'all 3 rapid files sent');
        assert.strictEqual(rapidSent[0].content.caption, 'Rapid caption');
        assert.ok(JSON.stringify(sent[sent.length - 1].body).includes('পাঠানো হয়েছে'), 'confirmation sent');

        console.log('check-reply-presets: all assertions passed');
    } finally {
        if (hadFile) fs.writeFileSync(file, oldContent);
        else { try { fs.unlinkSync(file); } catch {} }
    }
})().catch((e) => { console.error(e); process.exit(1); });
