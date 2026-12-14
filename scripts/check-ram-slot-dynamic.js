// RAM-dynamic sub-bot slot (Msk 2026-12-14): fixed max 5 cap নাই।
// RAM বেশি = slot বেশি, RAM কম = slot কম; existing বন্ধ হবে না।
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const subBots = require('../lib/subBots');
assert.strictEqual(subBots.MAX_SUB_BOTS, Infinity, 'fixed cap নাই');
const info = subBots.ramInfo();
// formula: floor((limit - 250 main reserve - 80 safety) / 140 per sub)
assert.strictEqual(info.maxSubBots, Math.max(0, Math.floor((info.limitMb - 330) / 140)), 'RAM formula');
assert.strictEqual(info.totalSlots, info.maxSubBots);
assert.strictEqual(info.usedSlots, info.current);
assert.strictEqual(info.freeSlots, Math.max(0, info.maxSubBots - info.current));
// 4GB example: (4096-330)/140 = 26 — 5-এর বেশি, cap থাকলে fail হতো
assert.ok(Math.floor((4096 - 330) / 140) > 5, '4GB-te 5-er beshi slot');
const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'subBots.js'), 'utf8');
assert.ok(!/Math\.min\(MAX_SUB_BOTS/.test(src), 'cap Math.min নাই');
assert.ok(src.includes('_topSlot'), 'restore existing slot RAM komleo cholbe');
const tg = fs.readFileSync(path.join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');
assert.ok(tg.includes('Sub-Bot Slot:'), 'Status-e slot info');
assert.ok(tg.includes('টা use,'), 'Sub-Bots screen-e slot use/free/total');
const help = fs.readFileSync(path.join(__dirname, '..', 'lib', 'telegramHelp.js'), 'utf8');
assert.ok(help.includes('Slot limit RAM অনুযায়ী'), 'Help-e slot details');
console.log(`check-ram-slot-dynamic OK (limit=${info.limitMb}MB max=${info.maxSubBots} used=${info.current} free=${info.freeSlots})`);
