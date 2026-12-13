'use strict';
// .animu: all 9 types work, usage exact, tag sender/target, API failure safe.
const assert = require('assert');
const animu = require('../commands/anime');

const USAGE = 'ব্যবহার: .animu <ধরন>\nধরনসমূহ: nom, poke, cry, kiss, pat, hug, wink, face-palm, quote';
const TYPES = ['nom', 'poke', 'cry', 'kiss', 'pat', 'hug', 'wink', 'face-palm', 'quote'];

function mockSock(sent) {
    return {
        user: { name: 'Mahiru Shiina' },
        groupMetadata: async () => ({ participants: [] }),
        sendMessage: async (chatId, payload, opts) => { sent.push({ chatId, payload, opts }); return { key: { id: 'out' } }; }
    };
}
function msg(extra = {}) {
    return {
        key: { remoteJid: '120363@g.us', participant: '111111111111111@lid' },
        pushName: 'Sender',
        message: { extendedTextMessage: { text: '.animu hug', contextInfo: extra.contextInfo || {} } }
    };
}

const firstDone = (async () => {
    const fetched = [];
    animu._setFetchForTest(async (url) => {
        fetched.push(String(url));
        if (String(url).includes('animechan')) {
            return { ok: true, status: 200, json: async () => ({ data: { content: 'Test quote.', character: { name: 'Naruto' }, anime: { name: 'Naruto' } } }) };
        }
        return { ok: true, status: 200, json: async () => ({ results: [{ url: 'https://nekos.best/api/v2/x/test.gif', anime_name: 'Test' }] }) };
    });

    // All 9 types send something with Bangla caption/text + sender tag.
    for (const type of TYPES) {
        const sent = [];
        await animu.animeCommand(mockSock(sent), '120363@g.us', msg(), [type]);
        assert.strictEqual(sent.length, 1, `${type}: exactly one send`);
        const p = sent[0].payload;
        if (type === 'quote') {
            assert.ok(p.text.includes('Test quote.') && p.text.includes('Naruto'), 'quote content');
        } else {
            assert.ok(p.video?.url?.endsWith('.gif') && p.gifPlayback === true, `${type}: gif video payload`);
            assert.ok(/[\u0980-\u09FF]/.test(p.caption), `${type}: Bangla caption`);
            assert.ok(p.caption.includes('@111111111111111'), `${type}: sender tag in caption`);
            assert.ok(p.mentions.includes('111111111111111@lid'), `${type}: sender in mentions`);
        }
    }
    // face-palm hits nekos "facepalm" category.
    assert.ok(fetched.some((u) => u.endsWith('/facepalm')), 'facepalm category: ' + fetched.join(','));

    // Mention target -> both tagged.
    {
        const sent = [];
        const m = msg({ contextInfo: { mentionedJid: ['222222222222222@lid'] } });
        await animu.animeCommand(mockSock(sent), '120363@g.us', m, ['hug']);
        const p = sent[0].payload;
        assert.ok(p.caption.includes('@111111111111111') && p.caption.includes('@222222222222222'), 'both tags: ' + p.caption);
        assert.ok(p.mentions.includes('222222222222222@lid'), 'target in mentions');
    }
    // Reply target -> tagged.
    {
        const sent = [];
        const m = msg({ contextInfo: { participant: '333333333333333@lid', stanzaId: 'x' } });
        await animu.animeCommand(mockSock(sent), '120363@g.us', m, ['pat']);
        assert.ok(sent[0].payload.caption.includes('@333333333333333'), 'reply target tag');
    }

    // No type / invalid type -> exact usage.
    for (const args of [[], [''], ['xyz'], ['loli']]) {
        const sent = [];
        await animu.animeCommand(mockSock(sent), '120363@g.us', msg(), args);
        assert.strictEqual(sent[0].payload.text, USAGE, `usage for ${JSON.stringify(args)}`);
    }
    // Aliases normalize.
    assert.strictEqual(animu.normalizeType('facepalm'), 'face-palm');
    assert.strictEqual(animu.normalizeType('animuquote'), 'quote');

    // API failure -> Bangla error, no crash. Quote falls back locally.
    animu._setFetchForTest(async () => { throw new Error('network down'); });
    {
        const sent = [];
        await animu.animeCommand(mockSock(sent), '120363@g.us', msg(), ['hug']);
        assert.ok(sent[0].payload.text.includes('সমস্যা হয়েছে'), 'gif API failure Bangla error');
    }
    {
        const sent = [];
        await animu.animeCommand(mockSock(sent), '120363@g.us', msg(), ['quote']);
        assert.ok(sent[0].payload.text.includes('Anime Quote'), 'quote local fallback');
    }

    console.log('check-animu: OK (9 types + usage + tags + fallback)');
})().catch((e) => { console.error(e); process.exit(1); });

// ---- Telegram control: existing 🎌 Anime button -> 9 type buttons ----
(async () => {
    await firstDone;
    const tc = require('../lib/telegramControl');
    const tgSent = [];
    const waSent = [];
    const fetchImpl = async (url, opts) => {
        const body = JSON.parse(opts.body || '{}');
        tgSent.push({ method: String(url).split('/').pop(), body });
        return { ok: true, json: async () => ({ ok: true, result: { message_id: 99, entities: [{ type: 'custom_emoji' }] } }) };
    };
    const sock = {
        user: { id: '999@s.whatsapp.net', name: 'Mahiru Shiina' },
        groupFetchAllParticipating: async () => ({}),
        groupMetadata: async () => ({ participants: [] }),
        sendMessage: async (chatId, payload) => { waSent.push({ chatId, payload }); return { key: { id: 'wa1' } }; }
    };
    const chat = { chatId: '120363@g.us', isGroup: true, groupName: 'Bot test', name: '', phone: '', lid: '', lastTime: 1, messages: [] };
    const deps = {
        config: { token: 'test-token', chatId: '111', adminIds: ['111'] },
        fetchImpl, getSock: () => sock,
        telegramInbox: { listChats: () => [chat], getChat: () => chat }
    };
    const cb = (data) => ({ callback_query: { id: 'cb1', from: { id: 111 }, data, message: { message_id: 5, chat: { id: 111, type: 'private' } } } });
    const lastKb = () => tgSent[tgSent.length - 1].body.reply_markup.inline_keyboard;
    const lastText = () => String(tgSent[tgSent.length - 1].body.text || '');

    animu._setFetchForTest(async () => ({ ok: true, status: 200, json: async () => ({ results: [{ url: 'https://nekos.best/api/v2/hug/x.gif' }] }) }));

    // Existing location: Lyrics/News/Anime screen has the Animu button.
    let r = await tc.handleTelegramUpdate(cb('x:info'), deps);
    assert.ok(JSON.stringify(lastKb()).includes('x:infopick:anime'), 'existing Anime button present');

    // Tap it -> each type its own inline button, 2 per row, quote lone, Back/Main footer.
    r = await tc.handleTelegramUpdate(cb('x:infopick:anime'), deps);
    assert.strictEqual(r.action, 'x-animu-menu');
    const kb = lastKb();
    const flat = kb.flat().map(b => b.callback_data);
    for (const t of TYPES) assert.ok(flat.includes('x:animu:' + t), 'type button ' + t);
    assert.strictEqual(kb[0].length, 2, '2 per row');
    assert.strictEqual(kb[4].length, 1, 'quote lone full-width row');
    assert.ok(flat.includes('nav:back') && flat.includes('menu'), 'Back + Main Menu footer: ' + JSON.stringify(kb));
    // Coordinated colors: styles assigned, not all same.
    const styles = kb.flat().map(b => b.style).filter(Boolean);
    assert.ok(new Set(styles).size >= 2, 'varied button colors: ' + styles.join(','));

    // No chat selected -> chat picker with real name, then send + ack confirm.
    r = await tc.handleTelegramUpdate(cb('x:animu:hug'), deps);
    assert.strictEqual(r.action, 'x-chat-picker');
    assert.ok(JSON.stringify(lastKb()).includes('Bot test'), 'picker real group name');
    r = await tc.handleTelegramUpdate(cb('x:chat:animurun:0'), deps);
    assert.strictEqual(r.action, 'x-animu-ok');
    assert.strictEqual(waSent.length, 1, 'one WhatsApp send');
    assert.ok(waSent[0].payload.gifPlayback && waSent[0].chatId === '120363@g.us', 'gif to selected chat');
    assert.ok(tgSent.some(m => String(m.body.text || '').includes('পাঠানো হচ্ছে')), 'pending shown before confirm');
    assert.ok(lastText().includes('✅ WhatsApp confirm'), 'confirm after ack: ' + lastText());

    // Chat context retained -> next type sends directly, no picker.
    r = await tc.handleTelegramUpdate(cb('x:animu:kiss'), deps);
    assert.strictEqual(r.action, 'x-animu-ok');
    assert.strictEqual(waSent.length, 2, 'direct send with selected chat');

    console.log('check-animu telegram: OK (9 type buttons + picker + ack confirm)');
})().catch((e) => { console.error(e); process.exit(1); });
