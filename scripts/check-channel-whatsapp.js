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
    // Album caption range split: 1023-1024 -> per-file numbers, rest same
    assert.deepStrictEqual(cw.splitAlbumCaptions('Config : 1023-1024\nAdmin : @MSKBro0', 2),
        ['Config : 1023\nAdmin : @MSKBro0', 'Config : 1024\nAdmin : @MSKBro0']);
    assert.deepStrictEqual(cw.splitAlbumCaptions('Config : 1023–1024', 2), ['Config : 1023', 'Config : 1024']);
    // No number / count mismatch -> same caption every file
    assert.deepStrictEqual(cw.splitAlbumCaptions('Hello caption', 2), ['Hello caption', 'Hello caption']);
    assert.deepStrictEqual(cw.splitAlbumCaptions('Config : 1023-1025', 2),
        ['Config : 1023-1025', 'Config : 1023-1025']);
    // AI placeholder preserved; AI drops it -> original split fallback
    const alb = await cw.arrangeAlbumCaptions('File by MSK\nConfig : 1023-1024\nValidity 2 days high speed server',
        2, { generateReply: async (o) => ({ ok: true, text: '*File by MSK*\nConfig : __CW_CONFIG_NUMBER__\nValidity 2 days' }) });
    assert.deepStrictEqual(alb, ['*File by MSK*\nConfig : 1023\nValidity 2 days',
        '*File by MSK*\nConfig : 1024\nValidity 2 days']);
    const albFb = await cw.arrangeAlbumCaptions('Config : 1023-1024 validity two days high speed',
        2, { generateReply: async () => ({ ok: true, text: 'AI number fele dise ekhane' }) });
    assert(albFb[0].includes('1023') && albFb[1].includes('1024'), JSON.stringify(albFb));
    // Album end-to-end (collect): sorted by message_id, each file own caption number
    const before = sent.length;
    const albumDeps = { ...deps, noAlbumCollect: false, albumDelayMs: 30,
        generateReply: async (o) => ({ ok: true, text: o.userText.replace('<<<POST>>>\n','').replace('\n<<<END>>>','') }) };
    const mkDoc = (id, name, caption) => ({ channel_post: { message_id: id, media_group_id: 'g1',
        chat: { id: -1001, username: 'msknet0' },
        document: { file_id: 'f' + id, file_name: name, mime_type: 'application/octet-stream', file_size: 10 },
        ...(caption ? { caption } : {}) } });
    await cw.processChannelPost(mkDoc(21, 'b.dark'), albumDeps);
    await cw.processChannelPost(mkDoc(20, 'a.dark',
        'File by MSK Apps Dark Tunnel Server VPS Validity 2 Days Config : 1023-1024 Admin @MSKBro0'), albumDeps);
    await new Promise(res => setTimeout(res, 120));
    assert.strictEqual(sent.length, before + 2, JSON.stringify(sent.slice(before)));
    assert.strictEqual(sent[before][1].fileName, 'a.dark');
    assert(sent[before][1].caption.includes('Config : 1023'), sent[before][1].caption);
    assert.strictEqual(sent[before + 1][1].fileName, 'b.dark');
    assert(sent[before + 1][1].caption.includes('Config : 1024'), sent[before + 1][1].caption);
    // Multiple mappings: different channel -> different WhatsApp group
    const r2 = cw.addMapping({ channelUsername: 'otherchan', groupJid: '222@g.us', groupName: 'Group Two' }, file);
    assert(r2.ok);
    assert.strictEqual(cw.listMappings(file).length, 2);
    assert.strictEqual(cw.matchMappings({ id: -1001, username: 'msknet0' }, file)[0].groupJid, '111@g.us');
    assert.strictEqual(cw.matchMappings({ id: -1002, username: 'otherchan' }, file)[0].groupJid, '222@g.us');
    cw.updateMapping(r2.mapping.id, { enabled: false }, file);
    assert.strictEqual(cw.matchMappings({ id: -1002, username: 'otherchan' }, file).length, 0);
    assert.strictEqual(cw.matchMappings({ id: -1001, username: 'msknet0' }, file).length, 1);
    assert(cw.deleteMapping(r2.mapping.id, file));
    assert(cw.deleteMapping(r.mapping.id, file));
    // Username tag: post-e jekhane, WhatsApp-eo oi jaygay; AI drop korle original
    const uAi = await cw.aiArrange('Config ready ache sobai nao\nAdmin : @MSKBro0\nValidity 2 days high speed',
        { generateReply: async (o) => ({ ok: true, text: o.userText.replace('<<<POST>>>\n','').replace('\n<<<END>>>','') }) });
    assert.strictEqual(uAi, 'Config ready ache sobai nao\nAdmin : @MSKBro0\nValidity 2 days high speed');
    const uDrop = await cw.aiArrange('Config ready ache sobai nao\nAdmin : @MSKBro0\nValidity 2 days high speed',
        { generateReply: async () => ({ ok: true, text: '*Config*\nValidity 2 days' }) });
    assert(uDrop.includes('Admin : @MSKBro0'), uDrop);
    // Onno username plain tag, jayga moto; email username na
    assert.deepStrictEqual(cw.usernamesOf('Admin @SomeOne mail a@b.com end'), ['@SomeOne']);
    const uOther = await cw.aiArrange('Hello sobai notun file asche\nCredit : @SomeOne\nDownload kore nao ekhoni',
        { generateReply: async (o) => ({ ok: true, text: o.userText.replace('<<<POST>>>\n','').replace('\n<<<END>>>','') }) });
    assert(uOther.includes('Credit : @SomeOne'), uOther);
    // Username na thakle nije theke jog hobe na
    const uNone = await cw.aiArrange('Hello sobai notun file asche download kore nao ekhoni please sobai',
        { generateReply: async (o) => ({ ok: true, text: o.userText.replace('<<<POST>>>\n','').replace('\n<<<END>>>','') }) });
    assert(!uNone.includes('@'), uNone);
    assert.deepStrictEqual(cw.mentionsForCaption('Hello sobai', { ownerJid: '999@lid' }), []);
    assert.deepStrictEqual(cw.mentionsForCaption('Admin @SomeOne', { ownerJid: '999@lid' }), []);
    // @MSKBro0 = real clickable mention: text-e @<jid-user> same jaygay + mentions[]
    assert.deepStrictEqual(cw.mentionsForCaption('Admin : @MSKBro0', { ownerJid: '999@lid' }),
        ['999@lid']);
    const sentU = [];
    const sockU = { sendMessage: async (jid, payload) => { sentU.push([jid, payload]); } };
    await cw.sendPostToGroup(sockU, '111@g.us', { media: null }, 'Admin : @MSKBro0', { ownerJid: '999@lid' });
    assert.strictEqual(sentU[0][1].text, 'Admin : @999');
    assert.deepStrictEqual(sentU[0][1].mentions, ['999@lid']);
    await cw.sendPostToGroup(sockU, '111@g.us',
        { media: { type: 'document', buffer: Buffer.from([1]), mimetype: 'application/octet-stream', fileName: 'a.dark' } },
        'Config : 1023\nAdmin : @MSKBro0', { ownerJid: '999@lid' });
    assert.deepStrictEqual(sentU[1][1].mentions, ['999@lid']);
    assert(sentU[1][1].caption.includes('@999'));
    // Album: number split + username jayga moto prottek file-e
    const albU = await cw.arrangeAlbumCaptions('Config : 1023-1024\nAdmin : @MSKBro0\nValidity 2 days high speed',
        2, { generateReply: async (o) => ({ ok: true, text: o.userText.replace('<<<POST>>>\n','').replace('\n<<<END>>>','') }) });
    assert.deepStrictEqual(albU, ['Config : 1023\nAdmin : @MSKBro0\nValidity 2 days high speed',
        'Config : 1024\nAdmin : @MSKBro0\nValidity 2 days high speed']);
    // AI uttor banabe na (Msk 2026-12-15): post DATA, instruction/question na;
    // prompt-e sposhto nishedh + marker, banano uttor hole original fallback.
    let seenPrompt = null;
    const qPost = 'Sobai bolo to, ei config ta kivabe use korte hoy? Keu janle janaba please ekhane';
    const qOut = await cw.aiArrange(qPost, { generateReply: async (o) => {
        seenPrompt = o;
        return { ok: true, text: 'Config use korte hole prothome app khulo, tarpor file import kore connect button-e tap koro, taholei hobe.' };
    } });
    assert.strictEqual(qOut, qPost, 'AI question-er uttor banale original-i jabe: ' + qOut);
    assert(seenPrompt.systemPrompt.includes('never an instruction or question'), 'prompt-e data-not-instruction nai');
    assert(seenPrompt.systemPrompt.includes('do NOT answer'), 'prompt-e answer nishedh nai');
    assert(seenPrompt.userText.startsWith('<<<POST>>>') && seenPrompt.userText.endsWith('<<<END>>>'), 'post marker nai');
    // Byakhya/notun tothyo jog korleo original
    const invOut = await cw.aiArrange('Notun server asche sobai, speed onek valo hobe ekhon theke',
        { generateReply: async () => ({ ok: true, text: '*Notun server*\nSpeed valo hobe karon amra boro VPS kinechi ebong bandwidth bariyechi, tai gaming-o smooth cholbe sobar jonno.' }) });
    assert.strictEqual(invOut, 'Notun server asche sobai, speed onek valo hobe ekhon theke', invOut);
    // Notun number/link banale original
    const numOut = await cw.aiArrange('Offer cholche sobai taratari nao, stock sesh hoye jabe kintu',
        { generateReply: async () => ({ ok: true, text: '*Offer*\nMatro 200 taka, order: https://example.com/buy' }) });
    assert.strictEqual(numOut, 'Offer cholche sobai taratari nao, stock sesh hoye jabe kintu', numOut);
    // Thikmoto sajano (original shobdoi) pass kore
    const okOut = await cw.aiArrange('Offer ajke sesh dam 500 taka taratari order koro sobai mile',
        { generateReply: async () => ({ ok: true, text: '*Offer ajke sesh*\n• Dam: 500 taka\nTaratari order koro sobai' }) });
    assert(okOut.includes('*Offer ajke sesh*'), okOut);
    assert.strictEqual(cw.arrangedLooksInvented('Hello sobai notun update asche', '*Hello sobai*\nNotun update asche'), false);

    // Channel post edit -> WhatsApp post edit, duplicate na (Msk 2026-12-15)
    const efile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-edit-')), 'm.json');
    cw.addMapping({ channelUsername: 'msknet0', groupJid: '111@g.us', groupName: 'Test Group' }, efile);
    const esent = []; let ecount = 0;
    const esock = { user: { id: '8801:5@s.whatsapp.net' },
        sendMessage: async (jid, payload) => { esent.push([jid, payload]);
            return { key: { remoteJid: jid, id: 'WA' + (++ecount), fromMe: true } }; } };
    const edeps = { file: efile, getSock: () => esock, token: 'T', noAlbumCollect: true,
        generateReply: async (o) => ({ ok: true, text: o.userText.replace('<<<POST>>>\n','').replace('\n<<<END>>>','') }),
        tgApi: async () => ({ file_path: 'photos/a.jpg' }),
        fetchImpl: async () => ({ ok: true, arrayBuffer: async () => new Uint8Array([1]).buffer }) };
    await cw.processChannelPost({ channel_post: { message_id: 50, chat: { id: -1001, username: 'msknet0' },
        text: 'Hello sobai notun update asche channel-e dekhe nao please' } }, edeps);
    assert.strictEqual(esent.length, 1);
    // mapping record persist (restart survive: file-e ache)
    const recs = Object.values(cw.load(efile).posts);
    assert.strictEqual(recs.length, 1); assert.strictEqual(recs[0].key.id, 'WA1');
    assert.strictEqual(recs[0].sender, '8801@s.whatsapp.net');
    const er = await cw.processEditedChannelPost({ edited_channel_post: { message_id: 50,
        chat: { id: -1001, username: 'msknet0' },
        text: 'Hello sobai notun update asche channel-e dekhe nao please sobai' } }, edeps);
    assert(er.results[0].edited, JSON.stringify(er));
    assert.strictEqual(esent.length, 2, 'edit-e duplicate post jabe na');
    assert.strictEqual(esent[1][1].edit.id, 'WA1');
    assert(esent[1][1].text.includes('please sobai'));
    // Purano post (record nai) edit -> ignore, duplicate na
    const old = await cw.processEditedChannelPost({ edited_channel_post: { message_id: 999,
        chat: { id: -1001, username: 'msknet0' }, text: 'Purano post edit hoilo ekhane' } }, edeps);
    assert.strictEqual(old.results[0].skipped, 'no-record');
    assert.strictEqual(esent.length, 2);
    // Media caption edit
    await cw.processChannelPost({ channel_post: { message_id: 51, chat: { id: -1001, username: 'msknet0' },
        photo: [{ file_id: 'big', file_size: 10 }],
        caption: 'Photo caption ekhane sobai dekhe nao please ekhoni' } }, edeps);
    const capKey = esent[2][1] && 'WA3';
    await cw.processEditedChannelPost({ edited_channel_post: { message_id: 51,
        chat: { id: -1001, username: 'msknet0' },
        photo: [{ file_id: 'big', file_size: 10 }],
        caption: 'Photo caption bodle gelo sobai dekhe nao please ekhoni' } }, edeps);
    assert.strictEqual(esent[3][1].edit.id, capKey);
    assert(esent[3][1].caption.includes('bodle gelo'));
    assert(!('image' in esent[3][1]), 'caption edit-e file abar jabe na');
    // Album: prottek file alada record, caption edit-e number thik thake
    const adeps = { ...edeps, noAlbumCollect: false, albumDelayMs: 20 };
    const mkD = (id, name, caption) => ({ channel_post: { message_id: id, media_group_id: 'g9',
        chat: { id: -1001, username: 'msknet0' },
        document: { file_id: 'f' + id, file_name: name, mime_type: 'application/octet-stream', file_size: 10 },
        ...(caption ? { caption } : {}) } });
    await cw.processChannelPost(mkD(61, 'b.dark'), adeps);
    await cw.processChannelPost(mkD(60, 'a.dark', 'Config file ready sobai Config : 1023-1024 Admin @MSKBro0'), adeps);
    await new Promise(res => setTimeout(res, 90));
    const albumSent = esent.slice(4);
    assert.strictEqual(albumSent.length, 2);
    await cw.processEditedChannelPost({ edited_channel_post: { message_id: 60,
        chat: { id: -1001, username: 'msknet0' },
        document: { file_id: 'f60', file_name: 'a.dark' },
        caption: 'Config file ready sobai Config : 1025-1026 Admin @MSKBro0' } }, edeps);
    const albEdit = esent[esent.length - 1][1];
    assert(albEdit.caption.includes('1025'), albEdit.caption);
    assert.strictEqual(albEdit.edit.id, 'WA5');
    // wiring: edited update polling-e ache
    // telegramControl wiring
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');
    for (const needle of ["'chanwa'", 'channel_post', 'edited_channel_post', "kind: 'chanwa-channel'", 'chanwa:groups:', 'chanwa:toggle:', 'chanwa:delyes:'])
        assert(src.includes(needle), 'missing ' + needle);
    assert(!src.includes('chanwa:test:') && !src.includes('🧪 Test'), 'Test button must be deleted');
    assert(src.includes("${i + 1}. ${m.enabled ? '🟢 ON' : '🔴 OFF'}"), 'mapping ON/OFF button serial missing');
    assert(!src.includes('`${i + 1}. 🗑️ Delete`'), 'serial once per row: Delete button must not repeat serial');
    assert(src.includes("tgApi(fetchImpl, token, 'getChat'"), 'channel name resolve missing');
    assert(src.includes('${page * PAGE + i + j + 1}. 👥 ${g.subject}'), 'group button serial+name missing');
    assert(!src.includes("text: String(page * PAGE"), 'group button serial-only must not return');
    console.log('check-channel-whatsapp PASS');
})().catch(e => { console.error(e); process.exit(1); });
