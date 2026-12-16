'use strict';
const assert = require('assert');
const fs = require('fs');
const pm = require('../lib/privateMode');

// group/inbox private: normal blocked, owner/sudo/fromMe allowed
for (const isGroup of [true, false]) {
    const data = { groupMode: 'private', inboxMode: 'private' };
    assert.strictEqual(pm.isPrivateBlocked({ data, isGroup }), true);
    assert.strictEqual(pm.isPrivateBlocked({ data, isGroup, privileged: true }), false);
    assert.strictEqual(pm.isPrivateBlocked({ data, isGroup, fromMe: true }), false);
}
// split modes respected
assert.strictEqual(pm.isPrivateBlocked({ data: { groupMode: 'private', inboxMode: 'public' }, isGroup: true }), true);
assert.strictEqual(pm.isPrivateBlocked({ data: { groupMode: 'private', inboxMode: 'public' }, isGroup: false }), false);
assert.strictEqual(pm.isPrivateBlocked({ data: { groupMode: 'public', inboxMode: 'private' }, isGroup: true }), false);
assert.strictEqual(pm.isPrivateBlocked({ data: { groupMode: 'public', inboxMode: 'private' }, isGroup: false }), true);
// legacy isPublic fallback
assert.strictEqual(pm.isPrivateBlocked({ data: { isPublic: false }, isGroup: true }), true);
assert.strictEqual(pm.isPrivateBlocked({ data: { isPublic: true }, isGroup: false }), false);
assert.strictEqual(pm.isPrivateBlocked({ data: {}, isGroup: true }), false);

// main.js: early gate exists before auto-reply/menu/rules/mode/chatbot paths
const main = fs.readFileSync(require('path').join(__dirname, '..', 'main.js'), 'utf8');
const gate = main.indexOf('if (privateBlocked) {');
assert(gate > 0, 'early private gate missing');
for (const marker of ['matchAutoReply', 'resolveMenuSelection', 'await handleChatbotResponse(', 'addCommandReaction(sock, message)']) {
    assert(main.indexOf(marker) > gate, marker + ' must be after private gate');
}
// Rules exception (Msk 2026-12-14): private থাকলেও সবাই RULES
// use করতে পারবে, তাই rules handling gate-এর আগেই থাকবে।
assert(main.indexOf('isRulesViewTrigger) {') < gate, 'rules must run before private gate');
assert(main.includes('if (!privateBlocked && message.message?.buttonsResponseMessage)'));
assert(main.includes("if (!privateBlocked && (require('./lib/subPairCommand')"));
// Welcome + official history bundle auto on every real join incl.
// private (Msk 2026-12-15 21:51: duitai jay na), Silent-e history
// only. Both sit outside isPublic; snapshot-diff join-o dhore.
assert(!main.includes('if (isPublic) {\n                try { await handleJoinEvent'));
assert(main.includes('handleJoinEvent(sock, id, joinInfo.joiners)'));
assert(main.includes("require('./lib/groupHistory').sendHistoryToNewMembers"));
assert(main.includes("if (isPublic && (actionName === 'remove'"));
// Buyer exception (Msk live 2026-12-16 buyer account): inbox private
// hoileo buyer Catalog trigger/select/proof + shop command + AI reply
// gate-er bhitorei cholbe; group-e exception nai.
assert(main.includes('[SHOP] private inbox exception:'), 'buyer shop command exception missing');
assert(main.indexOf('shopAutoHandle(sock, chatId, message, senderId, rawText, senderIdentityCandidates)') > gate,
    'buyer trigger/select/proof exception must sit inside private gate');
assert(main.includes("if (!isGroup && !isBanned(senderId))"), 'exception inbox-only + banned na');
console.log('check-private-mode OK');
