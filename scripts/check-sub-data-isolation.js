'use strict';
// Sub-bot data isolation (Msk 2026-12-14 21:24): sub-bot-er sob data
// alada, main bot-er data-r sathe milbe na.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const botScope = require('../lib/botScope');
const root = path.resolve(__dirname, '..');
const subDir = path.join(root, 'data', 'sub-99');
fs.rmSync(subDir, { recursive: true, force: true });

(async () => {
    try {
        // Scope path: main existing file, sub nijer folder.
        assert.strictEqual(botScope.scopedDataPath('banned.json'),
            path.join(root, 'data', 'banned.json'), 'main path ager motoi');
        const subSock = { __mahiruBotKind: 'sub', __mahiruSlot: 99, user: { id: '8801000000002@s.whatsapp.net' } };
        await botScope.runWithSock(subSock, async () => {
            assert.strictEqual(botScope.currentScope(), 'sub:99');
            assert.strictEqual(botScope.scopedDataPath('banned.json'),
                path.join(subDir, 'banned.json'), 'sub path alada folder-e');
            assert.strictEqual(botScope.scopedKey('chat1'), 'sub:99|chat1', 'sub key prefixed');
        });
        assert.strictEqual(botScope.scopedKey('chat1'), 'chat1', 'main key unchanged');

        // Ban isolation: sub-e ban korle main-e banned na.
        const banFile = path.join(subDir, 'banned.json');
        fs.mkdirSync(subDir, { recursive: true });
        fs.writeFileSync(banFile, JSON.stringify(['8801000000099@s.whatsapp.net']));
        const { isBanned } = require('../lib/isBanned');
        await botScope.runWithScope('sub:99', async () => {
            assert.strictEqual(isBanned('8801000000099@s.whatsapp.net'), true, 'sub-e banned');
        });
        assert.strictEqual(isBanned('8801000000099@s.whatsapp.net'), false, 'main-e banned na');

        // Group feature isolation: sub-e welcome OFF korle main-er
        // userGroupData bodlabe na.
        const mainUGD = path.join(root, 'data', 'userGroupData.local.json');
        const mainBefore = fs.existsSync(mainUGD) ? fs.readFileSync(mainUGD, 'utf8') : null;
        const gfc = require('../lib/groupFeatureControl');
        await botScope.runWithScope('sub:99', async () => {
            gfc.setGroupFeature('123@g.us', 'welcome', false);
            assert.strictEqual(gfc.getGroupFeatureState('123@g.us', 'welcome'), false, 'sub welcome OFF');
        });
        const mainAfter = fs.existsSync(mainUGD) ? fs.readFileSync(mainUGD, 'utf8') : null;
        assert.strictEqual(mainAfter, mainBefore, 'main userGroupData untouched');
        assert.ok(fs.existsSync(path.join(subDir, 'userGroupData.local.json')), 'sub userGroupData alada file-e');

        // Warnings/rules/counts file scope.
        await botScope.runWithScope('sub:99', async () => {
            for (const name of ['warnings.json', 'groupRules.json', 'messageCount.json',
                'takeover_prefs.json', 'antilinkSettings.json', 'antidelete-store.json']) {
                assert.ok(botScope.scopedDataPath(name).startsWith(subDir), name + ' sub folder-e');
            }
        });

        // AI memory key isolation (source-level: mahiruCore scopedKey use kore).
        const core = fs.readFileSync(path.join(root, 'lib', 'mahiruCore.js'), 'utf8');
        assert.ok(core.includes("require('./botScope').scopedKey(base)"), 'AI memory/profile key scoped');
        assert.ok(core.includes("scopedKey(chatId)"), 'memoryEngine chat scoped');

        // Antidelete store key + file scoped.
        const ad = fs.readFileSync(path.join(root, 'commands', 'antidelete.js'), 'utf8');
        assert.ok(ad.includes('botScope.scopedKey(remoteJid'), 'antidelete key scoped');
        assert.ok(ad.includes("scopedDataPath('antidelete-store.json')"), 'antidelete store scoped');

        // Message handling scope-e wrap kora.
        const mainSrc = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
        assert.ok(mainSrc.includes('runWithSock(sock, () => handleMessagesScoped'), 'handleMessages scoped');
        assert.ok(mainSrc.includes('runWithSock(sock, () => handleGroupParticipantUpdateScoped'), 'participant scoped');

        // User backup-e nijer slot data folder + settings/sudo, onner na.
        const ub = fs.readFileSync(path.join(root, 'lib', 'userBotBackup.js'), 'utf8');
        assert.ok(ub.includes('data/sub-${slot}'), 'backup-e slot data folder');
        assert.ok(ub.includes('subSettings') && ub.includes('subSudo'), 'backup meta settings/sudo');

        console.log('check-sub-data-isolation: all assertions passed');
    } finally {
        fs.rmSync(subDir, { recursive: true, force: true });
    }
})().catch(e => { console.error(e); process.exit(1); });
