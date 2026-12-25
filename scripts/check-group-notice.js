'use strict';
// Regression: pending group must ALWAYS get a Telegram approval notice.
// Bug (2026-12-13): groups.upsert during startup grace / known group was
// suppressed after marking the group known, so the notice never sent.
const assert = require('assert');
const { notifyNewGroupJoined } = require('../lib/telegramControl');

let seq = 0;
const jid = () => `1203630000000000${++seq}@g.us`;
const base = { name: 'Test Group', memberCount: 5, addedByName: 'Tester', addedByLink: 'https://wa.me/8801000000000' };
const T0 = 1765500000000;
const noSleep = async () => {};

(async () => {
    // 1. Pending group via groups.upsert DURING startup grace, already known -> MUST send.
    let sent = 0;
    const g1 = jid();
    assert.strictEqual(await notifyNewGroupJoined(
        { ...base, jid: g1, active: false, decided: false, source: 'groups.upsert' },
        { persist: false, wasKnown: true, now: T0, startedAt: T0-1000, sleep: noSleep,
          notifyImpl: async () => { sent++; return true; } }), true, 'pending upsert in grace must send');
    assert.strictEqual(sent, 1);

    // 2. Same pending group again this process (upsert replay) -> deduped, no flood.
    assert.strictEqual(await notifyNewGroupJoined(
        { ...base, jid: g1, active: false, decided: false, source: 'groups.upsert' },
        { persist: false, wasKnown: true, now: T0 + 11*60*1000, startedAt: T0-1000, sleep: noSleep,
          notifyImpl: async () => { sent++; return true; } }), false, 'pending replay once per process');
    assert.strictEqual(sent, 1);

    // 3. Real add event after dedupe window -> sends again (re-add).
    assert.strictEqual(await notifyNewGroupJoined(
        { ...base, jid: g1, active: false, decided: false, source: 'group-participants.update' },
        { persist: false, now: T0 + 12*60*1000, startedAt: T0-1000, sleep: noSleep,
          notifyImpl: async () => { sent++; return true; } }), true, 're-add event must send');

    // 4. Deliberately deactivated (decided) pending group: upsert/trigger suppressed.
    for (const source of ['groups.upsert', 'inactive-trigger']) {
        assert.strictEqual(await notifyNewGroupJoined(
            { ...base, jid: jid(), active: false, decided: true, source },
            { persist: false, now: T0+3600000, startedAt: T0, sleep: noSleep,
              notifyImpl: async () => { throw new Error('must not send'); } }), false, source + ' decided suppressed');
    }

    // 5. Active known group replayed by upsert -> suppressed (no restart flood).
    assert.strictEqual(await notifyNewGroupJoined(
        { ...base, jid: jid(), active: true, decided: true, source: 'groups.upsert' },
        { persist: false, wasKnown: true, now: T0+3600000, startedAt: T0, sleep: noSleep,
          notifyImpl: async () => { throw new Error('must not send'); } }), false, 'active known replay suppressed');

    // 6. Send failure retries, and failure does NOT mark dedupe: next event sends.
    const g6 = jid();
    let attempts = 0;
    assert.strictEqual(await notifyNewGroupJoined(
        { ...base, jid: g6, active: false, decided: false, source: 'group-participants.update' },
        { persist: false, now: T0+7200000, startedAt: T0, sleep: noSleep,
          notifyImpl: async () => { attempts++; throw new Error('tg down'); } }), false, 'failure returns false');
    assert.strictEqual(attempts, 3, 'retries 3 times');
    assert.strictEqual(await notifyNewGroupJoined(
        { ...base, jid: g6, active: false, decided: false, source: 'group-participants.update' },
        { persist: false, now: T0+7201000, startedAt: T0, sleep: noSleep,
          notifyImpl: async () => true }), true, 'retry after failure not deduped');

    // 7. Inactive-trigger for undecided pending group sends (missed add event).
    assert.strictEqual(await notifyNewGroupJoined(
        { ...base, jid: jid(), active: false, decided: false, source: 'inactive-trigger' },
        { persist: false, now: T0+10800000, startedAt: T0, sleep: noSleep,
          notifyImpl: async () => true }), true, 'inactive trigger must send');

    // 8. End-to-end send path: configured chat is a GROUP, owner private id
    //    in admin env. Rich rejected -> HTML fallback must still reach the
    //    owner's private Telegram with buttons.
    process.env.BACKUP_TG_BOT_TOKEN = 'test-token';
    process.env.BACKUP_TG_CHAT_ID = '-100999';
    process.env.BACKUP_TG_ADMIN_ID = '424242';
    const calls = [];
    const fetchImpl = async (url, init) => {
        const method = String(url).split('/').pop();
        const body = JSON.parse(init.body);
        calls.push({ method, body });
        if (method === 'sendRichMessage') {
            return { ok: false, status: 400, json: async () => ({ ok: false, description: 'rich not supported' }) };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 1 } }) };
    };
    assert.strictEqual(await notifyNewGroupJoined(
        { ...base, jid: jid(), active: false, decided: false, source: 'group-participants.update' },
        { persist: false, now: T0 + 14400000, startedAt: T0, sleep: noSleep, fetchImpl }), true, 'e2e send must succeed');
    const priv = calls.filter(c => c.method === 'sendMessage' && String(c.body.chat_id) === '424242');
    assert.ok(priv.length >= 1, 'notice reached owner private chat');
    assert.strictEqual(priv[0].body.parse_mode, 'HTML', 'HTML fallback keeps clickable tag');
    assert.ok(priv[0].body.reply_markup?.inline_keyboard?.length, 'approval buttons present');
    assert.ok(/Active/.test(JSON.stringify(priv[0].body.reply_markup)) && /Deactive/.test(JSON.stringify(priv[0].body.reply_markup)), 'Active/Deactive button present');

    console.log('check-group-notice: OK');
})().catch(e => { console.error(e); process.exit(1); });
