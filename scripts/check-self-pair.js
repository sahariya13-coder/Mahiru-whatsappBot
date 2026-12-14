'use strict';
// Normal user self-pair (Msk 2026-12-14 16:49): jar Bot se nijei pair
// korbe, tar Telegram ID diyei Bot-ta tar hobe. Assign kora slot empty
// thakleo /start dead-end 'Bot 1 nai' na — pair button shoho screen.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const tc = require('../lib/telegramControl');
const stateFile = path.join(__dirname, '..', '.mahiru-backup', 'telegram-state.json');
const stateBefore = fs.existsSync(stateFile) ? fs.readFileSync(stateFile) : null;

(async () => {
    const sent = [];
    const fetchImpl = async (url, opts) => {
        let body = {}; try { body = JSON.parse(opts.body || '{}'); } catch { body = { form: true }; }
        sent.push({ method: String(url).split('/').pop(), body });
        return { ok: true, json: async () => ({ ok: true, result: { message_id: 7 } }) };
    };
    const lastText = () => JSON.stringify(sent[sent.length - 1] || {});
    let list = [{ slot: 1, status: 'empty' }, { slot: 2, status: 'empty' }];
    let ram = { current: 0, maxSubBots: 5, canAdd: 5, usedMb: 200, limitMb: 4096 };
    const pairCalls = [];
    const deps = {
        config: { token: 't', chatId: '111', adminIds: ['111'] }, fetchImpl,
        // Slot 1 user 444-ke assign kora, kintu pair kora nai (screenshot case)
        subAdmins: { 1: '444' }, mainAdmins: [], subBotAdmins: [],
        subBots: {
            listSubBots: () => list,
            getSubBotSocket: () => null,
            ramInfo: () => ram,
            pairSubBotWithNumber: async (slot, number) => { pairCalls.push({ slot, number }); return { slot, code: 'ABCD1234' }; },
            addSubBot: async () => { throw new Error('normal user addSubBot diye onner slot nebe na'); },
        },
    };
    const msg = (text, from) => ({ message: { message_id: 5, text, from: { id: from }, chat: { id: from, type: 'private' } } });
    const cb = (data, from) => ({ callback_query: { id: 'cb' + Math.random(), from: { id: from }, data, message: { message_id: 5, chat: { id: from, type: 'private' } } } });

    // Assign kora kintu pair na kora user: /start-e pair button
    let r = await tc.handleTelegramUpdate(msg('/start', 444), deps);
    assert.strictEqual(r.action, 'guest-menu', '/start self-pair: ' + r.action);
    assert.ok(lastText().includes('আমার Bot add করো') || lastText().includes('Pair করো'), 'pair button ache');
    assert.ok(lastText().includes('subadd'), 'pair button callback subadd');
    assert.ok(!lastText().includes('Bot 1 nai'), 'dead-end label nai');
    assert.ok(!lastText().includes('Sub-Bot') && !lastText().includes('Main Bot'), 'Main/Sub label nai');
    // Msk 2026-12-14 18:44: /start screen-e Restore button nai,
    // kintu /restore command pair charai kaj kore
    assert.ok(!lastText().includes('আমার Bot Restore'), '/start screen-e Restore button nai');
    r = await tc.handleTelegramUpdate(msg('/restore', 444), deps);
    assert.strictEqual(r.action, 'mybackup-restore-prompt', '/restore pair charai: ' + r.action);

    // /backup-o dead-end na, pair screen
    r = await tc.handleTelegramUpdate(msg('/backup', 444), deps);
    assert.strictEqual(r.action, 'subbot-type-number-prompt', '/backup pair prompt: ' + r.action);

    // Purano subctx button tap-eo pair screen
    r = await tc.handleTelegramUpdate(cb('subctx:1:menu', 444), deps);
    assert.strictEqual(r.action, 'subctx-empty-pair', 'subctx empty self-pair: ' + r.action);

    // Pair flow: button -> number type -> nijer assign kora slot-ei code
    r = await tc.handleTelegramUpdate(cb('subadd', 444), deps);
    assert.strictEqual(r.action, 'subbot-type-number-prompt');
    r = await tc.handleTelegramUpdate(msg('01712345678', 444), deps);
    assert.strictEqual(r.action, 'subbot-code-sent', 'code sent: ' + r.action);
    assert.strictEqual(pairCalls.length, 1);
    assert.strictEqual(pairCalls[0].slot, 1, 'nijer assign kora slot-ei pair');
    assert.ok(JSON.stringify(sent).includes('তোমার Bot Pairing Code'), 'code screen nijer Bot ভাষায়');
    assert.ok(!lastText().includes('Sub-Bot'), 'code screen-e Sub label nai');

    // Guest (kono assign nai): /start-e add button, onner assign kora
    // slot 1 na niye khali slot 2-te pair hobe
    list = [{ slot: 1, status: 'empty' }, { slot: 2, status: 'empty' }];
    r = await tc.handleTelegramUpdate(msg('/start', 999), deps);
    assert.ok(lastText().includes('subadd'), 'guest pair button');
    r = await tc.handleTelegramUpdate(cb('subadd', 999), deps);
    assert.strictEqual(r.action, 'subbot-type-number-prompt');
    r = await tc.handleTelegramUpdate(msg('01812345678', 999), deps);
    assert.strictEqual(r.action, 'subbot-code-sent');
    assert.strictEqual(pairCalls[1].slot, 2, 'onner assign kora slot steal na');

    // Pair kora user /backup dile nijer backup screen
    list = [{ slot: 1, status: 'connected' }, { slot: 2, status: 'empty' }];
    r = await tc.handleTelegramUpdate(msg('/backup', 444), deps);
    assert.strictEqual(r.action, 'mybackup-menu', 'paired /backup nijer ta: ' + r.action);

    // Slot full: pair button-er bodle জায়গা খালি নাই
    list = [{ slot: 1, status: 'empty' }];
    ram = { current: 5, maxSubBots: 5, canAdd: 0, usedMb: 4000, limitMb: 4096 };
    r = await tc.handleTelegramUpdate(msg('/start', 444), deps);
    assert.strictEqual(r.action, 'guest-menu');
    assert.ok(lastText().includes('জায়গা খালি নাই'), 'slot full text');
    assert.ok(lastText().includes('noslot'), 'noslot button');
    r = await tc.handleTelegramUpdate(cb('noslot', 444), deps);
    assert.strictEqual(r.action, 'no-slot');
    assert.ok(lastText().includes('জায়গা খালি নাই'));

    // Help: normal user self-pair details, admin leak nai
    const help = require('../lib/telegramHelp');
    const normalHelp = help.helpPages('sub', tc.helpTgCats()).join('\n');
    assert.ok(normalHelp.includes('আমার Bot add করো'), 'normal help pair');
    for (const banned of ['Main Bot', 'Sub-Bot', 'Owner Commands']) assert.ok(!normalHelp.includes(banned), 'leak: ' + banned);

    if (stateBefore) fs.writeFileSync(stateFile, stateBefore);
    else { try { fs.rmSync(stateFile, { force: true }); } catch {} }
    console.log('SELF PAIR CHECK PASS');
})().catch((e) => { console.error(e); process.exit(1); });
