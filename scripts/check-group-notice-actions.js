'use strict';
// Group-add notice (Msk 2026-12-25): Group Name ".." asto, quote
// kore Deactive/Delete likhle sara dito na, card-e button chilo
// na, Telegram-e Active/Deactive sub-er bodle main-er file-e
// jeto ar main session na thakle session gate-e atke jeto.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const gn = require('../lib/groupNotice');
const ga = require('../lib/groupAccess');
const botScope = require('../lib/botScope');
const sg = require('../lib/sessionGate');
const tc = require('../lib/telegramControl');

const ROOT = path.resolve(__dirname, '..');
const GID = '120363987654321098@g.us';
const SLOT = 987656;
const subDir = path.join(ROOT, 'data', 'sub-' + SLOT);
const mainFile = path.join(ROOT, 'data', 'userGroupData.local.json');
const mainBackup = fs.existsSync(mainFile) ? fs.readFileSync(mainFile, 'utf8') : null;
const subExisted = fs.existsSync(subDir);
const noWait = async () => {};

(async () => {
    try {
        // 1) Placeholder name chinbe, asol name chinbe.
        assert.strictEqual(gn.isRealGroupName('..'), false, '".." asol name na');
        assert.strictEqual(gn.isRealGroupName('---'), false);
        assert.strictEqual(gn.isRealGroupName(''), false);
        assert.strictEqual(gn.isRealGroupName('নতুন Group'), false);
        assert.strictEqual(gn.isRealGroupName('LM Discussion'), true);
        assert.strictEqual(gn.cleanGroupName('..'), 'নাম পাওয়া যায়নি', '".." card-e jabe na');

        // 2) Metadata prothome placeholder, pore asol name —
        // theme na giye abar fetch kore asol name bosbe.
        let metaCalls = 0;
        const sockMeta = {
            groupMetadata: async () => {
                metaCalls++;
                return metaCalls < 3
                    ? { subject: '..', participants: [{ id: '1@lid' }] }
                    : { subject: 'Asol Group Name', participants: [{ id: '1@lid' }, { id: '2@lid' }] };
            },
        };
        const resolved = await gn.resolveGroupName(sockMeta, GID, '..', { wait: noWait });
        assert.strictEqual(resolved.name, 'Asol Group Name', 'placeholder-er pore asol name');
        assert.strictEqual(resolved.memberCount, 2);
        assert.ok(metaCalls >= 3, 'metadata abar fetch hoyeche');

        // 3) Metadata fail hole participating theke name.
        const sockPart = {
            groupMetadata: async () => { throw new Error('forbidden'); },
            groupFetchAllParticipating: async () => ({ [GID]: { subject: 'Participating Group', participants: [{}] } }),
        };
        assert.strictEqual((await gn.resolveGroupName(sockPart, GID, '..', { wait: noWait })).name,
            'Participating Group');

        // 4) Quote word: owner-er "Deactive"/"Delete" cholbe.
        assert.strictEqual(gn.parseActionWord('Deactive'), 'deactive');
        assert.strictEqual(gn.parseActionWord('Delete'), 'delete');
        assert.strictEqual(gn.parseActionWord('Active'), 'active');
        assert.strictEqual(gn.parseActionWord('deactivate'), 'deactive');
        assert.strictEqual(gn.parseActionWord('hello'), '');

        // 5) Card button: card-er bhitore row button, id-te group.
        const buttons = gn.noticeButtons(GID, 'deactive');
        assert.deepStrictEqual(buttons.map(b => b.text),
            ['✅ Active', '⏸️ Deactive ✓', '🗑️ Delete'], 'ager pochondo button-e tag');
        assert.deepStrictEqual(gn.parseButtonId(buttons[1].id), { action: 'deactive', groupId: GID });
        const body = gn.buildNoticeBody({
            groupName: '..', adderTag: '@Tester', active: false, decided: true,
            choiceTag: gn.ACTIONS.deactive.tag, resultLine: '⏸️ *Group Deactive করা হয়েছে।*',
        });
        assert.ok(!body.includes('Group Name:* ..'), 'card-e ".." nai');
        assert.ok(body.includes('🏷️ ⏸️ Deactive'), 'ager pochondo tag upore');
        assert.ok(body.includes('Status:* ⏸️ Deactive'), 'status mile');

        // 6) Button chaple ek-i message edit (protocol edit ba
        // fallback text edit, dutotei eki key).
        const sent = [];
        const sockEdit = {
            user: { id: '8801000000000:3@s.whatsapp.net', lid: '111222333@lid' },
            relayMessage: async (chatId, content, opts) => { sent.push({ chatId, content, opts }); },
            sendMessage: async (chatId, content, opts) => {
                sent.push({ chatId, content, opts });
                return { key: { id: 'X1', remoteJid: chatId, fromMe: true } };
            },
            groupMetadata: async () => ({ subject: 'Asol Group Name', participants: [] }),
        };
        await gn.editGroupNoticeCard(sockEdit, '8801000000000@s.whatsapp.net',
            { id: 'NOTICE1' }, {
                groupId: GID, groupName: 'Asol Group Name', active: false, decided: true,
                selected: 'deactive', choiceTag: gn.ACTIONS.deactive.tag,
                resultLine: '⏸️ *Group Deactive করা হয়েছে।*',
            });
        const editJson = JSON.stringify(sent);
        assert.ok(editJson.includes('NOTICE1'), 'ek-i message edit');
        assert.ok(editJson.includes('Deactive'), 'edit-e fol dekhabe');
        // Host-e Baileys thakle interactive edit-e button thake;
        // ei test poribesh-e proto na thakle fallback text edit.
        assert.ok(editJson.includes('gnotice:active:') || sent.some(s => s.content.edit?.id === 'NOTICE1'),
            'edit-e button ba fallback text edit');

        // 7) Notice porichoy save: restart-er poreo quote chinbe,
        // main/sub data alada.
        botScope.runWithScope('main', () => {
            ga.setPendingReply('NOTICE1', GID, { chatId: 'owner@s.whatsapp.net', groupName: 'Asol Group Name' });
            assert.strictEqual(ga.getPendingReply('NOTICE1'), GID);
            assert.strictEqual(ga.getPendingNotice('NOTICE1').groupName, 'Asol Group Name');
            ga.setActive(GID, true);
            assert.strictEqual(ga.isActive(GID), true, 'main active');
            // Deactive-er poreo control thakbe (Delete chapte parbe).
            ga.setActive(GID, false);
            assert.strictEqual(ga.isActive(GID), false, 'main deactive');
            assert.strictEqual(ga.getPendingReply('NOTICE1'), GID, 'control batil hobe na');
        });
        botScope.runWithScope('sub:' + SLOT, () => {
            assert.strictEqual(ga.getPendingReply('NOTICE1'), '', 'sub-e main-er notice nai');
            ga.setActive(GID, true);
            assert.strictEqual(ga.isActive(GID), true, 'sub active alada');
        });
        botScope.runWithScope('main', () => {
            assert.strictEqual(ga.isActive(GID), false, 'sub active main-e jay nai');
        });

        // 8) Telegram: Active/Deactive session charao cholbe,
        // slot-er data-tei likhbe.
        assert.strictEqual(sg.isWhatsAppDependent('ngact:0:x:on'), false, 'ngact session gate-e atke na');
        assert.strictEqual(sg.isWhatsAppDependent('ga2:0:off'), false, 'ga2 session gate-e atke na');
        const kb = tc.newGroupNoticeKeyboard(GID, SLOT);
        const kbJson = JSON.stringify(kb);
        assert.ok(kbJson.includes('ngact:' + SLOT + ':'), 'callback-e slot bosano');
        assert.ok(kbJson.includes('Active') && kbJson.includes('Deactive') && kbJson.includes('Delete'),
            'Telegram card-e Active/Deactive/Delete');
        assert.strictEqual(tc.isSubAdminActionAllowed('ngact:' + SLOT + ':x:off', [SLOT]), true, 'nijer slot cholbe');
        assert.strictEqual(tc.isSubAdminActionAllowed('ngact:2:x:off', [SLOT]), false, 'onner slot na');
        assert.ok(!tc.buildNewGroupNotice({ jid: GID, name: '..', slot: SLOT }).text.includes('Group Name: ..'),
            'Telegram notice-eo ".." nai');

        const tgSent = [];
        const fetchImpl = async (url, opts) => {
            let body = {};
            try { body = JSON.parse(opts.body || '{}'); } catch {}
            tgSent.push(body);
            return { ok: true, json: async () => ({ ok: true, result: { message_id: 99 } }) };
        };
        const deps = {
            config: { token: 'test-token', chatId: '111', adminIds: ['111'] },
            fetchImpl,
            getSock: () => null, // main WhatsApp session nai
            subBots: {
                listSubBots: () => [{ slot: SLOT, status: 'connected', connected: true, mode: 'on', enabled: true, number: null, name: 'Bot' }],
                ramInfo: () => ({ current: 1, freeSlots: 3, maxSubBots: 5, usedMb: 100, limitMb: 4096, canAdd: 3 }),
                getSubBotSocket: () => null,
            },
            exitProcess: () => { throw new Error('must not restart'); },
        };
        const cb = (data) => ({ callback_query: { id: 'cb', from: { id: 111 }, data, message: { message_id: 5, chat: { id: 111, type: 'private' } } } });
        const enc = encodeURIComponent(GID);
        // Sub group Deactive: sub file-ei hobe, main ager motoi.
        botScope.runWithScope('sub:' + SLOT, () => ga.setActive(GID, true));
        assert.strictEqual((await tc.handleTelegramUpdate(cb(`ngact:${SLOT}:${enc}:off`), deps)).action, 'ngact-ok',
            'Telegram Deactive cholbe');
        assert.strictEqual(botScope.runWithScope('sub:' + SLOT, () => ga.isActive(GID)), false,
            'sub group sotti deactive');
        assert.ok(JSON.stringify(tgSent).includes('Deactive'), 'fol dekhabe');
        // Active-o eki poth-e.
        assert.strictEqual((await tc.handleTelegramUpdate(cb(`ngact:${SLOT}:${enc}:on`), deps)).action, 'ngact-ok',
            'Telegram Active cholbe');
        assert.strictEqual(botScope.runWithScope('sub:' + SLOT, () => ga.isActive(GID)), true,
            'sub group sotti active');
        // Main group (slot 0) session charai.
        assert.strictEqual((await tc.handleTelegramUpdate(cb(`ngact:0:${enc}:on`), deps)).action, 'ngact-ok');
        assert.strictEqual(botScope.runWithScope('main', () => ga.isActive(GID)), true, 'main active');
        assert.strictEqual((await tc.handleTelegramUpdate(cb(`ngact:0:${enc}:off`), deps)).action, 'ngact-ok');
        assert.strictEqual(botScope.runWithScope('main', () => ga.isActive(GID)), false, 'main deactive');

        console.log('check-group-notice-actions: OK');
    } finally {
        if (mainBackup === null) { try { fs.unlinkSync(mainFile); } catch {} }
        else fs.writeFileSync(mainFile, mainBackup);
        if (!subExisted) fs.rmSync(subDir, { recursive: true, force: true });
    }
})().catch(e => { console.error(e); process.exit(1); });
