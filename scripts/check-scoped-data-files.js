'use strict';
/* Chunk C regression (Msk 2026-12-17): main data ager file-ei,
 * prottek sub-bot-er data data/sub-<slot>/ alada file-e.
 * Legacy shared keyed file read-fallback, prothom write-e scoped
 * file toiri, legacy/main file move/delete hoy na. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SLOT = 987652;
const subDir = path.join(ROOT, 'data', 'sub-' + SLOT);
assert(!fs.existsSync(subDir), 'test slot dir age thekei ache — onno slot nao');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'scoped-data-'));
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };

// Main telegramExtra file child test chhobe — snapshot/restore.
const mainExtraFile = path.join(ROOT, 'data', 'telegramExtra.json');
const mainExtraBefore = fs.existsSync(mainExtraFile) ? fs.readFileSync(mainExtraFile) : null;
try {
    // --- botScope path helper ---
    const botScope = require('../lib/botScope');
    assert.strictEqual(botScope.scopedPathForScope('x.json', 'main'), path.join(ROOT, 'data', 'x.json'));
    assert.strictEqual(botScope.scopedPathForScope('x.json', 'sub:' + SLOT),
        path.join(ROOT, 'data', 'sub-' + SLOT, 'x.json'));

    // --- pairingMode: legacy subModes fallback, write scoped ---
    const pm = require('../lib/pairingMode');
    writeJson(path.join(tmp, 'data', 'pairing-mode.json'), { mode: 'web', subModes: { 3: 'android' } });
    assert.strictEqual(pm.getPairingMode(3, tmp), 'android', 'legacy subModes fallback');
    pm.setPairingMode('web', 3, tmp);
    assert.strictEqual(readJson(path.join(tmp, 'data', 'sub-3', 'pairing-mode.json')).mode, 'web', 'sub mode scoped file-e');
    assert.strictEqual(readJson(path.join(tmp, 'data', 'pairing-mode.json')).subModes[3], 'android', 'legacy file untouched');
    assert.strictEqual(pm.getPairingMode(3, tmp), 'web', 'scoped legacy-ke override kore');
    pm.setPairingMode('android', null, tmp);
    assert.strictEqual(readJson(path.join(tmp, 'data', 'pairing-mode.json')).subModes[3], 'android', 'main write legacy subModes muche na');

    // --- subSudo / tempAdmin: env legacy file fallback ---
    process.env.MAHIRU_SUB_SUDO_FILE = path.join(tmp, 'subbot-sudo.json');
    writeJson(process.env.MAHIRU_SUB_SUDO_FILE, { 4: ['8801000000001@s.whatsapp.net'] });
    const subSudo = require('../lib/subSudo');
    assert.deepStrictEqual(subSudo.listSubSudo(4), ['8801000000001@s.whatsapp.net'], 'legacy sudo fallback');
    subSudo.addSubSudo(4, '8801000000002@s.whatsapp.net');
    assert.deepStrictEqual(readJson(path.join(tmp, 'sub-4', 'subbot-sudo.json')),
        ['8801000000001@s.whatsapp.net', '8801000000002@s.whatsapp.net'], 'sudo scoped file-e');
    assert.deepStrictEqual(readJson(process.env.MAHIRU_SUB_SUDO_FILE), { 4: ['8801000000001@s.whatsapp.net'] }, 'legacy sudo untouched');
    assert.deepStrictEqual(subSudo.listSubSudo(5), [], 'onno slot-e leak na');

    process.env.MAHIRU_TEMP_ADMIN_FILE = path.join(tmp, 'temp-admin.json');
    const future = Date.now() + 3600e3;
    writeJson(process.env.MAHIRU_TEMP_ADMIN_FILE, {
        main: [{ jid: '8801000000003@s.whatsapp.net', expiresAt: future, addedAt: 1 }],
        'sub-4': [{ jid: '8801000000004@s.whatsapp.net', expiresAt: future, addedAt: 1 }],
    });
    const ta = require('../lib/tempAdmin');
    assert(ta.isTempAdmin('sub-4', '8801000000004@s.whatsapp.net'), 'legacy temp-admin fallback');
    ta.addTempAdmin('sub-4', '8801000000005@s.whatsapp.net', 3600e3);
    assert.strictEqual(readJson(path.join(tmp, 'sub-4', 'temp-admin.json')).length, 2, 'temp-admin scoped file-e');
    assert(!ta.isTempAdmin('main', '8801000000005@s.whatsapp.net'), 'sub temp-admin main-e na');
    assert(ta.isTempAdmin('main', '8801000000003@s.whatsapp.net'), 'main temp-admin ager moto');

    // --- groupHistory / joinTracker: legacy key fallback ---
    process.env.MAHIRU_GROUP_HISTORY_FILE = path.join(tmp, 'group-history.json');
    const G = '120363000000000099@g.us';
    const ghMsg = (id) => ({ key: { remoteJid: G, id, participant: '8801000000002@s.whatsapp.net' },
        message: { conversation: 'hi ' + id }, messageTimestamp: Math.floor(Date.now() / 1000) });
    writeJson(process.env.MAHIRU_GROUP_HISTORY_FILE, { ['sub6|' + G]: [ghMsg('L1')], ['main|' + G]: [ghMsg('M1')] });
    const gh = require('../lib/groupHistory');
    const subSock = { __mahiruBotKind: 'sub', __mahiruSlot: 6, user: { id: '8801000000009@s.whatsapp.net' } };
    gh.recordMessage(ghMsg('S1'), subSock);
    gh.recordMessage(ghMsg('M2'), { user: { id: '8801000000001@s.whatsapp.net' } });

    process.env.MAHIRU_JOIN_TRACKER_FILE = path.join(tmp, 'join-tracker.json');
    writeJson(process.env.MAHIRU_JOIN_TRACKER_FILE, { ['sub6|' + G]: ['111111111111111@lid'] });
    const jt = require('../lib/joinTracker');
    assert.deepStrictEqual(jt.diffSnapshot(subSock, G, [{ id: '111111111111111@lid' }, { id: '222222222222222@lid' }])
        .map(p => p.id), ['222222222222222@lid'], 'legacy baseline fallback diye diff');
    jt.flushBaseline('sub6');
    assert(fs.existsSync(path.join(tmp, 'sub-6', 'join-tracker.json')), 'join-tracker scoped file toiri');

    // --- telegramExtra + AI memory: child process, cwd=tmp ---
    const child = `
        const assert = require('assert');
        const fs = require('fs');
        const path = require('path');
        const ROOT = ${JSON.stringify(ROOT)};
        const SLOT = ${SLOT};
        const botScope = require(path.join(ROOT, 'lib/botScope'));
        const extra = require(path.join(ROOT, 'lib/telegramExtra'));
        extra.addNote('main note');
        botScope.runWithScope('sub:' + SLOT, () => {
            assert.deepStrictEqual(extra.listNotes(), [], 'sub main-er note pore na');
            extra.addNote('sub note');
            extra.addSchedule('123@g.us', 'Chat', 'sub schedule', Date.now() + 60000);
            extra.setAfk({ enabled: true, message: 'sub afk' });
        });
        assert.strictEqual(extra.listNotes()[0].text, 'main note', 'main note main file-ei');
        assert.strictEqual(extra.getAfk().enabled, false, 'sub AFK main-e na');
        const subExtra = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'sub-' + SLOT, 'telegramExtra.json'), 'utf8'));
        assert.strictEqual(subExtra.notes[0].text, 'sub note');
        assert.strictEqual(subExtra.schedules.length, 1);
        // forwardedMedia slot-routed + cross-scope lookup (fwd tap)
        const fid = extra.saveForwardedMedia({ slot: SLOT, chatId: '1@g.us', msgId: 'm1', type: 'text', text: 'hi' });
        assert.strictEqual(extra.getForwardedMedia(fid).slot, SLOT, 'main context theke sub fwd rec pay');

        const core = require(path.join(ROOT, 'lib/mahiruCore'));
        core.saveMemory('8801000000001@s.whatsapp.net', 'user', 'main memory');
        core.clearMemory('8801000000001@s.whatsapp.net'); // immediate scoped save
        botScope.runWithScope('sub:' + SLOT, () => {
            assert.deepStrictEqual(core.getMemory('8801000000001@s.whatsapp.net'), [], 'sub main memory pore na');
            core.saveMemory('8801000000001@s.whatsapp.net', 'user', 'sub memory');
            assert(core.getMemory('8801000000001@s.whatsapp.net').length === 1);
            core.clearMemory('8801000000001@s.whatsapp.net');
            core.saveLeadIfImportant('8801000000007', 'Lead', 'website price urgent');
            assert.strictEqual(core.getLeads().length, 1, 'sub lead sub store-e');
            core.clearLeads(); // immediate scoped save (debounce bypass)
        });
        assert.strictEqual(core.getLeads().length, 0, 'sub lead main-e na');
        assert(fs.existsSync(path.join(ROOT, 'data', 'sub-' + SLOT, 'chatbot_memory.json')), 'chatbot_memory scoped');
        assert(fs.existsSync(path.join(ROOT, 'data', 'sub-' + SLOT, 'leads.json')), 'leads scoped');

        const mem = require(path.join(ROOT, 'lib/memoryEngine'));
        mem.recordTurn('8801000000001@s.whatsapp.net', { role: 'user', text: 'main turn' });
        botScope.runWithScope('sub:' + SLOT, () => {
            assert.strictEqual(mem.getPromptHistory('8801000000001@s.whatsapp.net').length, 0, 'sub main session pore na');
            mem.recordTurn('8801000000001@s.whatsapp.net', { role: 'user', text: 'sub turn' });
        });
        mem.flushMemory();
        assert(fs.existsSync(path.join(ROOT, 'data', 'sub-' + SLOT, 'memory_sessions.json')), 'memory_sessions scoped');
        assert(fs.existsSync(path.join(ROOT, 'data', 'sub-' + SLOT, 'memory_profiles.json')), 'memory_profiles scoped');

        const kb = require(path.join(ROOT, 'lib/knowledgeEngine'));
        kb.addKnowledgeEntry({ title: 'Main fact', content: 'main knowledge' });
        botScope.runWithScope('sub:' + SLOT, () => {
            assert.strictEqual(kb.listKnowledgeEntries().length, 0, 'sub main knowledge pore na');
            kb.addKnowledgeEntry({ title: 'Sub fact', content: 'sub knowledge' });
        });
        assert.strictEqual(kb.listKnowledgeEntries().length, 1, 'main knowledge main-ei');
        assert(fs.existsSync(path.join(ROOT, 'data', 'sub-' + SLOT, 'knowledge.json')), 'knowledge scoped');

        const style = require(path.join(ROOT, 'lib/styleLearner'));
        botScope.runWithScope('sub:' + SLOT, () => {
            style.observeUserMessage('8801000000001@s.whatsapp.net', 'sub style sample text');
            style.observeOwnerReply('8801000000001@s.whatsapp.net', 'sub owner reply sample');
            style.flushStyleLearner();
        });
        assert(fs.existsSync(path.join(ROOT, 'data', 'sub-' + SLOT, 'mahiru_style_dna.json')), 'style dna scoped');
        console.log('child OK');
    `;
    const out = execFileSync(process.execPath, ['-e', child], { cwd: tmp, encoding: 'utf8', timeout: 60000 });
    assert(out.includes('child OK'), out);

    // groupHistory scoped save (5s debounce — file ekhono nao thakte
    // pare; path helper-i proof, legacy file-e sub key preserve)
    assert.strictEqual(gh.fileForScope('sub6'), path.join(tmp, 'sub-6', 'group-history.json'));
    assert.strictEqual(gh.fileForScope('main'), process.env.MAHIRU_GROUP_HISTORY_FILE);

    // --- subBotSettings + replyPresets: real scoped dir, cleanup niche ---
    const sbs = require('../lib/subBotSettings');
    sbs.setToggle(SLOT, 'autoread', true);
    assert.strictEqual(readJson(path.join(subDir, 'subbot-settings.json')).toggles.autoread, true);
    assert.strictEqual(sbs.toggleState(SLOT, 'autoread'), true);
    const tc = require('../lib/telegramControl');
    tc.saveCustomReplyPresets(['sub preset'], SLOT);
    assert.deepStrictEqual(readJson(path.join(subDir, 'replyPresets.json')), ['sub preset']);
    assert.deepStrictEqual(tc.loadCustomReplyPresets(SLOT), ['sub preset']);
    const tcSrc = fs.readFileSync(path.join(ROOT, 'lib/telegramControl.js'), 'utf8');
    assert(tcSrc.includes("scopedDataRel('chatNames.json')"), 'chatNames scoped');
    assert(tcSrc.includes("scopedDataRel('messageCount.json')"), 'messageCount sub reading scoped');
    assert(tcSrc.includes('withActiveBotScope(() => handleExtra(action))'), 'extra menu active-bot scope-e');

    console.log('check-scoped-data-files: PASS');
} finally {
    if (mainExtraBefore) fs.writeFileSync(mainExtraFile, mainExtraBefore);
    else fs.rmSync(mainExtraFile, { force: true });
    fs.rmSync(subDir, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
}
