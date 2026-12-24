'use strict';
// Customizable button system (Msk 2026-12-15): channel post-e nirdishto
// text thakle text sore button row-te, tap-e link. CRUD + send + edit.
const assert = require('assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const cw = require('../lib/channelToWhatsApp');
(async () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cwb-')), 'm.json');
    // Seed entry prothomei ache, delete korle ar fire asbe na
    let entries = cw.listButtons(file);
    assert.strictEqual(entries.length, 1);
    assert.strictEqual(entries[0].text, 'Set-up video');
    assert(entries[0].enabled && /^https:\/\//.test(entries[0].url));
    const seedUrl = entries[0].url;
    // CRUD: add / duplicate / invalid / edit text+link / toggle / delete
    const add = cw.addButton({ text: 'Download', url: 'https://example.com/dl' }, file);
    assert(add.ok, JSON.stringify(add));
    assert.strictEqual(cw.addButton({ text: 'download', url: 'https://example.com/x' }, file).ok, false);
    assert.strictEqual(cw.addButton({ text: 'X', url: 'not-a-link' }, file).ok, false);
    assert.strictEqual(cw.addButton({ text: '', url: 'https://example.com' }, file).ok, false);
    assert(cw.updateButton(add.entry.id, { text: 'Download Now' }, file).ok);
    assert(cw.updateButton(add.entry.id, { url: 'https://example.com/dl2' }, file).ok);
    assert.strictEqual(cw.updateButton(add.entry.id, { url: 'ftp://x' }, file).ok, false);
    assert(cw.updateButton(add.entry.id, { enabled: false }, file).ok);
    entries = cw.listButtons(file);
    assert.strictEqual(entries.length, 2);
    assert.strictEqual(entries[1].enabled, false);
    // applyButtons: matched text + plain URL sore jay, baki lekha thake
    let r = cw.applyButtons(`*File ready*\n\n*Set-up video*  ${seedUrl}\nAdmin @MSKBro0`, entries);
    assert.strictEqual(r.buttons.length, 1);
    assert(!r.text.includes('Set-up video') && !r.text.includes(seedUrl), r.text);
    assert(r.text.includes('*File ready*') && r.text.includes('Admin @MSKBro0'), r.text);
    // Onno text-e button na, lekha hubuhu
    r = cw.applyButtons('Hello sobai, notun update asche', entries);
    assert.strictEqual(r.buttons.length, 0);
    assert.strictEqual(r.text, 'Hello sobai, notun update asche');
    // OFF entry match kore na; word-er bhitorer ongsho match na
    r = cw.applyButtons('Download Now please', entries);
    assert.strictEqual(r.buttons.length, 0);
    r = cw.applyButtons('Set-up videos dekho', entries);
    assert.strictEqual(r.buttons.length, 0);
    // Ekadhik entry match hole prottekta button
    cw.updateButton(add.entry.id, { enabled: true }, file);
    entries = cw.listButtons(file);
    r = cw.applyButtons('Set-up video\nDownload Now\nBaki lekha', entries);
    assert.strictEqual(r.buttons.length, 2);
    assert.strictEqual(r.text, 'Baki lekha');
    // Text post send: interactive cta_url row, body-te text nai, card na
    const relays = [], sent = [];
    const sock = { user: { id: '111@s.whatsapp.net' },
        groupMetadata: async () => ({ addressingMode: 'pn', participants: [{ id: '111@s.whatsapp.net' }] }),
        sendMessage: async (jid, payload) => { sent.push([jid, payload]); return { key: { id: 'S' + sent.length, remoteJid: jid }, message: { conversation: payload.text || '' } }; },
        relayMessage: async (jid, message, opts) => { relays.push([jid, message, opts]); } };
    const deps = { file, buttonEntries: entries };
    let rec = await cw.sendPostToGroup(sock, '111@g.us', { text: 'x' },
        `*File ready*\n*Set-up video* ${seedUrl}`, deps);
    assert.strictEqual(rec.kind, 'button');
    assert.strictEqual(relays.length, 1);
    const im = relays[0][1].viewOnceMessage.message.interactiveMessage;
    assert.strictEqual(im.body.text, '*File ready*');
    const btn = JSON.parse(im.nativeFlowMessage.buttons[0].buttonParamsJson);
    assert.strictEqual(im.nativeFlowMessage.buttons[0].name, 'cta_url');
    assert.strictEqual(btn.display_text, 'Set-up video');
    assert.strictEqual(btn.url, seedUrl);
    assert(!JSON.stringify(im).includes('externalAdReply'));
    assert.strictEqual(relays[0][2].additionalNodes[0].tag, 'biz');
    // Media caption-e button: header-e image, body caption, button row
    const mediaDeps = { ...deps,
        prepareMedia: async (payload) => ({ imageMessage: { caption: payload.caption, mimetype: 'image/jpeg' } }) };
    rec = await cw.sendPostToGroup(sock, '111@g.us',
        { media: { type: 'image', buffer: Buffer.from([1]), mimetype: 'image/jpeg' } },
        'Photo caption\nSet-up video', mediaDeps);
    assert.strictEqual(rec.kind, 'image');
    const im2 = relays[1][1].viewOnceMessage.message.interactiveMessage;
    assert(im2.header.imageMessage && im2.header.hasMediaAttachment);
    assert.strictEqual(im2.body.text, 'Photo caption');
    assert.strictEqual(JSON.parse(im2.nativeFlowMessage.buttons[0].buttonParamsJson).display_text, 'Set-up video');
    // Relay na thakle fallback: link shoho text, post hariye jay na
    const noRelay = { sendMessage: sock.sendMessage };
    rec = await cw.sendPostToGroup(noRelay, '111@g.us', { text: 'x' }, 'Lekha\nSet-up video', deps);
    assert.strictEqual(rec.kind, 'text');
    assert(sent[sent.length - 1][1].text.includes(seedUrl));
    // Edit sync: button post edit hole interactive editedMessage,
    // entry OFF hole plain text-e fire jay
    const entry = { waKey: { id: 'K1', remoteJid: '111@g.us' }, groupJid: '111@g.us',
        kind: 'button', mediaType: '', proto: rec.proto, textLinks: [] };
    let out = await cw.editWhatsAppPost(sock, entry, 'Notun lekha\nSet-up video', deps, { textLinks: [] });
    assert.strictEqual(out.mode, 'button-edit');
    const protoMsg = relays[relays.length - 1][1].protocolMessage;
    assert.strictEqual(protoMsg.type, 14);
    assert(!protoMsg.editedMessage.viewOnceMessage, 'edit-e viewOnce wrapper unsupported alada message dekhay');
    assert.strictEqual(protoMsg.editedMessage.interactiveMessage.body.text, 'Notun lekha');
    assert.strictEqual(relays[relays.length - 1][2].additionalNodes[0].tag, 'biz');
    cw.updateButton(entries[0].id, { enabled: false }, file);
    out = await cw.editWhatsAppPost(sock, entry, 'Notun lekha\nSet-up video',
        { ...deps, buttonEntries: cw.listButtons(file) }, { textLinks: [] });
    assert.strictEqual(out.mode, 'protocol-edit');
    assert.strictEqual(relays[relays.length - 1][1].protocolMessage.editedMessage.conversation,
        'Notun lekha\nSet-up video');
    cw.updateButton(entries[0].id, { enabled: true }, file);
    // Plain post edit-e button add: interactive/viewOnce editedMessage
    // dile alada unsupported message ase (Msk screenshot 2026-12-16) —
    // ek-i message-e plain edit, button link lekha-te thakbe.
    const plainEntry = { waKey: { id: 'K2', remoteJid: '111@g.us' }, groupJid: '111@g.us',
        kind: 'text', mediaType: '', proto: { conversation: 'Purano lekha' }, textLinks: [] };
    const relaysBefore = relays.length;
    out = await cw.editWhatsAppPost(sock, plainEntry, 'Notun lekha\nSet-up video',
        { ...deps, buttonEntries: cw.listButtons(file) }, { textLinks: [] });
    assert.strictEqual(out.mode, 'protocol-edit');
    assert.strictEqual(relays.length, relaysBefore + 1, 'alada message jabe na, ek-i edit');
    const plainEdit = relays[relays.length - 1][1].protocolMessage;
    assert.strictEqual(plainEdit.key.id, 'K2');
    assert(!plainEdit.editedMessage.viewOnceMessage && !plainEdit.editedMessage.interactiveMessage);
    assert(plainEdit.editedMessage.conversation.includes('Notun lekha'));
    assert(plainEdit.editedMessage.conversation.includes(seedUrl), 'button link hariye jabe na');
    // End-to-end channel post: seed text thakle button, record-e snapshot
    cw.addMapping({ channelUsername: 'msknet0', groupJid: '111@g.us', groupName: 'Bot test' }, file);
    const e2eDeps = { file, getSock: () => sock, token: 'T', noAlbumCollect: true,
        generateReply: async () => ({ ok: false }), tgApi: async () => ({}), fetchImpl: fetch };
    const res = await cw.processChannelPost({ channel_post: { message_id: 5,
        chat: { id: -1001, username: 'msknet0', title: 'Msk' },
        text: `File ready ache sobai nao taratari\n*Set-up video* ${seedUrl}` } }, e2eDeps);
    assert(res.results[0].sent, JSON.stringify(res));
    const im3 = relays[relays.length - 1][1].viewOnceMessage.message.interactiveMessage;
    assert(!im3.body.text.includes('Set-up video'), im3.body.text);
    assert.strictEqual(JSON.parse(im3.nativeFlowMessage.buttons[0].buttonParamsJson).url, seedUrl);
    const data = cw.load(file);
    const postRec = Object.values(data.posts)[0];
    assert.strictEqual(postRec.buttons.length, 1);
    assert.strictEqual(postRec.buttons[0].text, 'Set-up video');
    // Per-mapping/group customize (Msk 2026-12-16): global sob group-e,
    // mapping-er nijer entry shudhu oi group-e, ek-i text-e override.
    const mapA = cw.addMapping({ channelUsername: 'chanx', groupJid: '222@g.us', groupName: 'Group A' }, file).mapping;
    const mapB = cw.addMapping({ channelUsername: 'chanx', groupJid: '333@g.us', groupName: 'Group B' }, file).mapping;
    const ownA = cw.addButton({ text: 'Download Now', url: 'https://example.com/group-a', mappingId: mapA.id }, file);
    assert(ownA.ok, JSON.stringify(ownA));
    assert.strictEqual(cw.addButton({ text: 'download now', url: 'https://example.com/dup', mappingId: mapA.id }, file).ok, false);
    assert(cw.addButton({ text: 'Join', url: 'https://example.com/join-a', mappingId: mapA.id }, file).ok);
    assert(cw.addButton({ text: 'Join', url: 'https://example.com/join-b', mappingId: mapB.id }, file).ok);
    assert.strictEqual(cw.addButton({ text: 'Nope', url: 'https://example.com/x', mappingId: 'missing' }, file).ok, false);
    let effA = cw.buttonsForMapping(mapA.id, file), effB = cw.buttonsForMapping(mapB.id, file);
    assert.strictEqual(effA.find(b => b.text === 'Download Now').url, 'https://example.com/group-a');
    assert.strictEqual(effB.find(b => b.text === 'Download Now').url, 'https://example.com/dl2');
    assert.strictEqual(effA.find(b => b.text === 'Join').url, 'https://example.com/join-a');
    assert.strictEqual(effB.find(b => b.text === 'Join').url, 'https://example.com/join-b');
    assert.strictEqual(cw.listButtons(file).some(b => b.text === 'Join'), false, 'global list-e mapping entry na');
    // Global override copy: A-te alada link, B-te global-i; OFF override
    // A-te global bondho, B-te chole; override delete-e global fire ase.
    const over = cw.overrideButton(entries[0].id, mapA.id, file);
    assert(over.ok && over.entry.mappingId === mapA.id);
    assert(cw.updateButton(over.entry.id, { url: 'https://example.com/setup-a' }, file).ok);
    assert.strictEqual(cw.buttonsForMapping(mapA.id, file).find(b => b.text === 'Set-up video').url,
        'https://example.com/setup-a');
    assert.strictEqual(cw.buttonsForMapping(mapB.id, file).find(b => b.text === 'Set-up video').url, seedUrl);
    assert(cw.updateButton(over.entry.id, { enabled: false }, file).ok);
    assert(!cw.applyButtons('Set-up video', cw.buttonsForMapping(mapA.id, file)).buttons
        .some(b => b.text === 'Set-up video'), 'OFF override-e A-te Set-up video na');
    assert(cw.applyButtons('Set-up video', cw.buttonsForMapping(mapB.id, file)).buttons
        .some(b => b.text === 'Set-up video'));
    assert(cw.deleteButton(over.entry.id, file));
    assert.strictEqual(cw.buttonsForMapping(mapA.id, file).find(b => b.text === 'Set-up video').url, seedUrl);
    // Always-button (Msk 2026-12-16): group-er nijer button ja-i post
    // hok sob post-e, text match chara-i; global Set-up video ager
    // motoi shudhu text match-e. Prottek group-er always alada.
    let alwaysA = cw.applyButtons('Hi', cw.buttonsForMapping(mapA.id, file));
    assert.strictEqual(alwaysA.text, 'Hi', 'always button-e lekha bodlabe na');
    assert.deepStrictEqual(alwaysA.buttons.map(b => b.url).sort(),
        ['https://example.com/group-a', 'https://example.com/join-a'], JSON.stringify(alwaysA));
    let alwaysB = cw.applyButtons('Hi', cw.buttonsForMapping(mapB.id, file));
    assert.deepStrictEqual(alwaysB.buttons.map(b => b.url), ['https://example.com/join-b'],
        'B-te shudhu B-er always, global Set-up video/Download Now match chara na');
    // Override copy always na: B-te Set-up video match-ei asbe.
    const overB = cw.overrideButton(entries[0].id, mapB.id, file);
    assert(overB.ok && overB.entry.always === false);
    assert(!cw.applyButtons('Hi', cw.buttonsForMapping(mapB.id, file)).buttons
        .some(b => b.text === 'Set-up video'));
    assert(cw.applyButtons('Set-up video', cw.buttonsForMapping(mapB.id, file)).buttons
        .some(b => b.text === 'Set-up video'));
    assert(cw.deleteButton(overB.entry.id, file));
    // OFF always button asbe na.
    const joinA = cw.buttonsForMapping(mapA.id, file).find(b => b.text === 'Join');
    assert(cw.updateButton(joinA.id, { enabled: false }, file).ok);
    assert(!cw.applyButtons('Hi', cw.buttonsForMapping(mapA.id, file)).buttons
        .some(b => b.text === 'Join'));
    assert(cw.updateButton(joinA.id, { enabled: true }, file).ok);
    // Duplicate button na: ek-i entry/url/text bar bar dileo ekbar-i.
    const dupEntries = [...cw.buttonsForMapping(mapA.id, file),
        ...cw.buttonsForMapping(mapA.id, file),
        { id: 'dup-x', text: 'Onno', url: 'https://example.com/join-a', enabled: true, mappingId: mapA.id },
        { id: 'dup-y', text: 'join', url: 'https://example.com/onno', enabled: true, mappingId: mapA.id }];
    const dupR = cw.applyButtons('Hi', dupEntries);
    assert.strictEqual(new Set(dupR.buttons.map(b => b.url)).size, dupR.buttons.length, JSON.stringify(dupR));
    assert.strictEqual(dupR.buttons.filter(b => b.url === 'https://example.com/join-a').length, 1);
    // Ek-i channel post dui mapping-e: prottek group nijer button pabe.
    const relaysBeforePerGroup = relays.length;
    const perGroup = await cw.processChannelPost({ channel_post: { message_id: 77,
        chat: { id: -1002, username: 'chanx', title: 'Chan X' },
        text: 'Notun post\nSet-up video\nJoin\nDownload Now' } },
        { file, getSock: () => sock, token: 'T', noAlbumCollect: true,
          generateReply: async () => ({ ok: false }), tgApi: async () => ({}), fetchImpl: fetch });
    assert.strictEqual(perGroup.results.filter(x => x.sent).length, 2, JSON.stringify(perGroup));
    const perGroupBtns = relays.slice(relaysBeforePerGroup).map(r =>
        r[1].viewOnceMessage.message.interactiveMessage.nativeFlowMessage.buttons
            .map(b => JSON.parse(b.buttonParamsJson).url));
    assert(perGroupBtns[0].includes('https://example.com/join-a'), JSON.stringify(perGroupBtns));
    assert(perGroupBtns[0].includes('https://example.com/group-a'), JSON.stringify(perGroupBtns));
    assert(perGroupBtns[1].includes('https://example.com/join-b'), JSON.stringify(perGroupBtns));
    assert(perGroupBtns[1].includes('https://example.com/dl2'), JSON.stringify(perGroupBtns));
    // Edit sync-o mapping onujayi: A entry-te Join button, B entry-te na.
    const editEntryA = { waKey: { id: 'KA', remoteJid: '222@g.us' }, groupJid: '222@g.us',
        mappingId: mapA.id, kind: 'button', mediaType: '', proto: rec.proto, textLinks: [] };
    out = await cw.editWhatsAppPost(sock, editEntryA, 'Edit lekha\nJoin', { file }, { textLinks: [] });
    assert.strictEqual(out.mode, 'button-edit');
    assert(out.buttons.some(b => b.url === 'https://example.com/join-a'), JSON.stringify(out.buttons));
    const editEntryB = { ...editEntryA, waKey: { id: 'KB', remoteJid: '333@g.us' },
        groupJid: '333@g.us', mappingId: mapB.id };
    out = await cw.editWhatsAppPost(sock, editEntryB, 'Edit lekha\nJoin', { file }, { textLinks: [] });
    assert(out.buttons.some(b => b.url === 'https://example.com/join-b'), JSON.stringify(out.buttons));
    // Order (Msk 2026-12-16): Set-up video age, tarpor always button.
    const orderR = cw.applyButtons('Lekha\nSet-up video', cw.buttonsForMapping(mapA.id, file));
    assert.strictEqual(orderR.buttons[0].text, 'Set-up video', JSON.stringify(orderR.buttons));
    // Copy button (Msk 2026-12-16): per-group copy always, tap-e copy;
    // global copy text match-e. Customize/edit/override/delete.
    const copyA = cw.addButton({ text: '📋 Copy Config', type: 'copy', copyText: 'COPY-ME-A', mappingId: mapA.id }, file);
    assert(copyA.ok && copyA.entry.type === 'copy' && !copyA.entry.url, JSON.stringify(copyA));
    assert.strictEqual(cw.addButton({ text: 'X2', type: 'copy', copyText: '  ' }, file).ok, false);
    const copyR = cw.applyButtons('Hi', cw.buttonsForMapping(mapA.id, file));
    assert(copyR.buttons.some(b => b.copyText === 'COPY-ME-A'), JSON.stringify(copyR));
    assert.strictEqual(copyR.text, 'Hi');
    const imCopy = cw.buildInteractiveMessage('Hi', copyR.buttons);
    const copyNative = imCopy.nativeFlowMessage.buttons.find(b => b.name === 'cta_copy');
    assert(copyNative && JSON.parse(copyNative.buttonParamsJson).copy_code === 'COPY-ME-A');
    assert(cw.updateButton(copyA.entry.id, { copyText: 'COPY-ME-A2' }, file).ok);
    assert(cw.applyButtons('Hi', cw.buttonsForMapping(mapA.id, file)).buttons
        .some(b => b.copyText === 'COPY-ME-A2'));
    const copyG = cw.addButton({ text: 'Copy Global', type: 'copy', copyText: 'COPY-G' }, file);
    assert(copyG.ok);
    assert(!cw.applyButtons('Hi', cw.buttonsForMapping(mapB.id, file)).buttons
        .some(b => b.copyText === 'COPY-G'), 'global copy match chara na');
    assert(cw.applyButtons('Copy Global', cw.buttonsForMapping(mapB.id, file)).buttons
        .some(b => b.copyText === 'COPY-G'));
    assert(cw.deleteButton(copyG.entry.id, file));
    assert(cw.deleteButton(copyA.entry.id, file));
    // Mapping delete hole tar nijer button-o jabe, global/A thakbe.
    assert(cw.deleteMapping(mapB.id, file));
    assert.strictEqual(cw.listButtons(file, mapB.id).length, 0);
    assert(cw.listButtons(file, mapA.id).length >= 2);
    assert(cw.listButtons(file).some(b => b.text === 'Set-up video'));
    // Delete seed -> ar seed fire asbe na (buttons: [] save thake)
    assert(cw.deleteButton(entries[0].id, file));
    assert(cw.deleteButton(add.entry.id, file));
    assert.strictEqual(cw.listButtons(file).length, 0);
    // Telegram UI: Button System -> Global / prottek group alada,
    // group screen-e global override + nijer Add step flow.
    {
        const dataFile = path.join(__dirname, '..', 'data', 'channelToWhatsApp.json');
        const hadData = fs.existsSync(dataFile);
        const oldData = hadData ? fs.readFileSync(dataFile, 'utf8') : null;
        try {
            try { fs.unlinkSync(dataFile); } catch {}
            const uiMap = cw.addMapping({ channelUsername: 'uichan', groupJid: '444@g.us',
                groupName: 'UI Group' }).mapping;
            const tc = require('../lib/telegramControl');
            const sent = [];
            const fetchImpl = async (url, opts) => {
                sent.push({ method: String(url).split('/').pop(), body: JSON.parse(opts.body || '{}') });
                return { ok: true, json: async () => ({ ok: true, result: { message_id: 99 } }) };
            };
            const deps = { config: { token: 'test-token', chatId: '111', adminIds: ['111'] },
                fetchImpl, getSock: () => ({ user: { id: '111@s.whatsapp.net', name: 'Mahiru Shiina' },
                    authState: { creds: { registered: true } }, __mahiruConnectionState: 'open',
                    ws: { readyState: 1 }, groupFetchAllParticipating: async () => ({}),
                    sendMessage: async () => ({ key: { id: 'out1' } }) }) };
            const cb = (data) => ({ callback_query: { id: 'cb1', from: { id: 111 }, data,
                message: { message_id: 5, chat: { id: 111, type: 'private' } } } });
            const msg = (text) => ({ message: { message_id: 6, from: { id: 111 },
                chat: { id: 111, type: 'private' }, text } });
            const last = () => JSON.stringify(sent[sent.length - 1]?.body || {});
            let r = await tc.handleTelegramUpdate(cb('chanwa:btn'), deps);
            assert.strictEqual(r.action, 'chanwa-btn-scope-list');
            assert(last().includes('Global Button') && last().includes('UI Group'), last());
            r = await tc.handleTelegramUpdate(cb('chanwa:btnmap:' + uiMap.id), deps);
            assert.strictEqual(r.action, 'chanwa-btn-map-list');
            assert(last().includes('এই group-এ বদলাও'), last());
            r = await tc.handleTelegramUpdate(cb('chanwa:btnover:' + uiMap.id + ':btn-seed-setup-video'), deps);
            assert.strictEqual(r.action, 'chanwa-btn-map-list');
            assert.strictEqual(cw.listButtons(undefined, uiMap.id).length, 1);
            r = await tc.handleTelegramUpdate(cb('chanwa:btnadd:' + uiMap.id), deps);
            assert.strictEqual(r.action, 'chanwa-btn-add-prompt');
            r = await tc.handleTelegramUpdate(msg('UI Join'), deps);
            assert.strictEqual(r.action, 'chanwa-btn-add-link-prompt');
            r = await tc.handleTelegramUpdate(msg('https://example.com/ui-join'), deps);
            assert.strictEqual(r.action, 'chanwa-btn-added');
            const uiBtn = cw.listButtons(undefined, uiMap.id).find(b => b.text === 'UI Join');
            assert(uiBtn && uiBtn.url === 'https://example.com/ui-join');
            assert.strictEqual(cw.listButtons().some(b => b.text === 'UI Join'), false);
            r = await tc.handleTelegramUpdate(cb('chanwa:btntoggle:' + uiBtn.id), deps);
            assert.strictEqual(r.action, 'chanwa-btn-map-list');
            assert.strictEqual(cw.listButtons(undefined, uiMap.id)
                .find(b => b.id === uiBtn.id).enabled, false);
            r = await tc.handleTelegramUpdate(cb('chanwa:btnaddcopy:' + uiMap.id), deps);
            assert.strictEqual(r.action, 'chanwa-btn-addcopy-prompt');
            r = await tc.handleTelegramUpdate(msg('📋 Copy UI'), deps);
            assert.strictEqual(r.action, 'chanwa-btn-addcopy-copy-prompt');
            r = await tc.handleTelegramUpdate(msg('UI-COPY-TEXT'), deps);
            assert.strictEqual(r.action, 'chanwa-btn-copy-added');
            const uiCopy = cw.listButtons(undefined, uiMap.id).find(b => b.text === '📋 Copy UI');
            assert(uiCopy && uiCopy.copyText === 'UI-COPY-TEXT');
            r = await tc.handleTelegramUpdate(cb('chanwa:btnmap:' + uiMap.id), deps);
            assert(last().includes('Copy Button add'), last());
        } finally {
            if (hadData) fs.writeFileSync(dataFile, oldData);
            else { try { fs.unlinkSync(dataFile); } catch {} }
        }
    }
    console.log('check-chanwa-buttons OK');
})().catch(e => { console.error(e); process.exit(1); });
