'use strict';
// AI reply na asha (Msk 2026-12-14 18:24): chatbot global ON/OFF
// dui store (botConfig + memoryEngine) desync hole inbox AI chup
// thakto, boot-e sync hoto na, Telegram Toggles-e Chatbot toggle-i
// chilo na. Ei check oi tin-ta-i dhore rakhe.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const cb = read('commands/chatbot.js');
// Boot reconcile: botConfig source of truth, memoryEngine sync
assert.ok(cb.includes('memoryEngineMod.setGlobalBotEnabled(botConfig.globalEnabled !== false)'),
    'boot-e global sync hobe');
// isChatDisabled global double-gate na (desync-e inbox atke jeto)
assert.ok(cb.includes("st.reason !== 'global_off'"), 'global_off double-gate na');
// Skip reason log (silent fail na)
for (const marker of ['Skipped: chatbot OFF', 'per-chat OFF/paused', 'rate limit']) {
    assert.ok(cb.includes(marker), 'skip log: ' + marker);
}
// AI error owner Telegram notice, throttled
assert.ok(cb.includes('notifyAiErrorSafe') && cb.includes('AI Reply Error'), 'AI error notice owner Telegram-e');
assert.ok(cb.includes('10 * 60 * 1000'), 'error notice throttle');

const tc = read('lib/telegramControl.js');
// Telegram Toggles-e Chatbot toggle ache, state/set chatbot module diye
assert.ok(tc.includes("['chatbot', '🤖 Chatbot (AI Reply)']"), 'Chatbot toggle button ache');
assert.ok(tc.includes("'chat', '💬 Chat Features', ['chatbot'"), 'Chat Features category-te chatbot');
assert.ok(tc.includes("require('../commands/chatbot').getChatbotGlobalEnabled()"), 'toggle state sync store theke');
assert.ok(tc.includes("require('../commands/chatbot').setChatbotGlobalEnabled(enabled)"), 'toggle set dui store sync');

const help = read('lib/telegramHelp.js');
assert.ok(help.includes("'tg:chatbot'"), 'Help-e Chatbot toggle details auto');

const dyn = read('lib/dynamicCommands.js');
assert.ok(dyn.includes("require('../commands/chatbot').setChatbotGlobalEnabled(Boolean(step.enabled))"),
    'dynamic global_bot-o dui store sync');

// Runtime: memoryEngine global set/get round-trip (chatbot module
// baileys chara load hoy na bole source assert uporei ache)
const memoryEngine = require('../lib/memoryEngine');
const before = memoryEngine.listInboxStatuses().globalBotEnabled;
memoryEngine.setGlobalBotEnabled(false);
assert.strictEqual(memoryEngine.listInboxStatuses().globalBotEnabled, false);
assert.strictEqual(memoryEngine.isBotActiveInChat('8801000000000@s.whatsapp.net').reason, 'global_off');
memoryEngine.setGlobalBotEnabled(true);
assert.strictEqual(memoryEngine.listInboxStatuses().globalBotEnabled, true);
memoryEngine.setGlobalBotEnabled(before); // ager state ferot

console.log('check-ai-reply-global-sync PASS');
