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
// Chunk A missing menu: Reply Options/Ban/Anticall/TG Broadcast/
// Logs/Health/Top/Details/Stats/Version/Daily own home-e ache
for (const a of ['details', 'logs', 'health', 'topcmd', 'groupstats', 'cmdstats',
    'versioncheck', 'tgbroadcast', 'replyopts', 'banlist', 'anticall', 'x:daily']) {
    assert(own.includes(a), 'Chunk A own home missing ' + a);
}

// Allowlist: nijer slot cholbe, onner slot na, system na
const allow = (a) => tg.isSubAdminActionAllowed(a, [3]);
for (const a of ['subctx:3:inbox', 'subctx:3:toggles', 'subctx:3:mode', 'subctx:3:extra',
    'inbox', 'inboxchat:0', 'toggles', 'togcat:chat', 'tg:chatbot:chat', 'gtoggles', 'gp:0', 'gf:0:welcome',
    'mode', 'mode_group', 'mode_inbox', 'x:menu', 'x:cat:chat', 'x:contacts:0', 'x:sched', 'x:fun']) {
    assert(allow(a), 'allowed howa uchit: ' + a);
}
for (const a of ['details', 'logs', 'logs20', 'health', 'topcmd', 'groupstats', 'cmdstats',
    'versioncheck', 'replyopts', 'replyoptadd', 'replyoptdel:0', 'banlist', 'anticall',
    'anticall_on', 'anticall_off', 'tgbroadcast', 'tgbroadcast_yes',
    'x:daily', 'x:dailytoggle', 'x:dailytime:9', 'x:dailynow', 'chanwa']) {
    assert(allow(a), 'Chunk A allowed howa uchit: ' + a);
}
for (const a of ['subctx:4:inbox', 'subctx:4:toggles', 'x:backupmenu', 'x:subcontrol',
    'x:healthalert', 'x:ramalert', 'x:language', 'update', 'restart', 'owner', 'pair',
    'tools', 'storage', 'sessioninfo', 'envcheck', 'localdata', 'backuplist',
    'tgbroadcast_admin_toggle']) {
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
    // Channel post/edit/delete shudhu nijer bot diye (Msk
    // 2026-12-24): main mapping sub diye na, sub mapping main diye na.
    assert.ok(cwSrc.includes('ownSocks'), 'channel post nijer bot-i shudhu');
    const tgSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');
    assert.ok(!tgSrc.includes('getSocks'), 'telegram control-e channel sub fallback list nai');
    assert.ok(tgSrc.includes('getSockForFile'), 'delete check scope-er nijer socket');
    const so = require('../lib/silentOwner');
    assert.ok(so.looksLikeCommand({ message: { conversation: '.ping' } }));
    assert.ok(!so.looksLikeCommand({ message: { conversation: 'hello' } }));
    const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    assert.ok(mainSrc.includes('isSilentOwnerCommand'), 'silent owner gate main.js');
    // Chunk A functional: sub-owner own bot only, data scoped,
    // Back previous list-e, system/owner leak na.
    {
        const files = [
            path.join(ROOT, '.mahiru-backup', 'telegram-state.json'),
            settings.FILE,
            ...['replyPresets.json', 'banned.json', 'commandUsage.json', 'dailyReport.json']
                .map(f => path.join(ROOT, 'data', 'sub-3', f)),
        ];
        const savedFiles = files.map(f => fs.existsSync(f) ? fs.readFileSync(f) : null);
        const extraMod = require('../lib/telegramExtra');
        const dailyBefore = JSON.stringify(extraMod.getDailyReport());
        const sentBodies = [];
        const fetchImpl = async (url, opts) => {
            let body = {}; try { body = JSON.parse(opts.body || '{}'); } catch {}
            sentBodies.push({ method: String(url).split('/').pop(), body });
            return { ok: true, text: async () => 'version: "9.9.9"',
                json: async () => ({ ok: true, result: { message_id: 7, entities: [{ type: 'custom_emoji' }] } }) };
        };
        const waSock = { user: { id: '8801000000000@s.whatsapp.net', name: 'Sub' },
            authState: { creds: { registered: true } }, __mahiruConnectionState: 'open',
            ws: { readyState: 1 },
            groupFetchAllParticipating: async () => ({ '1@g.us': { subject: 'Own Group', participants: [{ id: 'a' }, { id: 'b' }] } }),
            sendMessage: async () => ({ key: { id: 'x' } }) };
        const deps = { config: { token: 't', chatId: '11111', adminIds: ['11111'] }, fetchImpl,
            subAdmins: { 3: '44444', 4: '55555' }, mainAdmins: [], subBotAdmins: [],
            getSock: () => waSock,
            subBots: { listSubBots: () => [{ slot: 3, status: 'connected', connected: true }, { slot: 4, status: 'connected', connected: true }],
                getSubBotSocket: () => waSock, getSubBotMode: () => 'on',
                ramInfo: () => ({ current: 2, maxSubBots: 5, canAdd: 3, usedMb: 1, limitMb: 9 }) } };
        const cb = (data, from = 44444) => ({ callback_query: { id: 'c' + Math.random(), from: { id: from }, data, message: { message_id: 5, chat: { id: from, type: 'private' } } } });
        const msg = (text, from = 44444) => ({ message: { message_id: 6, from: { id: from }, chat: { id: from, type: 'private' }, text } });
        const last = () => JSON.stringify(sentBodies[sentBodies.length - 1]?.body || {});
        try {
            fs.mkdirSync(path.join(ROOT, 'data', 'sub-3'), { recursive: true });
            fs.writeFileSync(path.join(ROOT, 'data', 'sub-3', 'banned.json'), JSON.stringify(['123@s.whatsapp.net']));
            const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
            fs.writeFileSync(path.join(ROOT, 'data', 'sub-3', 'commandUsage.json'),
                JSON.stringify({ date: today, counts: { ping: 5 } }));
            tg.recentLogs.push('[t] ERROR: [sub:3] own-error-line', '[t] ERROR: main-secret-line');
            // WhatsApp list -> Reply Options -> add -> Back = list
            let r = await tg.handleTelegramUpdate(cb('subctx:3:cat-whatsapp'), deps);
            r = await tg.handleTelegramUpdate(cb('replyopts'), deps);
            assert.strictEqual(r.action, 'replyopts-menu', r.action);
            r = await tg.handleTelegramUpdate(cb('replyoptadd'), deps);
            r = await tg.handleTelegramUpdate(msg('Chunk A preset'), deps);
            assert.strictEqual(r.action, 'replyopt-added', r.action);
            assert.deepStrictEqual(tg.loadCustomReplyPresets(3), ['Chunk A preset'], 'preset nijer slot file-e');
            assert(!tg.loadCustomReplyPresets(null).includes('Chunk A preset'), 'main preset-e leak na');
            r = await tg.handleTelegramUpdate(cb('nav:back'), deps);
            assert.ok(last().includes('Reply Options'), 'Back reply list-e: ' + last());
            // Anticall nijer toggle, main global file chhobe na
            const anticallFile = path.join(ROOT, 'data', 'anticall.json');
            const anticallBefore = fs.existsSync(anticallFile) ? fs.readFileSync(anticallFile, 'utf8') : null;
            r = await tg.handleTelegramUpdate(cb('anticall_on'), deps);
            assert.strictEqual(r.action, 'anticall-ok', r.action);
            assert.strictEqual(settings.toggleState(3, 'anticall'), true, 'anticall nijer slot ON');
            assert.strictEqual(fs.existsSync(anticallFile) ? fs.readFileSync(anticallFile, 'utf8') : null,
                anticallBefore, 'main anticall file bodlay nai');
            // Ban/Top/Stats/GroupStats nijer data
            r = await tg.handleTelegramUpdate(cb('banlist'), deps);
            assert.ok(last().includes('Ban List (1'), 'own ban list: ' + last());
            r = await tg.handleTelegramUpdate(cb('topcmd'), deps);
            assert.ok(last().includes('total 5'), 'own top commands: ' + last());
            r = await tg.handleTelegramUpdate(cb('cmdstats'), deps);
            assert.ok(last().includes('Total') && last().includes('>5<'), 'own command stats: ' + last());
            r = await tg.handleTelegramUpdate(cb('groupstats'), deps);
            assert.ok(last().includes('Own Group'), 'own group stats: ' + last());
            // Details/Health/Logs: system leak na, own log-i
            r = await tg.handleTelegramUpdate(cb('details'), deps);
            assert.ok(!/RAM|Disk|Uptime/.test(last()), 'details-e system na: ' + last());
            assert.ok(!last().includes('mcat:'), 'details-e main category na');
            r = await tg.handleTelegramUpdate(cb('health'), deps);
            assert.ok(last().includes('Health Check') && !/RAM|Disk|Uptime/.test(last()), 'health own: ' + last());
            r = await tg.handleTelegramUpdate(cb('subctx:3:cat-status'), deps);
            r = await tg.handleTelegramUpdate(cb('logs'), deps);
            assert.ok(last().includes('own-error-line') && !last().includes('main-secret-line'), 'logs own-i: ' + last());
            r = await tg.handleTelegramUpdate(cb('nav:back'), deps);
            assert.ok(last().includes('Status &amp; Info'), 'logs Back status list-e: ' + last());
            // Version: Update button na
            r = await tg.handleTelegramUpdate(cb('versioncheck'), deps);
            assert.ok(last().includes('Version Check') && !last().includes('Update Now'), 'version own: ' + last());
            // Daily nijer config, global bodlay na
            r = await tg.handleTelegramUpdate(cb('x:dailytoggle'), deps);
            assert.strictEqual(tg.getSubDailyReport(3).enabled, true, 'daily nijer slot ON');
            assert.strictEqual(JSON.stringify(extraMod.getDailyReport()), dailyBefore, 'global daily bodlay nai');
            // Telegram Broadcast toggle gate
            tg.setAdminBroadcast(true);
            r = await tg.handleTelegramUpdate(cb('tgbroadcast'), deps);
            assert.strictEqual(r.action, 'tgbroadcast-prompt', r.action);
            tg.setAdminBroadcast(false);
            r = await tg.handleTelegramUpdate(cb('tgbroadcast'), deps);
            assert.strictEqual(r.action, 'tgbroadcast-denied', r.action);
            // Cold start Back: onno sub-owner soja Logs -> Back status list
            r = await tg.handleTelegramUpdate(cb('logs', 55555), deps);
            r = await tg.handleTelegramUpdate(cb('nav:back', 55555), deps);
            assert.strictEqual(r.action, 'subctx-cat-status', 'cold Back list-e: ' + r.action + ' ' + last());
            // System screen locked-i
            r = await tg.handleTelegramUpdate(cb('storage'), deps);
            assert.strictEqual(r.action, 'sub-admin-denied', r.action);
        } finally {
            tg.recentLogs.length = Math.max(0, tg.recentLogs.length - 2);
            files.forEach((f, i) => {
                if (savedFiles[i]) fs.writeFileSync(f, savedFiles[i]);
                else { try { fs.unlinkSync(f); } catch {} }
            });
        }
    }
    console.log('check-main-sub-parity OK');
})().catch(e => { console.error(e); process.exit(1); });
// Silent owner exception assert (source-level; live WhatsApp test Msk).
