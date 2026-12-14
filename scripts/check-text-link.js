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
    // Restore: anchor lekha-i, URL dekhabe na; prothom link hidden
    const restored = chan.restoreTextLinks('Setup __CW_TEXTLINK_0__ dekho', prot.links);
    assert.strictEqual(restored.text, 'Setup video dekho');
    assert.ok(!restored.text.includes('https://'), 'asol URL text-e na');
    assert.deepStrictEqual([restored.link.text, restored.link.url], ['video', 'https://t.me/example']);
    // Ekadhik text link: sob anchor lekha, prothomta-i hidden link
    const multi = chan.extractPost({ message_id: 2, text: 'Ek video ar audio shuno',
        entities: [{ type: 'text_link', offset: 3, length: 5, url: 'https://t.me/v' },
                   { type: 'text_link', offset: 12, length: 5, url: 'https://t.me/a' }] });
    const protM = chan.protectTextLinks(multi.text, multi.textLinks);
    const restM = chan.restoreTextLinks(protM.text, protM.links);
    assert.strictEqual(restM.text, 'Ek video ar audio shuno');
    assert.strictEqual(restM.link.url, 'https://t.me/v');
    // Text post: anchor lekha, matched-text=anchor (text-e ache),
    // canonical-url=lukano URL, title=anchor, thumbnail/description nai
    const sent = [];
    const sock = { sendMessage: async (jid, content) => { sent.push(content); return { key: { id: 'k1' }, message: {} }; } };
    await chan.sendPostToGroup(sock, 'g@g.us', { ...post, textLinks: prot.links, media: null },
        'Setup __CW_TEXTLINK_0__ dekho', {});
    assert.strictEqual(sent[0].text, 'Setup video dekho');
    assert.ok(!sent[0].text.includes('https://'), 'URL dekhabe na');
    assert.deepStrictEqual(sent[0].linkPreview, { 'canonical-url': 'https://t.me/example',
        'matched-text': 'video', title: 'video', description: 'video', previewType: 0 });
    // Notun combo: text-eo externalAdReply sourceUrl, card chobi nai
    assert.strictEqual(sent[0].contextInfo.externalAdReply.sourceUrl, 'https://t.me/example');
    assert.strictEqual(sent[0].contextInfo.externalAdReply.title, 'video');
    assert.ok(!sent[0].contextInfo.externalAdReply.thumbnail, 'card chobi nai');
    assert.ok(sent[0].text.includes(sent[0].linkPreview['matched-text']), 'matchedText text-e ache');
    // noLinkPreview wrap explicit linkPreview chhoye na
    assert.strictEqual(withoutLinkPreview(sent[0]).linkPreview, sent[0].linkPreview);
    // Media caption: anchor lekha, externalAdReply title=anchor sourceUrl=link
    await chan.sendPostToGroup(sock, 'g@g.us',
        { textLinks: prot.links, media: { type: 'image', buffer: Buffer.from('x') } },
        'Setup __CW_TEXTLINK_0__', {});
    assert.strictEqual(sent[1].caption, 'Setup video');
    assert.strictEqual(sent[1].contextInfo.externalAdReply.title, 'video');
    assert.strictEqual(sent[1].contextInfo.externalAdReply.sourceUrl, 'https://t.me/example');
    assert.ok(!sent[1].contextInfo.externalAdReply.thumbnail, 'thumbnail/card chobi nai');
    // Plain URL post ager motoi hubuhu, card na
    await chan.sendPostToGroup(sock, 'g@g.us', { textLinks: [], media: null },
        'Link https://t.me/plain dekho', {});
    assert.strictEqual(sent[2].text, 'Link https://t.me/plain dekho');
    assert.ok(!('linkPreview' in sent[2]));
    // Edit proto: extendedText anchor + matchedText/canonicalUrl/title
    let relayed = null;
    const editSock = { relayMessage: async (jid, msg) => { relayed = msg; } };
    await chan.editWhatsAppPost(editSock,
        { waKey: { id: 'k1', remoteJid: 'g@g.us' }, groupJid: 'g@g.us', kind: 'text' },
        'Setup __CW_TEXTLINK_0__ notun', {}, { textLinks: prot.links });
    const em = relayed.protocolMessage.editedMessage;
    assert.strictEqual(em.extendedTextMessage.text, 'Setup video notun');
    assert.strictEqual(em.extendedTextMessage.matchedText, 'video');
    assert.strictEqual(em.extendedTextMessage.canonicalUrl, 'https://t.me/example');
    assert.strictEqual(em.extendedTextMessage.title, 'video');
    assert.strictEqual(em.extendedTextMessage.description, 'video');
    assert.strictEqual(em.extendedTextMessage.contextInfo.externalAdReply.sourceUrl,
        'https://t.me/example');
    assert.ok(!em.extendedTextMessage.jpegThumbnail, 'thumbnail nai');
    // Media caption edit: caption-e anchor, externalAdReply title=anchor
    let relayed2 = null;
    const editSock2 = { relayMessage: async (jid, msg) => { relayed2 = msg; } };
    const mediaEntry = { waKey: { id: 'k2', remoteJid: 'g@g.us' }, groupJid: 'g@g.us',
        kind: 'image', mediaType: 'image', proto: { imageMessage: { caption: 'old',
            contextInfo: { externalAdReply: { sourceUrl: 'https://t.me/example' } } } } };
    await chan.editWhatsAppPost(editSock2, mediaEntry, 'Setup __CW_TEXTLINK_0__ notun', {},
        { textLinks: prot.links });
    const im = relayed2.protocolMessage.editedMessage.imageMessage;
    assert.strictEqual(im.caption, 'Setup video notun');
    assert.strictEqual(im.contextInfo.externalAdReply.title, 'video');
    assert.strictEqual(im.contextInfo.externalAdReply.sourceUrl, 'https://t.me/example');
    // Report preview: text_link lekhar bhitore HTML link, plain URL-o
    const rep = chan.channelReportText({ title: '📣 Channel post WhatsApp group-এ গেছে',
        mapping: { channelTitle: 'Msk', groupName: 'Bot test' },
        msg: { author_signature: 'MSK', chat: { id: -1001 }, date: 1765732800 },
        posts: [{ text: 'Set-up video click ar https://t.me/plain dekho',
            textLinks: [{ text: 'click', url: 'https://t.me/filesbrobot?start=abc', offset: 13, length: 5 }] }] });
    assert(rep.includes('<a href="https://t.me/filesbrobot?start=abc">click</a>'),
        'report preview text_link clickable: ' + rep);
    assert(rep.includes('<a href="https://t.me/plain">https://t.me/plain</a>'),
        'report preview plain URL clickable: ' + rep);
    // Rich renderer oi link restore kore (card renderer-eo clickable)
    const { richInline } = require('../lib/telegramControl');
    const rich = richInline('“Set-up video <a href="https://t.me/filesbrobot?start=abc">click</a>”');
    assert(rich.includes('<a href="https://t.me/filesbrobot?start=abc">click</a>'),
        'richInline https link restore: ' + rich);
    assert(!richInline('<script>x</script>').includes('<script>'), 'onno markup escape thake');
    console.log('check-text-link PASS');
})().catch(e => { console.error(e); process.exit(1); });
