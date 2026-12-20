'use strict';
// Regression (Msk 2026-12-14): reply screen upore original message quote,
// sent confirm-eo same quote — kon message-e reply gelo bujha jabe.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const tc = require('../lib/telegramControl');

// Quote formatting: sender + text, media type + caption, escaping, long.
assert.strictEqual(tc.replyQuoteText({ senderName: 'Murad', text: 'hi <b>boss</b>' }),
    '↩️ Reply — Murad\n❝ hi &lt;b&gt;boss&lt;/b&gt;');
assert.ok(tc.replyQuoteText({ senderName: 'A', type: 'image', text: 'caption' }).includes('📷 Photo — caption'));
assert.ok(tc.replyQuoteText({ senderName: 'A', type: 'voice', text: '' }).includes('🎙️ Voice'));
assert.strictEqual(tc.replyQuoteText(null), '');
const long = tc.withReplyQuote('↩️ Reply', { senderName: 'A', text: Array(20).fill('line').join('\n') }, 'Reply likho:');
assert.ok(long.startsWith('↩️ Reply\n↩️ Reply — A'));
const rich = tc.richFromText(long);
assert.ok(rich.includes('<details'), 'long quote partial-first details');

const sent = [], waSent = [], recorded = [];
const fetchImpl = async (url, opts) => {
    const body = JSON.parse(opts.body || '{}');
    sent.push({ method: String(url).split('/').pop(), body });
    return { ok: true, json: async () => ({ ok: true, result: { message_id: 99, entities: [{ type: 'custom_emoji' }] } }) };
};
const sock = { user: { id: '8801000000000@s.whatsapp.net', name: 'Mahiru' }, authState: { creds: { registered: true, me: { id: '8801000000000@s.whatsapp.net' } } }, __mahiruConnectionState: 'open', ws: { readyState: 1 },
    groupFetchAllParticipating: async () => ({ '123@g.us': { subject: 'Bot test' } }),
    sendMessage: async (chatId, content, opts) => { waSent.push({ chatId, content, opts }); return { key: { id: 'out1' } }; } };
const item = { msgId: 'm1', text: 'original question?', senderName: 'Murad', time: 1, chatId: '123@g.us', isGroup: true };
const chat = { chatId: '123@g.us', isGroup: true, groupName: 'Bot test', name: '', phone: '', lid: '', lastTime: 1, messages: [item] };
const inbox = { listChats: () => [chat], getChat: id => id === chat.chatId ? chat : null,
    get: () => item, list: () => [item], record: (e) => recorded.push(e), markRead: () => {}, getIgnoreOwn: () => false };
const deps = { config: { token: 't', chatId: '111', adminIds: ['111'] }, fetchImpl, getSock: () => sock, telegramInbox: inbox };
const cb = data => ({ callback_query: { id: 'c', from: { id: 111 }, data, message: { message_id: 5, chat: { id: 111, type: 'private' } } } });
const msg = text => ({ message: { message_id: 6, from: { id: 111 }, chat: { id: 111, type: 'private' }, text } });
const lastBody = () => JSON.stringify(sent[sent.length - 1]?.body || {});

(async () => {
    await tc.handleTelegramUpdate(cb('inbox'), deps);
    let r = await tc.handleTelegramUpdate(cb('inboxmsgreply:0:0'), deps);
    assert.strictEqual(r.action, 'inbox-reply-prompt');
    assert.ok(lastBody().includes('Murad') && lastBody().includes('original question?'), 'reply screen quote on top');
    r = await tc.handleTelegramUpdate(msg('my answer'), deps);
    assert.strictEqual(r.action, 'custbtn-screen', 'button preview before send');
    r = await tc.handleTelegramUpdate(cb('custbtn:send'), deps);
    assert.strictEqual(r.action, 'custbtn-sent');
    assert.strictEqual(waSent[waSent.length - 1].opts.quoted.key.id, 'm1', 'WhatsApp quoted original');
    assert.ok(lastBody().includes('original question?'), 'confirm keeps quote');
    // Preset reply confirm also keeps quote.
    await tc.handleTelegramUpdate(cb('inbox'), deps);
    r = await tc.handleTelegramUpdate(cb('inboxmsgpreset:0:0:0'), deps);
    assert.strictEqual(r.action, 'inbox-reply-sent');
    assert.ok(lastBody().includes('original question?'), 'preset confirm quote');
    // Source: fwd + media + album confirms carry quote.
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');
    for (const frag of ["withReplyQuote('↩️ Reply', rec", "withReplyQuote('✅ WhatsApp confirm দিছে — reply পাঠানো হয়েছে।', item)",
        'item || pend.quote', 'quote: replyQuoteOf(item)', 'quote: replyQuoteOf(rec)'])
        assert.ok(src.includes(frag), 'missing ' + frag);
    // Quote persisted permanently in confirmation record, no auto-delete.
    assert.ok(recorded.some(e => e.quote && e.quote.text === 'original question?' && e.quote.senderName === 'Murad'),
        'confirmation record persists quote');
    // (deleteMessage exists for other features, e.g. RULES auto-delete;
    // the quote record above is what must persist.)
    const inboxSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'telegramInbox.js'), 'utf8');
    assert.ok(inboxSrc.includes('quote: entry.quote'), 'inbox norm persists quote');
    console.log('check-reply-quote: all assertions passed');
})().catch(e => { console.error(e); process.exit(1); });
