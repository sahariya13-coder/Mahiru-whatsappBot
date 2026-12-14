'use strict';
// Bot Logout (Msk 2026-12-14 18:08): sub-bot user nijer bot, owner
// main bot + jekono sub-bot logout parbe. Bot Admin main logout
// parbe na. Confirm screen-e OFF vs Logout parthokko + backup option.
// Existing removeSubBot (logout+session delete) ar clearsession-i
// upgrade — duplicate system na. Live logout test ekhane na (mock).
const assert = require('assert');
const tc = require('../lib/telegramControl');
const help = require('../lib/telegramHelp');
const roles = require('../lib/telegramRoles');
const sg = require('../lib/sessionGate');

(async () => {
    // Permission registry
    assert.strictEqual(roles.isOwnerOnlyAction('mainlogout'), true);
    assert.strictEqual(roles.isOwnerOnlyAction('mainlogout_yes'), true);
    assert.strictEqual(roles.isOwnerOnlyAction('sublogout:1'), false, 'sub logout owner-only na');
    assert.strictEqual(tc.isSubAdminActionAllowed('sublogout:1', [1]), true, 'nijer bot logout');
    assert.strictEqual(tc.isSubAdminActionAllowed('sublogout:1_yes', [1]), true);
    assert.strictEqual(tc.isSubAdminActionAllowed('sublogout:2', [1]), false, 'onner bot na');
    assert.strictEqual(tc.isSubAdminActionAllowed('sublogout:2_yes', [1]), false);
    assert.strictEqual(tc.isSubAdminActionAllowed('mainlogout', [1]), false);
    assert.strictEqual(tc.isGuestActionAllowed('sublogout:1'), false);
    assert.strictEqual(tc.isGuestActionAllowed('mainlogout'), false);
    for (const a of ['mainlogout', 'mainlogout_yes', 'sublogout:1', 'sublogout:1_yes'])
        assert.strictEqual(sg.isWhatsAppDependent(a), false, a + ' session charao cholbe');

    // Help role filter: owner main+sub logout, admin main na, normal nijer
    const tgCats = tc.helpTgCats();
    const ownerText = help.helpPages('owner', tgCats).join('\n');
    const adminText = help.helpPages('admin', tgCats).join('\n');
    const normalText = help.helpPages('sub', tgCats).join('\n');
    assert.ok(ownerText.includes('Main Bot Logout') && ownerText.includes('Sub-Bot Logout'), 'owner help logout');
    assert.ok(!adminText.includes('Main Bot Logout'), 'admin help-e main logout nai');
    assert.ok(adminText.includes('Sub-Bot Logout'), 'admin help-e sub logout ache');
    assert.ok(normalText.includes('🚪 Logout') && normalText.includes('session শেষ'), 'normal help nijer logout');
    for (const banned of ['Main Bot', 'Sub-Bot', 'Bot Admin', 'Owner'])
        assert.ok(!normalText.includes(banned), 'normal help leak: ' + banned);

    // Telegram flow (mock hook/remove — live logout na)
    const sent = [];
    const fetchImpl = async (url, opts) => {
        let body = {};
        try { body = JSON.parse(opts.body || '{}'); } catch {}
        sent.push(body);
        return { ok: true, json: async () => ({ ok: true, result: { message_id: 99 } }) };
    };
    let mainLogoutCalls = 0;
    const removed = [];
    const bot = (slot) => ({ slot, status: 'connected', connected: true, mode: 'on', enabled: true, number: null, name: 'Bot' + slot });
    const deps = {
        config: { token: 'test-token', chatId: '111', adminIds: ['111'] },
        mainAdmins: ['222'], subBotAdmins: ['333'], subAdmins: { 1: '444' },
        fetchImpl, getSock: () => ({ user: { id: '999@s.whatsapp.net' } }),
        logoutMainBot: async () => { mainLogoutCalls++; return { loggedOut: true }; },
        subBots: {
            listSubBots: () => [bot(1), bot(2)],
            ramInfo: () => ({ current: 2, freeSlots: 3, maxSubBots: 5, usedMb: 100, limitMb: 4096, canAdd: 3 }),
            removeSubBot: async (slot) => { removed.push(slot); return { slot, removed: true }; },
            getSubBotSocket: () => null,
        },
        exitProcess: () => { throw new Error('must not restart'); },
    };
    const cb = (uid, data) => ({ callback_query: { id: 'cb', from: { id: uid }, data, message: { message_id: 5, chat: { id: uid, type: 'private' } } } });
    const lastText = () => JSON.stringify(sent[sent.length - 1] || {});

    // Bot Admin main logout denied (confirm + yes dutai)
    assert.strictEqual((await tc.handleTelegramUpdate(cb(222, 'mainlogout'), deps)).action, 'owner-only-denied');
    assert.strictEqual((await tc.handleTelegramUpdate(cb(222, 'mainlogout_yes'), deps)).action, 'owner-only-denied');
    assert.strictEqual(mainLogoutCalls, 0);
    // Owner confirm screen: parthokko + backup option, hook ekhono na
    sent.length = 0;
    assert.strictEqual((await tc.handleTelegramUpdate(cb(111, 'mainlogout'), deps)).action, 'main-logout-confirm');
    assert.ok(lastText().includes('Full OFF') && lastText().includes('backup_normal') && lastText().includes('backup_full') && lastText().includes('mainlogout_yes'), 'main confirm screen');
    assert.strictEqual(mainLogoutCalls, 0, 'confirm chara logout na');
    assert.strictEqual((await tc.handleTelegramUpdate(cb(111, 'mainlogout_yes'), deps)).action, 'main-logout-ok');
    assert.strictEqual(mainLogoutCalls, 1);
    assert.ok(lastText().includes('Pair'), 'logout por pair button');

    // Normal user (444, slot 1): nijer confirm + backup option, onner denied
    sent.length = 0;
    assert.strictEqual((await tc.handleTelegramUpdate(cb(444, 'sublogout:1'), deps)).action, 'subbot-logout-confirm');
    assert.ok(lastText().includes('আমার Bot Logout') && lastText().includes('mybackup:1') && lastText().includes('sublogout:1_yes'), 'nijer confirm screen');
    assert.ok(!lastText().includes('Sub-Bot') && !lastText().includes('Main Bot'), 'normal screen-e Main/Sub label nai');
    assert.strictEqual(removed.length, 0, 'confirm chara logout na');
    assert.strictEqual((await tc.handleTelegramUpdate(cb(444, 'sublogout:2'), deps)).action, 'sub-admin-denied');
    assert.strictEqual((await tc.handleTelegramUpdate(cb(444, 'sublogout:2_yes'), deps)).action, 'sub-admin-denied');
    assert.strictEqual(removed.length, 0);
    assert.strictEqual((await tc.handleTelegramUpdate(cb(444, 'sublogout:1_yes'), deps)).action, 'subbot-logout-ok');
    assert.deepStrictEqual(removed, [1]);
    assert.ok(lastText().includes('Pair'), 'logout por pair button');

    // Owner jekono sub-bot logout
    assert.strictEqual((await tc.handleTelegramUpdate(cb(111, 'sublogout:2'), deps)).action, 'subbot-logout-confirm');
    assert.strictEqual((await tc.handleTelegramUpdate(cb(111, 'sublogout:2_yes'), deps)).action, 'subbot-logout-ok');
    assert.deepStrictEqual(removed, [1, 2]);

    console.log('check-bot-logout: OK');
})().catch(e => { console.error(e); process.exit(1); });
