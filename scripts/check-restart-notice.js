'use strict';
// Update/Restart edit + Telegram Help shudhu TG command + Help
// partial 10-12 line (Msk 2026-12-15).
const assert = require('assert');
const fs = require('fs');
process.env.BACKUP_TG_BOT_TOKEN='fake-token'; process.env.BACKUP_TG_CHAT_ID='111';
delete process.env.BACKUP_TG_ADMIN_ID; delete process.env.TELEGRAM_ADMIN_ID;
const rn = require('../lib/restartNotice');
rn.clearRestartNotice();
assert.strictEqual(rn.readRestartNotice(), null);
rn.saveRestartNotice({ chatId: '111', messageId: 42, kind: 'update' });
const n = rn.readRestartNotice();
assert.strictEqual(n.messageId, 42); assert.strictEqual(n.kind, 'update');
assert.strictEqual(rn.readRestartNotice(Date.now() + 31 * 60 * 1000), null, 'expired');
// WhatsApp .update notice: string message id + channel alada thakbe,
// Telegram path ota consume korbe na (CI lal howar karon chilo type bodle jawa)
rn.saveRestartNotice({ chatId: '111@g.us', messageId: 'WA-MSG-1', kind: 'update', channel: 'whatsapp' });
const tgN = rn.readRestartNotice(Date.now(), 'telegram');
assert.ok(tgN && tgN.messageId === 42, 'TG notice WA notice-e overwrite hoise');
const wa = rn.readRestartNotice(Date.now(), 'whatsapp');
assert.strictEqual(wa.messageId, 'WA-MSG-1'); assert.strictEqual(wa.channel, 'whatsapp');
rn.clearRestartNotice();

(async () => {
    const tc = require('../lib/telegramControl');
    // TG Help-e shudhu Telegram command/details (Msk 2026-12-16):
    // WhatsApp command category/details bad.
    const pages = require('../lib/telegramHelp').helpPages('owner', tc.helpTgCats());
    const all = pages.join('\n');
    for (const c of ['.twitter', '.savestatus', '.namecard', 'PRO SHORTCUTS', 'MASTER GROUP CONTROL'])
        assert.ok(!all.includes(c), 'Telegram Help-e WhatsApp command thakbe na: ' + c);
    const admin = require('../lib/telegramHelp').helpPages('admin', tc.helpTgCats()).join('\n');
    assert.ok(!admin.includes('.twitter'), 'admin Help-e twitter thakbe na');
    assert.ok(all.includes('/start') && all.includes('Status'), 'TG Help-e Telegram command/button ache');
    // Help partial: details-er age 10-12 line visible
    const html = tc.richFromText(pages[0]);
    const di = html.indexOf('<details');
    assert.ok(di > 0, 'Help details row');
    const before = html.slice(0, di);
    const visible = (before.match(/<li>|<tr>/g) || []).length;
    assert.ok(visible >= 8, 'Help partial line beshi: ' + visible);
    // Boot-e pending restart message edit, alada card na
    const sent = [];
    const fetchImpl = async (url, opts) => {
        sent.push({ method: String(url).split('/').pop(), body: JSON.parse(opts.body || '{}') });
        return { ok: true, json: async () => ({ ok: true, result: { message_id: 99 } }) };
    };
    process.env.TELEGRAM_BOT_TOKEN = 't'; process.env.TELEGRAM_CHAT_ID = '111';
    global.fetch = fetchImpl;
    rn.saveRestartNotice({ chatId: '111', messageId: 42, kind: 'update' });
    await tc.notifyConnectionEvent({ type: 'open', number: '8801000000000' });
    const edit = sent.find(x => x.method === 'editMessageText' && x.body.message_id === 42);
    assert.ok(edit, 'pending message edit hoise');
    assert.ok(JSON.stringify(edit.body).includes('Restart সম্পন্ন'), 'restart confirm line');
    assert.strictEqual(rn.readRestartNotice(), null, 'pending clear');
    // Normal User Mode-e /restore main bot-e jabe na
    const path = require('path');
    const stateFile = path.join(__dirname, '..', '.mahiru-backup', 'telegram-state.json');
    const stateBak = fs.existsSync(stateFile) ? fs.readFileSync(stateFile) : null;
    try {
        sent.length = 0;
        await tc.handleTelegramUpdate({ callback_query: { id: '1', from: { id: 111 }, message: { message_id: 5, chat: { id: 111, type: 'private' } }, data: 'ownmode:normal' } }, {});
        const r = await tc.handleTelegramUpdate({ message: { message_id: 6, chat: { id: 111, type: 'private' }, from: { id: 111 }, text: '/restore' } }, {});
        assert.strictEqual(r.action, 'ownmode-restore', 'normal mode restore scope: ' + r.action);
        const txt = JSON.stringify(sent);
        assert.ok(txt.includes('আমার Bot Restore') && !txt.includes('Full Restore'), 'main restore na');
        await tc.handleTelegramUpdate({ callback_query: { id: '2', from: { id: 111 }, message: { message_id: 7, chat: { id: 111, type: 'private' } }, data: 'ownmode:admin' } }, {});
    } finally {
        if (stateBak) fs.writeFileSync(stateFile, stateBak); else try { fs.unlinkSync(stateFile); } catch {}
    }
    console.log('check-restart-notice OK');
})().catch(e => { console.error(e); process.exit(1); });
