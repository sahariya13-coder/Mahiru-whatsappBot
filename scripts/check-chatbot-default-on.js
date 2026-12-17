'use strict';
// Chatbot default ON (Msk 2026-12-14 18:29): setting na thakle
// main/sub, inbox/group sob ON; explicit OFF persist thakbe.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const cb = read('commands/chatbot.js');
// Global: config-e na thakle ON, explicit boolean-i jitbe
assert.ok(cb.includes("globalEnabled: typeof loadedConfig?.globalEnabled === 'boolean' ? loadedConfig.globalEnabled : true"),
    'global default ON, explicit OFF persist');
// Inbox: disabledChats-e na thakle ON (per-chat explicit OFF-i bondho)
assert.ok(cb.includes('disabledChats: loadedConfig?.disabledChats'), 'inbox disabled list');
assert.ok(cb.includes('isChatDisabled(chatId, chatKey)'), 'inbox per-chat OFF gate');
// Group: ek resolver — enforcement + toggle duitai, default ON
assert.ok(cb.includes('async function resolveGroupChatbotEnabled(chatId)'), 'group resolver ache');
assert.ok(cb.includes('let enabled = true;'), 'group default ON');
assert.ok(cb.includes('await resolveGroupChatbotEnabled(chatId)'), 'enforcement resolver use kore');
assert.ok(cb.includes('botConfig.globalEnabled !== false && await resolveGroupChatbotEnabled(chatId)'),
    '.chatbot toggle default group-ke ON dhore (age OFF dhore toggle ulta hoto)');
// Explicit group OFF dui store-e persist, delete na
assert.ok(cb.includes('botConfig.enabledGroups[disabledKey(chatId)] = false;'), 'group OFF explicit persist');
assert.ok(!cb.includes('delete botConfig.enabledGroups[disabledKey(chatId)];'), 'group OFF delete na');
// Private/Silent gate chatbot-er agei main-e ache (default ON mane private-e reply na)
const main = read('main.js');
assert.ok(main.indexOf('privateBlocked') < main.indexOf('await handleChatbotResponse('),
    'private mode gate chatbot-er age');

// memoryEngine store-o default ON, explicit false persist
const me = read('lib/memoryEngine.js');
assert.ok(me.includes('globalBotEnabled: true,'), 'memoryEngine default ON');
assert.ok(me.includes('globalBotEnabled: loadedProfiles.globalBotEnabled !== false'),
    'memoryEngine explicit OFF persist');

// Telegram group toggle + settings display default ON
const { getGroupFeatureState } = require('../lib/groupFeatureControl');
assert.strictEqual(getGroupFeatureState('120363000000000000@g.us', 'chatbot'), true,
    'Telegram Group Toggles-e notun group Chatbot ON');
const settings = read('commands/settings.js');
assert.ok(settings.includes('rawCb === undefined ? true : isFeatureEnabled(rawCb)'),
    'settings display default ON, explicit OFF OFF-i');
const tc = read('lib/telegramControl.js');
assert.ok(tc.includes("readJsonFile('data/chatbot_pro_config.json').globalEnabled !== false"),
    'Telegram global toggle fallback default ON');
const help = read('lib/telegramHelp.js');
assert.ok(help.includes('Default অবস্থায় ON থাকে'), 'Help-e default ON details');

console.log('check-chatbot-default-on PASS');
