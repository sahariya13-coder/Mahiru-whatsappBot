'use strict';
/* Giveaway Join tap-only (Msk 2026-12-15): native Poll vote = kono
 * message na, admin-only group-eo sobai join. Vote encrypt kore
 * handlePollVote diye join/leave + silent assert. */
const assert = require('assert'), crypto = require('crypto'), fs = require('fs'), path = require('path');
const Module = require('module');
const origLoad = Module._load;
Module._load = function (req, ...rest) {
    if (req === '@whiskeysockets/baileys') return {}; // nijer decrypt path test
    if (req.endsWith('lib/displayName')) return { formatUserLabel: async () => null };
    if (req.endsWith('lib/isAdmin')) return async () => ({ isSenderAdmin: true });
    return origLoad.call(this, req, ...rest);
};
const { runWithScope } = require('../lib/botScope');
const F = require('../lib/groupFeatures5');
const G = require('../commands/groupFeatures5');

function encryptVote(secret, pollMsgId, creator, voter, optionName) {
    const sign = Buffer.concat([Buffer.from(pollMsgId), Buffer.from(creator),
        Buffer.from(voter), Buffer.from('Poll Vote'), Buffer.from([1])]);
    const key0 = crypto.createHmac('sha256', Buffer.alloc(32)).update(secret).digest();
    const decKey = crypto.createHmac('sha256', key0).update(sign).digest();
    const hash = crypto.createHash('sha256').update(optionName).digest();
    const plain = Buffer.concat([Buffer.from([0x0a, hash.length]), hash]);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', decKey, iv);
    cipher.setAAD(Buffer.from(`${pollMsgId}\0${voter}`));
    const enc = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
    return { encPayload: enc, encIv: iv };
}

(async () => {
    await runWithScope('sub:97', async () => {
        const chat = '777@g.us';
        const sent = [];
        const secret = crypto.randomBytes(32);
        const sock = {
            user: { id: '111:2@s.whatsapp.net', lid: '999:1@lid' },
            sendMessage: async (jid, content, opts) => {
                sent.push({ jid, content });
                if (content.poll) return { key: { id: 'POLLMSG1', remoteJid: jid },
                    message: { messageContextInfo: { messageSecret: secret } } };
                return { key: { id: 'M' + sent.length, remoteJid: jid } };
            },
        };
        // Start: ekta message-i — shudhu native poll, card nai,
        // barti lekha nai, End time line ache
        await G.startGiveaway(sock, chat, 'Paid file', 30, 'admin', null, 1);
        assert.strictEqual(sent.length, 1, 'ekta message-i: ' + JSON.stringify(sent));
        const pollSend = sent.find(s => s.content.poll);
        assert(/^🎁 Giveaway\n• Prize: Paid file\n• Winner: 1 জন\n⏰ End: \d{2}\/\d{2}\/\d{4}, \d{1,2}:\d{2} (AM|PM)$/.test(pollSend.content.poll.name),
            'exact format + End: ' + pollSend.content.poll.name);
        assert(!/tap|message|reply|admin-only/i.test(pollSend.content.poll.name), 'barti lekha nai');
        assert(pollSend, 'native poll pathano hoise');
        assert.deepStrictEqual(pollSend.content.poll.values, [G.GA_JOIN_OPTION, G.GA_NO_OPTION]);
        assert.strictEqual(pollSend.content.poll.selectableCount, 1);
        let ga = F.getCfg(chat).giveaway;
        assert.strictEqual(ga.joinMode, 'poll'); assert.strictEqual(ga.pollMsgId, 'POLLMSG1');
        assert(ga.pollSecret, 'poll secret save');

        // Vote Join: chupchap entry, group-e kono message na
        const voter = '555@lid';
        const voteMsg = (option) => ({
            key: { remoteJid: chat, participant: voter, id: 'V1' }, pushName: 'Voter',
            message: { pollUpdateMessage: {
                pollCreationMessageKey: { id: 'POLLMSG1', remoteJid: chat, fromMe: true },
                vote: encryptVote(secret, 'POLLMSG1', '999@lid', voter, option),
            } },
        });
        const before = sent.length;
        assert.strictEqual(await G.handlePollVote(sock, voteMsg(G.GA_JOIN_OPTION)), true);
        ga = F.getCfg(chat).giveaway;
        assert.strictEqual(ga.entries[voter], 'Voter', 'tap-e join');
        assert.strictEqual(sent.length, before, 'join-e kono message na');
        // Abar tap (already) — entry ekta-i, message nai
        await G.handlePollVote(sock, voteMsg(G.GA_JOIN_OPTION));
        assert.strictEqual(Object.keys(F.getCfg(chat).giveaway.entries).length, 1);
        assert.strictEqual(sent.length, before, 'abar tap-eo message na');
        // No option = leave, silent
        await G.handlePollVote(sock, voteMsg(G.GA_NO_OPTION));
        assert.strictEqual(Object.keys(F.getCfg(chat).giveaway.entries).length, 0, 'leave');
        assert.strictEqual(sent.length, before, 'leave-eo message na');

        // Prize Vault: text prize winner private-e, group-e na
        const rec = F.addPrize({ name: 'Paid file prize', type: 'text', text: 'SECRET-PRIZE-TEXT' });
        assert.strictEqual(F.listPrizes().length, 1);
        await G.startGiveaway(sock, chat, 'Paid file', 0, 'admin', null, 1, rec.id);
        F.setCfg(chat, c => F.giveawayJoin(c, '555@lid', 'Voter'));
        const beforeEnd = sent.length;
        const endR = await G.endGiveaway(sock, chat, null, { telegramReport: false });
        assert.strictEqual(endR.prizeDelivered, 1, 'prize private deliver');
        const priv = sent.slice(beforeEnd).filter(x => x.jid === '555@lid');
        assert(priv.some(x => String(x.content.text || '').includes('SECRET-PRIZE-TEXT')), 'winner private prize');
        const grp = sent.slice(beforeEnd).filter(x => x.jid === chat);
        assert(grp.some(x => String(x.content.text || '').includes('Winner')), 'group winner broadcast');
        assert(!grp.some(x => String(x.content.text || '').includes('SECRET-PRIZE-TEXT')), 'prize group-e na');
        assert(F.deletePrize(rec.id) && F.listPrizes().length === 0, 'vault delete');

        // Prize file group-e na + caption (Msk live bug): nijer
        // fromMe join-e entry group JID na, purano group entry
        // thakleo prize private-e, caption file-er sathe.
        assert.strictEqual(G.personJid(sock, chat, { key: { remoteJid: chat, fromMe: true } }),
            '999@lid', 'fromMe entry nijer JID, group na');
        await G.startGiveaway(sock, chat, 'Paid file', 0, 'admin', null, 1);
        let jr; F.setCfg(chat, c => jr = F.giveawayJoin(c, chat, 'X'));
        assert.strictEqual(jr, 'bad', 'group JID entry reject');
        assert(!F.getCfg(chat).giveaway.entries[chat], 'group entry nai');
        const frec = F.addPrize({ name: 'File prize', type: 'file', mime: 'image/jpeg',
            fileName: 'p.jpg', caption: 'CAPTION-XYZ',
            data: Buffer.from('img').toString('base64') });
        assert.strictEqual(F.getPrize(frec.id).caption, 'CAPTION-XYZ', 'caption save');
        const b2 = sent.length;
        await G.deliverPrize(sock, chat, frec, 'Paid file');
        const d2 = sent.slice(b2);
        assert(d2.length && d2.every(x => x.jid !== chat), 'prize file group-e na');
        assert(d2.some(x => x.jid === '999@lid' && x.content.image &&
            String(x.content.caption || '').includes('CAPTION-XYZ')), 'caption shoho private');
        F.deletePrize(frec.id);

        // Fallback: poll fail hole quick_reply card, tap silent + delete try
        const sent2 = [];
        const sock2 = { user: { id: '111@s.whatsapp.net' },
            relayMessage: async () => { throw new Error('no relay'); },
            sendMessage: async (jid, content) => { sent2.push(content);
                if (content.poll) throw new Error('poll blocked');
                return { key: { id: 'X1', remoteJid: jid } }; } };
        await G.startGiveaway(sock2, chat, 'Prize2', 0, 'admin', null, 1);
        assert.strictEqual(F.getCfg(chat).giveaway.joinMode, 'button', 'fallback button mode');
        const tapMsg = { key: { remoteJid: chat, participant: '666@lid', id: 'TAP1' },
            pushName: 'Tapper',
            message: { interactiveResponseMessage: { body: { text: '🎁 Join' },
                nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id: '.giveaway join' }) } } } };
        const n2 = sent2.length;
        await G.handle(sock2, chat, '.giveaway join', '666@lid', tapMsg, { isOwnerOrSudo: false });
        assert.strictEqual(F.getCfg(chat).giveaway.entries['666@lid'], 'Tapper', 'fallback tap join');
        const after = sent2.slice(n2);
        assert.strictEqual(after.length, 1, 'tap-e shudhu delete, confirm na: ' + JSON.stringify(after));
        assert(after[0].delete && after[0].delete.id === 'TAP1', 'tap message delete try');
        fs.rmSync(path.join(__dirname, '..', 'data', 'sub-97'), { recursive: true, force: true });
    });
    // main.js poll vote hook + help wording
    const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    assert(main.includes('pollUpdateMessage') && main.includes('groupFeatures5.handlePollVote'), 'main poll hook');
    const cmd = fs.readFileSync(path.join(__dirname, '..', 'commands', 'groupFeatures5.js'), 'utf8');
    assert(!cmd.includes('reaction'), 'reaction system na');
    assert(cmd.includes('100 * 1024 * 1024') && cmd.includes('WhatsApp limit 100 MB'), 'WA prize 100MB');
    const tg = fs.readFileSync(path.join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');
    assert(tg.includes('20 * 1024 * 1024') && tg.includes('Telegram bot limit 20 MB'), 'TG prize 20MB');
    assert(tg.includes('caption: msg.caption'), 'TG prize caption save');
    console.log('check-giveaway-tap OK');
})().catch(e => { console.error(e); process.exit(1); });
