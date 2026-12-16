'use strict';
// Sub-bot reply na dewar karon check (Msk 2026-12-14 21:20):
// bot Silent ON thakle Bot Owner main number theke sub-bot-e
// command dileo silence-e atke jeto. Ekhon sub-owner + Bot Owner
// duijoner-i command cholbe, normal/sudo silence ager motoi.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const regFile = path.join(__dirname, '..', 'data', 'subbots.json');
const hadReg = fs.existsSync(regFile);
const regBackup = hadReg ? fs.readFileSync(regFile, 'utf8') : null;
fs.writeFileSync(regFile, JSON.stringify({ '1': { mode: 'silent' } }));

(async () => {
    try {
        const settings = require('../settings');
        const ownerPn = String(settings.botOwnerNumber || settings.ownerNumber || '').replace(/\D/g, '');
        assert.ok(ownerPn, 'owner number configured');
        const so = require('../lib/silentOwner');
        const subSock = {
            __mahiruBotKind: 'sub', __mahiruSlot: 1,
            user: { id: '8801000000002:1@s.whatsapp.net', lid: '111222333@lid' },
        };
        const msg = (remoteJid, remoteJidAlt, text = '.ping') => ({
            key: { remoteJid, remoteJidAlt, fromMe: false },
            message: { conversation: text },
        });
        // Bot Owner main number theke Silent sub-e command -> cholbe
        assert.strictEqual(await so.isSilentOwnerCommand(subSock,
            msg(ownerPn + '@s.whatsapp.net', null)), true, 'Bot Owner Silent sub-e command parbe');
        // LID-addressed inbox, PN alt-e -> cholbe
        assert.strictEqual(await so.isSilentOwnerCommand(subSock,
            msg('999888777@lid', ownerPn + '@s.whatsapp.net')), true, 'Bot Owner LID+alt Silent sub-e parbe');
        // Sub owner (paired number nijei) -> cholbe
        assert.strictEqual(await so.isSilentOwnerCommand(subSock,
            msg('8801000000002@s.whatsapp.net', null)), true, 'sub owner Silent-e parbe');
        // Normal user -> silence
        assert.strictEqual(await so.isSilentOwnerCommand(subSock,
            msg('8801000000099@s.whatsapp.net', null)), false, 'normal Silent-e parbe na');
        // Non-command -> silence (owner holeo)
        assert.strictEqual(await so.isSilentOwnerCommand(subSock,
            msg(ownerPn + '@s.whatsapp.net', null, 'hello')), false, 'non-command Silent-e na');

        // Private/public gate: sub public hole normal command block na,
        // private hole block (privileged chara).
        const privateMode = require('../lib/privateMode');
        const subSettings = require('../lib/subBotSettings');
        // Full isolation: sub mode is its OWN setting, global data ignored.
        const setFile = subSettings.FILE;
        const hadSet = fs.existsSync(setFile);
        const setBackup = hadSet ? fs.readFileSync(setFile, 'utf8') : null;
        try {
        subSettings.setMode(1, { groupMode: 'public', inboxMode: 'public' });
        const pub = subSettings.accessData(subSock, { isPublic: false, groupMode: 'private', inboxMode: 'private' });
        assert.strictEqual(privateMode.isPrivateBlocked({ data: pub, isGroup: false, fromMe: false, privileged: false }), false, 'sub public normal block na');
        subSettings.setMode(1, { groupMode: 'private', inboxMode: 'private' });
        const priv = subSettings.accessData(subSock, { isPublic: true, groupMode: 'public', inboxMode: 'public' });
        assert.strictEqual(privateMode.isPrivateBlocked({ data: priv, isGroup: false, fromMe: false, privileged: false }), true, 'sub private normal block');
        assert.strictEqual(privateMode.isPrivateBlocked({ data: priv, isGroup: false, fromMe: false, privileged: true }), false, 'sub private privileged block na');
        } finally {
            if (hadSet) fs.writeFileSync(setFile, setBackup);
            else { try { fs.unlinkSync(setFile); } catch {} }
        }

        // System command sub-e bondhoi, feature command na.
        const sys = require('../lib/systemCommands');
        assert.strictEqual(sys.blockedOnSub(subSock, '.update'), true, '.update sub-e bondho');
        assert.strictEqual(sys.blockedOnSub(subSock, '.ping'), false, '.ping sub-e cholbe');

        // Diagnostic log wired (number/content chara karon log hobe).
        const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
        assert.ok(mainSrc.includes('Command ignored: Silent ON'), 'silent diagnostic log');
        assert.ok(mainSrc.includes('stage=drop-unregistered'), 'session diagnostic log');
        assert.ok(mainSrc.includes('Mode private, sender privileged na'), 'private diagnostic log');
        console.log('check-sub-reply: all assertions passed');
    } finally {
        if (hadReg) fs.writeFileSync(regFile, regBackup);
        else { try { fs.unlinkSync(regFile); } catch {} }
    }
})().catch(e => { console.error(e); process.exit(1); });
