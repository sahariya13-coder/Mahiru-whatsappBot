'use strict';
// /start routing + Silent text + Group Toggles (Msk 2026-12-14 20:51):
// Silent ON bot-e Group Toggles settings screen silent gate-e atke
// jeto (All Toggles cholto, Group Toggles cholto na) ar Silent text
// purano chilo (owner command cholar kotha chilo na). /start sobsomoy
// home — Silent/pending jai thakuk.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const tc = require('../lib/telegramControl');

const ROOT = path.join(__dirname, '..');
for (const f of ['lib/telegramControl.js', 'index.js']) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.ok(!src.includes('কোনো কিছুতেই response করবে না'), f + ': purano Silent text nai');
    assert.ok(!src.includes('(owner/sudo shoho)'), f + ': owner-o silent purano text nai');
    assert.ok(src.includes('owner command চলবে') || src.includes('নিজের command use করতে পারবে'), f + ': Silent-e owner command text ache');
}

const sent = [];
const fetchImpl = async (url, opts) => {
    let body = {};
    try { body = JSON.parse(opts.body || '{}'); } catch {}
    sent.push(body);
    return { ok: true, json: async () => ({ ok: true, result: { message_id: 99 } }) };
};
const sock = {
    user: { id: '999@s.whatsapp.net' }, __mahiruConnectionState: 'open',
    ws: { readyState: 1 }, authState: { creds: { registered: true } },
    groupFetchAllParticipating: async () => ({ '111@g.us': { subject: 'Test Group' } }),
};
const deps = {
    config: { token: 'test-token', chatId: '111', adminIds: ['111'] },
    mainAdmins: [], subBotAdmins: [], subAdmins: { 1: '444' },
    fetchImpl, getSock: () => sock,
    subBots: {
        listSubBots: () => [{ slot: 1, status: 'connected', connected: true, mode: 'silent', enabled: true, number: null, name: 'MyBot' }],
        ramInfo: () => ({ current: 1, freeSlots: 3, maxSubBots: 5, usedMb: 100, limitMb: 4096, canAdd: 3 }),
        getSubBotSocket: () => sock,
        getSubBotMode: () => 'silent',
    },
};
const msg = (uid, text) => ({ message: { message_id: 1, from: { id: uid }, chat: { id: uid, type: 'private' }, text } });
const cb = (uid, data) => ({ callback_query: { id: 'cb', from: { id: uid }, data, message: { message_id: 5, chat: { id: uid, type: 'private' } } } });
const lastText = () => JSON.stringify(sent[sent.length - 1] || {});

// gf toggle data file restore kore rakho
const dataFile = path.join(ROOT, 'data', 'userGroupData.json');
const dataBefore = fs.existsSync(dataFile) ? fs.readFileSync(dataFile, 'utf8') : null;

(async () => {
    try {
        // Sub-owner /start: Silent holeo nijer Bot home/status
        sent.length = 0;
        assert.strictEqual((await tc.handleTelegramUpdate(msg(444, '/start'), deps)).action, 'subctx-menu');
        assert.ok(lastText().includes('Silent ON') && lastText().includes('owner command'), 'start-e Silent notun text');

        // Group Toggles Silent-eo cholbe: list -> group -> toggle screen
        assert.strictEqual((await tc.handleTelegramUpdate(cb(444, 'gtoggles'), deps)).action, 'group-pick');
        assert.ok(lastText().includes('Test Group'), 'group list asbe');
        assert.strictEqual((await tc.handleTelegramUpdate(cb(444, 'gp:0'), deps)).action, 'group-toggles');
        assert.ok(lastText().includes('Welcome'), 'group toggle list asbe');
        assert.strictEqual((await tc.handleTelegramUpdate(cb(444, 'gf:0:welcome'), deps)).action, 'group-toggles');

        // Abar /start: Toggles screen na, home-i
        assert.strictEqual((await tc.handleTelegramUpdate(msg(444, '/start'), deps)).action, 'subctx-menu');

        // WhatsApp-send action Silent-e ekhono gate (settings chara)
        assert.strictEqual((await tc.handleTelegramUpdate(cb(444, 'broadcast'), deps)).action, 'silent-mode-gate');
        assert.ok(lastText().includes('নিজের command'), 'silent gate notun text');

        // Owner /start: owner home (menu), Silent sub thakleo
        assert.strictEqual((await tc.handleTelegramUpdate(msg(111, '/start'), deps)).action, 'menu');
        assert.strictEqual((await tc.handleTelegramUpdate(msg(111, '/start'), deps)).action, 'menu');
    } finally {
        if (dataBefore === null) { try { fs.unlinkSync(dataFile); } catch {} }
        else fs.writeFileSync(dataFile, dataBefore);
    }
    console.log('check-start-silent-gtoggles: all assertions passed');
    process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
