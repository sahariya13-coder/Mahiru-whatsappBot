'use strict';
/* Giveaway Prize select file + members hide + prize delete
 * (Msk 2026-12-15): select/text step-e file -> Vault add + select,
 * poll hideParticipantName, group list shudhu songkhya, prize
 * delivery sofol hoile Vault delete, fail hoile thakbe. */
const assert = require('assert'), crypto = require('crypto'), fs = require('fs'), path = require('path');
const Module = require('module');
const origLoad = Module._load;
Module._load = function (req, ...rest) {
    if (req === '@whiskeysockets/baileys') return {};
    if (req.endsWith('lib/displayName')) return { formatUserLabel: async () => null };
    if (req.endsWith('lib/isAdmin')) return async () => ({ isSenderAdmin: true });
    return origLoad.call(this, req, ...rest);
};
const tc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');
const cmd = fs.readFileSync(path.join(__dirname, '..', 'commands', 'groupFeatures5.js'), 'utf8');
// Prize select/text step file -> Vault
for (const k of ["'giveaway-select'", "'giveaway-prize'", "'giveaway-time'", "'giveaway-winners'",
    'giveaway-select-file-added', 'giveaway:selprize:', 'vaultPrizeId',
    'file/media এখানেই পাঠাও', 'এই Prize দিয়া Start'])
    assert(tc.includes(k), 'select file: ' + k);
assert(!tc.includes('Prize file রাখতে Prize Vault → Prize Add'), 'purano blocked lekha nai');
// Rich wrapping: word majhkhane kata na
assert(tc.includes('lastIndexOf'), 'word boundary split');
assert(!tc.includes('t.slice(0, 60)'), 'slice(0,60) title kata nai');
// Poll hide + list count-only + prize delete
for (const k of ['hideParticipantName: true', 'pollCreationMessageV3', 'pollHidden',
    'কে Join করছে group-এ দেখানো হয় না', 'F.deletePrize(item.id)',
    'prizeDeleted', 'delete হয় নাই — retry'])
    assert(cmd.includes(k), 'hide/delete: ' + k);

const { runWithScope } = require('../lib/botScope');
const F = require('../lib/groupFeatures5');
const G = require('../commands/groupFeatures5');

(async () => {
    await runWithScope('sub:98', async () => {
        const chat = '888@g.us';
        const secret = crypto.randomBytes(32);
        const sent = [];
        let failPrivate = false;
        const sock = {
            user: { id: '111:2@s.whatsapp.net', lid: '999:1@lid' },
            sendMessage: async (jid, content) => {
                if (failPrivate && !jid.endsWith('@g.us')) throw new Error('private fail');
                sent.push({ jid, content });
                if (content.poll) return { key: { id: 'POLL98', remoteJid: jid },
                    message: { messageContextInfo: { messageSecret: secret } } };
                return { key: { id: 'M' + sent.length, remoteJid: jid } };
            },
        };
        // Prize delivery sofol -> Vault entry + disk file delete
        const rec = F.addPrize({ name: 'Paid file', type: 'file', mime: 'text/plain',
            caption: 'cap', fileName: 'paid.txt', data: Buffer.from('prize-data').toString('base64') });
        const fp = F.prizeFilePath(rec);
        assert(fs.existsSync(fp), 'prize file disk-e ache');
        await G.startGiveaway(sock, chat, 'Paid file', 0, 'admin', null, 1, rec.id);
        const pollSend = sent.find(s => s.content.poll);
        assert(pollSend && pollSend.content.poll.hideParticipantName === true, 'poll hide field');
        F.setCfg(chat, c => F.giveawayJoin(c, '555@s.whatsapp.net', 'WinnerName'));
        // Group list: shudhu songkhya, naam na
        sent.length = 0;
        await G.handle(sock, chat, '.giveaway list', '555@s.whatsapp.net',
            { key: { remoteJid: chat, participant: '555@s.whatsapp.net' }, pushName: 'WinnerName' }, {});
        const listText = sent.map(s => s.content.text || '').join('\n');
        assert(listText.includes('1 জন'), 'list songkhya: ' + listText);
        assert(!listText.includes('WinnerName'), 'list-e naam nai');
        const r = await G.endGiveaway(sock, chat, null, { telegramReport: false });
        assert.strictEqual(r.prizeDelivered, 1);
        assert.strictEqual(r.prizeDeleted, true, 'delivery sofol -> delete');
        assert(!F.getPrize(rec.id), 'Vault entry delete');
        assert(!fs.existsSync(fp), 'disk file delete');

        // Delivery fail -> prize thakbe, delete na
        const rec2 = F.addPrize({ name: 'Paid2', type: 'file', mime: 'text/plain',
            fileName: 'p2.txt', data: Buffer.from('x').toString('base64') });
        const fp2 = F.prizeFilePath(rec2);
        await G.startGiveaway(sock, chat, 'Paid2', 0, 'admin', null, 1, rec2.id);
        F.setCfg(chat, c => F.giveawayJoin(c, '666@s.whatsapp.net', 'Two'));
        failPrivate = true;
        const r2 = await G.endGiveaway(sock, chat, null, { telegramReport: false });
        assert.strictEqual(r2.prizeFailed, 1);
        assert.strictEqual(r2.prizeDeleted, false, 'fail hoile delete na');
        assert(F.getPrize(rec2.id), 'Vault-e prize ache retry-r jonno');
        assert(fs.existsSync(fp2), 'disk file ache');
        F.deletePrize(rec2.id);
        console.log('check-giveaway-prize-select: PASS');
    });
})().catch(e => { console.error(e); process.exit(1); });
