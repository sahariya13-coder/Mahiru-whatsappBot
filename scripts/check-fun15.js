'use strict';
// Fun-15 (Msk 2026-12-13 08:39 "এগুলো সব" + audit: existing upgraded,
// missing added) + pending->confirm same-message edit (08:41).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const dataFiles = ['data/telegramExtra.json', 'data/messageCount.json']
    .map(f => [path.join(ROOT, f), fs.existsSync(path.join(ROOT, f)) ? fs.readFileSync(path.join(ROOT, f)) : null]);
const restore = () => dataFiles.forEach(([f, b]) => b ? fs.writeFileSync(f, b) : fs.rmSync(f, { force: true }));

const fun15 = require('../commands/fun15');
const extra = require('../lib/telegramExtra');
const { truthCommand } = require('../commands/truth');
const { insultCommand } = require('../commands/insult');
const shipCommand = require('../commands/ship');
const { startTrivia, answerTrivia, _games: triviaGames } = require('../commands/trivia');
const { tictactoeCommand } = require('../commands/tictactoe');
const memeCommand = require('../commands/meme');
const tc = require('../lib/telegramControl');

const noDevanagari = (t) => assert.ok(!/[\u0900-\u0963\u0965-\u097F]/.test(String(t)), 'no Devanagari: ' + t);
function mockSock() {
    const sent = [];
    return { sent, user: { id: '8801000000000:1@s.whatsapp.net', name: 'Mahiru' },
        groupMetadata: async () => ({ participants: [
            { id: '111@lid' }, { id: '222@lid' }, { id: '333@lid' }] }),
        sendMessage: async (chatId, content, opts) => { sent.push({ chatId, content, opts }); return { key: { id: 'k' + sent.length } }; } };
}
const msg = (jid = '111@lid') => ({ key: { remoteJid: '123@g.us', participant: jid }, pushName: 'Tester',
    message: { extendedTextMessage: { text: '.x', contextInfo: { mentionedJid: ['222@lid'] } } } });

(async () => {
    try {
        const G = '123@g.us';
        // 1 Truth or Dare (existing truth/dare + combined)
        let sock = mockSock();
        await fun15.truthDareCommand(sock, G, msg(), { args: ['truth'] });
        assert.ok(sock.sent[0].content.text.includes('সত্যি')); noDevanagari(sock.sent[0].content.text);
        sock = mockSock(); await truthCommand(sock, G, msg(), { args: ['banglish'] });
        assert.ok(!/[\u0980-\u09FF]/.test(sock.sent[0].content.text), 'truth banglish roman');
        // 2 Roast = insult alias, mention tag
        sock = mockSock(); await insultCommand(sock, G, msg(), { args: [] });
        assert.ok(sock.sent[0].content.mentions.includes('222@lid'), 'roast mention');
        // 3 Ship two members
        sock = mockSock();
        await shipCommand(sock, G, null, { targetJid: '111@lid', targetTag: '@111', secondJid: '222@lid', secondTag: '@222' });
        assert.ok(sock.sent[0].content.text.includes('@111') && sock.sent[0].content.text.includes('@222'), 'ship two tags');
        assert.deepStrictEqual(sock.sent[0].content.mentions, ['111@lid', '222@lid']);
        assert.ok(/%/.test(sock.sent[0].content.text));
        // 4 Quiz Bangla + persistent points
        sock = mockSock();
        await startTrivia(sock, G, { args: [], rand: () => 0.99 });
        const game = triviaGames.get(G); assert.ok(game, 'quiz started');
        assert.ok(/[\u0980-\u09FF]/.test(sock.sent[0].content.text), 'quiz Bangla');
        const before = extra.getXpUser('111@lid')?.points || 0;
        await answerTrivia(sock, G, game.a, { senderJid: '111@lid', senderName: 'Tester' });
        assert.strictEqual(extra.getXpUser('111@lid').points, before + 10, 'quiz points persistent');
        // 5 Would You Rather vote %
        fun15._clearForTest(); sock = mockSock();
        const wyr = await fun15.startWyr(sock, G, {});
        await fun15.wyrCommand(sock, G, msg(), { args: ['1'], senderJid: '111@lid' });
        await fun15.voteWyr(sock, G, '2', { senderJid: '222@lid' });
        assert.ok(sock.sent.at(-1).content.text.includes('50%'), 'wyr vote %: ' + sock.sent.at(-1).content.text);
        assert.ok(wyr.pair.length === 2);
        // 6 Guess number + word
        fun15._clearForTest(); sock = mockSock();
        await fun15.startGuess(sock, G, 'number', { rand: () => 0.41 }); // 42
        let r = await fun15.guessTry(sock, G, '10', { senderJid: '111@lid' });
        assert.ok(!r.won && sock.sent.at(-1).content.text.includes('বড়'));
        r = await fun15.guessTry(sock, G, '42', { senderJid: '111@lid', senderName: 'Tester' });
        assert.ok(r.won, 'guess number win');
        fun15._clearForTest(); sock = mockSock();
        await fun15.startGuess(sock, G, 'word', { rand: () => 0 }); // mango
        r = await fun15.guessTry(sock, G, 'mango', { senderJid: '111@lid' });
        assert.ok(r.won, 'guess word win');
        // 7 TicTacToe existing two-player
        sock = mockSock();
        await tictactoeCommand(sock, G, msg('111@lid'), {});
        assert.ok(sock.sent.length >= 1, 'ttt start responds');
        // 8 Slot persistent balance (forced triple + forced lose)
        sock = mockSock();
        const balBefore = extra.getXpUser('slot@lid')?.coins ?? 100;
        const win = await fun15.spinSlot(sock, G, msg('slot@lid'), { args: ['10'], senderJid: 'slot@lid', rand: () => 0 });
        assert.ok(win.win > 0 && win.balance === balBefore - 10 + 100, 'slot win balance ' + win.balance);
        assert.strictEqual(extra.getXpUser('slot@lid').coins, win.balance, 'slot balance persistent');
        let seq = [0, 0.2, 0.4];
        const lose = await fun15.spinSlot(sock, G, msg('slot@lid'), { args: ['10'], senderJid: 'slot@lid', rand: () => seq.shift() });
        assert.ok(lose.win === 0 && lose.balance === win.balance - 10, 'slot lose balance');
        // 9 Daily Fortune stable per user/day
        const f1 = fun15.fortuneFor('111@lid', '2026-12-13');
        assert.deepStrictEqual(f1, fun15.fortuneFor('111@lid', '2026-12-13'));
        sock = mockSock(); await fun15.fortuneCommand(sock, G, msg(), { args: [], senderJid: '111@lid' });
        assert.ok(/[\u0980-\u09FF]/.test(sock.sent[0].content.text), 'fortune Bangla');
        // 10 Pickup Bangla + Banglish
        sock = mockSock(); await fun15.pickupCommand(sock, G, msg(), { args: [] });
        assert.ok(sock.sent[0].content.mentions.includes('222@lid')); noDevanagari(sock.sent[0].content.text);
        sock = mockSock(); await fun15.pickupCommand(sock, G, msg(), { args: ['banglish'] });
        assert.ok(!/[\u0980-\u09FF]/.test(sock.sent[0].content.text), 'pickup banglish roman');
        // 11 Meme image + Bangla button, content-only (no caption filler)
        sock = mockSock();
        const realFetch = global.fetch;
        global.fetch = async () => ({ headers: { get: () => 'image/jpeg' },
            arrayBuffer: async () => Buffer.from('img') });
        try { await memeCommand(sock, G, msg(), { args: [] }); }
        finally { global.fetch = realFetch; }
        const memeSend = sock.sent.find(s => Buffer.isBuffer(s.content.image) && s.content.buttons); // loading logo image bad assert.ok(memeSend, 'meme image sent');
        assert.ok(/[\u0980-\u09FF]/.test(memeSend.content.buttons[0].buttonText.displayText), 'meme Bangla button');
        // 12 EmojiMix/Sticker + 13 VoiceFun: source wiring present
        const tgSrc = fs.readFileSync(path.join(ROOT, 'lib/telegramControl.js'), 'utf8');
        const mainSrc = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
        for (const needle of ['EmojiMix/Sticker', 'x:stickermaker', 'x:emojimix', 'Voice Note Fun', 'x-voicefun',
            'Truth or Dare', 'x:tod:', 'x:wyrvote:', 'x:guessnum:', 'x:quizans:', 'x:bdmember', 'pendingConfirmEditId'])
            assert.ok(tgSrc.includes(needle), 'telegram wiring: ' + needle);
        for (const needle of ['.truthdare', '.roast', '.quiz', '.wyr', '.guessgame', '.slot', '.fortune', '.pickup', '.voicefun', '.birthday', '.leaderboard'])
            assert.ok(mainSrc.includes(needle), 'WA command: ' + needle);
        sock = mockSock();
        await fun15.voiceFunCommand(sock, G, msg(), { text: '', args: [] }).catch(() => {});
        // 14 Birthday add/list + auto-wish data
        sock = mockSock();
        await fun15.birthdayCommand(sock, G, msg(), { args: ['add', '@222', '05-20'] });
        const bd = extra.listBirthdays().find(b => b.jid === '222@lid' && b.date === '05-20');
        assert.ok(bd && bd.chatId === G, 'birthday stored with chat+jid');
        sock = mockSock(); await fun15.birthdayCommand(sock, G, msg(), { args: ['list'] });
        assert.ok(sock.sent[0].content.text.includes('05-20'), 'birthday list');
        assert.ok(tgSrc.includes('markBirthdayWished'), 'birthday auto-wish scheduler');
        // 15 Leaderboard active + points
        sock = mockSock();
        await fun15.leaderboardCommand(sock, G, msg(), { args: [] });
        assert.ok(sock.sent[0].content.text.includes('লিডারবোর্ড'), 'leaderboard Bangla');
        assert.ok(sock.sent[0].content.text.includes('পয়েন্ট'), 'leaderboard points');

        // Pending -> confirm SAME message edit (typed reply flow)
        const calls = []; let nextId = 500;
        const fetchImpl = async (url, opts) => {
            const method = String(url).split('/').pop();
            const body = JSON.parse(opts.body || '{}');
            calls.push({ method, body });
            return { ok: true, json: async () => ({ ok: true, result: { message_id: nextId++ } }) };
        };
        const waSock = { user: { id: '111@s.whatsapp.net', name: 'Mahiru' }, authState: { creds: { registered: true } }, __mahiruConnectionState: 'open', ws: { readyState: 1 },
            groupFetchAllParticipating: async () => ({ [G]: { subject: 'Bot test' } }),
            sendMessage: async () => ({ key: { id: 'ack' } }) };
        const chat = { chatId: G, isGroup: true, groupName: 'Bot test', name: '', phone: '', lid: '', lastTime: 1,
            messages: [{ msgId: 'm1', text: 'hi', senderName: 'Murad', time: 1 }] };
        const inbox = { listChats: () => [chat], getChat: () => chat, get: () => ({ ...chat.messages[0], chatId: G, isGroup: true }),
            list: () => [], record: () => {}, markRead: () => {}, getIgnoreOwn: () => false };
        const deps = { config: { token: 't', chatId: '111', adminIds: ['111'] }, fetchImpl, getSock: () => waSock, telegramInbox: inbox };
        const cb = (data) => ({ callback_query: { id: 'c', from: { id: 111 }, data, message: { message_id: 5, chat: { id: 111, type: 'private' } } } });
        await tc.handleTelegramUpdate(cb('inbox'), deps);
        await tc.handleTelegramUpdate(cb('inboxchatreply:0'), deps);
        calls.length = 0; nextId = 700;
        let r2 = await tc.handleTelegramUpdate(
            { message: { message_id: 6, from: { id: 111 }, chat: { id: 111, type: 'private' }, text: 'hello edit' } }, deps);
        assert.strictEqual(r2.action, 'custbtn-screen', 'button preview before send');
        calls.length = 0; nextId = 700;
        r2 = await tc.handleTelegramUpdate(cb('custbtn:send'), deps);
        assert.strictEqual(r2.action, 'custbtn-sent');
        const pendingCall = calls.find(c => String(c.body.text || c.body.rich_message?.html || '').includes('পাঠানো হচ্ছে'));
        const confirmCall = calls.find(c => String(c.body.text || c.body.rich_message?.html || '').includes('confirm দিছে'));
        assert.ok(pendingCall && confirmCall, 'pending + confirm present: ' + JSON.stringify(calls.map(c => [c.method, c.body.text])));
        assert.strictEqual(pendingCall.method, 'editMessageText', 'pending edits button-preview message');
        assert.strictEqual(confirmCall.method, 'editMessageText', 'confirm EDITS pending, no new message');
        assert.ok(confirmCall.body.message_id, 'confirm edits a message');
        assert.strictEqual(calls.filter(c => ['sendMessage','sendRichMessage'].includes(c.method)).length, 0, 'no new message, all edits');

        console.log('check-fun15: all 15 + pending-edit OK');
    } finally { restore(); }
})().catch(e => { restore(); console.error(e); process.exit(1); });
