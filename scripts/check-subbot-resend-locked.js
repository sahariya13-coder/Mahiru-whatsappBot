'use strict';
// Sub-bot Resend locked bug (Msk 2026-12-14 19:18): pairing fail hole
// setSubAdmin porjonto pouchato na, normal user guest-i theke jeto —
// nijer Resend/New Code button-ei locked message asto.
// Expected: nijer Bot-er Resend eki number-e notun code debe, onner
// Bot-er Resend locked-i thakbe.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const tc = require('../lib/telegramControl');
const stateFile = path.join(__dirname, '..', '.mahiru-backup', 'telegram-state.json');
const stateBefore = fs.existsSync(stateFile) ? fs.readFileSync(stateFile) : null;

// Unit: ownership check
assert.strictEqual(tc.guestOwnPairingSlot('subresend:1', '999', { 1: '999' }, {}), 1, 'assigned nijer slot');
assert.strictEqual(tc.guestOwnPairingSlot('subedit:1', '999', { 1: '999' }, {}), 1, 'assigned nijer slot edit');
assert.strictEqual(tc.guestOwnPairingSlot('subresend:1', '888', { 1: '999' }, { 1: { chatId: '888' } }), null, 'onner assigned slot locked');
assert.strictEqual(tc.guestOwnPairingSlot('subresend:3', '777', {}, { 3: { chatId: '777' } }), 3, 'tracked pending pairing nijer chat');
assert.strictEqual(tc.guestOwnPairingSlot('subresend:3', '888', {}, { 3: { chatId: '777' } }), null, 'tracked onner chat locked');
assert.strictEqual(tc.guestOwnPairingSlot('subresend:3', '777', {}, {}), null, 'tracked na thakle locked');
assert.strictEqual(tc.guestOwnPairingSlot('sublogout:1', '999', { 1: '999' }, {}), null, 'shudhu resend/edit');

(async () => {
    const sent = [];
    const fetchImpl = async (url, opts) => {
        let body = {}; try { body = JSON.parse(opts.body || '{}'); } catch { body = { form: true }; }
        sent.push({ method: String(url).split('/').pop(), body });
        return { ok: true, json: async () => ({ ok: true, result: { message_id: 7 } }) };
    };
    const lastText = () => JSON.stringify(sent[sent.length - 1] || {});
    const resendCalls = [];
    const deps = {
        config: { token: 't', chatId: '111', adminIds: ['111'] }, fetchImpl,
        subAdmins: {}, mainAdmins: [], subBotAdmins: [],
        subBots: {
            listSubBots: () => [{ slot: 1, status: 'empty' }],
            getSubBotSocket: () => null,
            ramInfo: () => ({ current: 1, maxSubBots: 5, canAdd: 4, usedMb: 200, limitMb: 4096 }),
            // Pairing fail (401): code ashe na, error card-e Resend thake
            pairSubBotWithNumber: async (slot, number, gen) => { gen?.onPairingStart?.(slot); throw new Error('401 logged out'); },
            resendSubBotCode: async (slot, number) => { resendCalls.push({ slot, number }); return { slot, code: 'WXYZ9876', number }; },
            addSubBot: async () => { throw new Error('normal user addSubBot na'); },
        },
    };
    const msg = (text, from) => ({ message: { message_id: 5, text, from: { id: from }, chat: { id: from, type: 'private' } } });
    const cb = (data, from) => ({ callback_query: { id: 'cb' + Math.random(), from: { id: from }, data, message: { message_id: 5, chat: { id: from, type: 'private' } } } });

    // Guest self-pair -> pairing fail -> Resend button
    let r = await tc.handleTelegramUpdate(cb('subadd', 999), deps);
    assert.strictEqual(r.action, 'subbot-type-number-prompt', r.action);
    r = await tc.handleTelegramUpdate(msg('01700000000', 999), deps);
    assert.strictEqual(r.action, 'subbot-add-failed', 'pairing fail: ' + r.action);
    assert.ok(JSON.stringify(sent).includes('subresend'), 'error card-e Resend button');

    // Nijer Resend: locked na, eki number-e notun code
    r = await tc.handleTelegramUpdate(cb('subresend:1', 999), deps);
    assert.strictEqual(r.action, 'subbot-code-resent', 'nijer resend cholbe: ' + r.action);
    assert.strictEqual(resendCalls.length, 1);
    assert.strictEqual(resendCalls[0].slot, 1);
    assert.ok(!lastText().includes('তোমার জন্য না'), 'locked message nai');

    // Onno user eki Resend chap dile locked-i thakbe
    r = await tc.handleTelegramUpdate(cb('subresend:1', 888), deps);
    assert.strictEqual(r.action, 'guest-denied', 'onner resend locked: ' + r.action);
    assert.strictEqual(resendCalls.length, 1, 'onner resend-e code jabe na');
    assert.ok(lastText().includes('এই option-টা তোমার জন্য না'), 'Bangla locked text');
    assert.ok(!lastText().includes('option-ta'), 'Banglish locked text nai');

    if (stateBefore) fs.writeFileSync(stateFile, stateBefore);
    else { try { fs.rmSync(stateFile, { force: true }); } catch {} }
    console.log('check-subbot-resend-locked: all assertions passed');
})().catch((e) => { console.error(e); process.exit(1); });
