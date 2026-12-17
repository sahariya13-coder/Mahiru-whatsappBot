'use strict';
// Main/sub parity (Msk 2026-12-14): joruri feature sub owner nijer
// bot-e pabe (Inbox/Toggles/Mode/Extra), pairing duplicate na,
// system/global jinish na, onner bot locked, .pair kaj kore.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const tg = require('../lib/telegramControl');
const settings = require('../lib/subBotSettings');
const inbox = require('../lib/telegramInbox');
const pair = require('../lib/subPairCommand');

// Home keyboard: own sub home-e joruri screen gula ache
// Sub home main-er moto category sajano (Msk 2026-12-17): home-e
// category row, feature gula category-r bhitore 2ta kore button.
const ownHome = tg.subHomeKeyboard(3, true).inline_keyboard;
assert.strictEqual(ownHome.length, 5, 'sub home 4 category + Help');
assert(ownHome[0][0].text.includes('Status & Info') && ownHome[1][0].text.includes('WhatsApp')
    && ownHome[2][0].text.includes('Control') && ownHome[3][0].text.includes('Bots & Backup')
    && ownHome[4][0].callback_data === 'help', 'main-er moto category order');
const own = tg.subHomeCats(3, true).flatMap(c => c[2].map(([, a]) => a));
const waCat = tg.subCatKeyboard(3, true, 'whatsapp');
assert(waCat.keyboard.inline_keyboard[0].length === 2, 'category-te 2ta kore button');
assert(waCat.keyboard.inline_keyboard.at(-1)[0].callback_data === 'subctx:3:menu', 'Back sub home-e');
assert(tg.isSubAdminActionAllowed('subctx:3:cat-whatsapp', [3])
    && !tg.isSubAdminActionAllowed('subctx:4:cat-whatsapp', [3]), 'cat nijer slot-ei');
for (const t of ['inbox', 'groups', 'wa', 'broadcast', 'profile', 'toggles', 'mode', 'extra']) {
    assert(own.includes(`subctx:3:${t}`), 'own home missing ' + t);
}
assert(own.includes('mybackup:3') && own.includes('subpairmode:3'), 'backup/pairmode thakbe');

// Allowlist: nijer slot cholbe, onner slot na, system na
const allow = (a) => tg.isSubAdminActionAllowed(a, [3]);
for (const a of ['subctx:3:inbox', 'subctx:3:toggles', 'subctx:3:mode', 'subctx:3:extra',
    'inbox', 'inboxchat:0', 'toggles', 'togcat:chat', 'tg:chatbot:chat', 'gtoggles', 'gp:0', 'gf:0:welcome',
    'mode', 'mode_group', 'mode_inbox', 'x:menu', 'x:cat:chat', 'x:contacts:0', 'x:sched', 'x:fun']) {
    assert(allow(a), 'allowed howa uchit: ' + a);
}
for (const a of ['subctx:4:inbox', 'subctx:4:toggles', 'x:backupmenu', 'x:subcontrol',
    'x:healthalert', 'x:ramalert', 'x:language', 'update', 'restart', 'logs', 'owner', 'chanwa', 'pair']) {
    assert(!allow(a), 'locked thaka uchit: ' + a);
}

// Per-bot mode/toggle: sub setting main global bodlay na (file alada)
const before = fs.existsSync(settings.FILE) ? fs.readFileSync(settings.FILE, 'utf8') : null;
try {
    settings.setMode(99, { groupMode: 'private', inboxMode: 'public' });
    assert.strictEqual(settings.getMode(99, { groupMode: 'public', inboxMode: 'private' }).groupMode, 'private');
    assert.strictEqual(settings.getMode(98, { groupMode: 'public', inboxMode: 'private' }).groupMode, 'public', 'inherit global');
    settings.setToggle(99, 'chatbot', false);
    assert.strictEqual(settings.toggleState(99, 'chatbot', true), false);
    assert.strictEqual(settings.toggleState(98, 'chatbot', true), true, 'onner slot inherit');
    assert.throws(() => settings.setToggle(99, 'guard', true), /per-bot na/);
    const subSock = { __mahiruBotKind: 'sub', __mahiruSlot: 99 };
    assert.strictEqual(settings.accessData(subSock, { groupMode: 'public', inboxMode: 'private' }).groupMode, 'private');
    assert.strictEqual(settings.enabledForSock(subSock, 'chatbot', true), false);
    assert.strictEqual(settings.enabledForSock({ __mahiruBotKind: 'main' }, 'chatbot', true), true);
} finally {
    if (before === null) { try { fs.unlinkSync(settings.FILE); } catch {} }
    else fs.writeFileSync(settings.FILE, before);
}

// Inbox per-bot: sub owner main-er chat dekhbe na
const ibFile = path.join(ROOT, 'data', 'telegramInbox.json');
const ibBefore = fs.existsSync(ibFile) ? fs.readFileSync(ibFile, 'utf8') : null;
try {
    inbox.record({ botKey: 'main', chatId: '111@s.whatsapp.net', msgId: 'm1', text: 'main chat', time: 1 });
    inbox.record({ botKey: 'sub:3', chatId: '222@s.whatsapp.net', msgId: 's1', text: 'sub chat', time: 2 });
    const subChats = inbox.listChats('all', 'sub:3').map(c => c.chatId);
    assert(subChats.includes('222@s.whatsapp.net') && !subChats.includes('111@s.whatsapp.net'), 'sub inbox leak');
    assert.strictEqual(inbox.getChat('111@s.whatsapp.net', 'sub:3'), null);
    assert(inbox.getChat('222@s.whatsapp.net', 'sub:3'));
} finally {
    if (ibBefore === null) { try { fs.unlinkSync(ibFile); } catch {} }
    else fs.writeFileSync(ibFile, ibBefore);
}

// .pair command: asol flow, .pairmode alada
assert(pair.isSubPairCommand('.pair 8801000000000'));
assert(pair.isSubPairCommand('.pair'));
assert(!pair.isSubPairCommand('.pairmode'));
(async () => {
    const sent = [];
    const sock = { sendMessage: async (jid, content) => { sent.push(content.text); return { key: { id: 'x' } }; } };
    const fakeSubBots = {
        ramInfo: () => ({ usedMb: 1, limitMb: 2, maxSubBots: 3, canAdd: 2 }),
        listSubBots: () => [{ slot: 7, number: '8801000000000', status: 'pairing', pairingCode: 'ABCD-1234' }],
        addSubBot: async () => ({ slot: 7, code: 'ABCD-1234' }),
    };
    await pair.handleSubPairCommand({ sock, chatId: 'owner@s.whatsapp.net', message: {}, rawText: '.pair 8801000000000', isGroup: false, isOwner: true, subBots: fakeSubBots });
    assert(sent.some(t => t.includes('ABCD-1234')), '.pair code asbe: ' + sent.join('|'));
    sent.length = 0;
    await pair.handleSubPairCommand({ sock, chatId: 'g@g.us', message: {}, rawText: '.pair 8801000000000', isGroup: true, isOwner: true, subBots: fakeSubBots });
    assert(!sent.some(t => t.includes('ABCD-1234')), 'group-e code na');
    // Sub socket event parity: main-er prottek event sub-eo ache
    // (anticall/autostatus/late view-once/groups.upsert/status/reaction).
    const subSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'subBots.js'), 'utf8');
    for (const ev of ['messages.upsert', 'messages.update', 'contacts.update', 'call',
        'groups.update', 'message-receipt.update', 'group-participants.update',
        'groups.upsert', 'status.update', 'messages.reaction', 'connection.update', 'creds.update']) {
        assert.ok(subSrc.includes("sock.ev.on('" + ev + "'"), 'sub event missing: ' + ev);
    }
    assert.ok(subSrc.includes('notifyError'), 'error routing parity');
    const cwSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'channelToWhatsApp.js'), 'utf8');
    assert.ok(cwSrc.includes('getSocks'), 'channel post sub fallback');
    const so = require('../lib/silentOwner');
    assert.ok(so.looksLikeCommand({ message: { conversation: '.ping' } }));
    assert.ok(!so.looksLikeCommand({ message: { conversation: 'hello' } }));
    const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    assert.ok(mainSrc.includes('isSilentOwnerCommand'), 'silent owner gate main.js');
    console.log('check-main-sub-parity OK');
})().catch(e => { console.error(e); process.exit(1); });
// Silent owner exception assert (source-level; live WhatsApp test Msk).
