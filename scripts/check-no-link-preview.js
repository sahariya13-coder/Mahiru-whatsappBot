const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { withoutLinkPreview, guardNoLinkPreview } = require('../lib/noLinkPreview');
const gate = require('../lib/pairingGate');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

(async () => {
    // Text/caption-e linkPreview null boshe, link lekha hubuhu thake
    const text = withoutLinkPreview({ text: 'dekho https://t.me/example', mentions: ['1@s.whatsapp.net'] });
    assert.strictEqual(text.linkPreview, null);
    assert.strictEqual(text.text, 'dekho https://t.me/example');
    assert.deepStrictEqual(text.mentions, ['1@s.whatsapp.net']);
    const cap = withoutLinkPreview({ image: Buffer.from('x'), caption: 'link https://example.com' });
    assert.strictEqual(cap.linkPreview, null);
    assert.strictEqual(cap.caption, 'link https://example.com');
    // Caller-er object mutate hoy na
    const orig = { text: 'https://example.com' };
    withoutLinkPreview(orig);
    assert.ok(!('linkPreview' in orig));
    // Explicit linkPreview choice thakle chhowa hoy na; media-only/sticker/react untouched
    assert.strictEqual(withoutLinkPreview({ text: 'x', linkPreview: null }).linkPreview, null);
    const sticker = { sticker: Buffer.from('x') };
    assert.strictEqual(withoutLinkPreview(sticker), sticker);
    const react = { react: { text: '❤️', key: {} } };
    assert.strictEqual(withoutLinkPreview(react), react);
    assert.strictEqual(withoutLinkPreview(null), null);

    // Socket wrap: sob sendMessage call-e preview off, double-wrap na
    const calls = [];
    const sock = { sendMessage: async (jid, content, opts) => { calls.push([jid, content, opts]); return { key: { id: '1' } }; } };
    guardNoLinkPreview(sock);
    const wrapped = sock.sendMessage;
    guardNoLinkPreview(sock);
    assert.strictEqual(sock.sendMessage, wrapped, 'double wrap hobe na');
    await sock.sendMessage('g@g.us', { text: 'post https://t.me/example' });
    await sock.sendMessage('g@g.us', { image: Buffer.from('x'), caption: 'cap https://example.com' });
    await sock.sendMessage('g@g.us', { text: 'edit https://example.com', edit: { id: '9' } });
    assert.ok(calls.every(([, c]) => c.linkPreview === null), 'text/caption/edit sob path-e linkPreview null');

    // Main + sub-bot socket factory dutai gated (wrap ek jaygay cover)
    for (const f of ['index.js', 'lib/subBots.js']) {
        assert.ok(read(f).includes('gateSocketFactory(makeWASocket'), f + ': socket gate factory diye');
    }
    assert.ok(read('lib/pairingGate.js').includes("require('./noLinkPreview').guardNoLinkPreview(sock)"));

    // Channel forward path: gated socket diye text post + media caption
    const sent = [];
    const fakeFactory = () => ({
        requestPairingCode: async () => 'CODE',
        sendMessage: async (jid, content) => { sent.push(content); return { key: { id: 'k' + sent.length }, message: {} }; }
    });
    const chanSock = gate.gateSocketFactory(fakeFactory, 'main')({});
    const chan = require('../lib/channelToWhatsApp');
    await chan.sendPostToGroup(chanSock, 'g@g.us',
        { text: 'setup https://t.me/example', media: null }, 'setup https://t.me/example', {});
    assert.strictEqual(sent[0].linkPreview, null, 'channel text post-e preview off');
    assert.ok(sent[0].text.includes('https://t.me/example'), 'link lekha thake');

    // Relay proto path-e preview card field banano hoy na; channel-e
    // matchedText shudhu unofficial text link-er hidden link (card na,
    // check-text-link-e assert), thumbnail/canonicalUrl kothao na.
    for (const f of ['lib/buttonEngine.js', 'lib/telegramControl.js']) {
        const src = read(f);
        assert.ok(!/matchedText\s*:|canonicalUrl\s*:/.test(src), f + ': preview proto field nai');
    }
    assert.ok(!/jpegThumbnail\s*:|canonicalUrl\s*:/.test(read('lib/channelToWhatsApp.js')),
        'channel: thumbnail/canonicalUrl nai, preview card hobe na');
    console.log('check-no-link-preview: all assertions passed');
})().catch((e) => { console.error(e); process.exit(1); });
