'use strict';
// 🎯 Hangman: start/guess letter+word/hint/stop/win/lose, per-chat state.
// Telegram: existing Fun 🎯 Hangman button -> Start/Hint/Stop + A-Z buttons,
// picker + WhatsApp-ack-before-✅confirm, state synced with WhatsApp.
const assert = require('assert');
const hm = require('../commands/hangman');

function mockSock(sent) {
    return { user: { id: '999@s.whatsapp.net' },
        sendMessage: async (chatId, payload) => { sent.push({ chatId, payload }); return { key: { id: 'wa' } }; } };
}

(async () => {
    hm._clearForTest();
    const sent = []; const sock = mockSock(sent);
    // Start with fixed word, drawing + masked + Bangla.
    let r = await hm.startHangman(sock, 'g1@g.us', { word: 'dhaka' });
    assert.strictEqual(r.state, 'playing');
    assert.ok(sent[0].payload.text.includes('_ _ _ _ _') && sent[0].payload.text.includes('+---+'), 'masked+drawing');
    assert.ok(/[ঀ-৿]/.test(sent[0].payload.text), 'Bangla text');
    // Per-chat isolation.
    await hm.startHangman(sock, 'g2@g.us', { word: 'river' });
    assert.strictEqual(hm.getGame('g1@g.us').word, 'dhaka');
    assert.strictEqual(hm.getGame('g2@g.us').word, 'river');
    // Correct + duplicate + wrong letter.
    r = await hm.guessLetter(sock, 'g1@g.us', 'D');
    assert.ok(r.text.includes('D _ _ _ _') || r.text.includes('D'), 'correct reveals');
    r = await hm.guessLetter(sock, 'g1@g.us', 'd');
    assert.ok(r.text.includes('আগেই'), 'duplicate warned');
    r = await hm.guessLetter(sock, 'g1@g.us', 'z');
    assert.strictEqual(hm.getGame('g1@g.us').wrong, 1);
    assert.ok(r.text.includes('O'), 'stage drawing advances');
    // Hint.
    r = await hm.hangmanHint(sock, 'g1@g.us');
    assert.ok(r.text.includes('রাজধানী'), 'hint shown');
    // Whole-word win.
    r = await hm.guessLetter(sock, 'g1@g.us', 'dhaka');
    assert.strictEqual(r.state, 'won');
    assert.strictEqual(hm.getGame('g1@g.us'), null, 'game cleared on win');
    // Letter-by-letter win.
    await hm.startHangman(sock, 'g1@g.us', { word: 'bot' in Object.fromEntries(hm.WORDS) ? 'bot' : 'dhaka' });
    // (bot not in word list; use dhaka letters)
    for (const c of ['d', 'h', 'a', 'k']) r = await hm.guessLetter(sock, 'g1@g.us', c);
    assert.strictEqual(r.state, 'won', 'letter win');
    // Lose after 6 wrong.
    await hm.startHangman(sock, 'g1@g.us', { word: 'dhaka' });
    for (const c of ['b', 'c', 'e', 'f', 'g', 'i']) r = await hm.guessLetter(sock, 'g1@g.us', c);
    assert.strictEqual(r.state, 'lost');
    assert.ok(r.text.includes('DHAKA'), 'lose reveals word');
    // Stop + no-game + command router.
    r = await hm.hangmanCommand(sock, 'g1@g.us', []);
    assert.strictEqual(r.state, 'playing');
    r = await hm.hangmanCommand(sock, 'g1@g.us', ['stop']);
    assert.strictEqual(r.state, 'stopped');
    r = await hm.guessLetter(sock, 'g1@g.us', 'a');
    assert.strictEqual(r.state, 'none');
    console.log('check-hangman: OK (start/guess/hint/stop/win/lose/per-chat)');

    // ---- Telegram ----
    hm._clearForTest();
    const tc = require('../lib/telegramControl');
    const tgSent = []; const waSent = [];
    const fetchImpl = async (url, opts) => {
        tgSent.push({ method: String(url).split('/').pop(), body: JSON.parse(opts.body || '{}') });
        return { ok: true, json: async () => ({ ok: true, result: { message_id: 99, entities: [{ type: 'custom_emoji' }] } }) };
    };
    const waSock = { user: { id: '999@s.whatsapp.net', name: 'Mahiru Shiina' }, authState: { creds: { registered: true } }, __mahiruConnectionState: 'open', ws: { readyState: 1 }, 
        groupFetchAllParticipating: async () => ({}), groupMetadata: async () => ({ participants: [] }),
        sendMessage: async (chatId, payload) => { waSent.push({ chatId, payload }); return { key: { id: 'wa1' } }; } };
    const chat = { chatId: '120363@g.us', isGroup: true, groupName: 'Bot test', name: '', phone: '', lid: '', lastTime: 1, messages: [] };
    const deps = { config: { token: 'test-token', chatId: '111', adminIds: ['111'] }, fetchImpl,
        getSock: () => waSock, telegramInbox: { listChats: () => [chat], getChat: () => chat } };
    const cb = (data) => ({ callback_query: { id: 'cb1', from: { id: 111 }, data, message: { message_id: 5, chat: { id: 111, type: 'private' } } } });
    const lastKb = () => { const b = tgSent[tgSent.length - 1].body; if (b.reply_markup?.inline_keyboard) return b.reply_markup.inline_keyboard; const html = String(b.rich_message?.html || ''); const btns = [...html.matchAll(/<tg-button[^>]*?(?:data|callback_data)="([^"]*)"[^>]*>([^<]*)<\/tg-button>/g)].map(m => ({ callback_data: m[1], text: m[2], style: (m[0].match(/style="([^"]*)"/) || [])[1] })); return [btns]; };
    const lastText = () => String(tgSent[tgSent.length - 1].body.text || tgSent[tgSent.length - 1].body.rich_message?.html || '');

    // Fun menu -> Hangman button (index 6) -> hangman screen with Start.
    let tr = await tc.handleTelegramUpdate(cb('x:fun'), deps);
    assert.ok(JSON.stringify(lastKb()).includes('Hangman'), 'fun menu hangman button');
    tr = await tc.handleTelegramUpdate(cb('x:funpick:6'), deps);
    assert.strictEqual(tr.action, 'x-hangman-menu');
    assert.ok(JSON.stringify(lastKb()).includes('x:hang:start'), 'start button');
    // Start with no chat -> picker (real name) -> select -> game starts + ack confirm + A-Z.
    tr = await tc.handleTelegramUpdate(cb('x:hang:start'), deps);
    assert.strictEqual(tr.action, 'x-chat-picker');
    assert.ok(JSON.stringify(lastKb()).includes('Bot test'), 'picker real name');
    tr = await tc.handleTelegramUpdate(cb('x:chat:hangmanrun:0'), deps);
    assert.strictEqual(tr.action, 'x-hangman-menu');
    assert.strictEqual(waSent.length, 1, 'start sent to WhatsApp');
    assert.ok(waSent[0].payload.text.includes('Hangman game শুরু'), 'WA start message');
    assert.ok(tgSent.some(m => String(m.body.text || m.body.rich_message?.html || '').includes('পাঠানো হচ্ছে')), 'pending before confirm');
    assert.ok(lastText().includes('✅') && lastText().includes('WhatsApp confirm'), 'confirm after ack');
    const flat = lastKb().flat().map(b => b.callback_data);
    for (const c of 'abcdefghijklmnopqrstuvwxyz') assert.ok(flat.includes('x:hang:letter:' + c), 'letter button ' + c);
    assert.ok(flat.includes('x:hang:hint') && flat.includes('x:hang:stop') && flat.includes('menu'), 'hint/stop/main menu');
    const styles = lastKb().flat().map(b => b.style).filter(Boolean);
    assert.ok(new Set(styles).size >= 2, 'varied colors: ' + styles.join(','));
    // Letter guess via Telegram syncs state; WhatsApp guess also syncs.
    const game = hm.getGame('120363@g.us');
    assert.ok(game, 'game exists');
    const good = game.word[0];
    tr = await tc.handleTelegramUpdate(cb('x:hang:letter:' + good), deps);
    assert.strictEqual(tr.action, 'x-hangman-menu');
    assert.ok(hm.getGame('120363@g.us').guessed.includes(good), 'TG guess synced');
    const bad = 'abcdefghijklmnopqrstuvwxyz'.split('').find(c => !game.word.includes(c));
    await hm.guessLetter(waSock, '120363@g.us', bad);
    assert.strictEqual(hm.getGame('120363@g.us').wrong, 1, 'WA guess synced');
    // Hint + Stop via Telegram.
    tr = await tc.handleTelegramUpdate(cb('x:hang:hint'), deps);
    assert.ok(waSent[waSent.length - 1].payload.text.includes('Hint'), 'hint sent');
    tr = await tc.handleTelegramUpdate(cb('x:hang:stop'), deps);
    assert.strictEqual(hm.getGame('120363@g.us'), null, 'stopped');
    assert.ok(JSON.stringify(lastKb()).includes('x:hang:start'), 'start again after stop');
    console.log('check-hangman telegram: OK (Start/Hint/Stop/A-Z + picker + ack + sync)');
})().catch((e) => { console.error(e); process.exit(1); });
