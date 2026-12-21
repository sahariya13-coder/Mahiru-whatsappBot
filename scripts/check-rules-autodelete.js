// Rules card 2 minute pore auto-delete (Msk screenshot 2026-12-21
// 11:28 LM Discussion: card theke gechilo). Group revoke key-te
// participant lagbe, pending delete file-e thakbe jate restart/
// update-e hariye na jay, fail hole entry theke jabe.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {
    scheduleRulesAutoDelete,
    resumePendingRulesDeletes,
    rulesCommand,
    RULES_AUTO_DELETE_MS
} = require('../commands/rules');

assert.strictEqual(RULES_AUTO_DELETE_MS, 2 * 60 * 1000, 'rules auto-delete 2 minute');

const ROOT = path.resolve(__dirname, '..');
const mainFile = path.join(ROOT, 'data', 'rules-pending-delete.json');
const subDir = path.join(ROOT, 'data', 'sub-987655');
const mainBackup = fs.existsSync(mainFile) ? fs.readFileSync(mainFile, 'utf8') : null;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function mockSock() {
    const sent = [];
    return {
        sent,
        user: { id: '8801000000000:3@s.whatsapp.net', lid: '111222333@lid' },
        groupMetadata: async () => ({
            subject: 'Test Group',
            addressingMode: 'lid',
            participants: [{
                id: '111222333@lid',
                lid: '111222333@lid',
                phoneNumber: '8801000000000@s.whatsapp.net'
            }]
        }),
        sendMessage: async (chatId, content, opts) => {
            sent.push({ chatId, content, opts });
            return { key: { id: 'SENT' + sent.length, remoteJid: chatId, fromMe: true } };
        }
    };
}

(async () => {
    try {
        // 1) Group card delete: participant shoho full key jabe
        // (age participant chilo na, WhatsApp revoke ignore korto).
        // Age check-rules-trigger chole pending entry rekhe jete pare.
        fs.writeFileSync(mainFile, '[]');
        const sock = mockSock();
        scheduleRulesAutoDelete(sock, '123@g.us',
            { key: { remoteJid: '123@g.us', fromMe: true, id: 'RULES1' } }, 10);
        const pending = JSON.parse(fs.readFileSync(mainFile, 'utf8'));
        assert.ok(pending.some(e => e.id === 'RULES1' && e.dueAt > Date.now()),
            'pending delete file-e save hobe (restart-e harabe na)');
        await sleep(80);
        const deletes = sock.sent.filter(s => s.content.delete);
        assert.ok(deletes.length >= 1, 'delete call jabe');
        assert.ok(deletes.some(s =>
            s.content.delete.id === 'RULES1' &&
            s.content.delete.remoteJid === '123@g.us' &&
            s.content.delete.fromMe === true &&
            s.content.delete.participant === '111222333@lid'),
            'group revoke key-te nijer participant thakbe');
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(mainFile, 'utf8')), [],
            'delete hoye gele pending entry muche jabe');

        // 2) Restart resume: due par hoye jawa entry connect-e
        // sathe sathe delete hobe.
        fs.writeFileSync(mainFile, JSON.stringify([
            { chatId: '123@g.us', id: 'RULES2', dueAt: Date.now() - 60000 }
        ]));
        const sock2 = mockSock();
        assert.strictEqual(resumePendingRulesDeletes(sock2), 1, 'ekta pending resume');
        await sleep(80);
        assert.ok(sock2.sent.some(s => s.content.delete?.id === 'RULES2' &&
            s.content.delete.participant === '111222333@lid'),
            'overdue rules resume-e participant shoho delete hobe');
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(mainFile, 'utf8')), []);

        // 3) Delete fail hole entry chupchap harabe na.
        const failSock = mockSock();
        failSock.sendMessage = async () => { throw new Error('socket down'); };
        scheduleRulesAutoDelete(failSock, '123@g.us',
            { key: { remoteJid: '123@g.us', fromMe: true, id: 'RULES3' } }, 10);
        await sleep(80);
        assert.ok(JSON.parse(fs.readFileSync(mainFile, 'utf8'))
            .some(e => e.id === 'RULES3'),
            'delete fail hole pending entry theke jabe');

        // 4) .rules command path: card pathanor por pending entry
        // 2 minute due shoho bosbe.
        fs.writeFileSync(mainFile, '[]');
        const sock4 = mockSock();
        await rulesCommand(sock4, '123@g.us',
            { key: { remoteJid: '123@g.us', participant: '456@lid', id: 'M1' } },
            '.rules', { quoted: false });
        const after = JSON.parse(fs.readFileSync(mainFile, 'utf8'));
        assert.strictEqual(after.length, 1, '.rules-e pending delete bosbe');
        assert.ok(Math.abs(after[0].dueAt - Date.now() - RULES_AUTO_DELETE_MS) < 5000,
            'due 2 minute pore');

        // 5) Sub-bot-er pending file alada.
        const subSock = mockSock();
        subSock.__mahiruBotKind = 'sub';
        subSock.__mahiruSlot = 987655;
        scheduleRulesAutoDelete(subSock, '789@g.us',
            { key: { remoteJid: '789@g.us', fromMe: true, id: 'SUBRULES' } }, 60000);
        const subPending = JSON.parse(fs.readFileSync(
            path.join(subDir, 'rules-pending-delete.json'), 'utf8'));
        assert.ok(subPending.some(e => e.id === 'SUBRULES'),
            'sub pending nijer file-e');
        assert.ok(!JSON.parse(fs.readFileSync(mainFile, 'utf8'))
            .some(e => e.id === 'SUBRULES'), 'main file-e sub entry jabe na');

        console.log('check-rules-autodelete: all pass');
    } finally {
        if (mainBackup === null) { try { fs.unlinkSync(mainFile); } catch {} }
        else fs.writeFileSync(mainFile, mainBackup);
        fs.rmSync(subDir, { recursive: true, force: true });
    }
})().catch(error => { console.error(error); process.exit(1); });
