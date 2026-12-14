'use strict';
// Two OFF modes (Main + Sub) + full Help (Msk 2026-12-14):
// - 🟢 ON normal, 🔇 Silent ON connected but responds to NOTHING on
//   WhatsApp, 🔴 Full OFF disconnected/session preserved.
// - Persisted per bot across restart; Telegram control only way back.
// - Help: EVERY command from the real registries, role-filtered
//   (normal user: no admin/owner/Main-Sub anything).
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-modes-'));
process.env.MAHIRU_MAIN_POWER_FILE = path.join(tmp, 'main-bot-power.local.json');

const power = require('../lib/mainBotPower');
const botMode = require('../lib/botMode');
const tc = require('../lib/telegramControl');
const sg = require('../lib/sessionGate');
const help = require('../lib/telegramHelp');

(async () => {
    // --- Main mode persistence + legacy compat ---
    assert.strictEqual(power.getMode(), 'on', 'default on');
    power.setMode('silent');
    assert.strictEqual(power.getMode(), 'silent');
    assert.strictEqual(power.isEnabled(), true, 'silent keeps socket');
    assert.strictEqual(power.isSilent(), true);
    power.setMode('off');
    assert.strictEqual(power.isEnabled(), false, 'full off disconnects');
    fs.writeFileSync(process.env.MAHIRU_MAIN_POWER_FILE, JSON.stringify({ enabled: false }));
    assert.strictEqual(power.getMode(), 'off', 'legacy enabled:false = off');
    power.setMode('on');

    // --- Silent sock detection ---
    power.setMode('silent');
    assert.strictEqual(botMode.isWhatsAppSilentSock({}), true, 'main silent');
    assert.strictEqual(botMode.isWhatsAppSilentSock({ __mahiruBotKind: 'sub', __mahiruSlot: 99 }), false, 'unknown sub defaults on');
    power.setMode('on');
    assert.strictEqual(botMode.isWhatsAppSilentSock({}), false);

    // --- Gates in code: every WhatsApp entry checks mode ---
    const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    assert.ok(read('main.js').includes('isWhatsAppSilentSock'), 'main handler gate');
    assert.ok((read('main.js').match(/isWhatsAppSilentSock/g) || []).length >= 3, 'messages+participants+status gates');
    assert.ok(read('lib/subBots.js').includes("getSubBotMode(slot) !== 'on'"), 'sub handler gate');
    assert.ok(read('lib/subBots.js').includes('setSubBotMode'), 'sub mode setter');
    assert.ok(read('index.js').includes('__mahiruSetMainBotMode'), 'main mode hook');
    assert.ok(read('lib/ownerNotify.js').includes('isWhatsAppSilentSock'), 'notice/error silent gate');
    assert.ok(read('lib/channelToWhatsApp.js').includes('isWhatsAppSilentSock'), 'channel post silent gate');

    // --- Telegram screens: 3 modes, state list, green/red ---
    const tg = read('lib/telegramControl.js');
    for (const a of ['mainpower:on', 'mainpower:silent', 'mainpower:off'])
        assert.ok(tg.includes(a), 'main button ' + a);
    assert.ok(tg.includes('subpower:${slot}:silent'), 'sub silent button');
    assert.ok(tg.includes("style: 'success'") && tg.includes("style: 'danger'"), 'green/red');
    for (const a of ['mainpower', 'mainpower:on', 'mainpower:silent', 'mainpower:off', 'help', 'help:cat:0', 'help:item:0:0'])
        assert.strictEqual(sg.isWhatsAppDependent(a), false, a + ' safe without session/silent');
    // Normal user cannot reach main power; own sub power allowed.
    assert.strictEqual(tc.isGuestActionAllowed('mainpower'), false);
    assert.strictEqual(tc.isSubAdminActionAllowed('mainpower:silent', [1]), false);
    assert.strictEqual(tc.isSubAdminActionAllowed('subpower:1:silent', [1]), true, 'own bot silent');
    assert.strictEqual(tc.isSubAdminActionAllowed('subpower:2:silent', [1]), false, 'other bot denied');
    assert.strictEqual(tc.isGuestActionAllowed('help'), true);
    assert.strictEqual(tc.isSubAdminActionAllowed('help:item:0:0', [1]), true);

    // --- Help coverage: derived from registries, none missing ---
    const tgCats = tc.helpTgCats();
    const main = help.helpCounts('main', tgCats);
    const normal = help.helpCounts('sub', tgCats);
    const guest = help.helpCounts('guest', tgCats);
    // Every Telegram registry button appears in main Help.
    const helpActions = new Set(main.cats.flatMap(c => c.items.map(i => i.action).filter(Boolean)));
    let tgTotal = 0;
    for (const cat of tgCats) for (const [, action] of cat.items) {
        tgTotal++;
        assert.ok(helpActions.has(action), 'TG help missing: ' + action);
    }
    // Every WhatsApp menu command appears in main Help.
    const waCats = require('../commands/help').MENU_CATEGORIES;
    const helpNames = new Set(main.cats.flatMap(c => c.items.map(i => i.name)));
    let waTotal = 0;
    for (const cat of Object.values(waCats)) for (const c of cat.commands || []) {
        waTotal++;
        assert.ok(helpNames.has('.' + c.cmd), 'WA help missing: .' + c.cmd);
    }
    // Every item has full how-it-works details.
    for (const c of main.cats) for (const i of c.items)
        for (const k of ['name', 'work', 'use', 'who', 'example'])
            assert.ok(String(i[k] || '').trim().length > 2, `help detail missing ${k}: ${i.name}`);
    // Normal user: no admin/owner/Main-Sub leak, still full own set.
    const normalText = JSON.stringify(normal.cats);
    for (const banned of ['Main Bot', 'Sub-Bot', 'Owner Commands', 'Bot Admin', 'lockdown', '.adm', 'addowner'])
        assert.ok(!normalText.includes(banned), 'normal help leaks: ' + banned);
    assert.ok(normal.items > 40, 'normal help still covers own commands: ' + normal.items);
    assert.strictEqual(guest.items, normal.items, 'guest = normal set');
    // Text-details Help (2026-12-14 16:30): no command button grid —
    // every item's full details in category text pages, none missing,
    // each page plain-safe (<4096). Legacy help:item only redirects.
    assert.ok(!tg.includes("callback_data: `help:item:"), 'no command buttons in Help');
    for (const roleCats of [main.cats, normal.cats]) for (const c of roleCats) {
        const pages = help.helpCategoryPages(c);
        const joined = pages.map((_, pi) => help.helpCategoryText(c, pi).text).join('\n');
        for (const i of c.items) for (const k of ['name', 'work', 'use', 'who', 'example'])
            assert.ok(joined.includes(i[k]), `help text missing ${k}: ${i.name}`);
        for (let pi = 0; pi < pages.length; pi++)
            assert.ok(help.helpCategoryText(c, pi).text.length < 4096, 'help page plain-safe: ' + c.title);
    }
    const normalHelpText = normal.cats.map(c => help.helpCategoryPages(c)
        .map((_, pi) => help.helpCategoryText(c, pi).text).join('\n')).join('\n');
    for (const banned of ['Main Bot', 'Sub-Bot', 'Owner Commands', 'Bot Admin', 'lockdown', 'addowner'])
        assert.ok(!normalHelpText.includes(banned), 'normal help text leaks: ' + banned);
    console.log(`HELP COVERAGE main=${main.items} (${tgTotal} telegram + ${waTotal} whatsapp entries, ${main.categories} categories) normal=${normal.items} (${normal.categories} categories)`);
    console.log('check-bot-modes-help: OK');
})().catch(e => { console.error(e); process.exit(1); });
