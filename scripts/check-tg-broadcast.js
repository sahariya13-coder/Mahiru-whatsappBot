'use strict';
// Telegram Users Broadcast (Msk 2026-12-14 20:21): bot start kora sob
// Telegram user-ke text/media+caption, preview+confirm, progress +
// success/fail/blocked count, rate limit. Owner sobsomoy; Bot Admin +
// Sub-Bot Admin + Sub-Bot Owner shudhu Admin Broadcast toggle ON
// thakle (default ON, Owner toggle bodlate parbe); guest parbe na.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const tc = require('../lib/telegramControl');
const stateFile = path.join(__dirname, '..', '.mahiru-backup', 'telegram-state.json');
const stateBefore = fs.existsSync(stateFile) ? fs.readFileSync(stateFile) : null;
const sent = [];
const fetchImpl = async (url, opts) => {
    let body = {}; try { body = JSON.parse(opts.body || '{}'); } catch {}
    const method = String(url).split('/').pop();
    sent.push({ method, body });
    if (String(body.chat_id) === '77777' && (body.text === 'Hello sobai' || body.photo)) {
        return { ok: false, json: async () => ({ ok: false, description: 'Forbidden: bot was blocked by the user' }) };
    }
    return { ok: true, json: async () => ({ ok: true, result: { message_id: 7 } }) };
};
const deps = {
    config: { token: 't', chatId: '11111', adminIds: ['11111'] }, fetchImpl,
    subAdmins: { 1: '44444' }, mainAdmins: ['22222'], subBotAdmins: ['33333'],
    tgBroadcastDelayMs: 0,
    getSock: () => ({ user: { id: '8801700000001:3@s.whatsapp.net' },
        authState: { creds: { registered: true, me: { id: '8801700000001:3@s.whatsapp.net' } } },
        ws: { readyState: 1 }, __mahiruConnectionState: 'open',
        groupFetchAllParticipating: async () => ({}), sendMessage: async () => ({}) }),
    subBots: { listSubBots: () => [{ slot: 1, status: 'connected', connected: true }],
        getSubBotSocket: () => ({ user: { id: '8801700000002:3@s.whatsapp.net' }, authState: { creds: { registered: true } }, ws: { readyState: 1 }, __mahiruConnectionState: 'open', groupFetchAllParticipating: async () => ({}), sendMessage: async () => ({}) }),
        ramInfo: () => ({ current: 1, maxSubBots: 5, canAdd: 4, usedMb: 200, limitMb: 4096 }) },
};
const msg = (text, from, extra = {}) => ({ message: { message_id: 5, text, from: { id: from }, chat: { id: from, type: 'private' }, ...extra } });
const cb = (data, from) => ({ callback_query: { id: 'cb' + Math.random(), from: { id: from }, data, message: { message_id: 5, chat: { id: from, type: 'private' } } } });
const all = () => JSON.stringify(sent);
(async () => {
    tc.setAdminBroadcast(true);
    // Users bot start korle record hobe (guest 77777 shoho)
    await tc.handleTelegramUpdate(msg('/start', 77777), deps);
    await tc.handleTelegramUpdate(msg('/start', 44444), deps);
    assert.ok(tc.getTgUsers()['77777'], 'start kora user record');
    const recipients = tc.tgBroadcastRecipients(deps.config, deps);
    for (const id of ['11111', '22222', '33333', '44444', '77777']) assert.ok(recipients.includes(id), 'recipient ' + id);

    // Owner: menu-te section + toggle ON text/green
    sent.length = 0;
    let r = await tc.handleTelegramUpdate(cb('broadcast', 11111), deps);
    assert.strictEqual(r.action, 'broadcast-menu');
    assert.ok(all().includes('Telegram Users Broadcast'), 'owner section dekhe');
    assert.ok(all().includes('Admin Broadcast') && all().includes('ON'), 'toggle ON text');

    // Owner text broadcast: prompt -> preview -> confirm -> counts
    r = await tc.handleTelegramUpdate(cb('tgbroadcast', 11111), deps);
    assert.strictEqual(r.action, 'tgbroadcast-prompt', r.action);
    r = await tc.handleTelegramUpdate(msg('Hello sobai', 11111), deps);
    assert.strictEqual(r.action, 'tgbroadcast-preview', r.action);
    sent.length = 0;
    r = await tc.handleTelegramUpdate(cb('tgbroadcast_yes', 11111), deps);
    assert.strictEqual(r.action, 'tgbroadcast-ok', r.action);
    const delivered = sent.filter(s => s.method === 'sendMessage' && s.body.text === 'Hello sobai').map(s => String(s.body.chat_id));
    for (const id of ['22222', '33333', '44444']) assert.ok(delivered.includes(id), 'delivered ' + id);
    assert.ok(all().includes('Blocked') && all().includes('1 জন'), 'blocked count');
    assert.ok(tc.getTgUsers()['77777'].blocked, 'blocked mark');
    assert.ok(!tc.tgBroadcastRecipients(deps.config, deps).includes('77777'), 'blocked porer bar skip');

    // Bot Admin (22222) + Sub-Bot Admin (33333) toggle ON-e parbe, media+caption
    for (const admin of [22222, 33333]) {
        r = await tc.handleTelegramUpdate(cb('tgbroadcast', admin), deps);
        assert.strictEqual(r.action, 'tgbroadcast-prompt', 'admin ' + admin + ' ' + r.action);
        r = await tc.handleTelegramUpdate(msg('', admin, { photo: [{ file_id: 'ph1' }], caption: 'cap' }), deps);
        assert.strictEqual(r.action, 'tgbroadcast-preview', 'media preview ' + admin);
        sent.length = 0;
        r = await tc.handleTelegramUpdate(cb('tgbroadcast_yes', admin), deps);
        assert.strictEqual(r.action, 'tgbroadcast-ok', 'admin send ' + admin);
        assert.ok(sent.some(s => s.method === 'sendPhoto' && s.body.photo === 'ph1' && s.body.caption === 'cap'), 'photo+caption gelo');
    }

    // Sub-Bot Owner (44444 own bot, Chunk A): toggle ON-e section
    // dekhe + parbe; guest (99999) parbe na, dekhbeo na
    sent.length = 0;
    r = await tc.handleTelegramUpdate(cb('broadcast', 44444), deps);
    assert.ok(all().includes('Telegram Users Broadcast'), 'sub-owner section dekhe');
    r = await tc.handleTelegramUpdate(cb('tgbroadcast', 44444), deps);
    assert.strictEqual(r.action, 'tgbroadcast-prompt', 'sub-owner toggle ON-e parbe');
    r = await tc.handleTelegramUpdate(cb('tgbroadcast', 99999), deps);
    assert.notStrictEqual(r.action, 'tgbroadcast-prompt', 'guest parbe na');

    // Owner toggle OFF: admin button/use bondho, owner sobsomoy parbe
    r = await tc.handleTelegramUpdate(cb('tgbroadcast_admin_toggle', 11111), deps);
    assert.strictEqual(tc.adminBroadcastEnabled(), false, 'toggle OFF');
    sent.length = 0;
    await tc.handleTelegramUpdate(cb('broadcast', 22222), deps);
    assert.ok(!all().includes('Telegram Users Broadcast'), 'OFF-e admin button dekhe na');
    r = await tc.handleTelegramUpdate(cb('tgbroadcast', 22222), deps);
    assert.strictEqual(r.action, 'tgbroadcast-denied', 'OFF-e bot admin parbe na');
    r = await tc.handleTelegramUpdate(cb('tgbroadcast', 33333), deps);
    assert.notStrictEqual(r.action, 'tgbroadcast-prompt', 'OFF-e sub-bot admin parbe na');
    r = await tc.handleTelegramUpdate(cb('tgbroadcast', 44444), deps);
    assert.strictEqual(r.action, 'tgbroadcast-denied', 'OFF-e sub-owner-o parbe na');
    r = await tc.handleTelegramUpdate(cb('tgbroadcast', 11111), deps);
    assert.strictEqual(r.action, 'tgbroadcast-prompt', 'OFF-eo owner parbe');
    // Admin toggle bodlate parbe na
    r = await tc.handleTelegramUpdate(cb('tgbroadcast_admin_toggle', 22222), deps);
    assert.strictEqual(tc.adminBroadcastEnabled(), false, 'admin toggle bodlate pare nai');
    tc.setAdminBroadcast(true);

    // Help role: owner/admin/subadmin dekhe, normal na
    const help = require('../lib/telegramHelp');
    assert.ok(help.helpPages('owner', tc.helpTgCats()).join('\n').includes('Telegram Users Broadcast'), 'owner help');
    assert.ok(help.helpPages('admin', tc.helpTgCats()).join('\n').includes('Telegram Users Broadcast'), 'bot admin help');
    assert.ok(help.helpPages('subadmin', tc.helpTgCats()).join('\n').includes('Telegram Users Broadcast'), 'sub-bot admin help');
    assert.ok(!help.helpPages('sub', tc.helpTgCats()).join('\n').includes('Telegram Users Broadcast'), 'normal help-e nai');

    if (stateBefore) fs.writeFileSync(stateFile, stateBefore);
    else { try { fs.rmSync(stateFile, { force: true }); } catch {} }
    console.log('check-tg-broadcast OK');
})().catch((e) => { console.error(e); process.exit(1); });
