'use strict';
const assert = require('assert');
const fs = require('fs');
const { connectedBotNumber, botNumberLine } = require('../lib/waAuth');
const mk = (num, over = {}) => ({ user: { id: num + ':3@s.whatsapp.net' },
  authState: { creds: { registered: true, me: { id: num + ':3@s.whatsapp.net' } } },
  ws: { readyState: 1 }, __mahiruConnectionState: 'open', ...over });
// connected main/sub each show own number, labeled
assert.strictEqual(botNumberLine('Main Bot', mk('8801700000001')), '📱 Main Bot: Connected ✅ — •••01');
assert.strictEqual(botNumberLine('Sub-Bot 1', mk('8801800000002')), '📱 Sub-Bot 1: Connected ✅ — •••02');
// disconnected / stale / unregistered / LID: no number
assert.strictEqual(connectedBotNumber(mk('8801700000001', { ws: { readyState: 3 } })), null);
assert.strictEqual(connectedBotNumber({ user: { id: '8801700000001@s.whatsapp.net' }, authState: { creds: { registered: false, me: { id: '8801700000001@s.whatsapp.net' } } }, ws: { readyState: 1 } }), null);
assert.strictEqual(botNumberLine('Main Bot', null), '📱 Main Bot: Not connected ❌');
assert.strictEqual(connectedBotNumber(mk('123456789012345').user ? { user: { id: '123456789012345@lid' }, authState: { creds: { registered: true, me: { id: '123456789012345@lid' } } }, ws: { readyState: 1 } } : null), null);
const tc = fs.readFileSync('lib/telegramControl.js', 'utf8');
// status/details lists main + every sub; notices + screens wired
assert.ok(tc.includes('allBotNumberLines(sock,'), 'status lines');
assert.ok(tc.includes('Main Bot Number:'), 'main connect notice');
assert.ok(tc.includes('${label} Number:'), 'sub connect notice (label = bind naam/Sub-Bot N)');
assert.ok((tc.match(/subBotNumberLine\(b\)/g) || []).length >= 4, 'sub list/detail/menu lines');
assert.ok(tc.includes("botLineForViewer('Main Bot', sock)"), 'pair/status main line viewer-gated');
// Normal user / admin screen-e connected number na (Msk 2026-12-14):
// owner chara karo screen-e number pattern / wa.me link thakbe na.
const tcx = require('../lib/telegramControl');
const fakeSub = { slot: 1, connected: true, connectedNumber: '8801700000001', status: 'connected' };
assert.ok(!/\d{10,}/.test(tcx.subBotNumberLine(fakeSub, false)), 'normal sub line no number');
assert.ok(tcx.subBotNumberLine(fakeSub, true).includes('•••01') && !tcx.subBotNumberLine(fakeSub, true).includes('8801700000001'), 'owner sub line masked only');
assert.ok(!/\d{10,}/.test(tcx.botLineForViewer('Main Bot', mk('8801700000001'), false)), 'admin main line no number');
assert.ok(tcx.botLineForViewer('Main Bot', mk('8801700000001'), true).includes('•••01'), 'owner main line masked only');
const subStatus = tcx.buildSubStatusText(fakeSub, '@MSKBro0', false);
assert.ok(!/\+?\d{10,}/.test(subStatus.replace(/Sub-Bot 1/g, '')), 'sub status default no number');
assert.ok(!/\d{10,}|wa\.me\/\d/.test(tcx.stripBotNumber('📱 Main Bot Number: +8801700000001\n👤 <a href="https://wa.me/8801700000001">@x</a>')), 'notice strip number');
assert.ok(tc.includes('isBotOwnerPerson({ name, phone })'), 'owner person tag-only');
assert.ok(tc.includes('if (!isOwner) return label;'), 'non-owner no wa.me');
// disconnect notices carry no bot number; log sanitizer unchanged
assert.ok(!/disconnected[^\n]*Number:/.test(tc), 'no number on disconnect');
assert.ok(tc.includes("replace(/\\b\\d{10,}\\b/g, '[number]')"), 'log redaction stays');
const idx = fs.readFileSync('index.js', 'utf8');
assert.ok(idx.includes("type: 'open', number: require('./lib/waAuth').connectedBotNumber"), 'index passes authenticated number');
const sb = fs.readFileSync('lib/subBots.js', 'utf8');
assert.ok(sb.includes('connectedNumber:'), 'sub list connectedNumber');
// Masked everywhere (2026-12-26): status owner view, pairing, login card,
// log/error sanitize, strip for non-owner — full number never renders.
assert.ok(!/\d{7,}/.test(tcx.pairingNumberLine('8801700000001')), 'pairing line masked');
assert.ok(tcx.pairingNumberLine('8801700000001').includes('•••01'), 'pairing last2');
assert.ok(!tcx.stripBotNumber('📱 Main Bot: Connected ✅ — •••01').includes('•••01'), 'strip masked line');
const card = require('../lib/ownerNotify').connectionCardText({ connectionLabel: 'CONNECTED', loginNumber: '8801700000001' });
assert.ok(card.includes('•••01') && !card.includes('8801700000001'), 'login card masked');
assert.ok(!tc.includes('allowBotNumber ?'), 'notice sanitize bypass gone');
assert.ok(tc.includes("wa\\.me\\/(\\d{7,})"), 'log wa.me mask');
console.log('check-bot-number OK');
