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
    // Restore: anchor lekha strip (click ba jekono lekha post-e na),
    // URL-o na, hidden link na; links button matching-er jonno thake
    const restored = chan.restoreTextLinks('Setup __CW_TEXTLINK_0__ dekho', prot.links);
    assert.strictEqual(restored.text, 'Setup dekho');
    assert.ok(!restored.text.includes('video') && !restored.text.includes('https://'),
        'anchor lekha/URL text-e na');
    assert.strictEqual(restored.link, null, 'hidden preview link na');
    assert.deepStrictEqual(restored.links.map(l => [l.text, l.url]),
        [['video', 'https://t.me/example']]);
    // Anchor alada line-e thakle (screenshot 'click') line-tai sore
    const clickOnly = chan.restoreTextLinks(
        '📌 "Complete 15+ Reactions"\n\n__CW_TEXTLINK_0__', prot.links);
    assert.strictEqual(clickOnly.text, '📌 "Complete 15+ Reactions"');
    // Ekadhik text link: sob anchor strip
    const multi = chan.extractPost({ message_id: 2, text: 'Ek video ar audio shuno',
        entities: [{ type: 'text_link', offset: 3, length: 5, url: 'https://t.me/v' },
                   { type: 'text_link', offset: 12, length: 5, url: 'https://t.me/a' }] });
    const protM = chan.protectTextLinks(multi.text, multi.textLinks);
    const restM = chan.restoreTextLinks(protM.text, protM.links);
    assert.strictEqual(restM.text, 'Ek ar shuno');
    assert.strictEqual(restM.link, null);
    assert.strictEqual(restM.links.length, 2);
    // Text post: anchor strip, URL/card/linkPreview nai
    const sent = [];
    const sock = { sendMessage: async (jid, content) => { sent.push(content); return { key: { id: 'k1' }, message: {} }; } };
    await chan.sendPostToGroup(sock, 'g@g.us', { ...post, textLinks: prot.links, media: null },
        'Setup __CW_TEXTLINK_0__ dekho', {});
    assert.strictEqual(sent[0].text, 'Setup dekho');
    assert.ok(!sent[0].text.includes('video') && !sent[0].text.includes('https://'),
        'anchor/URL dekhabe na');
    assert.ok(!('linkPreview' in sent[0]), 'linkPreview/card na');
    assert.ok(!sent[0].contextInfo, 'text-e externalAdReply card na');
    assert.strictEqual(withoutLinkPreview(sent[0]).linkPreview, null);
    // Button entry anchor text/url-er hole anchor strip holeo button thake
    const btnSent = [];
    const btnSock = { sendMessage: async (jid, content) => { btnSent.push(content); return { key: { id: 'kb' }, message: {} }; },
        relayMessage: async (jid, msg) => { btnSent.push(msg); } };
    const btnRec = await chan.sendPostToGroup(btnSock, 'g@g.us',
        { ...post, textLinks: prot.links, media: null },
        'Setup __CW_TEXTLINK_0__ dekho',
        { buttonEntries: [{ id: 'b1', text: 'video', url: 'https://t.me/example', enabled: true }] });
    assert.strictEqual(btnRec.kind, 'button', 'anchor strip holeo button jay');
    assert.deepStrictEqual(btnRec.buttons.map(b => [b.text, b.url]),
        [['video', 'https://t.me/example']]);
    const btnBody = JSON.stringify(btnSent);
    assert.ok(btnBody.includes('Setup dekho') && !btnBody.includes('Setup video'),
        'button body-te anchor nai: ' + btnBody);
    // Media caption: anchor strip, card context nai
    await chan.sendPostToGroup(sock, 'g@g.us',
        { textLinks: prot.links, media: { type: 'image', buffer: Buffer.from('x') } },
        'Setup __CW_TEXTLINK_0__', {});
    assert.strictEqual(sent[1].caption, 'Setup');
    assert.ok(!sent[1].contextInfo, 'caption-e card context nai');
    // Plain URL post ager motoi hubuhu, card na
    await chan.sendPostToGroup(sock, 'g@g.us', { textLinks: [], media: null },
        'Link https://t.me/plain dekho', {});
    assert.strictEqual(sent[2].text, 'Link https://t.me/plain dekho');
    assert.ok(!('linkPreview' in sent[2]));
    // Edit proto: anchor strip, matchedText/title/card nai
    let relayed = null;
    const editSock = { user: { id: '111@s.whatsapp.net' }, groupMetadata: async () => ({ addressingMode: 'pn', participants: [{ id: '111@s.whatsapp.net' }] }), relayMessage: async (jid, msg) => { relayed = msg; } };
    await chan.editWhatsAppPost(editSock,
        { waKey: { id: 'k1', remoteJid: 'g@g.us' }, groupJid: 'g@g.us', kind: 'text' },
        'Setup __CW_TEXTLINK_0__ notun', {}, { textLinks: prot.links });
    const em = relayed.protocolMessage.editedMessage;
    assert.strictEqual(em.conversation || em.extendedTextMessage?.text, 'Setup notun');
    assert.ok(!JSON.stringify(em).includes('video'), 'edit-e anchor nai');
    assert.ok(!JSON.stringify(em).includes('matchedText'), 'matchedText nai');
    assert.ok(!JSON.stringify(em).includes('https://t.me/example'), 'URL alada na');
    assert.ok(!em.extendedTextMessage?.contextInfo?.externalAdReply, 'edit-e card na');
    assert.ok(!em.extendedTextMessage?.jpegThumbnail, 'thumbnail nai');
    // Media caption edit: caption-e anchor strip, card na
    let relayed2 = null;
    const editSock2 = { user: { id: '111@s.whatsapp.net' }, groupMetadata: async () => ({ addressingMode: 'pn', participants: [{ id: '111@s.whatsapp.net' }] }), relayMessage: async (jid, msg) => { relayed2 = msg; } };
    const mediaEntry = { waKey: { id: 'k2', remoteJid: 'g@g.us' }, groupJid: 'g@g.us',
        kind: 'image', mediaType: 'image', proto: { imageMessage: { caption: 'old',
            contextInfo: { externalAdReply: { sourceUrl: 'https://t.me/example' } } } } };
    await chan.editWhatsAppPost(editSock2, mediaEntry, 'Setup __CW_TEXTLINK_0__ notun', {},
        { textLinks: prot.links });
    const im = relayed2.protocolMessage.editedMessage.imageMessage;
    assert.strictEqual(im.caption, 'Setup notun');
    assert.ok(!im.contextInfo?.externalAdReply, 'caption edit-e card na');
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
