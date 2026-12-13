const assert = require('assert');
const { stripLoneSurrogates, truncateGraphemes, sanitizeButtonText, sanitizeKeyboard, sanitizeTelegramBody } = require('../lib/utf8Safe');
const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const wellFormed = (s) => !lone.test(s) && Buffer.from(s, 'utf8').toString('utf8') === s.replace(/�/g, '�');

// Emoji group name truncated at the old slice(0,60) boundary split a pair
const name = '1. 👥 ' + 'x'.repeat(52) + '💗 LM Network Zone';
assert(lone.test(name.slice(0, 60)) || wellFormed(truncateGraphemes(name, 60)));
assert(wellFormed(truncateGraphemes(name, 60)), truncateGraphemes(name, 60));
// ZWJ / flag / skin-tone graphemes never split
for (const e of ['👨‍👩‍👧‍👦', '🇧🇩', '👋🏽', '❤️', '🗑️']) {
    const t = truncateGraphemes('ab' + e + 'cd', 3);
    assert(wellFormed(t) && t.endsWith(e), t);
}
// Pre-broken input (lone surrogates already stored) is repaired
assert(wellFormed(stripLoneSurrogates('bad \uD83D name \uDC97 end')));
assert(wellFormed(sanitizeButtonText('💗'.repeat(80))));
// Keyboard + body sanitization, serial-once chanwa row preserved
const kb = sanitizeKeyboard({ inline_keyboard: [
    [{ text: '1. 🔴 OFF', callback_data: 'chanwa:toggle:a' }, { text: '🗑️ Delete', callback_data: 'chanwa:del:a' }],
    [{ text: '2. 🟢 ON', callback_data: 'chanwa:toggle:b' }, { text: '🗑️ Delete', callback_data: 'chanwa:del:b' }],
    [{ text: name.slice(0, 60), callback_data: 'chanwa:group:0' }]
]});
assert.strictEqual(kb.inline_keyboard[0][0].text, '1. 🔴 OFF');
assert.strictEqual(kb.inline_keyboard[0][1].text, '🗑️ Delete');
assert.strictEqual(kb.inline_keyboard[1][0].text, '2. 🟢 ON');
assert(wellFormed(kb.inline_keyboard[2][0].text));
const body = sanitizeTelegramBody({ text: 'hi \uD83D', reply_markup: kb });
assert(wellFormed(body.text));

// tgApi end-to-end: captured payload has no lone surrogate anywhere
(async () => {
    const { tgApi } = require('../lib/telegramControl');
    let captured = null;
    const fetchImpl = async (url, opts) => {
        captured = opts.body;
        return { ok: true, json: async () => ({ ok: true, result: { message_id: 1 } }) };
    };
    await tgApi(fetchImpl, 'T', 'editMessageText', {
        chat_id: 1, message_id: 2, text: '📣 Channel → WhatsApp\n1. MSK CONFIG → 👥 —_💗 LM Network Zone — OFF ❌',
        reply_markup: { inline_keyboard: [
            [{ text: '1. 🔴 OFF', callback_data: 'chanwa:toggle:x' }, { text: '🗑️ Delete', callback_data: 'chanwa:del:x' }],
            [{ text: name.slice(0, 60), callback_data: 'chanwa:group:0' }]
        ] }
    });
    assert(captured && !lone.test(captured), 'payload contains lone surrogate');
    const parsed = JSON.parse(captured);
    assert.strictEqual(parsed.reply_markup.inline_keyboard[0][0].text.replace(/<[^>]+>/g, '').includes('1.'), true);
    console.log('check-utf8-buttons OK');
})().catch(e => { console.error(e); process.exit(1); });
