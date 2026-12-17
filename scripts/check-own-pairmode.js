'use strict';
// Own-bot Pairing Mode (Msk 2026-12-14 20:04): sub-bot/other user nijer
// Telegram ID diye nijer Bot-er Pairing Mode change korte parbe.
// Default Android; mode change porer pairing theke, connected session
// bhangbe na; onner Bot locked (purano button-o).
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const pm = require('../lib/pairingMode');
const tc = require('../lib/telegramControl');
const help = require('../lib/telegramHelp');
const stateFile = path.join(__dirname, '..', '.mahiru-backup', 'telegram-state.json');
const stateBefore = fs.existsSync(stateFile) ? fs.readFileSync(stateFile) : null;

assert.strictEqual(tc.guestOwnPairingSlot('subpairmode:1:web', '999', { 1: '999' }, {}), 1, 'guest assigned nijer slot pairmode');
assert.strictEqual(tc.guestOwnPairingSlot('subpairmode:1:web', '888', { 1: '999' }, { 1: { chatId: '888' } }), null, 'onner slot locked');
assert.strictEqual(tc.guestOwnPairingSlot('subpairmode:3', '777', {}, { 3: { chatId: '777' } }), 3, 'tracked pending nijer chat');
assert.strictEqual(tc.isSubAdminActionAllowed('subpairmode:1:web', [1]), true);
assert.strictEqual(tc.isSubAdminActionAllowed('subpairmode:2:web', [1]), false);
assert.ok(JSON.stringify(tc.subHomeKeyboard(1, true)).includes('subctx:1:cat-') && require('fs').readFileSync('lib/telegramControl.js','utf8').includes("'subpairmode:' + slot"), 'own home-e Pairing Mode button');
const normalHelp = help.helpPages('sub', []).join('\n');
assert.ok(normalHelp.includes('Pairing Mode') && normalHelp.includes('Default'), 'normal help-e Pairing Mode');
assert.ok(!/Sub-Bot|Main Bot/.test(normalHelp), 'normal help-e Main/Sub label nai');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-own-pairmode-'));
fs.mkdirSync(path.join(tmp, 'data'), { recursive: true });
const pmTmp = { ...pm, getPairingMode: (slot) => pm.getPairingMode(slot, tmp), setPairingMode: (mode, slot) => pm.setPairingMode(mode, slot, tmp) };
const sent = [];
const fetchImpl = async (url, opts) => {
    let body = {}; try { body = JSON.parse(opts.body || '{}'); } catch { body = {}; }
    sent.push({ method: String(url).split('/').pop(), body });
    return { ok: true, json: async () => ({ ok: true, result: { message_id: 9 } }) };
};
let repairCalls = 0;
const deps = {
    config: { token: 't', chatId: '111', adminIds: ['111'] }, fetchImpl,
    subAdmins: { 1: '999' }, mainAdmins: [], subBotAdmins: [], pairingMode: pmTmp,
    getSock: () => ({ user: { name: 'Main' } }),
    createBackup: async () => ({ buffer: Buffer.from('x'), fileName: 'b.json.gz' }),
    subBots: {
        listSubBots: () => [{ slot: 1, status: 'connected', connected: true }, { slot: 2, status: 'connected', connected: true }],
        getSubBotSocket: () => null,
        ramInfo: () => ({ current: 2, maxSubBots: 5, canAdd: 3, usedMb: 200, limitMb: 4096 }),
        repairSubBot: async () => { repairCalls++; return { archived: 'a' }; },
    },
};
const cb = (data, from) => ({ callback_query: { id: 'cb' + Math.random(), from: { id: from }, data, message: { message_id: 5, chat: { id: from, type: 'private' } } } });
const last = () => JSON.stringify(sent[sent.length - 1] || {});

(async () => {
    assert.strictEqual(pm.getPairingMode(1, tmp), 'web', 'default Web');
    // Own user: screen (amar Bot, Sub-Bot label nai) -> Web -> Android
    let r = await tc.handleTelegramUpdate(cb('subpairmode:1', 999), deps);
    assert.strictEqual(r.action, 'subpairmode-menu', r.action);
    assert.ok(last().includes('আমার Bot') && !last().includes('Sub-Bot 1'), 'normal screen-e slot label nai: ' + last());
    assert.ok(last().includes('nav:back') && last().includes('menu'), 'Back + Main Menu');
    r = await tc.handleTelegramUpdate(cb('subpairmode:1:web', 999), deps);
    assert.strictEqual(r.action, 'pairmode-already', r.action + ' (default Web-i ache)');
    assert.strictEqual(pm.getPairingMode(1, tmp), 'web');
    assert.strictEqual(pm.getPairingMode(2, tmp), 'web', 'onner/new bot default Web-i');
    assert.strictEqual(pm.getPairingMode(null, tmp), 'web', 'global/main default Web-i thakbe');
    assert.strictEqual(repairCalls, 0, 'mode change-e re-pair/session break nai');
    r = await tc.handleTelegramUpdate(cb('subpairmode:1:android', 999), deps);
    assert.strictEqual(r.action, 'pairmode-saved');
    assert.strictEqual(pm.getPairingMode(1, tmp), 'android');
    // Other user old button: locked, mode bodlay na
    r = await tc.handleTelegramUpdate(cb('subpairmode:1:web', 888), deps);
    assert.strictEqual(r.action, 'guest-denied', r.action);
    assert.strictEqual(pm.getPairingMode(1, tmp), 'android', 'onner tap-e mode bodlay nai');
    // Owner: main + jekono sub unchanged
    r = await tc.handleTelegramUpdate(cb('pairmode', 111), deps);
    assert.strictEqual(r.action, 'pairmode-menu', r.action);
    r = await tc.handleTelegramUpdate(cb('subpairmode:2:android', 111), deps);
    assert.strictEqual(r.action, 'pairmode-saved', r.action);
    assert.strictEqual(pm.getPairingMode(2, tmp), 'android', 'owner jekono sub mode parbe, choice persist');
    assert.strictEqual(repairCalls, 0);
    fs.rmSync(tmp, { recursive: true, force: true });
    if (stateBefore) fs.writeFileSync(stateFile, stateBefore);
    else { try { fs.rmSync(stateFile, { force: true }); } catch {} }
    console.log('check-own-pairmode: OK');
})().catch((e) => { console.error(e); process.exit(1); });
