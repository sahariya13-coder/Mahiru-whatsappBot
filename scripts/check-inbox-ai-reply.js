// Inbox AI reply na asha (Msk 2026-12-14 19:24): inbox public
// thakleo puran desync-er globalEnabled:false live data-te theke
// gele default-ON fix ta override korto na; WhatsApp .mode inbox
// public-e chatbot global sync-o hoto na (Telegram toggle-e hoto).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const cb = read('commands/chatbot.js');
const main = read('main.js');
const pm = read('lib/privateMode.js');

// Boot heal: inbox public + stale global OFF + explicit OFF na
// hole ON; explicit OFF boot-e ultabe na.
assert.ok(cb.includes('globalEnabledExplicit'), 'explicit flag ache');
assert.ok(cb.includes("pm.modeFromData(pm.readAccessData(), false) === 'public'"), 'boot inbox mode check');
assert.ok(cb.includes('botConfig.globalEnabled === false && !botConfig.globalEnabledExplicit'), 'stale OFF heal, explicit OFF na');
assert.ok(cb.includes('stale OFF heal'), 'heal log ache');
// Sob global set path explicit flag rakhe
assert.ok((cb.match(/globalEnabledExplicit = true/g) || []).length >= 5, 'set path-gulo explicit');
// WhatsApp .mode inbox public -> chatbot global sync (dui handler)
assert.ok((main.match(/require\('\.\/commands\/chatbot'\)\.setChatbotGlobalEnabled\(true\)/g) || []).length >= 2,
    '.mode inbox public chatbot global ON sync');
// Mode file sob jaygay ROOT-based (cwd desync na)
assert.ok(pm.includes('accessFilePath'), 'privateMode accessFilePath export');
assert.ok(!main.includes("readFileSync('./data/messageCount.json')"), 'cwd-relative mode read nai');
assert.ok(!main.includes("path.join(process.cwd(), 'data', 'messageCount.json')"), 'cwd mode write nai');
// Silent gate-gulo log kore (content/number chara)
for (const marker of ['Inbox Mode private', 'PM Blocker ON', 'own/automated bot sender', 'AI reply empty']) {
    assert.ok(main.includes(marker) || cb.includes(marker), 'skip log: ' + marker);
}
// Per-chat disabled chatId + chatKey duitai check
assert.ok(cb.includes('isBotActiveInChat(chatKey)'), 'chatKey disabled check');
// Group AI path untouched markers
assert.ok(cb.includes('isGroupTriggered(sock, message, textRaw)'), 'group trigger ager moto');
assert.ok(cb.includes('notifyAiReplySafe'), 'Telegram AI card hook ache');
// Runtime: privateMode mode logic
const privateMode = require('../lib/privateMode');
assert.strictEqual(privateMode.modeFromData({ inboxMode: 'public', groupMode: 'private' }, false), 'public');
assert.strictEqual(privateMode.modeFromData({ inboxMode: 'private' }, false), 'private');
assert.ok(privateMode.accessFilePath.endsWith(path.join('data', 'messageCount.json')));
console.log('check-inbox-ai-reply PASS');
// Stale per-chat sync-off heal (2026-12-14 19:43, AI reply abar na):
// profile botEnabled=false (legacy_sync/chatbot_off) kintu
// disabledChats-e nai hole boot + Chatbot ON-e resume; explicit
// per-chat OFF (disabledChats) thakbe. Chatbot ager motoi global
// toggle + Inbox Mode — alada Inbox Chatbot toggle na.
assert.ok(cb.includes('Per-chat stale OFF heal'), 'boot stale per-chat heal log');
assert.ok((cb.match(/legacy_sync.*chatbot_off|chatbot_off.*legacy_sync/g) || []).length >= 2, 'boot + toggle ON heal');
assert.ok(cb.includes('memoryEngineMod?.resumeChat?.(chatKey)'), 'dui key resume');
const tg = read('lib/telegramControl.js');
assert.ok(!/Inbox Chatbot/.test(tg), 'alada Inbox Chatbot toggle nai');
console.log('check-inbox-ai-reply stale-heal PASS');
