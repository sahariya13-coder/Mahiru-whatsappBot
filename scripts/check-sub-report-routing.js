// Sub report routing (Msk 2026-12-14 21:59): error report shudhu Bot
// Owner; sub-bot-er onno report shudhu oi sub-owner-er Telegram +
// nijer bot WhatsApp inbox; main report owner-er kache ager motoi.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const tc = require('../lib/telegramControl');
const config = { chatId: '111', adminIds: ['111'] };
const deps = { subAdmins: { 1: '222', 2: '333' } };
// main report -> owner (+added admins via mainNotice, ekhane config-i)
assert.ok(tc.reportChatIds({}, config, deps).includes('111'));
// sub report -> shudhu sub-owner, owner na
assert.deepStrictEqual(tc.reportChatIds({ slot: 1, subReport: true }, config, deps), ['222']);
assert.deepStrictEqual(tc.reportChatIds({ sock: { __mahiruBotKind: 'sub', __mahiruSlot: 2 } }, config, deps), ['333']);
// error report -> shudhu owner, sub-owner na, slot thakleo
assert.deepStrictEqual(tc.reportChatIds({ slot: 1, subReport: true, text: '🚨 MAHIRU ERROR REPORT' }, config, deps), ['111']);
assert.deepStrictEqual(tc.reportChatIds({ errorReport: true }, config, deps), ['111']);
// unassigned sub -> report jabe na, owner fallback NA (Msk 22:40)
assert.deepStrictEqual(tc.reportChatIds({ slot: 9, subReport: true }, config, deps), []);
assert.deepStrictEqual(tc.reportChatIds({ sock: { __mahiruBotKind: 'sub', __mahiruSlot: 9 } }, config, deps), []);
assert.deepStrictEqual(tc.reportChatIds({ botKind: 'sub' }, config, deps), []);
// sub scope-e caller sock/slot na dileo owner-e jabe na
const botScope = require('../lib/botScope');
botScope.runWithScope('sub:1', () => {
    assert.deepStrictEqual(tc.reportChatIds({}, config, deps), ['222']);
});
botScope.runWithScope('sub:9', () => {
    assert.deepStrictEqual(tc.reportChatIds({}, config, deps), []);
});
// fwd reply sub-owner allowed, pending kind allowed
assert.strictEqual(tc.isSubAdminActionAllowed('fwd:reply:f1', [1]), true);
assert.strictEqual(tc.isSubAdminActionAllowed('fwdpreset:f1:0', [1]), true);
const src = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
// WA copy: sub hole owner inbox na; Silent-e Telegram route
assert.ok(src('lib/ownerNotify.js').includes("botKind(sock) === 'sub'\n        ? [botInbox]"));
assert.ok(src('lib/ownerNotify.js').includes('sendTelegramNotice(content.text, null, { sock })'));
// sub event copy owner/admin-ke na — copy loop-i bondho
assert.ok(src('lib/telegramControl.js').includes('for (const id of [])'));
assert.ok(!src('lib/telegramControl.js').includes('ownerId ? [] :'));
// fwd rec slot lock + nijer socket
assert.ok(src('lib/telegramControl.js').includes("return 'fwd-locked'"));
assert.ok(src('lib/telegramControl.js').includes('getSubBotSocket(rec.slot)'));
// group/inbox report caller sock pass kore
assert.ok(src('main.js').includes('sendTextToTelegram({\n                                sock,'));
assert.ok(src('main.js').includes('sock, buffer, type: mediaType'));
console.log('check-sub-report-routing: OK');

// AI card / media / text / group / view-once path-e owner fallback nai
assert.ok(src('lib/telegramControl.js').includes('const recipients = isSub ? (subOwnerId ? [subOwnerId] : []) : mainNoticeChatIds(config);'));
assert.ok(src('lib/subBots.js').includes('handleGroupMetadataUpdate(u, { slot })'));
assert.ok(src('index.js').includes('notify: (text, opts)'));
assert.ok(src('main.js').includes('slot: meta.slot || null'));
(async () => {
    // notifyAiReply unassigned sub -> karo kachei na (owner-o na)
    let sentTo = [];
    const ok = await tc.notifyAiReply({ sock: { __mahiruBotKind: 'sub', __mahiruSlot: 9 }, chatId: '123@g.us', replyText: 'test reply routing', sendImpl: async (rcpt) => { sentTo.push(rcpt); return true; } });
    assert.strictEqual(ok, false);
    assert.deepStrictEqual(sentTo, []);
    console.log('check-sub-report-routing: AI fallback OK');
})().catch((e) => { console.error(e); process.exit(1); });
