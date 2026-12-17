'use strict';
// Sub Status screen + full main/sub isolation (Msk 2026-12-14 21:39-21:45):
// duplicate Bot row na, Mode (global) na, Ping serial, mode/toggle
// main theke inherit na, global command sub-e bondho, nijer command cholbe.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const tg = require('../lib/telegramControl');
const subSettings = require('../lib/subBotSettings');
const sys = require('../lib/systemCommands');

// Status: ekta-i Bot/Connection row, thik state, Mode label global na
for (const b of [
    { slot: 987651, connected: true, mode: 'on' },
    { slot: 987651, connected: true, mode: 'silent' },
    { slot: 987651, connected: false, mode: 'silent' },
    { slot: 987651, connected: false, mode: 'off' },
]) {
    const text = tg.buildSubStatusText(b, '@TestUser', false);
    const rows = text.split('\n').filter((l) => l.includes('Sub-Bot 987651:'));
    assert.strictEqual(rows.length, 1, 'ekta-i connection row: ' + text);
    assert(!text.includes('Mode (global)'), 'global label na');
    assert(text.includes('🔐 Mode'), 'Mode section ache');
    assert(text.includes('Group Mode: Public'), 'nijer default public (main inherit na)');
}
assert(tg.buildSubStatusText({ slot: 987651, connected: false, mode: 'silent' }, null, false).includes('not connected'),
    'Silent + disconnected-e connected bolbe na');

// Home keyboard: serial por por (new feature button jog holeo), Ping 11, pair 2-per-row
const kb = tg.subHomeKeyboard(3, true);
const texts = kb.inline_keyboard.flat().map((b) => b.text);
assert.deepStrictEqual(texts.slice(0,4).map((t) => Number(t.split('.')[0])), [1,2,3,4],
    'category serial por por: ' + texts.join(' | '));
assert.ok(texts.length >= 5 && texts.join(' ').includes('WhatsApp'), 'category buttons present: ' + texts.length);
const adminKb = tg.subHomeKeyboard(3, false).inline_keyboard.flat().map((b) => b.text).join(' ');
assert(!adminKb.includes('(global)'), 'admin sub screen-eo global label na');

// Full isolation defaults: main global jai hok sub nijer default
const subSock = { __mahiruBotKind: 'sub', __mahiruSlot: 987651 };
assert.deepStrictEqual(subSettings.getMode(987651), { groupMode: 'public', inboxMode: 'public', own: true });
const access = subSettings.accessData(subSock, { groupMode: 'private', inboxMode: 'private', isPublic: false });
assert.strictEqual(access.groupMode, 'public', 'main private holeo sub nijer public default');
assert.strictEqual(subSettings.enabledForSock(subSock, 'anticall', true), false, 'anticall main ON holeo sub default OFF');
assert.strictEqual(subSettings.enabledForSock(subSock, 'chatbot', false), true, 'chatbot main OFF holeo sub default ON');
assert.strictEqual(subSettings.enabledForSock({ __mahiruBotKind: 'main' }, 'anticall', true), true, 'main global-i');

// Global/system command sub-e bondho, nijer feature khola
const sub = { __mahiruBotKind: 'sub', __mahiruSlot: 3 };
for (const cmd of ['.antiabuse on', '.watch list', '.human on', '.areact on',
    '.autoreact off', '.voicestudio', '.memory', '.update', '.eval 1']) {
    assert(sys.blockedOnSub(sub, cmd), 'sub-e blocked: ' + cmd);
}
for (const cmd of ['.mention on', '.setmention', '.chatbot on', '.anticall on',
    '.pmblocker setmsg hi', '.autostatus react on', '.mode private', '.pairmode android', '.sudo list',
    // Chunk B: nijer broadcast/schedule/AI config sub-e cholbe
    '.broadcast hi', '.sch list', '.remind list', '.role list', '.style tumi', '.lang en', '.voice test hi', '.v test']) {
    assert(!sys.blockedOnSub(sub, cmd), 'sub-e cholbe: ' + cmd);
}

// Source guard: WA toggle/mode/pairmode sub-e global file-e likhbe na
const mainJs = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
assert(mainJs.includes('subSettings.setMode(sock.__mahiruSlot'), '.mode sub nijer settings-e');
assert(mainJs.includes('subSettings.setToggle(sock.__mahiruSlot, key, enable)'), 'toggle command sub nijer settings-e');
assert(mainJs.includes('isSubSock ? { blocked: false }'), 'main cmd-off sub-e apply na');
const pairmode = fs.readFileSync(path.join(ROOT, 'commands/pairmode.js'), 'utf8');
assert(pairmode.includes('setPairingMode(target, slot)'), 'pairmode slot-aware');
const mention = fs.readFileSync(path.join(ROOT, 'commands/mention.js'), 'utf8');
assert(mention.includes("scopedDataPath('mention.json')"), 'mention data scoped');
const help = require('../commands/help');
assert(help.SUB_CONTROL_CATEGORY.commands.some((c) => c.cmd.startsWith('chatbot')), 'menu-te sub control category');
assert(!help.SUB_CONTROL_CATEGORY.commands.some((c) => /update|settings|backup/.test(c.cmd)), 'menu-te system command nai');

console.log('check-sub-status-isolation: OK');

// Antidelete media folder auto-create (ENOENT 2026-12-14 21:52)
const botScope = require('../lib/botScope');
botScope.runWithScope('sub:987652', () => {
    const dir = botScope.scopedDataDir('antidelete-media');
    assert(fs.existsSync(dir), 'sub antidelete-media folder auto-create');
    fs.rmSync(path.join(ROOT, 'data', 'sub-987652'), { recursive: true, force: true });
});
assert(fs.readFileSync(path.join(ROOT, 'commands/antidelete.js'), 'utf8').includes("error?.code === 'ENOENT'"),
    'ENOENT graceful skip');
console.log('check-sub-status-isolation antidelete-dir OK');
