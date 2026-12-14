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
    // Text post: anchor lekha na, shudhu asol URL, preview card/linkPreview nai
    const sent = [];
    const sock = { sendMessage: async (jid, content) => { sent.push(content); return { key: { id: 'k1' }, message: {} }; } };
    await chan.sendPostToGroup(sock, 'g@g.us', { ...post, textLinks: prot.links, media: null },
        'Setup __CW_TEXTLINK_0__ dekho', {});
    assert.strictEqual(sent[0].text, 'Setup https://t.me/example dekho');
    assert.ok(!('linkPreview' in sent[0]), 'hidden link payload nai');
    // noLinkPreview wrap plain URL-e preview card bondho kore
    assert.strictEqual(withoutLinkPreview(sent[0]).linkPreview, null);
    // Media caption: anchor-er jaygay URL, externalAdReply/card nai
    await chan.sendPostToGroup(sock, 'g@g.us',
        { textLinks: prot.links, media: { type: 'image', buffer: Buffer.from('x') } },
        'Setup __CW_TEXTLINK_0__', {});
    assert.strictEqual(sent[1].caption, 'Setup https://t.me/example');
    assert.ok(!sent[1].contextInfo?.externalAdReply, 'externalAdReply/card nai');
    // Plain URL send: ekbarei jay, hidden payload nai
    const sentF = [];
    const okSock = { sendMessage: async (jid, content) => {
        sentF.push(content); return { key: { id: 'kf' }, message: {} }; } };
    await chan.sendPostToGroup(okSock, 'g@g.us', { ...post, textLinks: prot.links, media: null },
        'Setup __CW_TEXTLINK_0__ dekho', {});
    assert.strictEqual(sentF.length, 1);
    assert.strictEqual(sentF[0].text, 'Setup https://t.me/example dekho');
    // Edit proto: text-e URL, matchedText/canonicalUrl/card nai
    let relayed = null;
    const editSock = { relayMessage: async (jid, msg) => { relayed = msg; } };
    await chan.editWhatsAppPost(editSock,
        { waKey: { id: 'k1', remoteJid: 'g@g.us' }, groupJid: 'g@g.us', kind: 'text' },
        'Setup __CW_TEXTLINK_0__ notun', {}, { textLinks: prot.links });
    const etm = relayed.protocolMessage.editedMessage.conversation
        ? { text: relayed.protocolMessage.editedMessage.conversation }
        : relayed.protocolMessage.editedMessage.extendedTextMessage;
    assert.strictEqual(etm.text, 'Setup https://t.me/example notun');
    assert.ok(!etm.matchedText && !etm.canonicalUrl, 'hidden link field nai');
    assert.ok(!etm.jpegThumbnail, 'thumbnail nai, card ashbe na');
    // Media caption edit proto: caption-e URL, externalAdReply nai
    let relayed2 = null;
    const editSock2 = { relayMessage: async (jid, msg) => { relayed2 = msg; } };
    const mediaEntry = { waKey: { id: 'k2', remoteJid: 'g@g.us' }, groupJid: 'g@g.us',
        kind: 'image', mediaType: 'image', proto: { imageMessage: { caption: 'old' } } };
    await chan.editWhatsAppPost(editSock2, mediaEntry, 'Setup __CW_TEXTLINK_0__ notun', {},
        { textLinks: prot.links });
    const im = relayed2.protocolMessage.editedMessage.imageMessage;
    assert.strictEqual(im.caption, 'Setup https://t.me/example notun');
    assert.ok(!im.contextInfo?.externalAdReply, 'externalAdReply/card nai');
    await chan.editWhatsAppPost(editSock2,
        { ...mediaEntry, proto: { imageMessage: { caption: 'x',
            contextInfo: { externalAdReply: { sourceUrl: 'https://t.me/example' } } } } },
        'Setup video notun', {}, { textLinks: [] });
    assert.ok(!relayed2.protocolMessage.editedMessage.imageMessage.contextInfo?.externalAdReply,
        'link sorale externalAdReply thake na');
    console.log('check-text-link PASS');
})().catch(e => { console.error(e); process.exit(1); });
