'use strict';
// Regression (Msk 2026-12-13 08:58): WhatsApp group/inbox TEXT message
// gave no Telegram notice, only image/file did. Media forward existed in
// main.js; plain text had no notice path at all (keyword/mention only).
// Text must now notify like media: sender name/tag, group/chat, text,
// Reply/React/Delete buttons — never raw LID/number.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const extraFile = path.join(ROOT, 'data', 'telegramExtra.json');
const extraBackup = fs.existsSync(extraFile) ? fs.readFileSync(extraFile) : null;
const restore = () => extraBackup ? fs.writeFileSync(extraFile, extraBackup) : fs.rmSync(extraFile, { force: true });

process.env.BACKUP_TG_BOT_TOKEN = 'test-token';
process.env.BACKUP_TG_CHAT_ID = '111';
delete process.env.BACKUP_TG_ADMIN_ID;
delete process.env.TELEGRAM_ADMIN_ID;

const tc = require('../lib/telegramControl');
const extra = require('../lib/telegramExtra');

(async () => {
    try {
        // 1. Plain-text detection: conversation + extended text yes;
        //    media/button/list interactions no (media has its own path).
        assert.strictEqual(tc.isPlainTextMessage({ conversation: 'hello' }), true);
        assert.strictEqual(tc.isPlainTextMessage({ extendedTextMessage: { text: 'hi' } }), true);
        assert.strictEqual(tc.isPlainTextMessage({ imageMessage: { caption: 'pic' } }), false);
        assert.strictEqual(tc.isPlainTextMessage({ buttonsResponseMessage: { selectedButtonId: 'x' } }), false);
        assert.strictEqual(tc.isPlainTextMessage({ conversation: '   ' }), false);
        assert.strictEqual(tc.isPlainTextMessage(null), false);

        // 2. Notice body: group + inbox, owner tag, no raw id.
        const g = tc.buildIncomingTextNotice({ senderName: 'Murad', isGroup: true, groupName: 'Bot test', text: 'assalamu alaikum', time: 1765500000000 });
        assert.ok(g.includes('Murad') && g.includes('Bot test') && g.includes('assalamu alaikum'), g);
        const dm = tc.buildIncomingTextNotice({ senderName: 'Murad', isGroup: false, text: 'hi', time: 1765500000000 });
        assert.ok(dm.includes('Inbox') && dm.includes('hi'), dm);
        const own = tc.buildIncomingTextNotice({ senderName: 'whatever', isOwner: true, isGroup: true, groupName: 'Bot test', text: 'x', time: 1765500000000 });
        assert.ok(own.includes('@MSKBro0'), own);
        assert.ok(!/@lid|@s\.whatsapp\.net|@g\.us/.test(g + dm + own), 'no raw id in notice');

        // 3. sendTextToTelegram actually posts sendMessage with
        //    Reply/React/Delete fwd: buttons (same handler as media).
        const calls = [];
        const realFetch = global.fetch;
        global.fetch = async (url, opts) => {
            calls.push({ url: String(url), body: JSON.parse(opts.body) });
            return { ok: true, json: async () => ({ ok: true, result: { message_id: 1 } }) };
        };
        try {
            const ok = await tc.sendTextToTelegram({
                caption: g, chatId: '120363@g.us', msgId: 'MSG1',
                participant: '999@lid', fromMe: false
            });
            assert.strictEqual(ok, true);
        } finally { global.fetch = realFetch; }
        assert.strictEqual(calls.length, 1, 'one Telegram send');
        assert.ok(calls[0].url.endsWith('/sendRichMessage'), calls[0].url); // rich card style
        assert.strictEqual(calls[0].body.chat_id, '111');
        assert.ok(String(calls[0].body.rich_message?.html || '').includes('assalamu alaikum'));
        const btns = [...String(calls[0].body.rich_message?.html || '').matchAll(/data="([^"]+)"/g)].map(m => ({ callback_data: m[1] })); // in-card tg-button
        assert.deepStrictEqual(btns.map(b => b.callback_data.split(':')[1]), ['reply', 'react', 'delete']);
        const fid = btns[0].callback_data.split(':')[2];
        const rec = extra.getForwardedMedia(fid);
        assert.ok(rec && rec.chatId === '120363@g.us' && rec.msgId === 'MSG1' && rec.type === 'text',
            'fwd record stored for reply/react/delete: ' + JSON.stringify(rec));

        // 4. main.js wiring: text branch present, gated by the same
        //    forward toggle/scope, keyword/mention deduped against it.
        const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
        assert.ok(main.includes('isPlainTextMessage(unwrappedMessage)'), 'main checks plain text');
        assert.ok(main.includes('sendTextToTelegram'), 'main sends text notice');
        assert.ok(/!isViewOnce && !mediaType && mfAllowed/.test(main), 'same toggle/scope as media');
        assert.ok(main.includes('if (kw && !textNoticeSent)'), 'keyword dedupe');
        assert.ok(main.includes('alerts.mention && isGroup && !textNoticeSent'), 'mention dedupe');

        console.log('check-text-notice: ALL PASS');
    } finally { restore(); }
})().catch(e => { restore(); console.error(e); process.exit(1); });
