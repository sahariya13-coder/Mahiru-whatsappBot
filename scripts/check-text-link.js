const assert = require('assert');
const chan = require('../lib/channelToWhatsApp');
const { withoutLinkPreview } = require('../lib/noLinkPreview');
(async () => {
    // Telegram text_link entity extract (offset UTF-16)
    const post = chan.extractPost({ message_id: 1, text: 'Setup video dekho ekhane',
        entities: [{ type: 'text_link', offset: 6, length: 5, url: 'https://t.me/example' }] });
    assert.deepStrictEqual(post.textLinks.map(l => [l.text, l.url]), [['video', 'https://t.me/example']]);
    // Protect -> AI arrange placeholder thake -> restore-e shudhu URL
    const prot = chan.protectTextLinks(post.text, post.textLinks);
    assert.ok(prot.text.includes('__CW_TEXTLINK_0__') && !prot.text.includes('video'));
    const arranged = await chan.aiArrange(prot.text + ' lomba text sajano hobe ekhane aro kichu kotha ache',
        { generateReply: async () => ({ ok: true, text: '*Setup*\n__CW_TEXTLINK_0__ dekho ekhane lomba text sajano hobe' }) });
    assert.ok(arranged.includes('__CW_TEXTLINK_0__'), 'arrange-e placeholder thake');
    // AI placeholder fele dile original (protected) safe
    const dropped = await chan.aiArrange(prot.text + ' lomba text sajano hobe ekhane aro kichu kotha ache',
        { generateReply: async () => ({ ok: true, text: 'Setup dekho' }) });
    assert.ok(dropped.includes('__CW_TEXTLINK_0__'), 'placeholder drop hole original');
    // Restore: anchor na, URL text; hidden link payload nai
    const restored = chan.restoreTextLinks('Setup __CW_TEXTLINK_0__ dekho', prot.links);
    assert.strictEqual(restored.text, 'Setup https://t.me/example dekho');
    assert.strictEqual(restored.link, null);
    // Ekadhik text link: sobgula-i URL
    const multi = chan.extractPost({ message_id: 2, text: 'Ek video ar audio shuno',
        entities: [{ type: 'text_link', offset: 3, length: 5, url: 'https://t.me/v' },
                   { type: 'text_link', offset: 12, length: 5, url: 'https://t.me/a' }] });
    const protM = chan.protectTextLinks(multi.text, multi.textLinks);
    assert.strictEqual(chan.restoreTextLinks(protM.text, protM.links).text,
        'Ek https://t.me/v ar https://t.me/a shuno');
    // Text post: shudhu URL text akare, anchor na, linkPreview/card nai
    const sent = [];
    const sock = { sendMessage: async (jid, content) => { sent.push(content); return { key: { id: 'k1' }, message: {} }; } };
    await chan.sendPostToGroup(sock, 'g@g.us', { ...post, textLinks: prot.links, media: null },
        'Setup __CW_TEXTLINK_0__ dekho', {});
    assert.strictEqual(sent[0].text, 'Setup https://t.me/example dekho');
    assert.ok(!sent[0].text.includes('video'), 'anchor lekha na');
    assert.ok(!('linkPreview' in sent[0]), 'hidden linkPreview payload nai');
    // noLinkPreview wrap URL text-e linkPreview null bosay (card bondho)
    assert.strictEqual(withoutLinkPreview(sent[0]).linkPreview, null);
    // Media caption: shudhu URL, externalAdReply/card context nai
    await chan.sendPostToGroup(sock, 'g@g.us',
        { textLinks: prot.links, media: { type: 'image', buffer: Buffer.from('x') } },
        'Setup __CW_TEXTLINK_0__', {});
    assert.strictEqual(sent[1].caption, 'Setup https://t.me/example');
    assert.ok(!sent[1].contextInfo?.externalAdReply, 'caption-e card context nai');
    // Plain URL post ager motoi hubuhu, card na
    await chan.sendPostToGroup(sock, 'g@g.us', { textLinks: [], media: null },
        'Link https://t.me/plain dekho', {});
    assert.strictEqual(sent[2].text, 'Link https://t.me/plain dekho');
    assert.ok(!('linkPreview' in sent[2]));
    // Edit proto: conversation text-e URL, matchedText/canonicalUrl/card nai
    let relayed = null;
    const editSock = { relayMessage: async (jid, msg) => { relayed = msg; } };
    await chan.editWhatsAppPost(editSock,
        { waKey: { id: 'k1', remoteJid: 'g@g.us' }, groupJid: 'g@g.us', kind: 'text' },
        'Setup __CW_TEXTLINK_0__ notun', {}, { textLinks: prot.links });
    const em = relayed.protocolMessage.editedMessage;
    assert.strictEqual(em.conversation, 'Setup https://t.me/example notun');
    assert.ok(!em.extendedTextMessage, 'matchedText/card proto nai');
    // Media caption edit: caption-e URL, externalAdReply muche jay
    let relayed2 = null;
    const editSock2 = { relayMessage: async (jid, msg) => { relayed2 = msg; } };
    const mediaEntry = { waKey: { id: 'k2', remoteJid: 'g@g.us' }, groupJid: 'g@g.us',
        kind: 'image', mediaType: 'image', proto: { imageMessage: { caption: 'old',
            contextInfo: { externalAdReply: { sourceUrl: 'https://t.me/example' } } } } };
    await chan.editWhatsAppPost(editSock2, mediaEntry, 'Setup __CW_TEXTLINK_0__ notun', {},
        { textLinks: prot.links });
    const im = relayed2.protocolMessage.editedMessage.imageMessage;
    assert.strictEqual(im.caption, 'Setup https://t.me/example notun');
    assert.ok(!im.contextInfo?.externalAdReply, 'caption edit-e card context nai');
    console.log('check-text-link PASS');
})().catch(e => { console.error(e); process.exit(1); });
