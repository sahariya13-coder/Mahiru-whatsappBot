'use strict';
// Button color design + chat-name auto-add checks (Msk 2026-12-13:
// "সুন্দর করে কালার সাজানো থাকবে, দেখতে যেন সুন্দর লাগে ইউনিক লাগে" +
// new group/chat auto-added to list with its real name).
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { styleKeyboard, buttonStyle } = require('../lib/premiumEmoji');
const styles = (rows) => styleKeyboard({ inline_keyboard: rows }).inline_keyboard
    .map(r => r.map(b => b.style || 'default'));

// 1. Chat/serial list: blue/green checkerboard, never wall of blue,
//    lone last item continues pattern (full-width row).
assert.deepStrictEqual(styles([
    [{ text: '1. 👥 Alpha', callback_data: 'x:chat:a:0' }],
    [{ text: '2. 👥 Beta', callback_data: 'x:chat:a:1' }],
    [{ text: '3. 👤 Rahim', callback_data: 'x:chat:a:2' }],
    [{ text: '4. 👥 Gamma', callback_data: 'x:chat:a:3' }],
    [{ text: '5. 👥 Delta', callback_data: 'x:chat:a:4' }]
]), [['primary'], ['success'], ['primary'], ['success'], ['primary']], 'serial checkerboard');

// 2. Automation-style command grid: diagonal blue/green/dark,
//    semantic OFF stays red, footer Back dark + Main Menu blue.
assert.deepStrictEqual(styles([
    [{ text: '⏰ Scheduled Message', callback_data: 'x:sched' }, { text: '🤖 Auto-Reply Rules', callback_data: 'x:autoreply' }],
    [{ text: '📅 Daily Report: OFF', callback_data: 'x:daily' }, { text: '⏰ Reminder Set', callback_data: 'x:reminder' }],
    [{ text: '🧠 AI Auto-Reply (per chat)', callback_data: 'x:aiauto' }, { text: '💤 AFK/DND', callback_data: 'x:afk' }],
    [{ text: '🔔 Keyword/Mention Alert', callback_data: 'x:keyword' }],
    [{ text: '⬅️ Back', callback_data: 'x:menu' }, { text: '🏠 Main Menu', callback_data: 'menu' }]
]), [
    ['primary', 'success'],
    ['danger', 'default'],
    ['default', 'primary'],
    ['primary'],
    ['default', 'primary']
], 'automation diagonal grid');

// 3. Categories alternate blue/green; semantic add green, remove red,
//    toggle ON green / OFF red, preset never red, explicit default wins.
assert.deepStrictEqual(styles([
    [{ text: '1. 📊 Status & Info (6)', callback_data: 'mcat:status' }],
    [{ text: '2. 💬 WhatsApp (7)', callback_data: 'mcat:whatsapp' }],
    [{ text: '3. ⚙️ Control (5)', callback_data: 'mcat:control' }],
    [{ text: '4. 🤖 Bots & Backup (7)', callback_data: 'mcat:bots' }]
]), [['primary'], ['success'], ['primary'], ['success']], 'category alternation');
assert.strictEqual(buttonStyle({ text: '➕ Add Owner', callback_data: 'addowner' }, 0, 0, 2), 'success');
assert.strictEqual(buttonStyle({ text: '➖ Remove Owner', callback_data: 'delowner' }, 0, 1, 2), 'danger');
assert.strictEqual(buttonStyle({ text: '📞 Anticall: ON ✅', callback_data: 'tgl:anticall' }, 0, 0, 2), 'success');
assert.strictEqual(buttonStyle({ text: '📞 Anticall: OFF ❌', callback_data: 'tgl:anticall' }, 0, 1, 2), 'danger');
assert.notStrictEqual(buttonStyle({ text: '💗 ধন্যবাদ', callback_data: 'inboxchatpreset:0:0' }, 0, 0, 2), 'danger');
assert.strictEqual(buttonStyle({ text: '✨ Extra Control', callback_data: 'x:menu', style: 'default' }, 0, 0, 2), null);
assert.strictEqual(buttonStyle({ text: 'Next ➡️', callback_data: 'groups:1' }, 5, 0, 1), 'primary');

// 4. New group + new DM auto-add with real names; generic placeholder
//    never stored; later-resolved name updates the same entry.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-inbox-'));
process.env.MAHIRU_TG_INBOX_FILE = path.join(tmp, 'telegramInbox.json');
delete require.cache[require.resolve('../lib/telegramInbox')];
const inbox = require('../lib/telegramInbox');

assert.strictEqual(inbox.ensureChat({ chatId: '120363@g.us', isGroup: true, groupName: 'LM Community' }), true);
assert.strictEqual(inbox.ensureChat({ chatId: '8801700000000@s.whatsapp.net', isGroup: false, name: 'Rahim Uddin' }), true);
let chats = inbox.listChats('all');
assert.strictEqual(chats.find(c => c.chatId === '120363@g.us').groupName, 'LM Community', 'new group name in list');
assert.strictEqual(chats.find(c => c.chatId.endsWith('@s.whatsapp.net')).name, 'Rahim Uddin', 'new DM name in list');

// Generic first (name unknown at join), real name resolves later.
inbox.ensureChat({ chatId: '120364@g.us', isGroup: true, groupName: 'Group' });
assert.strictEqual(inbox.getChat('120364@g.us').groupName, '', 'generic Group not stored');
inbox.updateChatName('120364@g.us', { groupName: 'FF Tournament BD' });
assert.strictEqual(inbox.getChat('120364@g.us').groupName, 'FF Tournament BD', 'later name updates entry');

// First message from a new DM auto-adds with pushName; group message
// with subject updates groupName.
inbox.record({ chatId: '8801800000000@s.whatsapp.net', msgId: 'm1', senderName: 'Karim', isGroup: false, text: 'hi' });
assert.strictEqual(inbox.getChat('8801800000000@s.whatsapp.net').name, 'Karim', 'DM auto-add on first message');
inbox.record({ chatId: '120365@g.us', msgId: 'm2', senderName: 'Karim', isGroup: true, groupName: 'Study Group', text: 'hello' });
assert.strictEqual(inbox.getChat('120365@g.us').groupName, 'Study Group', 'group auto-add on first message');


// 5. New auto-added buttons follow the same design automatically:
//    colors are position-based, so when a new chat/group is inserted
//    the whole list re-patterns — never random, never all-blue.
const serialList = (names) => names.map((n, i) => [{ text: `${i + 1}. 👥 ${n}`, callback_data: 'x:chat:a:' + i }]);
assert.deepStrictEqual(styles(serialList(['Alpha', 'Beta', 'Gamma'])),
    [['primary'], ['success'], ['primary']], 'before insert');
assert.deepStrictEqual(styles(serialList(['New Group', 'Alpha', 'Beta', 'Gamma'])),
    [['primary'], ['success'], ['primary'], ['success']], 'new entry at top re-patterns whole list');
assert.deepStrictEqual(styles(serialList(['Alpha', 'Beta', 'Gamma', 'New Group'])),
    [['primary'], ['success'], ['primary'], ['success']], 'new entry at end fits checkerboard');
// New command button added to a grid takes its diagonal slot color.
const grid = [
    [{ text: '⏰ Scheduled', callback_data: 'x:sched' }, { text: '🤖 Auto-Reply', callback_data: 'x:ar' }],
    [{ text: '⏰ Reminder', callback_data: 'x:rem' }, { text: '💤 AFK', callback_data: 'x:afk' }]
];
assert.deepStrictEqual(styles(grid), [['primary', 'success'], ['success', 'default']]);
const grid2 = [...grid, [{ text: '🆕 New Feature', callback_data: 'x:new' }, { text: '🎂 Birthday', callback_data: 'x:bd' }]];
assert.deepStrictEqual(styles(grid2)[2], ['default', 'primary'], 'new grid row follows diagonal');

fs.rmSync(tmp, { recursive: true, force: true });
console.log('check-button-colors: OK (serial checkerboard, diagonal grid, categories, semantic, auto-add names)');
