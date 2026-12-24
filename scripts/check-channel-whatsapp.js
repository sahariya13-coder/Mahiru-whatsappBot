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
    assert(sent[0][1].caption.includes('Offer ajke sesh') && sent[0][1].caption.includes('500'), 'AI chhata lekha bad, original jabe: ' + sent[0][1].caption);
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
    // AI 'high speed server' chhete dile strict gate original-i dibe
    assert.deepStrictEqual(alb, ['File by MSK\nConfig : 1023\nValidity 2 days high speed server',
        'File by MSK\nConfig : 1024\nValidity 2 days high speed server']);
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
    // MSK lekha age: LID-r naam na chinle WhatsApp mention faka dekhay
    // (Msk screenshot 2026-12-17), naam jeno sobsomoy dekha jay.
    assert.strictEqual(sentU[0][1].text, 'Admin : @999');
    assert.deepStrictEqual(sentU[0][1].mentions, ['999@lid']);
    await cw.sendPostToGroup(sockU, '111@g.us',
        { media: { type: 'document', buffer: Buffer.from([1]), mimetype: 'application/octet-stream', fileName: 'a.dark' } },
        'Config : 1023\nAdmin : @MSKBro0', { ownerJid: '999@lid' });
    assert.deepStrictEqual(sentU[1][1].mentions, ['999@lid']);
    assert(sentU[1][1].caption.includes('Admin : @999'), sentU[1][1].caption);
    // Admin:@MSKBro0 Telegram-e link (text_link) akare thakleo anchor
    // strip hobe na — strip hole Admin faka (Msk 2026-12-17 screenshot).
    // Tag thakbe, pore clickable owner mention hobe.
    const linkText = 'Config: 1027\nAdmin:@MSKBro0';
    const protLink = cw.protectTextLinks(linkText,
        [{ text: '@MSKBro0', url: 'https://t.me/MSKBro0', offset: linkText.indexOf('@MSKBro0'), length: 8 }]);
    assert.strictEqual(protLink.text, linkText);
    assert.strictEqual(cw.restoreTextLinks(protLink.text, protLink.links).text, linkText);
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

    // ---- Channel post edit -> WhatsApp post edit (no duplicate) ----
    const file2 = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cw2-')), 'm.json');
    const m2 = cw.addMapping({ channelUsername: 'msknet0', groupJid: '111@g.us', groupName: 'Test Group' }, file2).mapping;
    const sent2 = [], relayed = [];
    let waSeq = 0;
    // Live obostha: bot-er LID-o ache, kintu group PN-addressed
    // (member number diye dekha jay) — edit participant PN-i hote
    // hobe, LID gele client melate pare na, duplicate file ase.
    const sock2 = { user: { id: '8801000000000:3@s.whatsapp.net', lid: '999888777:3@lid' },
        groupMetadata: async () => ({ addressingMode: 'pn', participants: [
            { id: '8801000000000@s.whatsapp.net', lid: '999888777@lid' }] }),
        sendMessage: async (jid, payload) => {
            sent2.push([jid, payload]);
            const key = { remoteJid: jid, id: 'WA' + (++waSeq), fromMe: true };
            const message = payload.image ? { imageMessage: { caption: payload.caption, url: 'https://mmg.whatsapp.net/x', mediaKey: new Uint8Array([7,8,9]), fileSha256: Buffer.from([4,5,6]), jpegThumbnail: new Uint8Array([1]) } }
                : payload.document ? { documentMessage: { caption: payload.caption, fileName: payload.fileName } }
                : { conversation: payload.text };
            return { key, message };
        },
        relayMessage: async (jid, proto, opts) => { relayed.push([jid, proto]); } };
    const deps2 = { file: file2, getSock: () => sock2, token: 'T', noAlbumCollect: true,
        generateReply: async (o) => ({ ok: true, text: o.userText.replace('<<<POST>>>\n','').replace('\n<<<END>>>','') }),
        tgApi: async () => ({ file_path: 'photos/a.jpg' }),
        fetchImpl: async () => ({ ok: true, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }) };
    // text post -> mapping save -> edit -> protocol edit, no new send
    await cw.processChannelPost({ channel_post: { message_id: 31, chat: { id: -1001, username: 'msknet0' },
        text: 'Hello sobai, ajke notun update asche channel-e dekhe nao please' } }, deps2);
    assert.strictEqual(sent2.length, 1);
    const stored = cw.load(file2).posts[cw.postKeyOf(-1001, 31, m2.id)];
    assert(stored && stored.waKey.id === 'WA1' && stored.sender === '8801000000000@s.whatsapp.net', JSON.stringify(stored));
    const ed1 = await cw.processEditedChannelPost({ edited_channel_post: { message_id: 31,
        chat: { id: -1001, username: 'msknet0' },
        text: 'Hello sobai, ajke notun update asche channel-e dekhe nao please sobai' } }, deps2);
    assert.strictEqual(ed1.results[0].edited, 1, JSON.stringify(ed1));
    assert.strictEqual(sent2.length, 1, 'edit-e duplicate post jabe na');
    assert.strictEqual(relayed.length, 1);
    assert.strictEqual(relayed[0][1].protocolMessage.type, 14);
    assert.strictEqual(relayed[0][1].protocolMessage.key.id, 'WA1');
    assert(relayed[0][1].protocolMessage.editedMessage.conversation.includes('sobai'));
    // photo caption edit -> imageMessage caption bodlay, media proto thake
    await cw.processChannelPost({ channel_post: { message_id: 32, chat: { id: -1001, username: 'msknet0' },
        photo: [{ file_id: 'big', file_size: 100 }],
        caption: 'Offer ajke sesh dam 500 taka taratari order koro sobai mile' } }, deps2);
    const ed2 = await cw.processEditedChannelPost({ edited_channel_post: { message_id: 32,
        chat: { id: -1001, username: 'msknet0' },
        photo: [{ file_id: 'big', file_size: 100 }],
        caption: 'Offer ajke sesh dam 400 taka taratari order koro sobai mile' } }, deps2);
    assert.strictEqual(ed2.results[0].edited, 1, JSON.stringify(ed2));
    const imgEdit = relayed[relayed.length - 1][1].protocolMessage.editedMessage.imageMessage;
    assert(imgEdit.caption.includes('400') && imgEdit.url, JSON.stringify(imgEdit));
    // Restart simulation: record file theke load hole media proto-r byte
    // field asol Buffer-e revive hote hobe, na hole WhatsApp photo
    // caption edit reject/ignore kore (text edit hoy, photo hoy na).
    assert(imgEdit.mediaKey instanceof Uint8Array && Buffer.from(imgEdit.mediaKey).equals(Buffer.from([7,8,9])),
        'restart/load-er por mediaKey Buffer na: ' + JSON.stringify(imgEdit.mediaKey));
    assert(imgEdit.fileSha256 instanceof Uint8Array && Buffer.from(imgEdit.fileSha256).equals(Buffer.from([4,5,6])));
    const reloaded = cw.load(file2).posts[cw.postKeyOf(-1001, 32, m2.id)];
    assert(Buffer.isBuffer(reloaded.proto.imageMessage.mediaKey));
    // Purano record shape (numeric-key object) o revive hobe.
    assert(cw.reviveBytes({ mediaKey: { 0: 7, 1: 8 } }).mediaKey.equals(Buffer.from([7,8])));
    // question edit-eo AI uttor banabe na (guard fallback original)
    const depsQ = { ...deps2, generateReply: async () => ({ ok: true,
        text: 'Config use korte app khulo tarpor import kore connect koro tahole hobe sobar' }) };
    await cw.processEditedChannelPost({ edited_channel_post: { message_id: 31,
        chat: { id: -1001, username: 'msknet0' },
        text: 'Sobai bolo to, ei config ta kivabe use korte hoy? Keu janle janaba please' } }, depsQ);
    assert(relayed[relayed.length - 1][1].protocolMessage.editedMessage.conversation.includes('kivabe use korte hoy?'),
        'edit-e AI uttor banale original-i jabe');
    // unknown edited post -> skip, duplicate na
    const sentBefore = sent2.length, relayBefore = relayed.length;
    const edU = await cw.processEditedChannelPost({ edited_channel_post: { message_id: 999,
        chat: { id: -1001, username: 'msknet0' }, text: 'Age forward hoyni emon post edit hoise ekhane' } }, deps2);
    assert.strictEqual(edU.results[0].skipped, 'no-post-mapping');
    assert.strictEqual(sent2.length, sentBefore); assert.strictEqual(relayed.length, relayBefore);
    // album: caption edit -> prottek file nijer number-e edit
    const albumDeps2 = { ...deps2, noAlbumCollect: false, albumDelayMs: 30 };
    await cw.processChannelPost(mkDoc(41, 'a.dark',
        'File by MSK Apps Dark Tunnel Server VPS Validity 2 Days Config : 1023-1024 Admin @MSKBro0'), albumDeps2);
    await cw.processChannelPost(mkDoc(42, 'b.dark'), albumDeps2);
    await new Promise(res => setTimeout(res, 120));
    const relayBeforeAlbum = relayed.length;
    const edA = await cw.processEditedChannelPost({ edited_channel_post: { message_id: 41, media_group_id: 'g1',
        chat: { id: -1001, username: 'msknet0' },
        document: { file_id: 'f41', file_name: 'a.dark', mime_type: 'application/octet-stream', file_size: 10 },
        caption: 'File by MSK Apps Dark Tunnel Server VPS Validity 3 Days Config : 1025-1026 Admin @MSKBro0' } }, deps2);
    assert.strictEqual(edA.results[0].edited, 2, JSON.stringify(edA));
    const albEdits = relayed.slice(relayBeforeAlbum).map(r => r[1].protocolMessage.editedMessage.documentMessage.caption);
    assert(albEdits[0].includes('Config : 1025') && albEdits[1].includes('Config : 1026'), JSON.stringify(albEdits));
    // Group edit key-te participant + timestampMs (Msk 2026-12-19:
    // caption edit-e caption chara duplicate file): participant na
    // thakle WhatsApp client edit ager post-e melate pare na.
    for (const r of relayed.slice(relayBeforeAlbum)) {
        const pm = r[1].protocolMessage;
        assert.strictEqual(pm.key.participant, '8801000000000@s.whatsapp.net',
            'edit key participant: ' + JSON.stringify(pm.key));
        assert.strictEqual(pm.key.remoteJid, '111@g.us');
        assert(pm.timestampMs > 0, 'edit timestampMs thakbe');
    }
    // LID-addressed group-e participant LID-i jabe.
    const lidRelay = [];
    await cw.editWhatsAppPost(
        { user: { id: '8801000000000:3@s.whatsapp.net', lid: '999888777:3@lid' },
          groupMetadata: async () => ({ addressingMode: 'lid', participants: [
              { id: '999888777@lid', phoneNumber: '8801000000000@s.whatsapp.net' }] }),
          relayMessage: async (jid, msg) => { lidRelay.push(msg); } },
        { groupJid: '222@g.us', waKey: { id: 'WA9', remoteJid: '222@g.us' },
          sender: '8801000000000@s.whatsapp.net', senderLid: '999888777@lid',
          mediaType: 'document',
          proto: { documentMessage: { caption: 'purano caption', fileName: 'x.dark' } } },
        'notun caption', { file: file2 });
    assert.strictEqual(lidRelay[0].protocolMessage.key.participant, '999888777@lid',
        'LID group-e participant LID: ' + JSON.stringify(lidRelay[0].protocolMessage.key));
    assert.strictEqual(
        lidRelay[0].protocolMessage.editedMessage.documentMessage.caption, 'notun caption');
    // caption chara album file edit -> skip, duplicate na
    const edNoText = await cw.processEditedChannelPost({ edited_channel_post: { message_id: 42, media_group_id: 'g1',
        chat: { id: -1001, username: 'msknet0' },
        document: { file_id: 'f42', file_name: 'b.dark', mime_type: 'application/octet-stream', file_size: 10 } } }, deps2);
    assert.strictEqual(edNoText.results[0].skipped, 'no-text');
    // ---- Unofficial media edit: chobi bodle gele protocol edit-e notun image ----
    let mediaNotify = 0;
    const depsM = { ...deps2, notify: async () => { mediaNotify++; },
        prepareMedia: async (payload) => payload.document
            ? { documentMessage: { caption: payload.caption, fileName: payload.fileName,
                url: 'https://mmg.whatsapp.net/NEW', mediaKey: 'newkey', mimetype: payload.mimetype } }
            : payload.video
            ? { videoMessage: { caption: payload.caption,
                url: 'https://mmg.whatsapp.net/NEW', mediaKey: 'newkey', mimetype: payload.mimetype } }
            : { imageMessage: { caption: payload.caption,
                url: 'https://mmg.whatsapp.net/NEW', mediaKey: 'newkey', mimetype: 'image/jpeg' } } };
    await cw.processChannelPost({ channel_post: { message_id: 51, chat: { id: -1001, username: 'msknet0' },
        photo: [{ file_id: 'old51', file_unique_id: 'u-old51', file_size: 100 }],
        caption: 'Offer ajke sesh dam 500 taka taratari order koro sobai mile' } }, depsM);
    mediaNotify = 0;
    const sentBeforeM = sent2.length, relayBeforeM = relayed.length;
    const edM = await cw.processEditedChannelPost({ edited_channel_post: { message_id: 51,
        chat: { id: -1001, username: 'msknet0' },
        photo: [{ file_id: 'new51', file_unique_id: 'u-new51', file_size: 120 }],
        caption: 'Offer ajke sesh dam 400 taka taratari order koro sobai mile' } }, depsM);
    assert.strictEqual(edM.results[0].edited, 1, JSON.stringify(edM));
    assert.deepStrictEqual(edM.results[0].modes, ['unofficial-media-edit'], JSON.stringify(edM));
    assert.strictEqual(sent2.length, sentBeforeM, 'media edit-e duplicate post jabe na');
    assert.strictEqual(relayed.length, relayBeforeM + 1);
    const mediaEdit = relayed[relayed.length - 1][1].protocolMessage;
    assert.strictEqual(mediaEdit.type, 14);
    assert.strictEqual(mediaEdit.editedMessage.imageMessage.url, 'https://mmg.whatsapp.net/NEW');
    assert(mediaEdit.editedMessage.imageMessage.caption.includes('400'));
    const storedM = cw.load(file2).posts[cw.postKeyOf(-1001, 51, m2.id)];
    assert.strictEqual(storedM.tgFileUniqueId, 'u-new51', JSON.stringify(storedM));
    assert.strictEqual(storedM.proto.imageMessage.url, 'https://mmg.whatsapp.net/NEW');
    assert.strictEqual(mediaNotify, 0, 'media edit-e user-facing extra message na, shudhu log');
    // same chobi abar edit (caption only) -> unofficial path na, caption edit
    const edM2 = await cw.processEditedChannelPost({ edited_channel_post: { message_id: 51,
        chat: { id: -1001, username: 'msknet0' },
        photo: [{ file_id: 'new51', file_unique_id: 'u-new51', file_size: 120 }],
        caption: 'Offer ajke sesh dam 300 taka taratari order koro sobai mile' } }, depsM);
    assert.deepStrictEqual(edM2.results[0].modes, ['protocol-edit'], JSON.stringify(edM2));
    assert.strictEqual(mediaNotify, 1, 'caption-only edit-e ager notice-i thakbe'); mediaNotify = 0;
    // protocol media edit reject hole: post delete NA, notun post NA —
    // purano post-i thakbe, shudhu caption edit hobe (Msk correction)
    await cw.processChannelPost({ channel_post: { message_id: 52, chat: { id: -1001, username: 'msknet0' },
        photo: [{ file_id: 'old52', file_unique_id: 'u-old52', file_size: 100 }],
        caption: 'Offer ajke sesh dam 500 taka taratari order koro sobai mile' } }, depsM);
    const origRelay = sock2.relayMessage;
    let relayCalls = 0;
    sock2.relayMessage = async (...a) => {
        relayCalls++;
        if (relayCalls === 1) throw new Error('server reject media edit');
        return origRelay(...a);
    };
    const sentBeforeF = sent2.length, relayBeforeF = relayed.length;
    const edF = await cw.processEditedChannelPost({ edited_channel_post: { message_id: 52,
        chat: { id: -1001, username: 'msknet0' },
        photo: [{ file_id: 'new52', file_unique_id: 'u-new52', file_size: 120 }],
        caption: 'Offer ajke sesh dam 400 taka taratari order koro sobai mile' } }, depsM);
    sock2.relayMessage = origRelay;
    assert.deepStrictEqual(edF.results[0].modes, ['caption-edit-media-kept'], JSON.stringify(edF));
    assert.strictEqual(sent2.length, sentBeforeF, 'delete/notun post kichui jabe na');
    assert(!sent2.slice(sentBeforeF).some(x => x[1].delete), 'post delete hobe na');
    assert.strictEqual(relayed.length, relayBeforeF + 1, 'caption edit relay hobe');
    const capEdit = relayed[relayed.length - 1][1].protocolMessage;
    assert(capEdit.editedMessage.imageMessage.caption.includes('400'), 'caption update hobe');
    assert(!String(capEdit.editedMessage.imageMessage.url || '').includes('NEW'), 'purano chobi-i thakbe');
    const storedF = cw.load(file2).posts[cw.postKeyOf(-1001, 52, m2.id)];
    assert.strictEqual(storedF.tgFileUniqueId, 'u-old52', 'media apply na hole tg id puranotai, porer edit-e abar try');

    // Album caption-char file-e shudhu media bodol: shudhu oi item edit,
    // purano sajano caption (nijer number) thakbe, sibling caption muche na.
    mediaNotify = 0;
    const sentBeforeAlb = sent2.length, relayBeforeAlb = relayed.length;
    const edAlb = await cw.processEditedChannelPost({ edited_channel_post: { message_id: 42, media_group_id: 'g1',
        chat: { id: -1001, username: 'msknet0' },
        document: { file_id: 'f42-new', file_unique_id: 'u-f42-new', file_name: 'b.dark',
            mime_type: 'application/octet-stream', file_size: 10 } } }, depsM);
    assert.deepStrictEqual(edAlb.results[0].modes, ['unofficial-media-edit'], JSON.stringify(edAlb));
    assert.strictEqual(sent2.length, sentBeforeAlb, 'album media edit-e duplicate/delete post na');
    assert.strictEqual(relayed.length, relayBeforeAlb + 1, 'album-e shudhu edited item, sibling-e hat na');
    const albEdit = relayed[relayed.length - 1][1].protocolMessage.editedMessage.documentMessage;
    assert(albEdit.caption.includes('Config : 1026') && albEdit.url.includes('NEW'),
        'purano caption + notun media: ' + JSON.stringify(albEdit));
    const stored42 = cw.load(file2).posts[cw.postKeyOf(-1001, 42, m2.id)];
    assert.strictEqual(stored42.tgFileUniqueId, 'u-f42-new');
    assert(stored42.rawText.includes('Config'), 'media-only edit-e rawText muche jabe na');
    assert.strictEqual(mediaNotify, 0, 'album media edit-eo extra message na');
    // Album media-only fail: purano post hubuhu, caption relay-o na, delete na.
    let relayCalls2 = 0;
    sock2.relayMessage = async (...a) => {
        relayCalls2++;
        if (relayCalls2 === 1) throw new Error('server reject media edit');
        return origRelay(...a);
    };
    const relayBeforeAlbF = relayed.length;
    const edAlbF = await cw.processEditedChannelPost({ edited_channel_post: { message_id: 42, media_group_id: 'g1',
        chat: { id: -1001, username: 'msknet0' },
        document: { file_id: 'f42-new2', file_unique_id: 'u-f42-new2', file_name: 'b.dark',
            mime_type: 'application/octet-stream', file_size: 10 } } }, depsM);
    sock2.relayMessage = origRelay;
    assert.deepStrictEqual(edAlbF.results[0].modes, ['media-edit-failed-kept-old'], JSON.stringify(edAlbF));
    assert.strictEqual(edAlbF.results[0].edited, 0);
    assert.strictEqual(relayed.length, relayBeforeAlbF, 'fail hole caption relay-o na, purano post-i');
    assert(!sent2.slice(sentBeforeAlb).some(x => x[1].delete), 'album fail-eo delete na');
    assert.strictEqual(cw.load(file2).posts[cw.postKeyOf(-1001, 42, m2.id)].tgFileUniqueId, 'u-f42-new',
        'media apply na hole tg id puranotai, porer edit-e abar try');
    // code-e nijer 15-minute edit limit nai: onek purano post-eo edit try hobe
    const chanSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'channelToWhatsApp.js'), 'utf8');
    assert(!/15\s*\*\s*60|900000|editWindow|EDIT_LIMIT/.test(chanSrc), '15-min limit code-e thakbe na');
    // Mapping record cap 500 (Msk 2026-12-15): beshi hole purano trim, latest 500 thake
    assert.strictEqual(cw.POST_RECORD_CAP, 500, 'cap 500 hote hobe');
    const capData = { posts: {} };
    for (let i = 0; i < 520; i++) capData.posts['k' + i] = { ts: i };
    cw.prunePosts(capData);
    assert.strictEqual(Object.keys(capData.posts).length, 500, 'trim-er por 500ta thakbe');
    assert(!capData.posts.k0 && !capData.posts.k19 && capData.posts.k20 && capData.posts.k519,
        'sobcheye purano 20ta bad, latest 500 thakbe');
    // telegramControl wiring
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');
    for (const needle of ["'chanwa'", 'channel_post', 'edited_channel_post', 'processEditedChannelPost', "kind: 'chanwa-channel'", 'chanwa:groups:', 'chanwa:toggle:', 'chanwa:delyes:'])
        assert(src.includes(needle), 'missing ' + needle);
    assert(!src.includes('chanwa:test:') && !src.includes('🧪 Test'), 'Test button must be deleted');
    assert(src.includes("${i + 1}. ${m.enabled ? '🟢 ON' : '🔴 OFF'}"), 'mapping ON/OFF button serial missing');
    assert(src.includes("{ text: '🗑️ Delete', callback_data: 'chanwa:del:'"), 'serial once per row: mapping Delete button must not repeat serial');
    assert(src.includes("tgApi(fetchImpl, token, 'getChat'"), 'channel name resolve missing');
    assert(src.includes('${page * PAGE + i + j + 1}. 👥 ${g.subject}'), 'group button serial+name missing');
    assert(!src.includes("text: String(page * PAGE"), 'group button serial-only must not return');
    // Report-e ke post korche + ki post hoiche (Msk 2026-12-15)
    assert.strictEqual(cw.postAuthor({ author_signature: 'MSK', chat: { id: -1001 } }), 'MSK');
    assert.strictEqual(cw.postAuthor({ from: { id: 5, username: 'someone' }, chat: { id: -1001 } }), '@someone');
    assert(cw.postAuthor({ from: { id: -1001, is_bot: true }, chat: { id: -1001 } }).includes('signature off'),
        'signature off hole guess na, soja bolbe');
    const rep = cw.channelReportText({ title: '📣 Channel post WhatsApp group-এ গেছে',
        mapping: { channelTitle: 'MSK CONFIG', groupName: 'Bot test' },
        msg: { author_signature: 'MSK', chat: { id: -1001 }, date: 1765732800 },
        posts: [{ text: 'Config 1023 ready', media: { type: 'document', fileName: 'a.dark' } },
                { text: '', media: { type: 'image' } }] });
    for (const needle of ['কে post করছে: MSK', 'কি post হইছে', 'Config 1023 ready', 'a.dark',
        'MSK CONFIG', 'Bot test', '🕐']) assert(rep.includes(needle), 'report missing ' + needle + '\n' + rep);
    assert(/🕐 \d{1,2} [A-Z][a-z]{2} \d{4}, \d{1,2}:\d{2} (AM|PM)/.test(rep), 'Dhaka simple date: ' + rep);
    // End-to-end: notify report-e author + post content jabe
    const reports = [];
    const repFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-rep-')), 'm.json');
    cw.addMapping({ channelUsername: 'msknet0', groupJid: '111@g.us', groupName: 'Bot test' }, repFile);
    await cw.processChannelPost({ channel_post: { message_id: 99, author_signature: 'MSK',
        chat: { id: -1001, username: 'msknet0', title: 'MSK' },
        text: 'Notun post report test, sobai dekhe nao please ekhoni' } },
        { ...deps, file: repFile, notify: async (t) => { reports.push(t); } });
    assert(reports.length === 1 && reports[0].includes('কে post করছে: MSK') &&
        reports[0].includes('Notun post report test'), JSON.stringify(reports));

    // Reply post -> WhatsApp-e ager post quote (Msk 2026-12-15)
    const qFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-q-')), 'm.json');
    cw.addMapping({ channelUsername: 'msknet0', groupJid: '111@g.us', groupName: 'Bot test' }, qFile);
    const qSent = [];
    const qSock = { user: { id: '8801:5@s.whatsapp.net', lid: '777:5@lid' },
        sendMessage: async (jid, payload, opts) => { qSent.push([jid, payload, opts]);
            const id = 'WA' + qSent.length;
            return { key: { id, remoteJid: jid, fromMe: true },
                message: { conversation: payload.text || payload.caption || '' } }; } };
    const qDeps = { ...deps, file: qFile, getSock: () => qSock };
    await cw.processChannelPost({ channel_post: { message_id: 201,
        chat: { id: -1001, username: 'msknet0' }, text: 'Ager post ekhane' } }, qDeps);
    assert(!qSent[0][2]?.quoted, 'normal post-e quote na');
    await cw.processChannelPost({ channel_post: { message_id: 202,
        chat: { id: -1001, username: 'msknet0' }, text: 'Reply post eta',
        reply_to_message: { message_id: 201, chat: { id: -1001 } } } }, qDeps);
    assert.strictEqual(qSent[1][2]?.quoted?.key?.id, 'WA1', JSON.stringify(qSent[1][2]));
    assert.strictEqual(qSent[1][2].quoted.key.participant, '777@lid');
    assert.strictEqual(qSent[1][2].quoted.message.conversation, 'Ager post ekhane');
    const qData = cw.load(qFile);
    const qRec = Object.values(qData.posts).find(e => e.messageId === 202);
    assert.strictEqual(qRec.replyQuote.stanzaId, 'WA1', 'edit-er jonno replyQuote save');
    // Ager record na thakle plain post, hariye jabe na
    await cw.processChannelPost({ channel_post: { message_id: 203,
        chat: { id: -1001, username: 'msknet0' }, text: 'Record chara reply',
        reply_to_message: { message_id: 999, chat: { id: -1001 } } } }, qDeps);
    assert(!qSent[2][2]?.quoted, 'record na thakle quote na, plain jabe');
    // Button post-eo quote context interactive-e thakbe
    const qRelayed = [];
    const bSock = { user: { id: '8801@s.whatsapp.net' },
        relayMessage: async (jid, msg, opts) => { qRelayed.push([jid, msg, opts]); },
        sendMessage: async () => { throw new Error('button path expected'); } };
    await cw.sendPostToGroup(bSock, '111@g.us', { media: null }, 'Set-up video',
        { file: qFile, quoted: qSent[1][2].quoted });
    const inter = qRelayed[0][1].viewOnceMessage.message.interactiveMessage;
    assert.strictEqual(inter.contextInfo.stanzaId, 'WA1', JSON.stringify(inter.contextInfo));
    // Reply post edit holeo quote thakbe
    const editRelay = [];
    await cw.editWhatsAppPost({ user: { id: '8801@s.whatsapp.net', lid: '777@lid' },
        groupMetadata: async () => ({ addressingMode: 'pn', participants: [{ id: '8801@s.whatsapp.net', lid: '777@lid' }] }),
        relayMessage: async (jid, msg) => { editRelay.push(msg); } },
        { ...qRec, proto: { conversation: 'Reply post eta' } }, 'Reply post bodleche', { file: qFile });
    assert.strictEqual(editRelay[0].protocolMessage.editedMessage.extendedTextMessage.contextInfo.stanzaId, 'WA1');

    // Delete sync (Msk 2026-12-16): TG post delete -> WA post delete.
    const dFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-del-')), 'm.json');
    cw.addMapping({ channelUsername: 'msknet0', groupJid: '111@g.us', groupName: 'Bot test' }, dFile);
    const dSent = [], dDeleted = [], dNotes = [];
    const dSock = { user: { id: '8801:5@s.whatsapp.net', lid: '777:5@lid' },
        groupMetadata: async () => ({ addressingMode: 'pn', participants: [{ id: '8801@s.whatsapp.net', lid: '777@lid' }] }),
        sendMessage: async (jid, payload) => {
            if (payload.delete) { dDeleted.push([jid, payload.delete]); return {}; }
            dSent.push([jid, payload]);
            return { key: { id: 'WAD' + dSent.length, remoteJid: jid, fromMe: true },
                message: { conversation: payload.text || '' } }; } };
    const dDeps = { ...deps, file: dFile, getSock: () => dSock, probeDelayMs: 0,
        notify: async (t) => { dNotes.push(t); } };
    await cw.processChannelPost({ channel_post: { message_id: 301,
        chat: { id: -1001, username: 'msknet0' }, text: 'Delete hobe ei post' } }, dDeps);
    await cw.processChannelPost({ channel_post: { message_id: 302,
        chat: { id: -1001, username: 'msknet0' }, text: 'Thakbe ei post' } }, dDeps);
    assert.strictEqual(Object.keys(cw.load(dFile).posts).length, 2);
    // Reaction probe: 301 not found (definitive), 302 exists.
    const tgApiProbe = async (f, tok, method, body) => {
        assert.strictEqual(method, 'setMessageReaction');
        if (body.message_id === 301) throw new Error('Bad Request: message to react not found');
        return true;
    };
    let dr = await cw.checkChannelPostDeletes({ ...dDeps, tgApi: tgApiProbe, token: 'x' });
    assert.strictEqual(dr.deleted, 1, JSON.stringify(dr));
    assert.strictEqual(dDeleted.length, 1);
    assert.strictEqual(dDeleted[0][1].id, 'WAD1');
    assert.strictEqual(dDeleted[0][1].fromMe, true);
    assert.strictEqual(Object.keys(cw.load(dFile).posts).length, 1, 'record sore geche');
    assert(dNotes.some(t => t.includes('delete hoise')), JSON.stringify(dNotes));
    // Abar check: thaka post delete hobe na.
    dr = await cw.checkChannelPostDeletes({ ...dDeps, tgApi: tgApiProbe, token: 'x' });
    assert.strictEqual(dr.deleted, 0);
    assert.strictEqual(dDeleted.length, 1);
    // Embed miss 1 bar-e delete na, 2 bar-e delete (bhul delete rokkha).
    const embedMiss = async () => ({ ok: true,
        text: async () => '<div class="tgme_widget_message_error">Post not found</div>' });
    const reactionOff = async () => { throw new Error('Bad Request: REACTION_INVALID'); };
    dr = await cw.checkChannelPostDeletes({ ...dDeps, tgApi: reactionOff, token: 'x', fetchImpl: embedMiss });
    assert.strictEqual(dr.deleted, 0, '1 miss-e delete na');
    dr = await cw.checkChannelPostDeletes({ ...dDeps, tgApi: reactionOff, token: 'x', fetchImpl: embedMiss });
    assert.strictEqual(dr.deleted, 1, '2 miss-e delete');
    assert.strictEqual(dDeleted[1][1].id, 'WAD2');
    assert.strictEqual(Object.keys(cw.load(dFile).posts).length, 0);
    // Unknown probe (network fail) -> delete na.
    await cw.processChannelPost({ channel_post: { message_id: 303,
        chat: { id: -1001, username: 'msknet0' }, text: 'Unknown probe post' } }, dDeps);
    dr = await cw.checkChannelPostDeletes({ ...dDeps, tgApi: reactionOff, token: 'x',
        fetchImpl: async () => { throw new Error('network'); } });
    assert.strictEqual(dr.deleted, 0);
    assert.strictEqual(Object.keys(cw.load(dFile).posts).length, 1);

    // Replay + AI verbatim (Msk 2026-12-16): kalke-r post ajke abar,
    // image thik caption invent. Content dedupe + edit guard + AI guard.
    const invLong = await cw.aiArrange(
        'Notun server asche sobai speed onek valo hobe ekhon theke config ready ache download kore nao taratari sobai mile ekhoni please janaba',
        { generateReply: async () => ({ ok: true, text: '*Notun server asche sobai*\nSpeed onek valo hobe karon bandwidth bariyechi gaming smooth cholbe config ready ache download kore nao taratari' }) });
    assert.strictEqual(invLong,
        'Notun server asche sobai speed onek valo hobe ekhon theke config ready ache download kore nao taratari sobai mile ekhoni please janaba',
        'lomba post-e olpo notun shobdo jog korleo original: ' + invLong);
    const rpFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-rp-')), 'm.json');
    cw.addMapping({ channelUsername: 'msknet0', groupJid: '111@g.us', groupName: 'Bot test' }, rpFile);
    const rpSent = [], rpRelay = [];
    const rpSock = { user: { id: '8801:5@s.whatsapp.net', lid: '777:5@lid' },
        groupMetadata: async () => ({ addressingMode: 'pn', participants: [{ id: '8801@s.whatsapp.net', lid: '777@lid' }] }),
        sendMessage: async (jid, payload) => { rpSent.push([jid, payload]);
            return { key: { id: 'WAR' + rpSent.length, remoteJid: jid, fromMe: true },
                message: { conversation: payload.text || payload.caption || '' } }; },
        relayMessage: async (jid, msg) => { rpRelay.push([jid, msg]); } };
    const rpDeps = { ...deps, file: rpFile, getSock: () => rpSock,
        generateReply: async (o) => ({ ok: true, text: o.userText.replace('<<<POST>>>\n', '').replace('\n<<<END>>>', '') }) };
    const nowSec = Math.floor(Date.now() / 1000);
    const rpText = 'Config ready ache sobai nao validity dui din speed valo hobe';
    let rp = await cw.processChannelPost({ channel_post: { message_id: 401, date: nowSec,
        chat: { id: -1001, username: 'msknet0' }, text: rpText } }, rpDeps);
    assert(rp.results[0].sent, JSON.stringify(rp));
    // Tarikh+somoy system (Msk 2026-12-16): ek-i content notun
    // message_id + notun date-e nije abar dile JABE, ghonta guard nai
    const rpNotes = [];
    const rpDepsN = { ...rpDeps, notify: async (t) => { rpNotes.push(t); } };
    rp = await cw.processChannelPost({ channel_post: { message_id: 402, date: nowSec + 60,
        chat: { id: -1001, username: 'msknet0' }, text: rpText } }, rpDepsN);
    assert(rp.results[0].sent, 'ek-i lekha alada somoye abar dile jabe: ' + JSON.stringify(rp));
    assert.strictEqual(rpSent.length, 2);
    // Ek-i post replay (ek-i message_id + ek-i date): skip + notice
    rp = await cw.processChannelPost({ channel_post: { message_id: 402, date: nowSec + 60,
        chat: { id: -1001, username: 'msknet0' }, text: rpText } }, rpDepsN);
    assert.strictEqual(rp.results[0].skipped, 'duplicate', JSON.stringify(rp));
    assert.strictEqual(rpSent.length, 2);
    assert(rpNotes.some(t => t.includes('skip hoise') && /\d{1,2} [A-Z][a-z]{2} \d{4}, \d{1,2}:\d{2} (AM|PM)/.test(t)),
        'skip notice-e tarikh+somoy thakbe: ' + JSON.stringify(rpNotes));
    // Alada content notun post jabe
    rp = await cw.processChannelPost({ channel_post: { message_id: 403, date: nowSec,
        chat: { id: -1001, username: 'msknet0' }, text: 'Ekdom alada notun post ekhane sobai dekho' } }, rpDeps);
    assert(rp.results[0].sent, JSON.stringify(rp));
    // Purano date replay stale skip
    rp = await cw.processChannelPost({ channel_post: { message_id: 404, date: nowSec - 11 * 3600,
        chat: { id: -1001, username: 'msknet0' }, text: 'Purano replay post ekhane asha uchit na' } }, rpDeps);
    assert.strictEqual(rp.skipped, 'stale-replay', JSON.stringify(rp));
    assert.strictEqual(rpSent.length, 3);
    // Edited unchanged: relay hobe na (plain duplicate-er path bondho)
    let ed = await cw.processEditedChannelPost({ edited_channel_post: { message_id: 401,
        date: nowSec - 3600, edit_date: nowSec,
        chat: { id: -1001, username: 'msknet0' }, text: rpText } }, rpDeps);
    assert.strictEqual(ed.results[0].skipped, 'unchanged-edit', JSON.stringify(ed));
    assert.strictEqual(rpRelay.length, 0);
    // Edited bodleche: ekbar edit, ek-i edit_date abar asle skip
    const edUpd = { edited_channel_post: { message_id: 401, date: nowSec - 3600,
        edit_date: nowSec + 10, chat: { id: -1001, username: 'msknet0' },
        text: 'Config ready ache sobai nao validity tin din speed valo hobe' } };
    ed = await cw.processEditedChannelPost(edUpd, rpDeps);
    assert.strictEqual(ed.results[0].edited, 1, JSON.stringify(ed));
    assert.strictEqual(rpRelay.length, 1);
    ed = await cw.processEditedChannelPost(edUpd, rpDeps);
    assert.strictEqual(ed.results[0].skipped, 'duplicate-edit', JSON.stringify(ed));
    assert.strictEqual(rpRelay.length, 1);
    // Purano edit_date replay skip
    ed = await cw.processEditedChannelPost({ edited_channel_post: { message_id: 401,
        date: nowSec - 3600, edit_date: nowSec - 11 * 3600,
        chat: { id: -1001, username: 'msknet0' },
        text: 'Config ready ache sobai nao validity char din speed valo hobe' } }, rpDeps);
    assert.strictEqual(ed.results[0].skipped, 'stale-edit', JSON.stringify(ed));
    assert.strictEqual(rpRelay.length, 1);

    // Send fail hole claim release: ek-i post abar asle jabe
    let failOnce = true;
    const failSock = { user: rpSock.user, groupMetadata: rpSock.groupMetadata,
        sendMessage: async (jid, payload) => { if (failOnce) { failOnce = false; throw new Error('send fail test'); }
            return rpSock.sendMessage(jid, payload); },
        relayMessage: rpSock.relayMessage };
    const failDeps = { ...rpDeps, getSock: () => failSock };
    const failUpd = { channel_post: { message_id: 405, date: nowSec + 120,
        chat: { id: -1001, username: 'msknet0' }, text: 'Fail hole abar jabe ei post-ta ekhon' } };
    rp = await cw.processChannelPost(failUpd, failDeps);
    assert(rp.results[0].error, JSON.stringify(rp));
    rp = await cw.processChannelPost(failUpd, failDeps);
    assert(rp.results[0].sent, 'fail-er por claim release, retry jabe: ' + JSON.stringify(rp));

    // Subbot chanwa (Msk 2026-12-17): prottek sub-er data alada
    // file-e (data/sub-<slot>/channelToWhatsApp.json), main file-e
    // haat na; scoped default-o oi file-i.
    {
        const botScope = require('../lib/botScope');
        assert(cw.fileForScope('main').endsWith(path.join('data', 'channelToWhatsApp.json')));
        assert(cw.fileForScope('sub:7').endsWith(path.join('data', 'sub-7', 'channelToWhatsApp.json')));
        const slot = 987654;
        const subFile = cw.fileForScope('sub:' + slot);
        try {
            const mainBefore = fs.existsSync(cw.FILE) ? fs.readFileSync(cw.FILE, 'utf8') : null;
            botScope.runWithScope('sub:' + slot, () => {
                assert.strictEqual(cw.scopedFile(), subFile);
                const r = cw.addMapping({ channelUsername: 'subchan', groupJid: '999@g.us', groupName: 'Sub Group' });
                assert(r.ok, JSON.stringify(r));
                assert.strictEqual(cw.listMappings().length, 1);
            });
            assert(fs.existsSync(subFile), 'sub file alada toiri hobe');
            assert(!cw.listMappings().some(m => m.channelUsername === 'subchan'),
                'main mapping-e sub-er ta asbe na');
            const mainAfter = fs.existsSync(cw.FILE) ? fs.readFileSync(cw.FILE, 'utf8') : null;
            assert.strictEqual(mainAfter, mainBefore, 'main data file-e haat porbe na');
        } finally { fs.rmSync(path.dirname(subFile), { recursive: true, force: true }); }
    }

    // Main+sub album duplicate (Msk 2026-12-18 screenshot: LM
    // Network-e ek-i file duibar): album collector key-te scope/file
    // chilo na, main+sub ek-i channel map thakle duita scope-er album
    // ek collector-e mishe main group-e prottek file duibar jeto.
    // Ekhon: alada group hole prottek group-e ekbar, ek-i group hole
    // sob miliye ekbar, ek-i scope-e redelivery holeo ekbar.
    {
        const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-dup-'));
        const mainFile = path.join(base, 'channelToWhatsApp.json');
        const subFile = path.join(base, 'sub-2', 'channelToWhatsApp.json');
        cw.addMapping({ channelUsername: 'msknet0', groupJid: '111@g.us', groupName: 'LM' }, mainFile);
        cw.addMapping({ channelUsername: 'msknet0', groupJid: '222@g.us', groupName: 'Sub Group' }, subFile);
        const sentD = [];
        const sockD = { sendMessage: async (jid, payload) => { sentD.push([jid, payload.fileName]);
            return { key: { id: 'WAD' + sentD.length, remoteJid: jid, fromMe: true },
                message: { documentMessage: { caption: payload.caption || '' } } }; } };
        const depsD = (f) => ({ file: f, getSock: () => sockD, token: 'T', albumDelayMs: 30,
            generateReply: async (o) => ({ ok: true, text: o.userText.replace('<<<POST>>>\n', '').replace('\n<<<END>>>', '') }),
            tgApi: async () => ({ file_path: 'docs/a.dark' }),
            fetchImpl: async () => ({ ok: true, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }) });
        const mkD = (id, name, caption) => ({ channel_post: { message_id: id, media_group_id: 'gdup',
            date: Math.floor(Date.now() / 1000), chat: { id: -1001, username: 'msknet0' },
            document: { file_id: 'fd' + id, file_unique_id: 'ud' + id, file_name: name,
                mime_type: 'application/octet-stream', file_size: 10 },
            ...(caption ? { caption } : {}) } });
        // Dispatch loop-er moto: main scope, tarpor sub scope, ek-i album.
        // Majhe main-e redelivery-o (ek-i update abar).
        await cw.processChannelPost(mkD(501, 'a.dark', 'File by MSK Config : 1032 Admin @MSKBro0'), depsD(mainFile));
        await cw.processChannelPost(mkD(502, 'b.dark'), depsD(mainFile));
        await cw.processChannelPost(mkD(501, 'a.dark', 'File by MSK Config : 1032 Admin @MSKBro0'), depsD(mainFile));
        await cw.processChannelPost(mkD(501, 'a.dark', 'File by MSK Config : 1032 Admin @MSKBro0'), depsD(subFile));
        await cw.processChannelPost(mkD(502, 'b.dark'), depsD(subFile));
        await new Promise(r => setTimeout(r, 250));
        assert.deepStrictEqual(sentD.filter(x => x[0] === '111@g.us').map(x => x[1]), ['a.dark', 'b.dark'],
            'main group-e prottek file ekbar-i: ' + JSON.stringify(sentD));
        assert.deepStrictEqual(sentD.filter(x => x[0] === '222@g.us').map(x => x[1]), ['a.dark', 'b.dark'],
            'sub group-eo prottek file ekbar-i: ' + JSON.stringify(sentD));
        // Ek-i group-e main+sub map: sob miliye ekbar-i jabe.
        const base2 = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-dup2-'));
        const mainFile2 = path.join(base2, 'channelToWhatsApp.json');
        const subFile2 = path.join(base2, 'sub-3', 'channelToWhatsApp.json');
        cw.addMapping({ channelUsername: 'msknet0', groupJid: '111@g.us', groupName: 'LM' }, mainFile2);
        cw.addMapping({ channelUsername: 'msknet0', groupJid: '111@g.us', groupName: 'LM' }, subFile2);
        sentD.length = 0;
        await cw.processChannelPost(mkD(601, 'a.dark', 'File by MSK Config : 1032 Admin @MSKBro0'), depsD(mainFile2));
        await cw.processChannelPost(mkD(602, 'b.dark'), depsD(mainFile2));
        await cw.processChannelPost(mkD(601, 'a.dark', 'File by MSK Config : 1032 Admin @MSKBro0'), depsD(subFile2));
        await cw.processChannelPost(mkD(602, 'b.dark'), depsD(subFile2));
        await new Promise(r => setTimeout(r, 250));
        assert.deepStrictEqual(sentD.map(x => x[1]), ['a.dark', 'b.dark'],
            'ek-i group-e main+sub miliye ekbar-i: ' + JSON.stringify(sentD));
    }


    // Main-er bhitore duplicate (Msk 2026-12-18 22:02/22:03, sub-e
    // channel nai): album unchanged edit (delete-check probe proti
    // minute) relay hobe na, duplicate mapping ek group-e ekbar,
    // in-flight redelivery skip, ek-i file alada message_id-teo skip.
    {
        const base3 = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-main-dup-'));
        const f3 = path.join(base3, 'channelToWhatsApp.json');
        cw.addMapping({ channelUsername: 'msknet0', groupJid: '111@g.us', groupName: 'LM' }, f3);
        // Ek-i group alada JID format-e duplicate mapping (haate file-e)
        const d3 = cw.load(f3);
        d3.mappings.push({ id: 'cwDupMap', channelId: '-1001', channelUsername: 'msknet0',
            channelTitle: '', groupJid: '111:5@g.us', groupName: 'LM', enabled: true, createdAt: Date.now() });
        cw.save(d3, f3);
        assert.strictEqual(cw.matchMappings({ id: -1001, username: 'msknet0' }, f3).length, 1,
            'ek-i group-e duplicate mapping ekta-i cholbe');
        const sent3 = [], relay3 = [];
        const sock3 = { user: { id: '8801:5@s.whatsapp.net', lid: '777:5@lid' },
            groupMetadata: async () => ({ addressingMode: 'pn', participants: [{ id: '8801@s.whatsapp.net', lid: '777@lid' }] }),
            sendMessage: async (jid, payload) => { sent3.push([jid, payload.fileName]);
                return { key: { id: 'WA3' + sent3.length, remoteJid: jid, fromMe: true },
                    message: { documentMessage: { caption: payload.caption || '' } } }; },
            relayMessage: async (jid, msg) => { relay3.push([jid, msg]); } };
        const deps3 = { file: f3, getSock: () => sock3, token: 'T', albumDelayMs: 40,
            generateReply: async (o) => ({ ok: true, text: o.userText.replace('<<<POST>>>\n', '').replace('\n<<<END>>>', '') }),
            tgApi: async () => ({ file_path: 'docs/a.dark' }),
            fetchImpl: async () => ({ ok: true, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }) };
        const now3 = Math.floor(Date.now() / 1000);
        const cap3 = 'File by MSK Apps Dark Tunnel Server VPS Validity 2 Days Config : 1034 Admin @MSKBro0';
        const mk3 = (id, name, caption) => ({ channel_post: { message_id: id, media_group_id: 'gmain',
            date: now3, chat: { id: -1001, username: 'msknet0' },
            document: { file_id: 'fd' + id, file_unique_id: 'ud' + id, file_name: name,
                mime_type: 'application/octet-stream', file_size: 10 },
            ...(caption ? { caption } : {}) } });
        await cw.processChannelPost(mk3(701, 'Ryze Bypass .dark', cap3), deps3);
        // In-flight obosthay ek-i message abar (redelivery) skip
        const inflight = await cw.processChannelPost(mk3(701, 'Ryze Bypass .dark', cap3), deps3);
        assert.strictEqual(inflight.skipped, 'duplicate-inflight', JSON.stringify(inflight));
        await cw.processChannelPost(mk3(702, 'Robi Airtel Bypass .dark'), deps3);
        await new Promise(r => setTimeout(r, 300));
        assert.deepStrictEqual(sent3.map(x => x[1]), ['Ryze Bypass .dark', 'Robi Airtel Bypass .dark'],
            'album prottek file ekbar-i: ' + JSON.stringify(sent3));
        // 1 minute por unchanged edited post (probe/edit_date bodol):
        // caption+media ek-i, relay-o na, notun post-o na.
        const ed3 = await cw.processEditedChannelPost({ edited_channel_post: {
            message_id: 701, media_group_id: 'gmain', date: now3, edit_date: now3 + 60,
            chat: { id: -1001, username: 'msknet0' }, caption: cap3,
            document: { file_id: 'fd701x', file_unique_id: 'ud701', file_name: 'Ryze Bypass .dark',
                mime_type: 'application/octet-stream', file_size: 10 } } }, deps3);
        assert.strictEqual(ed3.results[0].skipped, 'unchanged-edit', JSON.stringify(ed3));
        assert.strictEqual(relay3.length, 0, 'unchanged album edit-e relay hobe na');
        assert.strictEqual(sent3.length, 2, 'unchanged edit-e duplicate file jabe na');
        // Caption bodle edit: ager WhatsApp message-i edit (relay),
        // notun post/file jabe na (Msk 2026-12-18: post edit kora
        // hoyechilo, WhatsApp-e abar notun kore geche).
        const edChanged = await cw.processEditedChannelPost({ edited_channel_post: {
            message_id: 701, media_group_id: 'gmain', date: now3, edit_date: now3 + 120,
            chat: { id: -1001, username: 'msknet0' },
            caption: cap3.replace('Validity 2 Days', 'Validity 3 Days'),
            document: { file_id: 'fd701y', file_unique_id: 'ud701', file_name: 'Ryze Bypass .dark',
                mime_type: 'application/octet-stream', file_size: 10 } } }, deps3);
        assert(edChanged.results[0].edited >= 1, JSON.stringify(edChanged));
        assert(relay3.length >= 1, 'edit relay hobe');
        assert.strictEqual(sent3.length, 2, 'edit-e notun file/post jabe na');
        // Ek-i edit abar ele skip, relay-o na
        const relayBeforeDupEdit = relay3.length;
        const edDup = await cw.processEditedChannelPost({ edited_channel_post: {
            message_id: 701, media_group_id: 'gmain', date: now3, edit_date: now3 + 120,
            chat: { id: -1001, username: 'msknet0' },
            caption: cap3.replace('Validity 2 Days', 'Validity 3 Days'),
            document: { file_id: 'fd701y', file_unique_id: 'ud701', file_name: 'Ryze Bypass .dark',
                mime_type: 'application/octet-stream', file_size: 10 } } }, deps3);
        assert.strictEqual(edDup.results[0].skipped, 'duplicate-edit', JSON.stringify(edDup));
        assert.strictEqual(relay3.length, relayBeforeDupEdit);
        assert.strictEqual(sent3.length, 2);
        // Ek-i file alada message_id diye abar eleo skip (10 minute)
        const again3 = await cw.processChannelPost({ channel_post: { message_id: 703,
            date: now3 + 60, chat: { id: -1001, username: 'msknet0' },
            document: { file_id: 'fd703', file_unique_id: 'ud701', file_name: 'Ryze Bypass .dark',
                mime_type: 'application/octet-stream', file_size: 10 } } },
            { ...deps3, noAlbumCollect: true });
        assert.strictEqual(again3.results[0].skipped, 'duplicate', JSON.stringify(again3));
        assert.strictEqual(sent3.length, 2);
        // Admin tag caption-e thakbe
        const rec3 = Object.values(cw.load(f3).posts).find(e => e.messageId === 701);
        assert(rec3 && rec3.rawText.includes('@MSKBro0'), 'Admin tag thakbe');
    }


    // Duplicate abar bondho (Msk 2026-12-24): participant form
    // metadata diye verify, probe unchanged normalize, claim
    // relay-r agei save. Main/sub alada file-ei.
    {
        // 1) Ager key-te LID participant thakleo PN group-e PN-i jabe;
        //    LID group-e ulto-ta.
        const mkEntry = (part) => ({ groupJid: '333@g.us',
            waKey: { id: 'WAX', remoteJid: '333@g.us', participant: part },
            sender: '8801@s.whatsapp.net', senderLid: '777@lid',
            mediaType: 'document',
            proto: { documentMessage: { caption: 'purano', fileName: 'x.dark' } } });
        const relaysX = [];
        const sockPN = { user: { id: '8801@s.whatsapp.net', lid: '777@lid' },
            groupMetadata: async () => ({ addressingMode: 'pn', participants: [
                { id: '8801@s.whatsapp.net', lid: '777@lid' }] }),
            relayMessage: async (jid, msg) => { relaysX.push(msg); } };
        await cw.editWhatsAppPost(sockPN, mkEntry('777@lid'), 'notun', { file: file2 });
        assert.strictEqual(relaysX[0].protocolMessage.key.participant,
            '8801@s.whatsapp.net', 'PN group-e key-r LID biswas na, PN jabe');
        const sockLID = { ...sockPN,
            groupMetadata: async () => ({ addressingMode: 'lid', participants: [
                { id: '777@lid', phoneNumber: '8801@s.whatsapp.net' }] }) };
        await cw.editWhatsAppPost(sockLID, mkEntry('8801@s.whatsapp.net'), 'notun', { file: file2 });
        assert.strictEqual(relaysX[1].protocolMessage.key.participant,
            '777@lid', 'LID group-e key-r PN biswas na, LID jabe');
        // 2) Metadata na pele relay-i hobe na (duplicate risk na)
        let relayNoMeta = 0;
        await assert.rejects(cw.editWhatsAppPost(
            { user: sockPN.user, relayMessage: async () => { relayNoMeta++; } },
            { ...mkEntry('777@lid'), groupJid: '334@g.us',
              waKey: { id: 'WAY', remoteJid: '334@g.us', participant: '777@lid' } },
            'notun', { file: file2 }), /participant form/);
        assert.strictEqual(relayNoMeta, 0, 'form nischit na hole relay na');

        // 3) Probe unchanged: album rawText jora deya, edited caption
        //    ek ongsho + whitespace/CRLF alada holeo relay na.
        const base4 = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-probe-'));
        const f4 = path.join(base4, 'channelToWhatsApp.json');
        const m4 = cw.addMapping({ channelUsername: 'msknet0', groupJid: '111@g.us', groupName: 'LM' }, f4).mapping;
        const sent4 = [], relay4 = [];
        let claimDuringRelay = null;
        const sock4 = { user: { id: '8801:5@s.whatsapp.net', lid: '777:5@lid' },
            groupMetadata: async () => ({ addressingMode: 'pn', participants: [
                { id: '8801@s.whatsapp.net', lid: '777@lid' }] }),
            sendMessage: async (jid, payload) => { sent4.push(payload.fileName);
                return { key: { id: 'WA4' + sent4.length, remoteJid: jid, fromMe: true },
                    message: { documentMessage: { caption: payload.caption || '' } } }; },
            relayMessage: async (jid, msg) => { relay4.push(msg);
                const rec = cw.load(f4).posts[cw.postKeyOf(-1001, 801, m4.id)];
                claimDuringRelay = rec && rec.lastEditDate; } };
        const deps4 = { file: f4, getSock: () => sock4, token: 'T', albumDelayMs: 30,
            generateReply: async (o) => ({ ok: true, text: o.userText.replace('<<<POST>>>\n', '').replace('\n<<<END>>>', '') }),
            tgApi: async () => ({ file_path: 'docs/a.dark' }),
            fetchImpl: async () => ({ ok: true, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }) };
        const now4 = Math.floor(Date.now() / 1000);
        const capA = 'File by MSK Config : 1040 Admin @MSKBro0';
        const capB = 'Second file note ekhane ache sobai';
        const mk4 = (id, name, caption) => ({ channel_post: { message_id: id, media_group_id: 'gprobe',
            date: now4, chat: { id: -1001, username: 'msknet0' },
            document: { file_id: 'fd' + id, file_unique_id: 'ud' + id, file_name: name,
                mime_type: 'application/octet-stream', file_size: 10 },
            ...(caption ? { caption } : {}) } });
        await cw.processChannelPost(mk4(801, 'a.dark', capA), deps4);
        await cw.processChannelPost(mk4(802, 'b.dark', capB), deps4);
        await new Promise(r => setTimeout(r, 250));
        assert.strictEqual(sent4.length, 2);
        const probeEd = await cw.processEditedChannelPost({ edited_channel_post: {
            message_id: 801, media_group_id: 'gprobe', date: now4, edit_date: now4 + 5400,
            chat: { id: -1001, username: 'msknet0' },
            caption: '  File by MSK\r\nConfig : 1040   Admin @MSKBro0 ',
            document: { file_id: 'fd801x', file_unique_id: 'ud801', file_name: 'a.dark',
                mime_type: 'application/octet-stream', file_size: 10 } } }, deps4);
        assert.strictEqual(probeEd.results[0].skipped, 'unchanged-edit',
            'probe unchanged normalize-e skip: ' + JSON.stringify(probeEd));
        assert.strictEqual(relay4.length, 0, 'probe edit-e relay na');
        assert.strictEqual(sent4.length, 2, 'probe edit-e duplicate file na');
        // 4) Asol caption bodol: claim relay-r agei save (relay cholar
        //    somoy record-e lastEditDate thakbe), replay skip.
        const realEd = { edited_channel_post: {
            message_id: 801, media_group_id: 'gprobe', date: now4, edit_date: now4 + 5460,
            chat: { id: -1001, username: 'msknet0' },
            caption: capA.replace('1040', '1041'),
            document: { file_id: 'fd801y', file_unique_id: 'ud801', file_name: 'a.dark',
                mime_type: 'application/octet-stream', file_size: 10 } } };
        const ed4 = await cw.processEditedChannelPost(realEd, deps4);
        assert(ed4.results[0].edited >= 1, JSON.stringify(ed4));
        assert.strictEqual(claimDuringRelay, now4 + 5460,
            'lastEditDate relay-r agei claim save hobe');
        const relay4Before = relay4.length;
        const ed4dup = await cw.processEditedChannelPost(realEd, deps4);
        assert.strictEqual(ed4dup.results[0].skipped, 'duplicate-edit');
        assert.strictEqual(relay4.length, relay4Before, 'restart/replay-te ek-i edit abar na');
        // 5) Sob target fail (metadata nai) hole claim chere deya:
        //    porer bar thik sock-e ek-i edit jabe, duplicate na.
        const failEd = { edited_channel_post: {
            message_id: 801, media_group_id: 'gprobe', date: now4, edit_date: now4 + 5520,
            chat: { id: -1001, username: 'msknet0' },
            caption: capA.replace('1040', '1042'),
            document: { file_id: 'fd801z', file_unique_id: 'ud801', file_name: 'a.dark',
                mime_type: 'application/octet-stream', file_size: 10 } } };
        const noMetaSock = { user: { id: '8801@s.whatsapp.net', lid: '778@lid' }, sendMessage: sock4.sendMessage,
            relayMessage: sock4.relayMessage };
        const edFail = await cw.processEditedChannelPost(failEd,
            { ...deps4, getSock: () => noMetaSock });
        assert(edFail.results[0].error, JSON.stringify(edFail));
        assert.strictEqual(relay4.length, relay4Before, 'fail edit-e relay na');
        const edRetry = await cw.processEditedChannelPost(failEd, deps4);
        assert(edRetry.results[0].edited >= 1,
            'claim release-er por retry jabe: ' + JSON.stringify(edRetry));
        // 6) Sub scope: alada file-e mapping/post/edit, main file-e hat na
        const subF4 = path.join(base4, 'sub-9', 'channelToWhatsApp.json');
        cw.addMapping({ channelUsername: 'msknet0', groupJid: '444@g.us', groupName: 'Sub G' }, subF4);
        const mainBefore4 = fs.readFileSync(f4, 'utf8');
        const sentSub = [], relaySub = [];
        const sockSub4 = { ...sock4,
            sendMessage: async (jid, payload) => { sentSub.push([jid, payload.fileName]);
                return { key: { id: 'WAS' + sentSub.length, remoteJid: jid, fromMe: true },
                    message: { documentMessage: { caption: payload.caption || '' } } }; },
            relayMessage: async (jid, msg) => { relaySub.push([jid, msg]); } };
        const depsSub4 = { ...deps4, file: subF4, getSock: () => sockSub4 };
        await cw.processChannelPost({ channel_post: { message_id: 901, date: now4,
            chat: { id: -1001, username: 'msknet0' },
            document: { file_id: 'fd901', file_unique_id: 'ud901', file_name: 's.dark',
                mime_type: 'application/octet-stream', file_size: 10 },
            caption: 'Sub file Config : 2000 Admin @MSKBro0' } },
            { ...depsSub4, noAlbumCollect: true });
        assert.deepStrictEqual(sentSub.map(x => x[0]), ['444@g.us']);
        const edSub = await cw.processEditedChannelPost({ edited_channel_post: {
            message_id: 901, date: now4, edit_date: now4 + 60,
            chat: { id: -1001, username: 'msknet0' },
            caption: 'Sub file Config : 2001 Admin @MSKBro0',
            document: { file_id: 'fd901x', file_unique_id: 'ud901', file_name: 's.dark',
                mime_type: 'application/octet-stream', file_size: 10 } } }, depsSub4);
        assert.strictEqual(edSub.results[0].edited, 1, JSON.stringify(edSub));
        assert.strictEqual(relaySub[0][0], '444@g.us');
        assert.strictEqual(fs.readFileSync(f4, 'utf8'), mainBefore4,
            'sub edit-e main data file-e hat porbe na');
    }

    // 7) Sub fallback bondho (Msk 2026-12-24): main mapping-er
    //    post/edit/delete shudhu main bot diye, sub mapping-er
    //    shudhu oi sub diye. Main disconnected/fail hole post atke
    //    notice, sub diye jabe na; ultotao na. Purano record-e
    //    sender sub thakleo main mapping-er edit/delete sub diye na.
    {
        const base5 = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-nofb-'));
        const mainF5 = path.join(base5, 'data', 'channelToWhatsApp.json');
        const subF5 = path.join(base5, 'data', 'sub-9', 'channelToWhatsApp.json');
        const mMain5 = cw.addMapping({ channelUsername: 'msknet0', groupJid: '111@g.us', groupName: 'Main G' }, mainF5).mapping;
        cw.addMapping({ channelUsername: 'msknet0', groupJid: '444@g.us', groupName: 'Sub G' }, subF5);
        const now5 = Math.floor(Date.now() / 1000);
        const mkSock5 = (num, lid, sentArr, opts = {}) => ({
            user: { id: num + '@s.whatsapp.net', lid: lid + '@lid' },
            groupMetadata: async () => ({ addressingMode: 'pn', participants: [
                { id: '8801@s.whatsapp.net', lid: '777@lid' },
                { id: '8802@s.whatsapp.net', lid: '778@lid' }] }),
            sendMessage: async (jid, payload) => {
                if (opts.fail) throw new Error('send fail');
                sentArr.push([jid, payload]);
                return { key: { id: 'WA5' + sentArr.length + num, remoteJid: jid, fromMe: true },
                    message: { conversation: payload.text || '' } };
            },
            relayMessage: async (jid, msg) => { sentArr.push([jid, { relay: msg }]); } });
        const sentMain5 = [], sentSub5 = [], notices5 = [];
        const mainSock5 = mkSock5('8801', '777', sentMain5);
        const subSock5 = mkSock5('8802', '778', sentSub5);
        const deps5 = (file, getSock, getSocks) => ({ file, getSock, getSocks,
            token: 'T', noAlbumCollect: true,
            notify: async (t) => { notices5.push(t); },
            generateReply: async (o) => ({ ok: true, text: o.userText.replace('<<<POST>>>\n', '').replace('\n<<<END>>>', '') }),
            tgApi: async () => ({ file_path: 'docs/a.dark' }),
            fetchImpl: async () => ({ ok: true, arrayBuffer: async () => new Uint8Array([1]).buffer }) });
        const textPost5 = (id, text) => ({ channel_post: { message_id: id, date: now5,
            chat: { id: -1001, username: 'msknet0' }, text } });
        // A) Main disconnected, sub connected: post sub diye jabe na,
        //    notice asbe; claim release, main ele ek-i post jabe.
        let r5 = await cw.processChannelPost(textPost5(1001, 'Main post ekhane sobai dekho please'),
            deps5(mainF5, () => null, () => [subSock5]));
        assert.strictEqual(r5.reason, 'bot-silent', JSON.stringify(r5));
        assert.strictEqual(sentSub5.length, 0, 'main disconnected hole sub diye post na');
        assert(notices5.length >= 1, 'post atke notice asbe');
        r5 = await cw.processChannelPost(textPost5(1001, 'Main post ekhane sobai dekho please'),
            deps5(mainF5, () => mainSock5, () => [mainSock5, subSock5]));
        assert(r5.results[0].sent, JSON.stringify(r5));
        assert.deepStrictEqual(sentMain5.map(x => x[0]), ['111@g.us'], 'main connected hole main diyei');
        assert.strictEqual(sentSub5.length, 0);
        // B) Main send fail: sub try hobe na, error notice asbe.
        const failSock5 = mkSock5('8801', '777', [], { fail: true });
        r5 = await cw.processChannelPost(textPost5(1002, 'Arekta main post sobai dekho please'),
            deps5(mainF5, () => failSock5, () => [failSock5, subSock5]));
        assert(r5.results[0].error, JSON.stringify(r5));
        assert.strictEqual(sentSub5.length, 0, 'main fail holeo sub diye post na');
        // C) Sub mapping: shudhu oi sub diye, main diye na.
        const mainBefore5 = sentMain5.length;
        r5 = await cw.processChannelPost(textPost5(1003, 'Sub post ekhane sobai dekho please'),
            deps5(subF5, () => subSock5, () => [subSock5, mainSock5]));
        assert(r5.results[0].sent, JSON.stringify(r5));
        assert.deepStrictEqual(sentSub5.map(x => x[0]), ['444@g.us'], 'sub mapping shudhu sub diye');
        assert.strictEqual(sentMain5.length, mainBefore5, 'sub mapping main diye na');
        // D) Purano main record-e sender sub: edit sub diyeo na,
        //    main diyeo na (sender mile na), notice asbe.
        const d5 = cw.load(mainF5);
        const k5 = cw.postKeyOf(-1001, 1001, mMain5.id);
        d5.posts[k5].sender = '8802@s.whatsapp.net';
        cw.save(d5, mainF5);
        const subBefore5 = sentSub5.length, mainBeforeEd5 = sentMain5.length;
        const noticesBefore5 = notices5.length;
        const ed5 = await cw.processEditedChannelPost({ edited_channel_post: {
            message_id: 1001, date: now5, edit_date: now5 + 120,
            chat: { id: -1001, username: 'msknet0' },
            text: 'Main post bodle gelo sobai dekho please' } },
            deps5(mainF5, () => mainSock5, () => [mainSock5, subSock5]));
        assert(ed5.results[0].error, JSON.stringify(ed5));
        assert.strictEqual(sentSub5.length, subBefore5, 'purano sub sender holeo edit sub diye na');
        assert.strictEqual(sentMain5.length, mainBeforeEd5, 'sender na mille main diyeo edit na');
        assert(notices5.length > noticesBefore5, 'edit atke notice asbe');
        // E) Delete: main record sender sub hole sub diye delete na,
        //    record thakbe, notice ekbar-i.
        const delDeps5 = { ...deps5(mainF5, () => mainSock5, () => [mainSock5, subSock5]),
            probe: async () => 'missing-definitive', probeDelayMs: 0 };
        let dr5 = await cw.checkChannelPostDeletes(delDeps5);
        assert.strictEqual(dr5.deleted, 0, JSON.stringify(dr5));
        assert.strictEqual(sentSub5.length, subBefore5, 'delete sub diye na');
        assert(cw.load(mainF5).posts[k5], 'delete na hole record thakbe');
        const delNotices5 = notices5.filter(t => t.includes('delete')).length;
        assert(delNotices5 >= 1, 'delete atke notice asbe');
        dr5 = await cw.checkChannelPostDeletes(delDeps5);
        assert.strictEqual(notices5.filter(t => t.includes('delete')).length, delNotices5,
            'delete notice bar bar na, ekbar-i');
        // F) Sub scope delete: nijer sub diyei hobe.
        const subKey5 = Object.keys(cw.load(subF5).posts)[0];
        dr5 = await cw.checkChannelPostDeletes({
            ...deps5(subF5, () => subSock5, () => [subSock5, mainSock5]),
            probe: async () => 'missing-definitive', probeDelayMs: 0 });
        assert.strictEqual(dr5.deleted, 1, JSON.stringify(dr5));
        assert(sentSub5.some(([jid, pl]) => jid === '444@g.us' && pl.delete),
            'sub delete nijer sub diyei');
        assert(!cw.load(subF5).posts[subKey5], 'delete hole sub record sorbe');
    }

    console.log('check-channel-whatsapp PASS');
})().catch(e => { console.error(e); process.exit(1); });
