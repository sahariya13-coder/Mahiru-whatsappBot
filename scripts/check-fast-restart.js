'use strict';
// Fast restart (Msk 2026-12-13): Telegram Restart must NOT process.exit
// (hosting does not auto-restart a clean exit; panel Start re-runs
// npm install). It must use the in-process restart hook and edit the
// same message through stages: ⏳ -> ✅ with seconds taken.
const assert = require('assert');
const tc = require('../lib/telegramControl');

(async () => {
    const tgSent = [];
    const fetchImpl = async (url, opts) => {
        const body = JSON.parse(opts.body || '{}');
        tgSent.push({ method: String(url).split('/').pop(), body });
        return { ok: true, json: async () => ({ ok: true, result: { message_id: 99 } }) };
    };
    let exitCalled = false;
    let hookCalled = false;
    const deps = {
        config: { token: 'test-token', chatId: '111', adminIds: ['111'] },
        fetchImpl,
        getSock: () => ({ user: { id: '999@s.whatsapp.net' } }),
        exitProcess: () => { exitCalled = true; },
        restartMainBot: async () => { hookCalled = true; return { connected: true, seconds: 3.2 }; }
    };
    const cb = (data) => ({ callback_query: { id: 'cb1', from: { id: 111 }, data, message: { message_id: 5, chat: { id: 111, type: 'private' } } } });

    const r = await tc.handleTelegramUpdate(cb('restart_yes'), deps);
    assert.strictEqual(r.action, 'restart-ok');
    assert.strictEqual(hookCalled, true, 'in-process restart hook used');
    assert.strictEqual(exitCalled, false, 'process.exit must NOT be used for restart');
    const texts = tgSent.map(x => String(x.body.text || x.body.rich_message?.html || ''));
    assert.ok(texts.some(t => t.includes('Restart') && /\[[■□]{10}\]/.test(t)), 'stage 1 central loading message: ' + texts.join(' | '));
    assert.ok(texts.some(t => t.includes('✅ Restart সম্পন্ন, Bot Connected') && t.includes('3.2s')), 'stage 2 connected with seconds');

    // Not-yet-open case reports pending, never fake success.
    deps.restartMainBot = async () => ({ connected: false, seconds: 45 });
    const r2 = await tc.handleTelegramUpdate(cb('restart_yes'), deps);
    assert.strictEqual(r2.action, 'restart-pending');
    assert.ok(tgSent.map(x => String(x.body.text || x.body.rich_message?.html || '')).some(t => t.includes('Socket restart হয়েছে')));

    console.log('check-fast-restart OK');
})().catch((e) => { console.error(e); process.exit(1); });
