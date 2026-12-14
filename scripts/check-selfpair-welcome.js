'use strict';
// Self-pair dead-end fix + welcome number removal (Msk 2026-12-14):
// - Normal user (guest / assigned-but-empty slot) /start, /backup-e
//   "Bot nai / pair kora nai" dead-end na — Pair button/flow pabe,
//   nijer Telegram ID-te bind, limit default 1, slot full hole
//   "জায়গা খালি নাই".
// - Welcome-e number thakbe na: Number line / {number} / hardcoded
//   member number strip, shudhu tag + Name + ID + Member.
const assert = require('assert');

const { stripWelcomeNumber } = require('../commands/welcome');
const num = '+8801000000000';
let out = stripWelcomeNumber(`🌸 স্বাগতম @tag!\n\n📱 Number: ${num}\n🆔 ID: 123@lid\n👥 Member: #5`, num);
assert.ok(!out.includes(num) && !/Number/i.test(out), 'Number line strip: ' + out);
assert.ok(out.includes('ID: 123@lid') && out.includes('Member: #5'), 'ID/Member thakbe');
out = stripWelcomeNumber('Hi {number} welcome\nNumber: {number}\nName: {name}', num);
assert.ok(!out.includes('{number}') && !/Number/i.test(out), '{number} placeholder strip');
out = stripWelcomeNumber(`Call ${num} please`, num);
assert.ok(!out.includes(num), 'hardcoded member number strip');

const tc = require('../lib/telegramControl');
assert.strictEqual(tc.isGuestActionAllowed('backup'), true);
assert.strictEqual(tc.isGuestActionAllowed('subadd'), true);
assert.strictEqual(tc.isSubAdminActionAllowed('backup', [1]), true);
assert.strictEqual(tc.isSubAdminActionAllowed('mybackup:2', [1]), false, 'onner bot na');

const help = require('../lib/telegramHelp');
const normalHelp = help.helpPages('sub', tc.helpTgCats()).join('\n');
assert.ok(normalHelp.includes('Amar Bot Add Koro'), 'help pair details');
assert.ok(normalHelp.includes('Telegram ID'), 'help own-ID bind');
for (const banned of ['Main Bot', 'Sub-Bot', 'Owner Commands']) assert.ok(!normalHelp.includes(banned), 'leak: ' + banned);

(async () => {
    const sent = [];
    const fetchImpl = async (url, opts) => {
        let body = {}; try { body = JSON.parse(opts.body || '{}'); } catch { body = { form: true }; }
        sent.push({ method: String(url).split('/').pop(), body });
        return { ok: true, json: async () => ({ ok: true, result: { message_id: 7 } }) };
    };
    const lastText = () => JSON.stringify(sent[sent.length - 1]?.body || {});
    const allText = () => JSON.stringify(sent);
    // slot 1 assigned to 444 but EMPTY (screenshot case), slot 2 onner connected
    const deps = {
        config: { token: 't', chatId: '111', adminIds: ['111'] }, fetchImpl,
        subAdmins: { 1: '444', 2: '555' }, mainAdmins: [], subBotAdmins: [],
        subBots: {
            listSubBots: () => [{ slot: 1, status: 'empty' }, { slot: 2, status: 'connected' }],
            getSubBotSocket: () => null,
            ramInfo: () => ({ current: 1, maxSubBots: 5, canAdd: 4, usedMb: 100, limitMb: 4096 }),
        },
    };
    const msg = (text, from) => ({ message: { message_id: 5, from: { id: from }, chat: { id: from, type: 'private' }, text } });
    const cb = (data, from) => ({ callback_query: { id: 'cb' + Math.random(), from: { id: from }, data, message: { message_id: 5, chat: { id: from, type: 'private' } } } });

    // Assigned-empty user /start -> pair screen, dead-end na
    let r = await tc.handleTelegramUpdate(msg('/start', 444), deps);
    assert.ok(lastText().includes('Pair Koro') || lastText().includes('pair korte parba'), '/start pair entry: ' + lastText());
    assert.ok(!lastText().includes('Bot 1 nai'), 'dead-end text nai');
    assert.ok(!allText().includes('Sub-Bot'), 'Main/Sub label nai');

    // /backup bot na thakle pair flow (number prompt)
    r = await tc.handleTelegramUpdate(msg('/backup', 444), deps);
    assert.strictEqual(r.action, 'subbot-type-number-prompt', '/backup -> pair flow: ' + r.action);

    // Guest (notun user) /start + /backup
    r = await tc.handleTelegramUpdate(msg('/start', 777), deps);
    assert.ok(lastText().includes('pair korte parba'), 'guest /start pair');
    r = await tc.handleTelegramUpdate(msg('/backup', 777), deps);
    assert.strictEqual(r.action, 'subbot-type-number-prompt', 'guest /backup -> pair');

    // subctx empty callback -> pair screen
    r = await tc.handleTelegramUpdate(cb('subctx:1:menu', 444), deps);
    assert.strictEqual(r.action, 'subctx-empty-pair');
    assert.ok(lastText().includes('Pair Koro'));

    // Onner slot control block
    r = await tc.handleTelegramUpdate(cb('subctx:2:menu', 444), deps);
    assert.strictEqual(r.action, 'sub-admin-denied', 'onner bot block');

    // Slot full: jayga khali nai
    const fullDeps = { ...deps, subBots: { ...deps.subBots, ramInfo: () => ({ current: 5, maxSubBots: 5, canAdd: 0, usedMb: 4000, limitMb: 4096 }) } };
    r = await tc.handleTelegramUpdate(msg('/start', 888), fullDeps);
    assert.ok(lastText().includes('জায়গা খালি নাই'), 'slot full text: ' + lastText());
    r = await tc.handleTelegramUpdate(cb('subadd', 888), fullDeps);
    assert.strictEqual(r.action, 'subbot-ram-limit');
    assert.ok(lastText().includes('জায়গা খালি নাই'));

    console.log('SELFPAIR + WELCOME NO-NUMBER CHECK PASS');
})().catch((e) => { console.error(e); process.exit(1); });
