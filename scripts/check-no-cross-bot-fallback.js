// Cross-bot fallback bondho (Msk 2026-12-24): channel post-er moto
// onno command-eo main-er kaj sub diye / sub-er kaj main diye jabe
// na. Sub disconnected hole kaj atke notice, onno bot diye na.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const src = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const tc = src('lib/telegramControl.js');
// Sub socket na pele main/scope socket-e fallback — kothao na
// (fwd reply, report action, shadow approve, order delivery/invoice).
assert.ok(!/getSubBotSocket\([^)]*\)\s*\|\|/.test(tc),
    'sub socket fallback roye geche');
// Nijer bot na thakle reply atke notice jabe.
assert.ok(tc.includes('reply আটকে আছে, অন্য bot দিয়ে যাবে না'));
// Channel: scope-er nijer socket-i (9f0d8e2), list-e onno bot na.
assert.ok(src('lib/channelToWhatsApp.js').includes('getSocks: undefined'));
// Scheduler: prottek scope-er job nijer socket-ei.
assert.ok(src('lib/scheduler.js').includes('socksByScope.get(scope)'));
// Watchdog order/delivery/broadcast: scope onujayi nijer socket.
assert.ok(src('lib/watchdogBridge.js').includes('function sockForScope(slot)'));
console.log('check-no-cross-bot-fallback PASS');
