'use strict';
// Other Telegram ID sub-bot pairing login na hoileo login dekhato
// (Msk 2026-12-14 20:15) + logout hole automatic abar login prompt
// (20:16): Pair button number chaibe, ager login state thakbe na,
// Silent/Full OFF-e prompt na, normal user shudhu nijer Bot-er prompt.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
process.env.TELEGRAM_BOT_TOKEN = 't';
process.env.TELEGRAM_CHAT_ID = '111';
process.env.TELEGRAM_ADMIN_ID = '111';
const tc = require('../lib/telegramControl');
const stateFile = path.join(__dirname, '..', '.mahiru-backup', 'telegram-state.json');
const stateBefore = fs.existsSync(stateFile) ? fs.readFileSync(stateFile) : null;
const sent = [];
global.fetch = async (url, opts) => {
    let body = {}; try { body = JSON.parse(opts.body || '{}'); } catch {}
    sent.push({ method: String(url).split('/').pop(), body });
    return { ok: true, json: async () => ({ ok: true, result: { message_id: 7 } }) };
};
const allText = () => JSON.stringify(sent);
(async () => {
    // 1) Other ID: raw status 'connected' kintu connected=false
    //    (pairing pending) — kono screen-ei Connected/login na.
    const list = [{ slot: 1, status: 'connected', connected: false, mode: 'on', number: '8801700000001' }];
    const deps = {
        config: { token: 't', chatId: '111', adminIds: ['111'] },
        fetchImpl: global.fetch, subAdmins: { 1: '444' }, mainAdmins: [], subBotAdmins: [],
        subBots: { listSubBots: () => list, getSubBotSocket: () => null,
            ramInfo: () => ({ current: 1, maxSubBots: 5, canAdd: 4, usedMb: 200, limitMb: 4096 }) },
    };
    const cb = (data, from) => ({ callback_query: { id: 'cb' + Math.random(), from: { id: from }, data, message: { message_id: 5, chat: { id: from, type: 'private' } } } });
    for (const action of ['subbots', 'substatus:1', 'subctx:1:menu']) {
        sent.length = 0;
        await tc.handleTelegramUpdate(cb(action, 444), deps);
        assert.ok(!allText().includes('Connected ✅'), action + ' false Connected na');
        assert.ok(!allText().includes('✅ Connected'), action + ' false login na');
    }

    // 2) Sub logout: nijer user (444) automatic Pair prompt pabe
    //    (number chaibe), owner (111) copy pabe na (final routing), onno keu na.
    tc.setSubAdmin(1, '444');
    sent.length = 0;
    const ok = await tc.notifySubBotEvent({ type: 'logged-out', slot: 1, code: 401, mode: 'on' });
    assert.strictEqual(ok, true, 'logout prompt delivered');
    const chats = sent.map(s => String(s.body.chat_id));
    assert.ok(chats.includes('444'), 'nijer user prompt pelo');
    assert.ok(!chats.includes('111'), 'owner copy pelo na');
    assert.ok(allText().includes('subadd'), 'Pair button (number chaibe)');
    assert.ok(allText().includes('আবার login করতে Pair button'), 're-login prompt text');
    assert.ok(!allText().includes('substatus:1'), 'ager manage/Connected card na');

    // 3) Silent / Full OFF logout-e prompt na.
    for (const mode of ['silent', 'off']) {
        sent.length = 0;
        await tc.notifySubBotEvent({ type: 'logged-out', slot: 2, code: 401, mode });
        assert.strictEqual(sent.length, 0, mode + ' logout-e prompt na');
    }

    // 4) Main retry-401 logout na: prompt na. Genuine logout-e Pair prompt.
    sent.length = 0;
    assert.strictEqual(await tc.notifyConnectionEvent({ type: 'close', statusCode: 401, isLoggedOut: false }), false);
    assert.strictEqual(sent.length, 0, 'retry 401-e false logout prompt na');
    sent.length = 0;
    await tc.notifyConnectionEvent({ type: 'close', statusCode: 401, isLoggedOut: true });
    assert.ok(allText().includes('LOGGED OUT'), 'main logout card');
    assert.ok(allText().includes('আবার login করতে Pair button'), 'main re-login prompt');
    assert.ok(allText().includes('"callback_data":"pair"') || allText().includes('pair'), 'main Pair button');

    // 5) Wiring: open before registration login na (main + sub).
    const sb = fs.readFileSync(path.join(__dirname, '..', 'lib', 'subBots.js'), 'utf8');
    assert.ok(sb.includes("connection === 'open' && !entry.registered && !state.creds.registered"), 'sub open guard');
    const idx = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
    assert.ok(idx.includes('const waRegistered = !!state.creds.registered'), 'main open guard');
    assert.ok(idx.includes('if (waRegistered) hasConnectedOnce = true'), 'main login state shudhu registered');

    if (stateBefore) fs.writeFileSync(stateFile, stateBefore);
    else { try { fs.rmSync(stateFile, { force: true }); } catch {} }
    console.log('check-otherid-false-login OK');
})().catch((e) => { console.error(e); process.exit(1); });
