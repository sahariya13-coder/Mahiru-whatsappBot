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
    // Silent owner exception: messages gate owner command pass kore,
    // participants+status gate silent-i thake.
    assert.ok(read('main.js').includes('isSilentOwnerCommand'), 'silent owner command gate');
    assert.ok(read('main.js').includes("powerMode === 'silent'"), 'participants silent gate (history only)');
    assert.ok(read('main.js').includes('isWhatsAppSilentSock(sock)) return'), 'status silent gate');
    assert.ok(read('lib/subBots.js').includes("getSubBotMode(slot) === 'off'"), 'sub handler gate');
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
    for (const a of ['mainpower', 'mainpower:on', 'mainpower:silent', 'mainpower:off', 'help', 'help:cat:0', 'help:cat:0.1'])
        assert.strictEqual(sg.isWhatsAppDependent(a), false, a + ' safe without session/silent');
    // Normal user cannot reach main power; own sub power allowed.
    assert.strictEqual(tc.isGuestActionAllowed('mainpower'), false);
    assert.strictEqual(tc.isSubAdminActionAllowed('mainpower:silent', [1]), false);
    assert.strictEqual(tc.isSubAdminActionAllowed('subpower:1:silent', [1]), true, 'own bot silent');
    assert.strictEqual(tc.isSubAdminActionAllowed('subpower:2:silent', [1]), false, 'other bot denied');
    assert.strictEqual(tc.isGuestActionAllowed('help'), true);
    assert.strictEqual(tc.isSubAdminActionAllowed('help:cat:0', [1]), true);

    // --- Help coverage: derived from registries, none missing ---
    const tgCats = tc.helpTgCats();
    const main = help.helpCounts('main', tgCats);
    const adminHelp = help.helpCounts('admin', tgCats);
    assert.ok(adminHelp.items < main.items, 'admin help-e owner command nai');
    assert.ok(!help.helpPages('admin', tgCats).join('\n').includes('Owner Commands'), 'admin help owner leak');
    const normal = help.helpCounts('sub', tgCats);
    const guest = help.helpCounts('guest', tgCats);
    // Every Telegram registry button appears in main Help, tree-r
    // prottek level-e (Main Menu -> category -> button -> vitorer screen).
    const helpActions = new Set(main.cats.flatMap(c => c.items.map(i => i.action).filter(Boolean)));
    let tgTotal = 0;
    const walkRegistry = (nodes) => {
        for (const node of nodes) for (const [, action, children] of node.items) {
            tgTotal++;
            assert.ok(helpActions.has(action), 'TG help missing: ' + action);
            if (children) walkRegistry(children);
        }
    };
    walkRegistry(tgCats);
    // Structure: Help text-e button path thakbe (kon button-e tap
    // korle vitore ki), category -> button -> vitorer screen.
    const ownerText = help.helpPages('owner', tgCats).join('\n');
    for (const p of [
        '🏠 Main Menu (/start) > 💬 WhatsApp (22টি button) > 📱 WA Control > 💬 Chat & Group > 👥 Group Controls',
        '🏠 Main Menu (/start) > ⚙️ Control (5টি button) > ⚙️ All Toggles > 📞 Call & PM > 📞 Anticall: ON/OFF',
        '🏠 Main Menu (/start) > 🤖 Bots & Backup (10টি button) > 💾 Backup > 💾 Backup Screen > 🔐 Full Backup (Session shoho)',
        '🏠 Main Menu (/start) > 🤖 Bots & Backup (10টি button) > ⏻ Main Bot ON/Silent/OFF > ⏻ Main Bot Power Screen > 🔇 Silent ON',
        'এই button-এ tap করলে ভিতরে পাবা:',
    ]) assert.ok(ownerText.includes(p), 'help structure path missing: ' + p);
    // Language (Msk 17:05): button/command nam English, details Bangla.
    assert.ok(ownerText.includes('• কী কাজ করে:') && ownerText.includes('• কিভাবে যাবা:') && ownerText.includes('• কে পারবে:'), 'help labels Bangla');
    assert.ok(ownerText.includes('WhatsApp bot-এর connection'), 'help details Bangla script');
    assert.ok(!ownerText.includes('Ki kaj kore') && !ownerText.includes('tap korle vitore'), 'help-e Banglish details nai');
    const waTotal = 0; // Help-e WhatsApp command nai (Msk 16:35)
    // Every item has full how-it-works details.
    for (const c of main.cats) for (const i of c.items)
        for (const k of ['name', 'work', 'use', 'who', 'example'])
            assert.ok(String(i[k] || '').trim().length > 2, `help detail missing ${k}: ${i.name}`);
    // Normal user: no admin/owner/Main-Sub leak, still full own set.
    const normalText = JSON.stringify(normal.cats);
    for (const banned of ['Main Bot', 'Sub-Bot', 'Owner Commands', 'Bot Admin', 'lockdown', '.adm', 'addowner'])
        assert.ok(!normalText.includes(banned), 'normal help leaks: ' + banned);
    assert.ok(normal.items >= 14, 'normal help still covers own commands: ' + normal.items);
    assert.strictEqual(guest.items, normal.items, 'guest = normal set');
    // Help (Msk 2026-12-16): category button -> dropdown scroll,
    // command button grid nai, Next/Prev pura bad.
    const tgSrc = read('lib/telegramControl.js');
    assert.ok(!tgSrc.includes('help:item:'), 'no help command buttons');
    assert.ok(tgSrc.includes('help:cat:'), 'help category nav only');
    assert.ok(!tgSrc.includes("callback_data: 'help:page:'"), 'help-e Next/Prev page button nai (Msk 2026-12-16)');
    for (const [role, set] of [['main', main], ['sub', normal]]) {
        const pages = help.helpPages(role, tgCats);
        const text = pages.join('\n');
        for (const c of set.cats) for (const i of c.items) {
            assert.ok(text.includes(i.name), role + ' help text missing name: ' + i.name);
            assert.ok(text.includes(i.work), role + ' help text missing details: ' + i.name);
        }
        for (const pg of pages) assert.ok(pg.length < 4096, role + ' help page fits Telegram');
        console.log(`HELP TEXT ${role}: ${pages.length} pages, ${set.items} commands in text`);
    }
    const normalPages = help.helpPages('sub', tgCats).join('\n');
    for (const banned of ['Main Bot', 'Sub-Bot', 'lockdown', 'addowner', '.menu', '.ping'])
        assert.ok(!normalPages.includes(banned), 'normal help text leaks: ' + banned);
    assert.strictEqual(main.items, tgTotal, 'main help = telegram control only');
    console.log(`HELP COVERAGE main=${main.items} (${tgTotal} telegram + ${waTotal} whatsapp entries, ${main.categories} categories) normal=${normal.items} (${normal.categories} categories)`);
    console.log('check-bot-modes-help: OK');
})().catch(e => { console.error(e); process.exit(1); });
