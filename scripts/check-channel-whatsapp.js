const assert = require('assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const cw = require('../lib/channelToWhatsApp');
(async () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-')), 'm.json');
    assert.deepStrictEqual(cw.normalizeChannelInput('@MSKnet0'), { channelId: '', channelUsername: 'msknet0' });
    assert.deepStrictEqual(cw.normalizeChannelInput('https://t.me/MSKnet0'), { channelId: '', channelUsername: 'msknet0' });
    assert.deepStrictEqual(cw.normalizeChannelInput('-1001234567890'), { channelId: '-1001234567890', channelUsername: '' });
    assert.strictEqual(cw.normalizeChannelInput('hello world!'), null);
    const r = cw.addMapping({ channelUsername: 'msknet0', groupJid: '111@g.us', groupName: 'Test Group' }, file);
    assert(r.ok);
    assert.strictEqual(cw.addMapping({ channelUsername: 'msknet0', groupJid: '111@g.us', groupName: 'X' }, file).ok, false);
    assert.strictEqual(cw.matchMappings({ id: -1001, username: 'MSKnet0' }, file).length, 1);
    cw.updateMapping(r.mapping.id, { enabled: false }, file);
    assert.strictEqual(cw.matchMappings({ id: -1001, username: 'msknet0' }, file).length, 0);
    cw.updateMapping(r.mapping.id, { enabled: true }, file);

    // AI arrange: links preserved even if AI drops them; fallback on AI fail
    const ai = await cw.aiArrange('Offer ajke sesh https://example.com/x dam 500 taka, taratari order koro sobai mile ekhoni please',
        { generateReply: async () => ({ ok: true, text: '*Offer*\n• Dam: 500 taka' }) });
    assert(ai.includes('https://example.com/x'), ai);
    const fb = await cw.aiArrange('Line one\n\n\nLine two  ', { generateReply: async () => { throw new Error('down'); } });
    assert.strictEqual(fb, 'Line one\n\nLine two');

    // Photo + caption: caption AI-arranged, sent WITH image
    const sent = [];
    const sock = { sendMessage: async (jid, payload) => { sent.push([jid, payload]); } };
    const deps = { file, getSock: () => sock, token: 'T', noAlbumCollect: true,
        generateReply: async () => ({ ok: true, text: '*Offer*\n• Dam: 500 taka\nhttps://example.com/x' }),
        tgApi: async () => ({ file_path: 'photos/a.jpg' }),
        fetchImpl: async () => ({ ok: true, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }) };
    const upd = { channel_post: { message_id: 7, chat: { id: -1001, username: 'msknet0', title: 'MSK' },
        photo: [{ file_id: 'small' }, { file_id: 'big', file_size: 100 }],
        caption: 'Offer ajke sesh https://example.com/x dam 500 taka taratari order koro sobai' } };
    const res = await cw.processChannelPost(upd, deps);
    assert(res.results[0].sent, JSON.stringify(res));
    assert.strictEqual(sent.length, 1);
    assert(Buffer.isBuffer(sent[0][1].image));
    assert(sent[0][1].caption.includes('*Offer*'));
    // dedupe: same post again -> skipped
    const res2 = await cw.processChannelPost(upd, deps);
    assert.strictEqual(res2.results[0].skipped, 'duplicate');
    assert.strictEqual(sent.length, 1);
    // document + caption
    const upd2 = { channel_post: { message_id: 8, chat: { id: -1001, username: 'msknet0' },
        document: { file_id: 'd1', file_name: 'a.pdf', mime_type: 'application/pdf', file_size: 10 },
        caption: 'File ta dekho sobai, vitore sob details sajano ache ekhane please' } };
    await cw.processChannelPost(upd2, deps);
    assert.strictEqual(sent[1][1].fileName, 'a.pdf');
    assert(sent[1][1].caption.length > 0);
    // text only + unmapped channel ignored
    await cw.processChannelPost({ channel_post: { message_id: 9, chat: { id: -1001, username: 'msknet0' }, text: 'Hello sobai, ajke notun update asche channel-e dekhe nao' } }, deps);
    assert(sent[2][1].text.length > 0);
    const none = await cw.processChannelPost({ channel_post: { message_id: 1, chat: { id: -9, username: 'other' }, text: 'x' } }, deps);
    assert.strictEqual(none.handled, false);
    assert(cw.deleteMapping(r.mapping.id, file));
    // telegramControl wiring
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');
    for (const needle of ["'chanwa'", 'channel_post', "kind: 'chanwa-channel'", 'chanwa:groups:', 'chanwa:test:', 'chanwa:toggle:', 'chanwa:delyes:'])
        assert(src.includes(needle), 'missing ' + needle);
    console.log('check-channel-whatsapp PASS');
})().catch(e => { console.error(e); process.exit(1); });
