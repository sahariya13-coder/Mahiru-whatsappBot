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
    // Test slot clean, kintu asol data thakle muche na — soriye rekhe seshe ferot
    const slotDir = path.join(__dirname, '..', 'data', 'sub-97');
    const slotBak = slotDir + '.test-bak-' + process.pid;
    if (fs.existsSync(slotDir)) fs.renameSync(slotDir, slotBak);
    process.on('exit', () => {
        fs.rmSync(slotDir, { recursive: true, force: true });
        if (fs.existsSync(slotBak)) fs.renameSync(slotBak, slotDir);
    });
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
        assert(/^🎁 Giveaway\n• Prize: Paid file\n• Winner: 1 জন\n⏰ End: \d{1,2} [A-Z][a-z]{2} \d{4}, \d{1,2}:\d{2} (AM|PM)$/.test(pollSend.content.poll.name),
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
        await G.cancelGiveaway(sock, chat, null); // prothom-ta choloman chilo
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
        assert(endR.prizeDeleted && !F.getPrize(rec.id) && F.listPrizes().length === 0, 'delivery sofol -> vault auto delete');

        // File prize + caption: winner LID entry, alt phone JID-te
        // private document jabe obhinondon+caption soho, group-e na
        const frec = F.addPrize({ name: 'File prize', type: 'file', mime: 'application/zip',
            fileName: 'prize.zip', caption: 'SECRET-CAPTION',
            data: Buffer.from('prize-bytes').toString('base64') });
        assert.strictEqual(F.getPrize(frec.id).caption, 'SECRET-CAPTION', 'caption save');
        await G.startGiveaway(sock, chat, 'File prize', 0, 'admin', null, 1, frec.id);
        F.setCfg(chat, c => F.giveawayJoin(c, '555@lid', 'Voter', '8801000000000@s.whatsapp.net'));
        const beforeFile = sent.length;
        const fileR = await G.endGiveaway(sock, chat, null, { telegramReport: false });
        assert.strictEqual(fileR.prizeDelivered, 1, 'file prize deliver');
        const filePriv = sent.slice(beforeFile).filter(x => x.jid === '8801000000000@s.whatsapp.net');
        assert(filePriv.some(x => x.content.document &&
            String(x.content.caption || '').includes('অভিনন্দন') &&
            String(x.content.caption || '').includes('SECRET-CAPTION')),
            'winner inbox-e obhinondon + file + caption: ' + JSON.stringify(filePriv));
        const fileGrp = sent.slice(beforeFile).filter(x => x.jid === chat);
        assert(!fileGrp.some(x => x.content.document ||
            JSON.stringify(x.content).includes('SECRET-CAPTION')), 'prize file/caption group-e na');
        assert(fileR.prizeDeleted && !F.getPrize(frec.id), 'file prize delivery -> auto delete');

        // Guard: winner JID group JID hole prize group-e jabe na, fail report count
        const grec = F.addPrize({ name: 'Guard prize', type: 'text', text: 'GUARD-SECRET' });
        await G.startGiveaway(sock, chat, 'Guard prize', 0, 'admin', null, 1, grec.id);
        F.setCfg(chat, c => F.giveawayJoin(c, chat, 'BadEntry'));
        const beforeGuard = sent.length;
        const guardR = await G.endGiveaway(sock, chat, null, { telegramReport: false });
        assert.strictEqual(guardR.prizeFailed, 1, 'group JID guard fail');
        assert.strictEqual(guardR.prizeDelivered, 0, 'group-e prize deliver na');
        assert(!sent.slice(beforeGuard).some(x =>
            JSON.stringify(x.content).includes('GUARD-SECRET')), 'guard: prize kothao group-e na');
        F.deletePrize(grec.id);

        // Vault prize na thakleo winner private-e obhinondon jabe
        await G.startGiveaway(sock, chat, 'Name only', 0, 'admin', null, 1);
        F.setCfg(chat, c => F.giveawayJoin(c, '8801000000001@s.whatsapp.net', 'Solo'));
        const beforeSolo = sent.length;
        const soloR = await G.endGiveaway(sock, chat, null, { telegramReport: false });
        assert.strictEqual(soloR.prizeDelivered, 1, 'congrats deliver');
        assert(sent.slice(beforeSolo).some(x => x.jid === '8801000000001@s.whatsapp.net' &&
            String(x.content.text || '').includes('অভিনন্দন')), 'winner inbox-e obhinondon');

        // Fallback: poll fail hole quick_reply card, tap silent + delete try
        const sent2 = [];
        const sock2 = { user: { id: '111@s.whatsapp.net' },
            relayMessage: async () => { throw new Error('no relay'); },
            sendMessage: async (jid, content) => { sent2.push(content);
                if (content.poll) throw new Error('poll blocked');
                return { key: { id: 'X1', remoteJid: jid } }; } };
        // Audit: choloman giveaway overwrite hobe na
        await G.startGiveaway(sock2, chat, 'Paid file', 0, 'admin', null, 1);
        const ow = await G.startGiveaway(sock2, chat, 'Overwrite', 0, 'admin', null, 1);
        assert.strictEqual(ow.alreadyOpen, true, 'overwrite block');
        assert.strictEqual(F.getCfg(chat).giveaway.prize, 'Paid file', 'entry/prize okkhoto');
        await G.cancelGiveaway(sock2, chat, null);
        const cx = await G.cancelGiveaway(sock2, chat, null);
        assert.strictEqual(cx.alreadyEnded, true, 'double cancel guard');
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
        // Audit: double end-e abar broadcast/delivery na, join dedupe
        F.setCfg(chat, c => { F.giveawayJoin(c, '555@lid', 'Dup', '880555@s.whatsapp.net'); });
        const dupR = F.setCfg(chat, c => F.giveawayJoin(c, '880555@s.whatsapp.net', 'Dup', ''));
        assert.strictEqual(Object.keys(F.getCfg(chat).giveaway.entries).filter(k => k.includes('555')).length, 1, 'LID/PN dedupe');
        const e1 = await G.endGiveaway(sock2, chat, null);
        const nEnd = sent2.length;
        const e2 = await G.endGiveaway(sock2, chat, null);
        assert.strictEqual(e2.alreadyEnded, true, 'double end guard');
        assert.strictEqual(sent2.length, nEnd, 'double end-e kichu jay na');
        fs.rmSync(path.join(__dirname, '..', 'data', 'sub-97'), { recursive: true, force: true });
    });
    // main.js poll vote hook + help wording
    const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    assert(main.includes('pollUpdateMessage') && main.includes('groupFeatures5.handlePollVote'), 'main poll hook');
    const cmd = fs.readFileSync(path.join(__dirname, '..', 'commands', 'groupFeatures5.js'), 'utf8');
    assert(!cmd.includes('reaction'), 'reaction system na');
    assert(cmd.includes('WA_MAX_BYTES') && cmd.includes('WhatsApp limit 2GB'), 'WA prize 2GB file rule');
    const tg = fs.readFileSync(path.join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');
    assert(tg.includes('20 * 1024 * 1024') && tg.includes('Telegram bot limit 20 MB'), 'TG prize 20MB');
    assert(tg.includes('caption: msg.caption'), 'TG vault caption save');
    assert(cmd.includes('mediaMsg.caption'), 'WA vault caption save');
    assert(tg.includes('giveaway-vault-name') && tg.includes('giveaway-media-blocked'), 'TG vault media group-e na');
    assert(tg.includes('deletePrize(delId)') && tg.includes('x.id === sel'), 'vault delete/select by id');
    assert(cmd.includes('rearmGiveawayTimers'), 'timer rearm');
    console.log('check-giveaway-tap OK');
})().catch(e => { console.error(e); process.exit(1); });
