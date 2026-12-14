'use strict';
// Owner/Admin alada (Msk 2026-12-14): Owner command Bot Admin
// dekhteo parbe na, tap/callback/slash dileo cholbe na.
// Bot Admin = main+sub control (owner-only chara), Sub-Bot Admin =
// shudhu sub-bot, normal user = shudhu nijer bot.
const assert = require('assert');
const tc = require('../lib/telegramControl');
const help = require('../lib/telegramHelp');
const roles = require('../lib/telegramRoles');

(async () => {
    // Owner-only registry sanity
    for (const a of ['owner', 'owncat:people', 'addowner', 'lockdown_yes', 'tgadminadd',
        'subadminadd', 'subadmin:1', 'sublimitmenu', 'sublimitdef:1', 'backup', 'backup_full',
        'restore', 'restore_yes', 'fullrestore', 'update_yes', 'restart_yes', 'mainpower:silent',
        'pair', 'pairmode:android', 'chanwa', 'chanwa:toggle:1', 'envcheck'])
        assert.strictEqual(roles.isOwnerOnlyAction(a), true, 'owner-only: ' + a);
    for (const a of ['status', 'groups', 'inbox', 'wa', 'broadcast', 'mode', 'toggles',
        'subbots', 'subpower:1:silent', 'subrestart:1', 'help', 'ping', 'x:fun', 'sublimit'])
        assert.strictEqual(roles.isOwnerOnlyAction(a), false, 'admin allowed: ' + a);

    // Help: owner full, admin no owner command, normal no admin
    const tgCats = tc.helpTgCats();
    const owner = help.helpCounts('owner', tgCats);
    const admin = help.helpCounts('admin', tgCats);
    const normal = help.helpCounts('sub', tgCats);
    assert.ok(owner.items > admin.items, 'admin help smaller than owner');
    const adminActions = admin.cats.flatMap(c => c.items.map(i => i.action));
    assert.ok(adminActions.every(a => !roles.isOwnerOnlyAction(a)), 'admin help-e owner command nai');
    const adminText = help.helpPages('admin', tgCats).join('\n');
    for (const banned of ['Owner Commands', 'Add Bot Admin', 'Full Backup', 'lockdown', 'Main Bot ON'])
        assert.ok(!adminText.includes(banned), 'admin help leaks: ' + banned);
    assert.ok(adminText.includes('Status'), 'admin help-e normal control ache');
    const ownerText = help.helpPages('owner', tgCats).join('\n');
    assert.ok(ownerText.includes('Owner Commands') && ownerText.includes('Shudhu Bot Owner'), 'owner help full + who label');
    assert.ok(normal.items >= 14 && !JSON.stringify(normal.cats).includes('Bot Admin'), 'normal help clean');
    console.log(`HELP owner=${owner.items} admin=${admin.items} normal=${normal.items}`);

    // Enforcement: Bot Admin callback/slash owner action = denied
    const sent = [];
    const fetchImpl = async (url, opts) => {
        sent.push(JSON.parse(opts.body || '{}'));
        return { ok: true, json: async () => ({ ok: true, result: { message_id: 99 } }) };
    };
    const deps = {
        config: { token: 'test-token', chatId: '111', adminIds: ['111'] },
        mainAdmins: ['222'], subBotAdmins: ['333'], subAdmins: { 1: '444' },
        fetchImpl, getSock: () => ({ user: { id: '999@s.whatsapp.net' } }),
        exitProcess: () => { throw new Error('must not restart for admin'); },
    };
    const cb = (uid, data) => ({ callback_query: { id: 'cb', from: { id: uid }, data, message: { message_id: 5, chat: { id: uid, type: 'private' } } } });
    const msg = (uid, text) => ({ message: { message_id: 6, from: { id: uid }, chat: { id: uid, type: 'private' }, text } });

    for (const a of ['owner', 'backup', 'update_yes', 'restart_yes', 'mainpower:off', 'chanwa', 'tgadminadd', 'sublimitmenu', 'pairmode'])
        assert.strictEqual((await tc.handleTelegramUpdate(cb(222, a), deps)).action, 'owner-only-denied', 'admin denied: ' + a);
    assert.strictEqual((await tc.handleTelegramUpdate(msg(222, '/owner'), deps)).action, 'owner-only-denied', 'admin slash /owner denied');
    assert.strictEqual((await tc.handleTelegramUpdate(msg(222, '/backup'), deps)).action, 'owner-only-denied', 'admin slash /backup denied');
    // Admin menu: owner items hidden
    sent.length = 0;
    await tc.handleTelegramUpdate(cb(222, 'menu'), deps);
    const adminMenu = JSON.stringify(sent);
    assert.ok(!adminMenu.includes('Owner Commands') && !adminMenu.includes('"backup"'), 'admin menu-e owner button nai');
    // Admin normal control still works
    assert.strictEqual((await tc.handleTelegramUpdate(cb(222, 'ping'), deps)).action, 'ping', 'admin ping ok');
    // Owner still full
    const rOwner = await tc.handleTelegramUpdate(cb(111, 'owner'), deps);
    assert.notStrictEqual(rOwner.action, 'owner-only-denied', 'owner owner-menu ok');
    // Sub-Bot Admin: main/owner denied, own sub allowed by allowlist
    assert.strictEqual((await tc.handleTelegramUpdate(cb(333, 'owner'), deps)).action, 'sub-admin-denied', 'sub-admin owner denied');
    assert.strictEqual(tc.isSubAdminActionAllowed('subpower:1:silent', [1]), true);
    // Normal user: guest allowlist only
    assert.strictEqual(tc.isGuestActionAllowed('owner'), false);
    // Normal user backup: owner backup na — pair na thakle pair prompt,
    // pair thakle nijer Bot-er backup (check-self-pair).
    sent.length = 0;
    assert.strictEqual((await tc.handleTelegramUpdate(cb(555, 'backup'), deps)).action, 'subbot-type-number-prompt', 'normal backup pair prompt');
    assert.ok(!JSON.stringify(sent).includes('Full Backup'), 'normal user owner full backup dekhe na');

    console.log('check-owner-admin-roles: OK');
})().catch(e => { console.error(e); process.exit(1); });
