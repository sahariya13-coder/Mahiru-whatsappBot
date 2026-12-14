'use strict';
/* 4+5+11+17 assert: Post Sajano link/number, Log Doctor, Server
 * Status alert transition, bhul theke shekhe, Telegram+Help, 15 nai. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
for (const f of ['lib/telegramControl.js', 'main.js', 'commands/chatbot.js',
    'lib/features451117.js', 'commands/features451117.js']) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert(!/srvbk|serverbackup|MSK Tunnel.*[Bb]ackup/.test(src), f + '-e 15/MSK Tunnel backup ache');
}
(async () => {
    const f = require('../lib/features451117');
    const { runWithScope } = require('../lib/botScope');
    await runWithScope('sub:99', async () => {
        f.save(f.load() && { sajanoPending: {}, servers: [], corrections: [], aiReplies: [], teachPending: {} });
        // 4 Post Sajano: link/number bodlabe na
        const raw = 'offer cholche\nlink https://example.com/x?a=1 dekho\ncall 01712345678 dam 500 taka';
        const good = await f.sajanoPost(raw, async (prompt) => {
            assert(prompt.includes('__SAJANO_'), 'placeholder prompt-e nai');
            assert(!prompt.includes('01712345678'), 'number AI-r kache geche');
            return '*Offer*\n• Link: __SAJANO_0__\n• Call: __SAJANO_1__ dam __SAJANO_2__ taka';
        });
        assert(good.includes('https://example.com/x?a=1') && good.includes('01712345678') && good.includes('500'), 'link/number bodle geche: ' + good);
        // AI placeholder hariye dile fallback-e original sob thakbe
        const fb = await f.sajanoPost(raw, async () => '*Offer* link nai number nai');
        assert(fb.includes('https://example.com/x?a=1') && fb.includes('01712345678'), 'fallback-e link/number hariyeche');
        f.setSajanoPending('g:u', good);
        assert.strictEqual(f.takeSajanoPending('g:u'), good, 'sajano pending approve nai');
        assert.strictEqual(f.takeSajanoPending('g:u'), null, 'sajano pending double approve');

        // 5 Log Doctor
        const d1 = await f.diagnoseLog('Error: logged out 401', async () => 'session logout, pair koro');
        assert(/Serious/.test(d1) && /Pair/.test(d1), 'log doctor 401 bujhe nai');
        const d2 = await f.diagnoseLog('rate-overlimit', async () => { throw new Error('ai down'); });
        assert(/অপেক্ষা/.test(d2), 'log doctor AI fail fallback nai');

        // 11 Server Status: add valid/invalid, down/up transition alert
        assert.strictEqual(f.addServer('Bad', 'http://127.0.0.1:8080').ok, false, 'localhost allow hoise');
        assert.strictEqual(f.addServer('Bad2', 'not a host!!').ok, false, 'vul target allow hoise');
        const added = f.addServer('Main Server', 'https://example.com/health');
        assert(added.ok, 'server add hoy nai');
        f.updateServer(added.server.id, { groupNotice: true, noticeGroupJid: '123@g.us', noticeGroupName: 'Bot test' });
        let alerts = [], groupMsgs = [], up = false;
        const fetchImpl = async () => ({ status: up ? 200 : 503 });
        const tick = () => f.tickServers({ force: true, fetchImpl,
            notify: async (t) => alerts.push(t), sendGroup: async (jid, t) => groupMsgs.push([jid, t]) });
        await tick(); assert.strictEqual(alerts.length, 0, '1 bar fail-ei down alert (confirm na)');
        await tick(); assert.strictEqual(alerts.length, 1, 'down alert jay nai');
        assert(/Down/.test(alerts[0]) && groupMsgs.length === 1 && groupMsgs[0][0] === '123@g.us', 'group notice jay nai');
        await tick(); assert.strictEqual(alerts.length, 1, 'down thakle bar bar alert');
        up = true; await tick();
        assert(alerts.length === 2 && /UP/.test(alerts[1]), 'up alert jay nai');
        assert.strictEqual(f.getServer(added.server.id).status, 'up', 'status up na');
        assert(f.deleteServer(added.server.id), 'server delete hoy nai');

        // 17 Bhul theke shekhe
        f.recordAiReply({ msgId: 'm1', chatId: 'g@g.us', question: 'class koytay?', answer: '5 tay' });
        assert.strictEqual(f.findAiReply('m1').question, 'class koytay?', 'ai reply record nai');
        f.addCorrection('class koytay?', 'class 10 tay', '5 tay');
        assert.strictEqual(f.findCorrection('Class koytay').correct, 'class 10 tay', 'shekhano uttor mile nai');
        assert.strictEqual(f.findCorrection('bazar koytay khule?'), null, 'onno proshne shekhano uttor geche');
        f.setTeachPending('g:u', { question: 'q', wrong: 'w' });
        assert.strictEqual(f.takeTeachPending('g:u').question, 'q', 'teach pending nai');
    });
    // Main/sub alada: sub:99 correction main-e nai
    await runWithScope('main', async () => {
        assert.strictEqual(f.findCorrection('class koytay?'), null, 'sub correction main-e leak');
    });
    // Telegram + Help + menu
    const tc = fs.readFileSync(path.join(ROOT, 'lib/telegramControl.js'), 'utf8');
    for (const a of ["'postsajano'", "'logdoctor'", "'srvstatus'", "'learn'",
        '19. ✨ Post Sajano', '20. 🩺 Log Doctor', '21. 🖥️ Server Status', '22. 🧠 ভুল থেকে শেখে',
        'postsajano:approve', 'srvstatus:add', 'learn:add', 'tickServers'])
        assert(tc.includes(a), 'telegram-e nai: ' + a);
    const help = fs.readFileSync(path.join(ROOT, 'lib/telegramHelp.js'), 'utf8');
    for (const a of ['postsajano:', 'logdoctor:', 'srvstatus:', 'learn:'])
        assert(help.includes(a), 'Help auto nai: ' + a);
    const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
    for (const a of ['sajanoCommand', 'logDoctorCommand', 'serverStatusCommand', 'learnCommand', 'handleLearnReaction', 'handleTeachMessage'])
        assert(main.includes(a), 'main dispatch nai: ' + a);
    console.log('check-features451117 PASS');
})().catch((e) => { console.error(e); process.exit(1); });
