'use strict';
// .animu: all 40 types work, usage lists all, tag sender/target, API failure safe.
// Telegram: 40 type buttons paginated (12/page), picker + ack confirm.
const assert = require('assert');
const animu = require('../commands/anime');

const USAGE = animu.USAGE;
const TYPES = animu.SUPPORTED;
const EXPECTED = ['nom', 'poke', 'cry', 'kiss', 'pat', 'hug', 'wink', 'face-palm', 'baka', 'bite', 'blush', 'bored', 'cuddle', 'dance', 'feed', 'happy', 'highfive', 'laugh', 'lurk', 'nod', 'nope', 'pout', 'run', 'shoot', 'shrug', 'slap', 'sleep', 'smile', 'smug', 'stare', 'think', 'thumbsup', 'tickle', 'wave', 'yawn', 'yeet', 'handshake', 'kick', 'punch', 'quote'];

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

    assert.deepStrictEqual(TYPES, EXPECTED, '40 types in order');
    assert.ok(USAGE.includes('মোট 40টা') && EXPECTED.every(t => USAGE.includes(t)), 'usage lists all 40');
    // All 40 types send something with Bangla caption/text + sender tag.
    for (const type of TYPES) {
        const sent = [];
        await animu.animeCommand(mockSock(sent), '120363@g.us', msg(), [type]);
        // Loading card (Msk 2026-12-17) alada send/edit/delete — content ekta-i
        const content = sent.filter(s => !/Loading|অপেক্ষা করুন|\[[■□]{10}\]/.test(String(s.payload.text || s.payload.caption || '')) && !s.payload.edit && !s.payload.delete);
        assert.strictEqual(content.length, 1, `${type}: exactly one content send`);
        const p = content[0].payload;
        if (type === 'quote') {
            assert.ok(/[\u0980-\u09FF]/.test(p.text) && !p.text.includes('Test quote'), 'bangla quote only');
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
        const p = sent.find(s => s.payload.video).payload;
        assert.ok(p.caption.includes('@111111111111111') && p.caption.includes('@222222222222222'), 'both tags: ' + p.caption);
        assert.ok(p.mentions.includes('222222222222222@lid'), 'target in mentions');
    }
    // Reply target -> tagged.
    {
        const sent = [];
        const m = msg({ contextInfo: { participant: '333333333333333@lid', stanzaId: 'x' } });
        await animu.animeCommand(mockSock(sent), '120363@g.us', m, ['pat']);
        assert.ok(sent.find(s => s.payload.video).payload.caption.includes('@333333333333333'), 'reply target tag');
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
        assert.ok(sent.some(s => String(s.payload.text || '').includes('সমস্যা হয়েছে')), 'gif API failure Bangla error');
    }
    {
        const sent = [];
        await animu.animeCommand(mockSock(sent), '120363@g.us', msg(), ['quote']);
        assert.ok(sent[0].payload.text.includes('Anime Quote'), 'quote local fallback');
    }

    console.log('check-animu: OK (40 types + usage + tags + fallback)');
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
        user: { id: '999@s.whatsapp.net', name: 'Mahiru Shiina' }, authState: { creds: { registered: true } }, __mahiruConnectionState: 'open', ws: { readyState: 1 }, 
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
    const lastKb = () => { const b = tgSent[tgSent.length - 1].body; if (b.reply_markup?.inline_keyboard) return b.reply_markup.inline_keyboard; const html = String(b.rich_message?.html || ''); const rows = [...html.matchAll(/<tg-button-row>([\s\S]*?)<\/tg-button-row>/g)].map(r => [...r[1].matchAll(/<tg-button[^>]*?(?:data|callback_data)="([^"]*)"[^>]*>([^<]*)<\/tg-button>/g)].map(m => ({ callback_data: m[1], text: m[2], style: (m[0].match(/style="([^"]*)"/) || [])[1] }))); return rows.length ? rows : [[...html.matchAll(/<tg-button[^>]*?(?:data|callback_data)="([^"]*)"[^>]*>([^<]*)<\/tg-button>/g)].map(m => ({ callback_data: m[1], text: m[2] }))]; };
    const lastText = () => String(tgSent[tgSent.length - 1].body.text || tgSent[tgSent.length - 1].body.rich_message?.html || '');

    animu._setFetchForTest(async () => ({ ok: true, status: 200, json: async () => ({ results: [{ url: 'https://nekos.best/api/v2/hug/x.gif' }] }) }));

    // Existing location: Lyrics/News/Anime screen has the Animu button.
    let r = await tc.handleTelegramUpdate(cb('x:info'), deps);
    assert.ok(JSON.stringify(lastKb()).includes('x:infopick:anime'), 'existing Anime button present');

    // Tap it -> paginated type buttons: collect all pages, 40 unique types.
    r = await tc.handleTelegramUpdate(cb('x:infopick:anime'), deps);
    assert.strictEqual(r.action, 'x-animu-menu');
    const seenTypes = [];
    let kb = lastKb();
    for (let page = 0; page < 4; page++) {
        const flat = kb.flat().map(b => b.callback_data);
        for (const d of flat) if (d.startsWith('x:animu:')) seenTypes.push(d.slice(8));
        assert.strictEqual(kb[0].length, 2, '2 per row page ' + page);
        assert.ok(flat.some(d => d.startsWith('x:animupage:')), 'page nav present page ' + page);
        assert.ok(flat.includes('menu'), 'Main Menu footer page ' + page);
        const styles = kb.flat().map(b => b.style).filter(Boolean);
        assert.ok(new Set(styles).size >= 2, 'varied button colors page ' + page + ': ' + styles.join(','));
        if (page < 3) {
            assert.ok(flat.includes('x:animupage:' + (page + 1)), 'Next to page ' + (page + 1));
            r = await tc.handleTelegramUpdate(cb('x:animupage:' + (page + 1)), deps);
            assert.strictEqual(r.action, 'x-animu-menu');
            kb = lastKb();
        }
    }
    assert.deepStrictEqual(seenTypes, EXPECTED, 'all 40 type buttons across pages, no dup/missing');
    // Prev works back to page 1.
    r = await tc.handleTelegramUpdate(cb('x:animupage:0'), deps);
    assert.ok(JSON.stringify(lastKb()).includes('x:animu:nom'), 'Prev back to first page');

    // No chat selected -> chat picker with real name, then send + ack confirm.
    r = await tc.handleTelegramUpdate(cb('x:animu:hug'), deps);
    assert.strictEqual(r.action, 'x-chat-picker');
    assert.ok(JSON.stringify(lastKb()).includes('Bot test'), 'picker real group name');
    r = await tc.handleTelegramUpdate(cb('x:chat:animurun:0'), deps);
    assert.strictEqual(r.action, 'x-animu-ok');
    const waContent = waSent.filter(s => s.payload.gifPlayback);
    assert.strictEqual(waContent.length, 1, 'one WhatsApp content send (loading alada)');
    assert.ok(waContent[0].chatId === '120363@g.us', 'gif to selected chat');
    assert.ok(tgSent.some(m => String(m.body.text || m.body.rich_message?.html || '').includes('পাঠানো হচ্ছে')), 'pending shown before confirm');
    // ✅ may be wrapped in a premium <tg-emoji> tag, so check parts.
    assert.ok(lastText().includes('✅') && lastText().includes('WhatsApp confirm'), 'confirm after ack: ' + lastText());

    // Chat context retained -> next type sends directly, no picker.
    r = await tc.handleTelegramUpdate(cb('x:animu:kiss'), deps);
    assert.strictEqual(r.action, 'x-animu-ok');
    assert.strictEqual(waSent.filter(s => s.payload.gifPlayback).length, 2, 'direct send with selected chat');

    console.log('check-animu telegram: OK (40 type buttons paginated + picker + ack confirm)');
})().catch((e) => { console.error(e); process.exit(1); });
