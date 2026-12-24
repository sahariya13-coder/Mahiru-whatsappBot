'use strict';
/* Owner-exempt regression (Msk 2026-12-17 screenshot: antibot
 * owner-ke warn 1/3, 2/3 disilo). Rule: auto-moderation /
 * punishment kokhonoi Bot Owner / sudo-r upor cholbe na —
 * antibot, antilink, antitag, antibadword, anticall/callblock,
 * pmblocker, antidelete/antiedit report, warn, kick, ban, fban,
 * shadow/report approve. Sub-e sub-owner + oi slot-er sudo-o bad,
 * main owner sob bot-ei bad. Notun auto-mod command-eo
 * lib/ownerExempt check korte hobe. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.MAHIRU_SUB_SUDO_FILE = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), 'ownerexempt-')), 'subbot-sudo.json');

// Local clone-e node_modules nai thakte pare — antilink-er baileys
// import-ta stub (shudhu isJidGroup lage).
const Module = require('module');
const origLoad = Module._load;
Module._load = function (request, ...rest) {
    if (request === 'dotenv') return { config: () => ({}) };
    if (request === '@whiskeysockets/baileys') {
        return {
            isJidGroup: (j) => String(j || '').endsWith('@g.us'),
            jidDecode: (jid) => {
                const [userPart, server] = String(jid || '').split('@');
                if (!userPart || !server) return undefined;
                const [user, device] = userPart.split(':');
                return { user, server, ...(device ? { device: Number(device) } : {}) };
            },
            jidEncode: (user, server, device) =>
                `${user}${device !== undefined && device !== null ? ':' + device : ''}@${server}`,
        };
    }
    return origLoad.call(this, request, ...rest);
};

const ROOT = path.join(__dirname, '..');
const settings = require('../settings');
const OWNER = settings.botOwnerNumber + '@s.whatsapp.net';
const OWNER_LID = '999000111222333@lid';
const NORMAL = '8801000000001@s.whatsapp.net';
const NORMAL2 = '8801000000002@s.whatsapp.net';
const ADMIN = '8801000000003@s.whatsapp.net';
const BOT = '8801000000099@s.whatsapp.net';
const GROUP = '120363000000000001@g.us';

// Data file backup/restore — test asol data noshto korbe na.
const DATA_FILES = ['antibot.local.json', 'userGroupData.local.json',
    'warnings.json', 'banned.json', 'federation.json', 'callblocker.json']
    .map(f => path.join(ROOT, 'data', f));
const backup = new Map(DATA_FILES.map(f => [f, fs.existsSync(f) ? fs.readFileSync(f) : null]));
function restoreData() {
    for (const [f, content] of backup) {
        try {
            if (content === null) { if (fs.existsSync(f)) fs.unlinkSync(f); }
            else fs.writeFileSync(f, content);
        } catch {}
    }
}

function mockSock(extra = {}) {
    const sent = [], removed = [], rejected = [];
    const participants = [
        { id: BOT, admin: 'admin' },
        { id: ADMIN, admin: 'admin' },
        { id: OWNER }, { id: NORMAL }, { id: NORMAL2 },
    ];
    return {
        sent, removed, rejected,
        user: { id: BOT.replace('@', ':1@'), lid: '888000111222333@lid' },
        contacts: {}, store: { contacts: {}, chats: {} },
        groupMetadata: async () => ({ subject: 'Test Group', participants }),
        sendMessage: async (jid, payload) => { sent.push({ jid, payload }); return { key: { id: 'x' } }; },
        groupParticipantsUpdate: async (jid, users, action) => { removed.push({ jid, users, action }); return []; },
        rejectCall: async (id, jid) => { rejected.push({ id, jid }); },
        updateBlockStatus: async () => {},
        decodeJid: (j) => String(j || '').replace(/:\d+(?=@)/, ''),
        ...extra,
    };
}
const msg = (participant, extraKey = {}, message = { conversation: 'hi' }) => ({
    key: { remoteJid: GROUP, participant, id: 'BAE5' + 'A'.repeat(12), fromMe: false, ...extraKey },
    message, pushName: 'Tester',
});

(async () => {
    try {
        const exempt = require('../lib/ownerExempt');
        const subSudo = require('../lib/subSudo');
        const main = mockSock();
        const sub = mockSock({ __mahiruBotKind: 'sub', __mahiruSlot: 3 });
        subSudo.addSubSudo(3, NORMAL2);

        // Helper: owner PN / LID+PN / fromMe / bot nije bad, normal na
        assert(await exempt.isAutoModExempt(main, OWNER, GROUP, msg(OWNER)), 'owner PN bad na');
        assert(await exempt.isAutoModExempt(main, OWNER_LID, GROUP,
            msg(OWNER_LID, { participantAlt: OWNER })), 'owner LID+PN bad na');
        assert(await exempt.isAutoModExempt(main, NORMAL, GROUP,
            { key: { remoteJid: GROUP, participant: NORMAL, fromMe: true } }), 'fromMe bad na');
        assert(await exempt.isExemptTarget(main, BOT, GROUP), 'bot nije bad na');
        assert(!(await exempt.isAutoModExempt(main, NORMAL, GROUP, msg(NORMAL))), 'normal user bad hoye gelo');
        assert(!(await exempt.isExemptTarget(main, NORMAL, GROUP)), 'normal target bad hoye gelo');
        // Sub: main owner, sub-owner (paired number), sub sudo bad; onno sub-er sudo na
        assert(await exempt.isAutoModExempt(sub, OWNER, GROUP, msg(OWNER)), 'sub-e main owner bad na');
        assert(await exempt.isAutoModExempt(sub, BOT, GROUP, msg(BOT)), 'sub-owner bad na');
        assert(await exempt.isAutoModExempt(sub, NORMAL2, GROUP, msg(NORMAL2)), 'sub sudo bad na');
        const subOther = mockSock({ __mahiruBotKind: 'sub', __mahiruSlot: 4 });
        assert(!(await exempt.isAutoModExempt(subOther, NORMAL2, GROUP, msg(NORMAL2))),
            'onno sub-e sudo bad hoye gelo');

        // Antibot: owner warn pabe na, normal bot-user pabe
        const antibotFile = path.join(ROOT, 'data', 'antibot.local.json');
        fs.mkdirSync(path.dirname(antibotFile), { recursive: true });
        fs.writeFileSync(antibotFile, JSON.stringify({ [GROUP]: { enabled: true, action: 'warn' } }));
        const antibot = require('../commands/antibot');
        let sock = mockSock();
        assert.strictEqual(await antibot.handleAntibotDetection(sock, msg(OWNER)), false,
            'antibot owner-ke dhoreche');
        assert.strictEqual(sock.sent.length, 0, 'antibot owner-ke message/delete pathiyeche');
        sock = mockSock();
        assert.strictEqual(await antibot.handleAntibotDetection(sock,
            msg(NORMAL, { id: 'BAE5' + 'B'.repeat(12) })), true, 'antibot normal bot-user dhore nai');
        assert(sock.sent.some(s => s.payload.delete), 'antibot normal message delete na');
        assert(sock.sent.some(s => /সতর্ক/.test(s.payload.text || '')), 'antibot normal warn na');

        // Antilink / antitag / antibadword config
        const ugFile = path.join(ROOT, 'data', 'userGroupData.local.json');
        const ug = fs.existsSync(ugFile) ? JSON.parse(fs.readFileSync(ugFile, 'utf8')) : {};
        ug.antilink = { ...(ug.antilink || {}), [GROUP]: { enabled: true, action: 'delete' } };
        ug.antitag = { ...(ug.antitag || {}), [GROUP]: { enabled: true, action: 'kick' } };
        ug.antibadword = { ...(ug.antibadword || {}), [GROUP]: { enabled: true, action: 'kick' } };
        fs.writeFileSync(ugFile, JSON.stringify(ug, null, 2));

        const { Antilink } = require('../lib/antilink');
        sock = mockSock();
        await Antilink(msg(OWNER, {}, { conversation: 'dekho https://example.com/x' }), sock);
        assert.strictEqual(sock.sent.length, 0, 'antilink owner-er link delete koreche');
        sock = mockSock();
        await Antilink(msg(NORMAL, {}, { conversation: 'dekho https://example.com/x' }), sock);
        assert(sock.sent.some(s => s.payload.delete), 'antilink normal link delete na');

        const { handleTagDetection } = require('../commands/antitag');
        const tagMsg = (p) => msg(p, {}, { extendedTextMessage: {
            text: '@1 @2 @3 @4 @5',
            contextInfo: { mentionedJid: [NORMAL, NORMAL2, ADMIN, BOT, OWNER] } } });
        sock = mockSock();
        await handleTagDetection(sock, GROUP, tagMsg(OWNER), OWNER);
        assert.strictEqual(sock.sent.length + sock.removed.length, 0, 'antitag owner-ke dhoreche');
        sock = mockSock();
        await handleTagDetection(sock, GROUP, tagMsg(NORMAL), NORMAL);
        assert(sock.removed.length > 0, 'antitag normal tagall kick na');

        const { handleBadwordDetection } = require('../lib/antibadword');
        sock = mockSock();
        await handleBadwordDetection(sock, GROUP, msg(OWNER), 'fuck', OWNER);
        assert.strictEqual(sock.sent.length + sock.removed.length, 0, 'antibadword owner-ke dhoreche');
        sock = mockSock();
        await handleBadwordDetection(sock, GROUP, msg(NORMAL), 'fuck', NORMAL);
        assert(sock.sent.some(s => s.payload.delete), 'antibadword normal delete na');

        // Warn / kick / ban: owner target na, normal target hya
        const warnCommand = require('../commands/warn');
        sock = mockSock();
        await warnCommand(sock, GROUP, ADMIN, [OWNER], msg(ADMIN));
        assert(sock.sent.some(s => /Owner\/Sudo-কে warn/.test(s.payload.text || '')), 'warn owner refusal nai');
        sock = mockSock();
        await warnCommand(sock, GROUP, ADMIN, [NORMAL], msg(ADMIN));
        assert(sock.sent.some(s => /WARNING/.test(s.payload.text || '')), 'warn normal kaj na');

        const kickCommand = require('../commands/kick');
        sock = mockSock();
        await kickCommand(sock, GROUP, ADMIN, [OWNER], msg(ADMIN));
        assert.strictEqual(sock.removed.length, 0, 'kick owner-ke ber koreche');
        sock = mockSock();
        await kickCommand(sock, GROUP, ADMIN, [OWNER, NORMAL], msg(ADMIN));
        assert.deepStrictEqual(sock.removed[0]?.users, [NORMAL], 'kick mixed list-e owner roye geche');

        const banCommand = require('../commands/ban');
        const banMsg = (target) => ({ key: { remoteJid: GROUP, participant: ADMIN, fromMe: false },
            message: { extendedTextMessage: { text: '.ban', contextInfo: { mentionedJid: [target] } } } });
        sock = mockSock();
        await banCommand(sock, GROUP, banMsg(OWNER));
        assert(sock.sent.some(s => /Owner\/Sudo-কে ban/.test(s.payload.text || '')), 'ban owner refusal nai');
        sock = mockSock();
        await banCommand(sock, GROUP, banMsg(NORMAL));
        assert(sock.sent.some(s => /নিষিদ্ধ করা হয়েছে/.test(s.payload.text || '')), 'ban normal kaj na');

        // Federation ban: list-e owner thakleo join-e kick na, normal kick
        const fed = require('../lib/federationBan');
        fed.addBan(OWNER, 'Owner', 'test'); fed.addBan(NORMAL, 'Normal', 'test');
        sock = mockSock();
        const kicked = await fed.enforceOnJoin(sock, GROUP, [OWNER, NORMAL]);
        assert.deepStrictEqual(kicked, [NORMAL], 'fban join-e owner kick / normal baki');
        assert.deepStrictEqual(await fed.kickFromAllGroups(sock, OWNER),
            { kicked: 0, present: 0, groups: 0 }, 'fban kickFromAllGroups owner bad na');

        // Anticall smart blocker: owner call reject na
        const callBlocker = require('../lib/callBlocker');
        callBlocker.setCallBlocker(true);
        sock = mockSock();
        assert.strictEqual(await callBlocker.handleIncomingCall(sock,
            [{ id: 'c1', from: OWNER, status: 'offer' }]), false, 'callblock owner call dhoreche');
        assert.strictEqual(sock.rejected.length, 0, 'callblock owner call reject koreche');
        callBlocker.setCallBlocker(false);

        // Wiring asserts: baki jayga gulo (behavioral test bhari)
        const src = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
        const wiring = [
            ['commands/antibot.js', 'ownerExempt'],
            ['lib/antilink.js', 'ownerExempt'],
            ['commands/antitag.js', 'ownerExempt'],
            ['lib/antibadword.js', 'ownerExempt'],
            ['lib/callBlocker.js', 'ownerExempt'],
            ['index.js', 'ownerExempt'],
            ['commands/antidelete.js', 'ownerExempt'],
            ['commands/warn.js', 'ownerExempt'],
            ['commands/kick.js', 'ownerExempt'],
            ['commands/ban.js', 'ownerExempt'],
            ['lib/federationBan.js', 'ownerExempt'],
            ['lib/features1215.js', 'ownerExempt'],
            ['lib/features2815.js', 'ownerExempt'],
        ];
        for (const [f, needle] of wiring) assert(src(f).includes(needle), f + ' owner-exempt wiring nai');
        // Sub anticall ektai call handler (2026-12-24 duplicate sorano)
        assert.strictEqual((src('lib/subBots.js').match(/sock\.ev\.on\('call'/g) || []).length, 1,
            'sub-e duplicate call handler roye geche');
        assert((src('lib/subBots.js').match(/ownerExempt/g) || []).length >= 1,
            'sub anticall handler-e owner bad na');
        // Antidelete + antiedit duita jaygay
        assert.strictEqual((src('commands/antidelete.js').match(/ownerExempt/g) || []).length, 2,
            'antidelete/antiedit duitay owner bad na');
        // main.js: pmblocker owner bad + banned gate owner bad + fban target bad
        const mainSrc = src('main.js');
        assert(mainSrc.includes('!senderIsOwnerOrSudo && !/^\\.mode'), 'pmblocker owner bad na');
        assert(mainSrc.includes('!senderIsOwnerOrSudo && isBanned(senderId)'), 'banned gate owner bad na');
        assert(mainSrc.includes('isExemptTarget(sock, targetJid, chatId)'), 'fban target owner bad na');
        // Age thekei thik chilo: antispam/duplicate + guard
        assert(src('commands/groupFeatures5.js').includes('ctx?.isOwnerOrSudo'),
            'antispam owner exempt hariye geche');
        assert(src('commands/chatbot.js').includes('!isGroup && !isVip'),
            'guard owner exempt hariye geche');

        console.log('check-owner-automod-exempt OK');
    } finally {
        restoreData();
    }
})().catch((e) => { restoreData(); console.error(e); process.exit(1); });
