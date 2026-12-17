'use strict';
// Per-sub-bot sudo (Msk 2026-12-14 21:10): sub owner nijer bot-er
// alada sudo add/remove/list; sub sudo shudhu oi bot-ei, main/onno
// sub-e na; system command sub sudo diyeo cholbe na.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.MAHIRU_SUB_SUDO_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'subsudo-')), 'subbot-sudo.json');
const ROOT = path.join(__dirname, '..');
const subSudo = require('../lib/subSudo');
const sys = require('../lib/systemCommands');
const isOwnerOrSudo = require('../lib/isOwner');
const tg = require('../lib/telegramControl');

const SUDO = '8801000000001@s.whatsapp.net';
const OTHER = '8801000000002@s.whatsapp.net';
const sub1 = { __mahiruBotKind: 'sub', __mahiruSlot: 1, user: { id: '8801000000099:1@s.whatsapp.net' } };
const sub2 = { __mahiruBotKind: 'sub', __mahiruSlot: 2, user: { id: '8801000000088:1@s.whatsapp.net' } };
const main = { __mahiruBotKind: 'main' };
const msgFrom = (jid) => ({ key: { remoteJid: '120363000000000000@g.us', participant: jid } });

(async () => {
    // Add/list/remove isolation
    assert(subSudo.addSubSudo(1, SUDO));
    assert.deepStrictEqual(subSudo.listSubSudo(1), [SUDO]);
    assert.deepStrictEqual(subSudo.listSubSudo(2), [], 'onno slot-e leak na');
    assert(subSudo.isSubSudo(1, SUDO));
    assert(!subSudo.isSubSudo(2, SUDO), 'sub sudo onno sub-e na');
    assert(!subSudo.isSubSudo(1, OTHER));

    // Privilege: oi sub-e hya, onno sub/main-e na
    assert(await isOwnerOrSudo(SUDO, sub1, '120363000000000000@g.us', msgFrom(SUDO)), 'nijer sub-e sudo privilege');
    assert(!(await isOwnerOrSudo(SUDO, sub2, '120363000000000000@g.us', msgFrom(SUDO))), 'onno sub-e privilege na');
    assert(!(await isOwnerOrSudo(SUDO, main, SUDO, msgFrom(SUDO))), 'main-e sub sudo privilege na');
    // Sub owner (paired number) nijer bot-e privileged, onno sub-e na
    const ownerJid = '8801000000099@s.whatsapp.net';
    assert(await isOwnerOrSudo(ownerJid, sub1, '120363000000000000@g.us', msgFrom(ownerJid)), 'sub owner nijer bot-e');
    assert(!(await isOwnerOrSudo(ownerJid, sub2, '120363000000000000@g.us', msgFrom(ownerJid))), 'sub owner onno bot-e na');
    // isSudoForSock scope
    assert(await subSudo.isSudoForSock(sub1, SUDO));
    assert(!(await subSudo.isSudoForSock(sub2, SUDO)));
    assert(!(await subSudo.isSudoForSock(main, SUDO)), 'main global list-e sub sudo nai');

    // .sudo sub-e cholbe (nijer list), system command tokhono bondho
    assert(!sys.blockedOnSub(sub1, '.sudo add'), '.sudo sub-e allowed');
    assert(!sys.blockedOnSub(sub1, '.adm list'), '.adm sub-e allowed');
    for (const cmd of ['.update', '.restart', '.eval 1', '.exec ls', '.addowner', '.backup', '.clearsession']) {
        assert(sys.blockedOnSub(sub1, cmd), 'system sub sudo diyeo bondho: ' + cmd);
    }
    // sudo.js: sub scope + canManage gate (sub sudo nije manage parbe na)
    const sudoJs = fs.readFileSync(path.join(ROOT, 'commands/sudo.js'), 'utf8');
    assert(sudoJs.includes('listSubSudo(slot)') && sudoJs.includes('addSubSudo(slot, jid)'), 'sudo.js slot scope');
    assert(sudoJs.includes('isSubBotOwnerSender'), 'sudo.js sub owner gate');
    // main.js/ban scoped sudo; antilink ownerExempt diye (owner+scoped
    // sudo duitai bad, Msk 2026-12-17)
    for (const f of ['main.js', 'commands/ban.js', 'commands/unban.js']) {
        assert(fs.readFileSync(path.join(ROOT, f), 'utf8').includes('isSudoForSock'), f + ' scoped sudo');
    }
    assert(fs.readFileSync(path.join(ROOT, 'lib/antilink.js'), 'utf8').includes('ownerExempt'),
        'lib/antilink.js owner/sudo exempt');

    // Telegram: nijer slot allowed, onno slot/main sudo locked
    const allow = (a) => tg.isSubAdminActionAllowed(a, [1]);
    for (const a of ['subctx:1:sudo', 'subsudo:1', 'subsudoadd:1', 'subsudodel:1:0']) {
        assert(allow(a), 'Telegram nijer sudo allowed: ' + a);
    }
    for (const a of ['subctx:2:sudo', 'subsudo:2', 'subsudoadd:2', 'subsudodel:2:0', 'sudolist', 'addsudo', 'delsudo']) {
        assert(!allow(a), 'Telegram onno/main sudo locked: ' + a);
    }
    const tgJs = fs.readFileSync(path.join(ROOT, 'lib/telegramControl.js'), 'utf8');
    assert(tgJs.includes("'subctx:' + slot + ':sudo'"), 'sub home sudo button');
    assert(tgJs.includes("kind: 'sub-sudo-add', slot"), 'telegram add pending slot shoho');

    // Help: normal user nijer sudo item pabe, system note-e .sudo nai
    const help = require('../lib/telegramHelp');
    const normalText = JSON.stringify(help.helpTree('normal', []));
    assert(normalText.includes('আমার Bot Sudo'), 'normal help-e sudo item');
    assert(!normalText.includes('.restart, .sudo'), 'help-e .sudo system bola nai');

    // Remove
    assert(subSudo.removeSubSudo(1, SUDO));
    assert(!(await isOwnerOrSudo(SUDO, sub1, '120363000000000000@g.us', msgFrom(SUDO))), 'remove-er por privilege nai');
    assert(!subSudo.removeSubSudo(1, SUDO), 'na thakle remove false');

    subSudo.addSubSudo(2, OTHER);
    assert(subSudo.clearSubSudo(2), 'slot remove-e sudo clear');
    assert.deepStrictEqual(subSudo.listSubSudo(2), []);
    assert(fs.readFileSync(path.join(ROOT, 'lib/subBots.js'), 'utf8').includes('clearSubSudo(slot)'), 'removeSubBot sudo clear kore');
    console.log('check-sub-sudo: OK');
})().catch((e) => { console.error(e); process.exit(1); });
