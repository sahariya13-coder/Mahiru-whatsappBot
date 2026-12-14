'use strict';
// AI reply -> Telegram notice (Msk 2026-12-14 16:56): inbox/group-e
// AI auto-reply gele Telegram-e card asbe.
process.env.BACKUP_TG_BOT_TOKEN = 'test-token';
process.env.BACKUP_TG_CHAT_ID = '111';
process.env.MAHIRU_TG_INBOX_FILE = require('path').join(require('os').tmpdir(), 'mahiru-ai-reply-inbox-test.json');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const tc = require('../lib/telegramControl');

(async () => {
    // Card: group real name, sender tag (number na), user text, AI
    // reply full, Dhaka 12h time.
    const card = tc.buildAiReplyNotice({
        isGroup: true, groupName: 'LM Discussion', senderName: 'Arif',
        userText: 'Mahiru, kemon acho?', replyText: 'Ami valo achi!',
        time: Date.UTC(2026, 11, 14, 10, 56)
    });
    assert.ok(card.includes('🤖 AI Reply — 👥 LM Discussion'), card);
    assert.ok(card.includes('👤 @Arif'), card);
    assert.ok(card.includes('💬 Mahiru, kemon acho?'), card);
    assert.ok(card.includes('🤖 Ami valo achi!'), card);
    assert.ok(/🕒 14\/12\/2026, 4:56 PM/.test(card), card);
    // Number/LID sender hole name dekhabe na.
    const anon = tc.buildAiReplyNotice({ isGroup: false, senderName: '8801700000000', replyText: 'hi' });
    assert.ok(anon.includes('📥 Inbox') && anon.includes('@WhatsApp User') && !anon.includes('88017'), anon);

    // notifyAiReply: main recipients + Chat Thread button.
    const sent = [];
    const sendImpl = async (chatId, body, keyboard) => { sent.push({ chatId, body, keyboard }); return true; };
    const ok = await tc.notifyAiReply({
        chatId: '123@g.us', groupName: 'LM Discussion', senderName: 'Arif',
        userText: 'hello', replyText: 'AI reply one', sendImpl
    });
    assert.strictEqual(ok, true);
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].chatId, '111');
    assert.ok(sent[0].body.includes('AI reply one'));
    assert.strictEqual(sent[0].keyboard.inline_keyboard[0][0].callback_data,
        'aireplychat:' + encodeURIComponent('123@g.us'));

    // Exact same reply 60s-er moddhe dedupe; alada reply atke na.
    const dup = await tc.notifyAiReply({
        chatId: '123@g.us', groupName: 'LM Discussion', senderName: 'Arif',
        userText: 'hello', replyText: 'AI reply one', sendImpl
    });
    assert.strictEqual(dup, false);
    const ok2 = await tc.notifyAiReply({
        chatId: '123@g.us', groupName: 'LM Discussion', senderName: 'Arif',
        userText: 'abar bolo', replyText: 'AI reply two', sendImpl
    });
    assert.strictEqual(ok2, true);
    assert.strictEqual(sent.length, 2);

    // Sub-bot (unassigned) AI reply owner fallback-e jabe na
    // (Msk 2026-12-14 22:40) — sub-owner resolve na hole card na.
    const ok3 = await tc.notifyAiReply({
        sock: { __mahiruBotKind: 'sub', __mahiruSlot: 99 },
        chatId: '456@s.whatsapp.net', senderName: 'Rina',
        userText: 'hi', replyText: 'sub AI reply', sendImpl
    });
    assert.strictEqual(ok3, false);
    assert.strictEqual(sent.length, 2, 'owner-er kache sub AI card jay nai');

    // Hooks: chatbot + main AI path-gulo notify kore, silent gate ache.
    const chatbot = fs.readFileSync(path.join(__dirname, '..', 'commands', 'chatbot.js'), 'utf8');
    const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    const control = fs.readFileSync(path.join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');
    assert.ok(chatbot.includes('sendAiReply') && chatbot.includes('notifyAiReplySafe'));
    assert.ok(main.includes('notifyAiReplyToTelegram'));
    assert.ok(control.includes('isWhatsAppSilentSock'), 'silent/off-e notice na');
    assert.ok(control.includes("action.startsWith('aireplychat:')"), 'thread button handler');

    // Help: owner + normal user dutotei AI reply notice details.
    const help = require('../lib/telegramHelp');
    const normalPages = help.helpPages('sub', []).join('\n');
    assert.ok(normalPages.includes('AI Reply Notice'), 'normal help-e AI reply notice');
    assert.ok(!/Sub-Bot|Main Bot/.test(normalPages.split('AI Reply Notice')[1].slice(0, 300)));
    assert.ok(help.TG_DETAILS.inbox.includes('AI/chatbot auto-reply'), 'owner help inbox details');

    console.log('ai-reply-telegram OK');
})().catch((e) => { console.error(e); process.exit(1); });
