'use strict';
// Connected screen (Msk screenshot 2026-12-14 19:37-19:40): normal user
// screen-e internal 'Bot 1' label na, owner tag raw HTML na (clickable),
// connect hole home edit, nijer re-pair number input locked na.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
process.env.BACKUP_TG_BOT_TOKEN = 'test-token';
process.env.BACKUP_TG_CHAT_ID = '111';
delete process.env.BACKUP_TG_ADMIN_ID;
delete process.env.TELEGRAM_ADMIN_ID;

const { guestSafeText } = require('../lib/subBotUserLimit');
assert.ok(!/Bot 1/.test(guestSafeText('✅ Connected — Sub-Bot 1\n📱 Bot 1: Connected ✅')), 'guest Bot 1 label na');
assert.ok(guestSafeText('Sub-Bot 2').includes('Bot'), 'guest label Bot');

const tc = require('../lib/telegramControl');
const html = tc.richFromText('✅ Connected — আমার Bot\n📱 আমার Bot: Connected ✅\n👤 <a href="https://t.me/MSKBro0">@MSKBro0</a>');
assert.ok(html.includes('<a href="https://t.me/MSKBro0">@MSKBro0</a>'), 'owner tag clickable, raw HTML na: ' + html);
assert.ok(!html.includes('&lt;a'), 'escaped raw tag na');
assert.ok(!/<td>[^<]*href=/.test(html), 'table cell-e href split na');

const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');
assert.ok(src.includes('ownRepairInput'), 'nijer re-pair input gate ache');
assert.ok(src.includes("kind === 'subbot-repair-number'"), 'repair number kind allowed path');
assert.ok(!src.includes('এই input-ta'), 'locked text Bangla, Banglish na');
assert.ok(src.includes('tracked.awaitingNumber'), 'awaiting-number connect-o home edit');

// Functional: re-pair prompt stage (awaitingNumber) theke connect holeo
// oi message edit hoye nijer Bot home inline screen-e jabe.
const stateFile = path.join(__dirname, '..', '.mahiru-backup', 'telegram-state.json');
const stateBackup = fs.existsSync(stateFile) ? fs.readFileSync(stateFile) : null;
const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
    sent.push({ method: String(url).split('/').pop(), body: JSON.parse(opts.body || '{}') });
    return { ok: true, json: async () => ({ ok: true, result: { message_id: 999 } }) };
};
(async () => {
    try {
        fs.mkdirSync(path.dirname(stateFile), { recursive: true });
        fs.writeFileSync(stateFile, JSON.stringify({
            subPairMessages: { 8: { messageId: 44, number: '8801700000002', name: 'Fake', chatId: '222', pairing: true, awaitingNumber: true } },
            subAdmins: { 8: '222' }
        }));
        await tc.notifySubBotEvent({ type: 'connected', slot: 8, number: '8801700000002', name: 'Fake' });
        const edit = sent.find(c => c.method === 'editMessageText' && String(c.body.chat_id) === '222' && c.body.message_id === 44);
        assert.ok(edit, 'pairing message edit hoise');
        const kb = JSON.stringify(edit.body.reply_markup || {}) + String(edit.body.rich_message?.html || '');
        assert.ok(kb.includes('subctx:8:cat-'), 'nijer Bot home inline button');
        assert.ok(!JSON.stringify(edit.body).includes('Bot 8'), 'slot label na');
        console.log('check-connected-screen OK');
    } finally {
        globalThis.fetch = realFetch;
        if (stateBackup) fs.writeFileSync(stateFile, stateBackup);
        else fs.rmSync(stateFile, { force: true });
    }
})().catch((e) => { console.error(e); process.exit(1); });
