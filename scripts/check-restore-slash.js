'use strict';
// /restore slash routing (Msk 2026-12-14 17:35 screenshot): normal user
// (pair/connect nai) /restore dile pair screen na, restore screen asbe.
// Pending pair state thakleo /restore restore flow-i khulbe.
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
    const deps = {
        config: { token: 't', chatId: '111', adminIds: ['111'] }, fetchImpl,
        subAdmins: { 1: '444' }, mainAdmins: [], subBotAdmins: [],
        subBots: {
            listSubBots: () => [{ slot: 1, status: 'empty' }, { slot: 2, status: 'empty' }],
            getSubBotSocket: () => null,
            ramInfo: () => ({ current: 0, maxSubBots: 5, canAdd: 5, usedMb: 200, limitMb: 4096 }),
        },
    };
    const msg = (text, from) => ({ message: { message_id: 5, text, from: { id: from }, chat: { id: from, type: 'private' } } });
    const cb = (data, from) => ({ callback_query: { id: 'cb' + Math.random(), from: { id: from }, data, message: { message_id: 5, chat: { id: from, type: 'private' } } } });

    // Guest (kono assign/pair nai): /restore -> restore screen, pair na
    let r = await tc.handleTelegramUpdate(msg('/restore', 999), deps);
    assert.strictEqual(r.action, 'guest-restore-prompt', 'guest /restore: ' + r.action);
    assert.ok(lastText().includes('আমার Bot Restore'), 'restore heading');
    assert.ok(!lastText().includes('Bot Add'), 'pair screen na');
    assert.ok(!lastText().includes('Sub-Bot') && !lastText().includes('Main Bot'), 'Main/Sub label nai');
    assert.ok(lastText().includes('Back') && lastText().includes('Main Menu'), 'Back+Main Menu');

    // Pending pair state: pair screen khola thaka obosthay /restore
    r = await tc.handleTelegramUpdate(cb('subadd', 999), deps);
    assert.strictEqual(r.action, 'subbot-type-number-prompt');
    r = await tc.handleTelegramUpdate(msg('/restore', 999), deps);
    assert.strictEqual(r.action, 'guest-restore-prompt', 'pending pair-e /restore: ' + r.action);
    assert.ok(!lastText().includes('Bot Add'), 'pending pair screen ferot na');

    // Assign kora kintu pair na kora user: /restore -> nijer restore prompt
    r = await tc.handleTelegramUpdate(msg('/restore', 444), deps);
    assert.strictEqual(r.action, 'mybackup-restore-prompt', 'assigned /restore: ' + r.action);

    // Restore button callback (guest menu) -> same restore screen
    r = await tc.handleTelegramUpdate(cb('restore', 999), deps);
    assert.strictEqual(r.action, 'guest-restore-prompt', 'guest restore button: ' + r.action);

    // /backup guest-e pair screen-i thakbe (backup nite Bot lagbe)
    r = await tc.handleTelegramUpdate(msg('/backup', 999), deps);
    assert.strictEqual(r.action, 'subbot-type-number-prompt', 'guest /backup pair: ' + r.action);

    if (stateBefore) fs.writeFileSync(stateFile, stateBefore);
    else { try { fs.rmSync(stateFile, { force: true }); } catch {} }
    console.log('RESTORE SLASH CHECK PASS');
})().catch((e) => { console.error(e); process.exit(1); });
