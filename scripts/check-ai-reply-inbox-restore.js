'use strict';
// AI reply -> Telegram + inbox public AI trigger + unconnected restore
// (Msk 2026-12-14 16:56 / 17:02 / 17:04).
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tc0 = require('../lib/telegramControl');
const privateMode = require('../lib/privateMode');
const inboxCard = tc0.buildAiReplyNotice({
    isGroup: false, senderName: 'Rahim', userText: 'kemon acho?',
    replyText: 'Alhamdulillah valo achi!', time: Date.UTC(2026, 11, 14, 11, 0)
});
assert.ok(inboxCard.includes('AI Reply'));
assert.ok(inboxCard.includes('@Rahim') && inboxCard.includes('kemon acho?') && inboxCard.includes('Alhamdulillah'));
assert.ok(/14 Dec 2026, 5:00 PM/.test(inboxCard), 'Dhaka 12h single line: ' + inboxCard);
const groupCard = tc0.buildAiReplyNotice({
    isGroup: true, groupName: 'LM Discussion', senderName: '8801300000000',
    userText: 'mahiru hi', replyText: 'hello!', time: Date.UTC(2026, 11, 14, 11, 0)
});
assert.ok(groupCard.includes('LM Discussion'));
assert.ok(!groupCard.includes('8801300000000'), 'number display na');
assert.ok(groupCard.includes('WhatsApp User'), 'digits-only name tag hobe na');

// --- Inbox public = AI trigger, private = silence (owner bypass) ---
assert.strictEqual(privateMode.isPrivateBlocked({ data: { inboxMode: 'public', groupMode: 'private', isPublic: false }, isGroup: false }), false,
    'inbox public hole privateBlocked na — chatbot trigger hobe');
assert.strictEqual(privateMode.isPrivateBlocked({ data: { inboxMode: 'private' }, isGroup: false }), true, 'inbox private = silence');
assert.strictEqual(privateMode.isPrivateBlocked({ data: { inboxMode: 'private' }, isGroup: false, privileged: true }), false, 'owner/sudo bypass');
assert.strictEqual(privateMode.modeFromData({ inboxMode: 'public', isPublic: false }, false), 'public');
assert.strictEqual(privateMode.modeFromData({ groupMode: 'public', inboxMode: 'private' }, true), 'public');

// Mode file ROOT-based (Telegram toggle-er same file, cwd na)
const pmSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'privateMode.js'), 'utf8');
assert.ok(pmSrc.includes("path.join(__dirname, '..', 'data', 'messageCount.json')"), 'mode file ROOT-based');
const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
assert.ok(mainSrc.includes('privateMode.readAccessData()'), 'main same mode file pore');
assert.ok(mainSrc.includes('notifyAiReply'), 'tgExtra AI auto-reply-o Telegram-e jabe');
const cbSrc = fs.readFileSync(path.join(__dirname, '..', 'commands', 'chatbot.js'), 'utf8');
assert.ok(cbSrc.includes('notifyAiReplySafe'), 'chatbot AI reply Telegram notice hook ache');
assert.ok(cbSrc.includes('setChatbotGlobalEnabled(true); // botConfig + memoryEngine'), '.chatbot on global sync kore');
const tgSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');
assert.ok(tgSrc.includes("require('../commands/chatbot').setChatbotGlobalEnabled(true)"), 'inbox public toggle chatbot global sync kore');
assert.ok(tgSrc.includes('guest-restore-prompt'), 'unconnected guest restore entry ache');
assert.ok(!tgSrc.includes('আমার Bot Restore (pair ছাড়াই)'), 'guest /start screen-e restore button nai (Msk 2026-12-14 18:44)');

// --- Unconnected restore: onno slot-e remap, onner backup reject ---
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-guest-restore-'));
const write = (rel, data) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
write('session-sub2/creds.json', JSON.stringify({ registered: true, me: { id: '222@s.whatsapp.net' } }));
write('session-sub2/pre-key-1.json', '{}');
write('session-sub2/key.json', 'my-secret');
write('data/subbots.json', JSON.stringify({ 2: { number: '222', name: 'Mine' } }));
const ub = require('../lib/userBotBackup');
const full = ub.createUserBotBackup({ root, slot: 2, ownerTgId: '1001', includeSession: true });
// Guest (slot assign nai): owner verify diye inspect, slot 5-e remap restore
const info = ub.inspectUserBotBackup(full.buffer, full.key, { ownerTgId: '1001' });
assert.strictEqual(info.meta.slot, 2);
assert.throws(() => ub.inspectUserBotBackup(full.buffer, full.key, { ownerTgId: '2002' }), /অন্য কারো/, 'onner backup reject');
fs.rmSync(path.join(root, 'session-sub2'), { recursive: true, force: true });
const r = ub.restoreUserBotBackup(full.buffer, full.key, { root, slot: 5, ownerTgId: '1001' });
assert.strictEqual(r.includeSession, true);
assert.strictEqual(fs.readFileSync(path.join(root, 'session-sub5/key.json'), 'utf8'), 'my-secret', 'session notun slot-e remap');
assert.ok(!fs.existsSync(path.join(root, 'session-sub2')), 'purano slot-e kichu na');
// Normal backup (session chara) restore-o hobe, pair pore
const normal = ub.createUserBotBackup({ root, slot: 5, ownerTgId: '1001', includeSession: false });
const rn = ub.restoreUserBotBackup(normal.buffer, normal.key, { root, slot: 5, ownerTgId: '1001' });
assert.strictEqual(rn.includeSession, false);

// Guest allowlist: restore confirm/cancel parbe, onno mybackup na
const tc = require('../lib/telegramControl');
assert.strictEqual(tc.isGuestActionAllowed('restore'), true);
assert.strictEqual(tc.isGuestActionAllowed('mybackup:5:restore_yes'), true);
assert.strictEqual(tc.isGuestActionAllowed('mybackup:5:cancel'), true);
assert.strictEqual(tc.isGuestActionAllowed('mybackup:5:full'), false, 'guest backup nite parbe na');
assert.strictEqual(tc.isGuestActionAllowed('mybackup:5'), false);

console.log('check-ai-reply-inbox-restore PASS');
