'use strict';
// Pairing 401 regression (Msk screenshot 2026-12-14 18:20): normal user
// self-pair-e number dewar por code na eshe "Bot 1 LOGGED OUT (401)"
// card code screen overwrite kore disilo, Copy Code button chilo kintu
// code chilo na. Cause: (1) stale unregistered session-subN creds
// (creds.me/pairingCode) reuse -> WhatsApp 401, (2) 401 notice tracked
// pairing message edit kore code muche dito, resend countdown keyboard
// abar Copy/Resend firiye anto.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const sub = fs.readFileSync(path.join(__dirname, '..', 'lib', 'subBots.js'), 'utf8');
const tc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');

// Stale session archive before new pairing, registered never touched
assert.ok(sub.includes('archiveStaleSubSession(slot, digits)'), 'pair age stale session archive');
// Registered session untouched UNLESS proven 401 logout (2026-12-21):
// tokhon archive kore fresh pairing, 403 alone-e preserve.
assert.ok(sub.includes('consecutive401'), 'registered 401 logout-e fresh archive rule ache');
assert.ok(sub.includes("type: wasPairing ? 'pairing-failed' : 'logged-out'"), 'pairing 401 alada event');
assert.ok(sub.includes('entry.dead = true'), 'dead entry creds save bondho');
assert.ok(/if \(entry\.dead \|\| slots\.get\(slot\) !== entry\) return/.test(sub), 'late saveCreds stale dir recreate korbe na');
assert.ok(sub.includes('requestCodeBounded'), 'code request bounded wait');

// Telegram: pairing-failed clear error + retry, countdown stop, no Bot 1
assert.ok(tc.includes("ev.type === 'pairing-failed'"), 'pairing-failed notice ache');
assert.ok(tc.includes("stopResendCountdown('sub:' + ev.slot)"), 'countdown keyboard flip bondho');
assert.ok(tc.includes('আবার Pair করো'), 'retry button ache');
assert.ok(tc.includes("const label = isMainChat ? subLabel(slot) : 'তোমার Bot'"), 'normal user internal Bot 1 label na');
assert.ok(tc.includes('pairing: !!code'), 'tracked pairing flag set');

// needsFresh decision (pure, temp dirs under repo root session-sub99)
const subBots = require('../lib/subBots');
const dir = path.join(__dirname, '..', 'session-sub99');
const cleanup = () => fs.rmSync(dir, { recursive: true, force: true });
cleanup();
assert.strictEqual(subBots._needsFreshSubPairing(99, '8801700000000'), false, 'dir nai = fresh');
fs.mkdirSync(dir, { recursive: true });
assert.strictEqual(subBots._needsFreshSubPairing(99, '8801700000000'), false, 'empty dir = fresh');
fs.writeFileSync(path.join(dir, 'creds.json'), JSON.stringify({ registered: false, me: { id: '8801800000000@s.whatsapp.net' }, pairingCode: 'ABCD1234' }));
assert.strictEqual(subBots._needsFreshSubPairing(99, '8801700000000'), true, 'stale creds.me/pairingCode = fresh lagbe');
fs.writeFileSync(path.join(dir, 'creds.json'), JSON.stringify({ registered: true, me: { id: '8801800000000@s.whatsapp.net' } }));
assert.strictEqual(subBots._needsFreshSubPairing(99, '8801700000000'), false, 'registered kokhono touch na');
cleanup();

// Generate-message edit (Msk 2026-12-14 18:49 screenshot): code/error
// edits the 'generate হচ্ছে' message itself, no separate LOGGED OUT card.
// sock.user is set by requestPairingCode, so it cannot classify 401.
assert.ok(!sub.includes('!entry.registered && !sock.user'), 'sock.user diye 401 classify na');
assert.ok(sub.includes("!registeredNow && (entry.status === 'pairing' || !!entry.pairingCode || !entry.registered)"), 'pairing obosthay 401 = pairing-failed, registered hole na');
assert.ok(sub.includes('opts.onPairingStart?.(slot)'), 'slot jana matroi generate message track');
assert.ok(tc.includes('const pairingGenerate = async'), 'generate message capture helper');
assert.ok(tc.includes('if (genId) editMessageId = genId'), 'code/error generate message-ei edit');
assert.ok(tc.includes('saveSubPair(sl, { messageId: genId'), '401 agei tracked generate message');
assert.ok(tc.includes('setPairingInfo({ codeMessageId: genMsg.message_id'), 'main code generate message edit');
assert.ok(tc.includes('(pairingInfo.requesting || pairingInfo.code) && pairingInfo.codeMessageId'), 'main pairing 401 alada card na');
assert.ok(!tc.includes("await send(role === 'main' ? '🤖 Sub-bot pairing code generate"), 'untracked generate send nai');
const wa = fs.readFileSync(path.join(__dirname, '..', 'lib', 'subPairCommand.js'), 'utf8');
assert.ok(wa.includes('edit: genMsg.key'), 'WhatsApp .subbot code generate message edit');

console.log('check-pairing-401 OK');
