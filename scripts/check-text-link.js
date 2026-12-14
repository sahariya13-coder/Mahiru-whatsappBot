const assert = require('assert');
const chan = require('../lib/channelToWhatsApp');
const { withoutLinkPreview } = require('../lib/noLinkPreview');
(async () => {
    // Telegram text_link entity extract (offset UTF-16)
    const post = chan.extractPost({ message_id: 1, text: 'Setup video dekho ekhane',
        entities: [{ type: 'text_link', offset: 6, length: 5, url: 'https://t.me/example' }] });
    assert.deepStrictEqual(post.textLinks.map(l => [l.text, l.url]), [['video', 'https://t.me/example']]);
    // Protect -> AI arrange placeholder thake -> restore anchor + first link
    const prot = chan.protectTextLinks(post.text, post.textLinks);
    assert.ok(prot.text.includes('__CW_TEXTLINK_0__') && !prot.text.includes('video'));
    const arranged = await chan.aiArrange(prot.text + ' lomba text sajano hobe ekhane aro kichu kotha ache',
        { generateReply: async () => ({ ok: true, text: '*Setup*\n__CW_TEXTLINK_0__ dekho ekhane lomba text sajano hobe' }) });
    assert.ok(arranged.includes('__CW_TEXTLINK_0__'), 'arrange-e placeholder thake');
    // AI placeholder fele dile original (protected) safe
    const dropped = await chan.aiArrange(prot.text + ' lomba text sajano hobe ekhane aro kichu kotha ache',
        { generateReply: async () => ({ ok: true, text: 'Setup dekho' }) });
    assert.ok(dropped.includes('__CW_TEXTLINK_0__'), 'placeholder drop hole original');
    // Text post: shudhu lekha + hidden matchedText, card field khali, URL lekha-te na
    const sent = [];
    const sock = { sendMessage: async (jid, content) => { sent.push(content); return { key: { id: 'k1' }, message: {} }; } };
    await chan.sendPostToGroup(sock, 'g@g.us', { ...post, textLinks: prot.links, media: null },
        'Setup __CW_TEXTLINK_0__ dekho', {});
    assert.strictEqual(sent[0].text, 'Setup video dekho');
    assert.ok(!sent[0].text.includes('https://'), 'URL alada lekha-te na (fallback shudhu lekha)');
    assert.deepStrictEqual(sent[0].linkPreview,
        { matchedText: 'https://t.me/example', title: '', description: '', previewType: 0 });
    // noLinkPreview wrap explicit matchedText bhange na
    assert.strictEqual(withoutLinkPreview(sent[0]), sent[0]);
    // Media caption: shudhu lekha, matchedText na
    await chan.sendPostToGroup(sock, 'g@g.us',
        { textLinks: prot.links, media: { type: 'image', buffer: Buffer.from('x') } },
        'Setup __CW_TEXTLINK_0__', {});
    assert.strictEqual(sent[1].caption, 'Setup video');
    assert.ok(!('linkPreview' in sent[1]) || sent[1].linkPreview == null);
    // Edit proto: extendedTextMessage matchedText, previewType NONE, card khali
    let relayed = null;
    const editSock = { relayMessage: async (jid, msg) => { relayed = msg; } };
    await chan.editWhatsAppPost(editSock,
        { waKey: { id: 'k1', remoteJid: 'g@g.us' }, groupJid: 'g@g.us', kind: 'text' },
        'Setup __CW_TEXTLINK_0__ notun', {}, { textLinks: prot.links });
    const etm = relayed.protocolMessage.editedMessage.extendedTextMessage;
    assert.strictEqual(etm.text, 'Setup video notun');
    assert.strictEqual(etm.matchedText, 'https://t.me/example');
    assert.strictEqual(etm.previewType, 0);
    assert.strictEqual(etm.title, ''); assert.strictEqual(etm.description, '');
    assert.ok(!etm.jpegThumbnail, 'thumbnail nai, card ashbe na');
    console.log('check-text-link PASS');
})().catch(e => { console.error(e); process.exit(1); });
