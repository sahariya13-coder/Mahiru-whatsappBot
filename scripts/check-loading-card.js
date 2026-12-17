// Loading card (Msk 2026-12-17): thumbnail + caption edit-e
// 1-100 loading, 100 hole media, tarpor thumbnail-soho delete.
const assert = require('assert');
const { startLoading } = require('../lib/loadingCard');

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
    // Image path: caption protocol edit
    const sent = [], edits = [], deletes = [];
    const sock = {
        sendMessage: async (chatId, content) => {
            sent.push(content);
            if (content.delete) { deletes.push(content.delete); return {}; }
            return {
                key: { remoteJid: chatId, id: 'LOAD1', fromMe: true },
                message: { imageMessage: { caption: content.caption, mimetype: 'image/jpeg' } },
            };
        },
        relayMessage: async (chatId, msg) => { edits.push(msg); },
    };
    const loading = await startLoading(sock, '123@g.us', {
        imageUrl: 'https://i.ytimg.com/vi/x/hqdefault.jpg',
        info: '🎬 *Test*', kind: 'Video', intervalMs: 10,
    });
    assert.ok(sent[0].image, 'thumbnail image jayni');
    assert.ok(sent[0].caption.includes('Loading: *1%*'), 'loading 1% theke suru na');
    assert.ok(sent[0].caption.includes('Mahiru Shiina'), 'frame/branding nai');
    await sleep(120);
    const pcts = edits.map(e =>
        Number(e.protocolMessage.editedMessage.imageMessage.caption.match(/Loading: \*(\d+)%\*/)[1]));
    assert.ok(pcts.length >= 3, 'caption edit kom: ' + pcts.length);
    assert.ok(pcts.every((p, i) => i === 0 || p > pcts[i - 1]), 'shothangsho bare ni: ' + pcts);
    assert.ok(pcts[pcts.length - 1] <= 97, 'download sesh na holei 100: ' + pcts);
    assert.ok(edits.every(e => e.protocolMessage.type === 14 &&
        e.protocolMessage.key.id === 'LOAD1'), 'protocol edit key/type bhul');
    await loading.complete();
    const last = edits[edits.length - 1]
        .protocolMessage.editedMessage.imageMessage.caption;
    assert.ok(last.includes('Loading: *100%*'), '100% edit hoyni');
    assert.ok(last.includes('▓▓▓▓▓▓▓▓▓▓'), 'progress bar purno na');
    await loading.remove();
    assert.strictEqual(deletes.length, 1, 'thumbnail delete hoyni');
    assert.strictEqual(deletes[0].id, 'LOAD1', 'bhul message delete');

    // Error path: loading message-ei error, duplicate na
    const edits2 = [];
    const sock2 = {
        sendMessage: async (chatId, content) => ({
            key: { remoteJid: chatId, id: 'LOAD2', fromMe: true },
            message: { imageMessage: { caption: content.caption } },
        }),
        relayMessage: async (chatId, msg) => { edits2.push(msg); },
    };
    const l2 = await startLoading(sock2, '123@g.us', {
        imageUrl: 'https://i.ytimg.com/vi/y/hqdefault.jpg',
        info: '🎵 *Song*', kind: 'Audio', intervalMs: 10,
    });
    const shown = await l2.fail('সব Audio API ব্যর্থ');
    assert.strictEqual(shown, true, 'error caption edit hoyni');
    assert.ok(edits2[edits2.length - 1]
        .protocolMessage.editedMessage.imageMessage.caption.includes('❌'),
        'error frame nai');

    // Text fallback: image na gele text edit + delete
    const sent3 = [], deletes3 = [];
    const sock3 = {
        sendMessage: async (chatId, content) => {
            sent3.push(content);
            if (content.delete) { deletes3.push(content.delete); return {}; }
            if (content.image) throw new Error('image fail');
            return { key: { remoteJid: chatId, id: 'LOAD3', fromMe: true }, message: {} };
        },
    };
    const l3 = await startLoading(sock3, '123@g.us', {
        imageUrl: 'https://bad/x.jpg', info: '🎬 *T*', kind: 'Video', intervalMs: 10,
    });
    await sleep(50);
    await l3.complete();
    await l3.remove();
    assert.ok(sent3.some(c => c.edit && c.text.includes('Loading')),
        'text loading edit hoyni');
    assert.strictEqual(deletes3.length, 1, 'text loading delete hoyni');

    console.log('check-loading-card OK');
})().catch(e => { console.error(e); process.exit(1); });
