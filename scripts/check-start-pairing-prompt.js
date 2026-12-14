'use strict';
// /start pairing prompt (Msk 2026-12-14 17:57): bot connect na thakle
// ba log out hoye gele /start-ei pairing korte bolbe, Pair button
// upore. Connected thakle chaibe na. Silent ON / Full OFF iccha kore
// off — tokhon-o pairing chaibe na.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const powerFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-power-')), 'power.json');
process.env.MAHIRU_MAIN_POWER_FILE = powerFile;
const setMode = (mode) => fs.writeFileSync(powerFile, JSON.stringify({ mode }));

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
    const connectedSock = {
        user: { id: '999@s.whatsapp.net', name: 'Mahiru' },
        authState: { creds: { registered: true, me: { id: '999@s.whatsapp.net' } } },
        ws: { readyState: 1 }, __mahiruConnectionState: 'open',
        groupFetchAllParticipating: async () => ({}),
    };
    let sock = null;
    let list = [];
    const deps = {
        config: { token: 't', chatId: '111', adminIds: ['111'] }, fetchImpl,
        getSock: () => sock,
        subAdmins: { 1: '444' }, mainAdmins: [], subBotAdmins: [],
        subBots: {
            listSubBots: () => list,
            getSubBotSocket: () => null,
            ramInfo: () => ({ current: list.length, maxSubBots: 5, freeSlots: 5, canAdd: 5, usedMb: 200, limitMb: 4096 }),
        },
    };
    const msg = (text, from) => ({ message: { message_id: 5, text, from: { id: from }, chat: { id: from, type: 'private' } } });

    // Helper predicate: disconnected/logged-out -> pairing, connected -> na
    setMode('on');
    assert.strictEqual(tc.mainNeedsPairing(null), true, 'no sock -> pairing');
    assert.strictEqual(tc.mainNeedsPairing({ user: { id: '999@s.whatsapp.net' }, authState: { creds: { registered: false } } }), true, 'logged out -> pairing');
    assert.strictEqual(tc.mainNeedsPairing(connectedSock), false, 'connected -> pairing na');
    setMode('silent');
    assert.strictEqual(tc.mainNeedsPairing(null), false, 'silent -> pairing chaibe na');
    setMode('off');
    assert.strictEqual(tc.mainNeedsPairing(null), false, 'full off -> pairing chaibe na');
    setMode('on');
    assert.strictEqual(tc.subNeedsPairing({ slot: 1, status: 'reconnecting', connected: false, mode: 'on' }), true);
    assert.strictEqual(tc.subNeedsPairing({ slot: 1, status: 'connected', connected: true, mode: 'on' }), false);
    assert.strictEqual(tc.subNeedsPairing({ slot: 1, status: 'off', connected: false, mode: 'off' }), false);
    assert.strictEqual(tc.subNeedsPairing({ slot: 1, status: 'connected', connected: false, mode: 'silent' }), false);
    assert.strictEqual(tc.subNeedsPairing({ slot: 1, status: 'empty', connected: false }), false);

    // Owner /start, main disconnected: prompt + Pair button upore
    sock = null; list = [];
    let r = await tc.handleTelegramUpdate(msg('/start', 111), deps);
    assert.strictEqual(r.action, 'menu');
    assert.ok(lastText().includes('pairing করতে হবে'), 'owner /start pairing prompt');
    assert.ok(lastText().includes('"callback_data":"pair"'), 'Pair button ache');

    // Owner /start, main connected: prompt/button nai
    sock = connectedSock;
    r = await tc.handleTelegramUpdate(msg('/start', 111), deps);
    assert.strictEqual(r.action, 'menu');
    assert.ok(!lastText().includes('pairing করতে হবে'), 'connected-e prompt nai');
    assert.ok(!lastText().includes('"callback_data":"pair"'), 'connected-e Pair button nai');

    // Silent ON + disconnected sock: pairing chaibe na
    setMode('silent'); sock = null;
    r = await tc.handleTelegramUpdate(msg('/start', 111), deps);
    assert.ok(!lastText().includes('pairing করতে হবে'), 'silent-e prompt nai');
    assert.ok(!lastText().includes('"callback_data":"pair"'), 'silent-e Pair button nai');
    setMode('on');

    // Sub-bot owner /start, nijer bot disconnected: Pair/Reconnect upore
    sock = connectedSock;
    list = [{ slot: 1, status: 'reconnecting', connected: false, mode: 'on', number: '', name: '' }];
    r = await tc.handleTelegramUpdate(msg('/start', 444), deps);
    assert.strictEqual(r.action, 'subctx-menu', 'sub owner /start: ' + r.action);
    assert.ok(lastText().includes('আবার pairing করতে হবে'), 'sub owner pairing prompt');
    assert.ok(lastText().includes('আমার Bot Pair করো'), 'amar bot pair button, Sub-Bot label na');
    assert.ok(lastText().includes('"callback_data":"subpairmode:1"'), 'pair callback');
    assert.ok(lastText().includes('"callback_data":"subrestart:1"'), 'reconnect callback');

    // Sub-bot connected: prompt nai
    list = [{ slot: 1, status: 'connected', connected: true, mode: 'on', number: '', name: '' }];
    r = await tc.handleTelegramUpdate(msg('/start', 444), deps);
    assert.ok(!lastText().includes('আবার pairing করতে হবে'), 'sub connected-e prompt nai');
    assert.ok(!lastText().includes('subpairmode:1'), 'sub connected-e pair button nai');

    console.log('check-start-pairing-prompt: all assertions passed');
})().catch((e) => { console.error(e); process.exit(1); })
    .finally(() => {
        if (stateBefore) fs.writeFileSync(stateFile, stateBefore);
        else if (fs.existsSync(stateFile)) fs.rmSync(stateFile);
    });
