'use strict';
/** 2 Report Card + 8 Error Doctor assert (Msk 2026-12-15).
 * 15 Server Backup bad — code-e thakbe na. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');

// 15 nai
for (const f of ['lib/telegramControl.js', 'main.js', 'lib/features2815.js', 'commands/features2815.js']) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    assert(!/srvbk|serverbackup|backupCfg/.test(src), f + '-e 15 Server Backup roye geche');
}

(async () => {
    // Test slot clean, kintu asol data thakle muche na — soriye rekhe seshe ferot
    const slotDir = path.join(root, 'data', 'sub-99');
    const slotBak = slotDir + '.test-bak-' + process.pid;
    if (fs.existsSync(slotDir)) fs.renameSync(slotDir, slotBak);
    process.on('exit', () => {
        fs.rmSync(slotDir, { recursive: true, force: true });
        if (fs.existsSync(slotBak)) fs.renameSync(slotBak, slotDir);
    });
    const f = require('../lib/features2815');
    const botScope = require('../lib/botScope');
    await botScope.runWithScope('sub:99', async () => {
        const rec = f.createReport({ groupJid: '123@g.us', groupName: 'Bot test',
            reporterLabel: '@Rahim', targetJid: '999@lid', targetLabel: '@Bad',
            msgId: 'MSG1', text: 'kharap kotha @8801700000000', slot: 99 });
        assert(rec.id && rec.status === 'pending');
        const card = f.reportCardText(rec);
        assert(card.includes('Bot test') && card.includes('@Bad') && card.includes('kharap'));
        assert(!/@88017/.test(card), 'number leak');
        const kb = JSON.stringify(f.reportKeyboard(rec));
        for (const v of ['del', 'warn', 'kick', 'ignore']) assert(kb.includes('rpt:' + v + ':'), v + ' button nai');

        const calls = [];
        const sock = { sendMessage: async (jid, c) => { calls.push(['send', jid, c]); },
            groupParticipantsUpdate: async (jid, users, act) => { calls.push(['gpu', jid, users, act]); } };
        let r = await f.actOnReport(sock, rec.id, 'del');
        assert(r.ok && calls[0][2].delete.id === 'MSG1', 'delete action');
        r = await f.actOnReport(sock, rec.id, 'kick');
        assert(!r.ok && /আগেই/.test(r.text), 'double action atkabe');

        const rec2 = f.createReport({ groupJid: '123@g.us', groupName: 'Bot test',
            reporterLabel: '@Rahim', targetJid: '999@lid', targetLabel: '@Bad',
            msgId: 'MSG2', text: 'abar', slot: 99 });
        r = await f.actOnReport(sock, rec2.id, 'warn');
        assert(r.ok && /1\/3/.test(r.text), 'warn count');
        const rec3 = f.createReport({ groupJid: '123@g.us', groupName: 'Bot test',
            reporterLabel: '@Rahim', targetJid: '999@lid', targetLabel: '@Bad',
            msgId: 'MSG3', text: 'abar2', slot: 99 });
        r = await f.actOnReport(sock, rec3.id, 'ignore');
        assert(r.ok && f.getReport(rec3.id).status === 'ignored');
        assert(f.listReports('pending').length === 0);
    });
    // main scope-e sub report nai (isolation)
    assert(!f.listReports().some(r => r.groupName === 'Bot test' && r.slot === 99), 'main/sub isolation');

    assert(f.DOCTOR_PROMPT.includes('৩টা setting'));
    assert(typeof f.diagnoseScreenshot === 'function');
    assert(f.doctorOn() === true);
    f.setDoctor(false); assert(f.doctorOn() === false); f.setDoctor(true);

    const tg = fs.readFileSync(path.join(root, 'lib/telegramControl.js'), 'utf8');
    for (const a of ["'reports'", "'errdoctor'", 'rpt:', 'errdoctor-photo', '🚨 Report List', '🩺 Error Doctor'])
        assert(tg.includes(a), 'telegram-e ' + a + ' nai');
    const help = fs.readFileSync(path.join(root, 'lib/telegramHelp.js'), 'utf8');
    assert(help.includes('reports:') && help.includes('errdoctor:'), 'Help auto nai');
    console.log('check-report-doctor PASS');
})().catch(e => { console.error(e); process.exit(1); });
