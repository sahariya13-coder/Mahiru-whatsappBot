'use strict';
// Sub-bot system command gate (Msk 2026-12-14 21:00): .update-er
// moto system command sub-bot-e thakbe na/use hobe na (sub-owner
// shoho), main bot-e owner ager motoi, nijer feature sub-e cholbe.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const sys = require('../lib/systemCommands');
const tg = require('../lib/telegramControl');

const sub = { __mahiruBotKind: 'sub', __mahiruSlot: 3 };
const main = { __mahiruBotKind: 'main' };

for (const cmd of ['.update', '.update https://x/y.zip', '.restart', '.shutdown',
    '.eval 1+1', '.exec ls', '.setvar A=1', '.clearsession', '.clearsesi',
    '.cleartmp', '.clean', '.deepclean', '.backup', '.backup restore', '.bk',
    '.restore', '.transfer export confirm',
    '.addowner', '.delowner', '.ownerlist', '.lockdown',
    '.setpin 1234', '.firewall', '.resetapi', '.cmd list',
    '.syshealth', '.maint', '.fx', '.reload', '.takeover', '.gact', '.gdeact', '.gdelete',
    '.pair 01xxxxxxxxx', '.subbot list', '.settings', '.ownerpref',
    '.voicestudio', '.memory', '.callblock', '.guard', '.stop',
    '.human on', '.watch list', '.areact on', '.styleinfo', '.stylereset']) {
    assert(sys.blockedOnSub(sub, cmd), 'sub-e blocked howa uchit: ' + cmd);
    assert(!sys.blockedOnSub(main, cmd), 'main-e gate lagbe na: ' + cmd);
    assert(!sys.blockedOnSub({}, cmd), 'untagged legacy main: ' + cmd);
}
// Nijer bot-er feature command sub-e cholbe (parity)
for (const cmd of ['.ping', '.menu', '.help', '.joke', '.song x', '.kick',
    '.mute', '.promote', '.tagall', '.antilink on', '.welcome on',
    '.chatbot on', '.pairmode web', '.setpp', '.anticall on',
    '.pmblocker on', '.autostatus on', '.antidelete on', '.rules',
    '.updatex', '.backupx', '.model', '.pairmode', '.mode public', '.ban', '.unban', '.block', '.unblock',
    // Nijer bot-er alada sudo (2026-12-14 21:10) sub-e cholbe
    '.sudo add', '.sudo list', '.adm del',
    // Chunk B (2026-12-17): nijer group broadcast, nijer schedule,
    // per-sub AI config — scoped bole sub-e cholbe
    '.broadcast hi', '.sch list', '.schedule list', '.remind list', '.tasks',
    '.lang en', '.voice on', '.voice edge', '.v test', '.role list', '.style tumi']) {
    assert(!sys.blockedOnSub(sub, cmd), 'sub-e chola uchit: ' + cmd);
}
assert.strictEqual(sys.commandNameOf('  .Update now'), 'update');
assert.strictEqual(sys.commandNameOf('hello'), '');

// main.js gate: subPair/backup intercept-er agei bosano
const mainJs = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const gateAt = mainJs.indexOf("blockedOnSub(sock, userMessage)");
assert(gateAt > 0 && gateAt < mainJs.indexOf('isSubPairCommand(rawText)'), 'gate pair intercept-er age');
assert(mainJs.indexOf('blockedOnSub', gateAt + 1) < mainJs.indexOf('handleBackupMessage(sock'), 'gate backup intercept-er age');
// backup/transfer handler nijeo sub-e bondho (pending document shoho)
for (const f of ['commands/backup.js', 'commands/transfer.js']) {
    assert(fs.readFileSync(path.join(ROOT, f), 'utf8').includes("__mahiruBotKind === 'sub'"), f + ' sub guard');
}

// Telegram: sub/normal old button-eo system action cholbe na
const allow = (a) => tg.isSubAdminActionAllowed(a, [3]);
for (const a of ['update', 'update_yes', 'restart', 'restart_yes', 'mainpower',
    'mainpower:on', 'mainlogout', 'backup_full', 'backup_full_yes', 'backup_normal',
    'fullrestore', 'owner', 'sudolist', 'addsudo', 'pair',
    'pairmode', 'tgadmins', 'sublimitmenu', 'x:backupmenu', 'x:backuptime:21',
    'x:backuptoggle', 'x:restorefile:0', 'x:announce:0', 'x:alerttoggle:mention',
    'x:cooldown', 'x:nighttoggle', 'x:pwnow',
    'x:groupnoticestoggle', 'x:joinleavetoggle', 'x:hatoggle', 'x:ratoggle',
    'x:language', 'x:subcontrol']) {
    assert(!allow(a), 'Telegram sub-e locked thaka uchit: ' + a);
}
// Nijer bot-er Telegram screen cholbe
for (const a of ['subctx:3:inbox', 'subctx:3:toggles', 'subctx:3:mode',
    'mybackup:3', 'subpairmode:3', 'subrestart:3', 'sublogout:3', 'x:fun',
    // Message Notice (2026-12-17): nijer bot-er inbox/group notice toggle
    'x:mediafwd', 'x:msgnotice:inbox', 'x:msgnotice:group']) {
    assert(allow(a), 'Telegram nijer bot chola uchit: ' + a);
}
// Help: normal user help-e system sub-e cholbe na bola ache, update item nai
const help = require('../lib/telegramHelp');
const normalText = JSON.stringify(help.helpTree ? help.helpTree('normal', []) : help.normalUserCategories());
assert(normalText.includes('System command'), 'normal help-e system note');
assert(!normalText.includes('GitHub থেকে latest code'), 'normal help-e update item na');

console.log('check-sub-system-commands: OK');

// Voice gate transcription-er pore, owner-agent sub-e bondho, WA menu
// owner category sub-e dekhabe na
const voiceAt = mainJs.indexOf('convertSpokenCommandToBotCommand');
assert(mainJs.indexOf('blockedOnSub', voiceAt) > voiceAt, 'voice pore gate');
assert(mainJs.includes("sock?.__mahiruBotKind !== 'sub'"), 'owner-agent sub guard');
assert(fs.readFileSync(path.join(ROOT, 'commands/help.js'), 'utf8')
    .includes("sock?.__mahiruBotKind === 'sub') return false"), 'menu owner cat sub-e hide');
console.log('check-sub-system-commands follow-up: OK');
// .update sub-bot-e puropuri nirob — kono response jabe na (Msk 2026-12-17)
assert((mainJs.match(/commandNameOf\(userMessage\) !== 'update'/g) || []).length === 3, 'sub .update silent gate 3 jaygay nai');
console.log('check-sub-system-commands silent-update: OK');
