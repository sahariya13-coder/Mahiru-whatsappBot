'use strict';
// Regression: group history bundle silently never sent (Msk 2026-12-14).
// 1. Sub-bot messages were never recorded (only main index.js did).
// 2. Bundle sent before join propagation -> receiver ignored -> nobody.
// 3. admin_share group + non-admin bot -> was pre-blocked, never tried.
//    Baileys sendGroupHistory has no admin/mode check and receiver
//    import has none either; the server ack decides. Official bundle
//    must always be attempted (Msk 2026-12-14 18:35).
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.MAHIRU_GROUP_HISTORY_FILE = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), 'gh-')), 'group-history.json');
const gh = require('../lib/groupHistory');
// On-demand phone fetch chunk must pass the socket sync gate, full sync must not.
// Baileys 7.2.3 asole je shape-e dake (chats.js getHistoryMsg ->
// shouldSyncHistoryMessage(historyMsg), socket.js { syncType }):
// sorasori HistorySyncNotification proto, WAMessage noy. Ager test
// WAMessage shape diye pass korto, live-e gate sob false dito.
assert.strictEqual(gh.shouldSyncHistoryMessage({ syncType: 6 }), true, 'ON_DEMAND proto accepted');
assert.strictEqual(gh.shouldSyncHistoryMessage({ syncType: 'ON_DEMAND' }), true);
assert.strictEqual(gh.shouldSyncHistoryMessage({ syncType: 0, chunkOrder: 1 }), true, 'INITIAL_BOOTSTRAP (LID mapping)');
assert.strictEqual(gh.shouldSyncHistoryMessage({ syncType: 4 }), true, 'PUSH_NAME');
assert.strictEqual(gh.shouldSyncHistoryMessage({ syncType: 5 }), true, 'NON_BLOCKING_DATA');
assert.strictEqual(gh.shouldSyncHistoryMessage({ syncType: 2 }), false, 'FULL sync stays off');
assert.strictEqual(gh.shouldSyncHistoryMessage({ syncType: 3 }), false, 'RECENT sync stays off');
assert.strictEqual(gh.shouldSyncHistoryMessage({}), false);
assert.strictEqual(gh.shouldSyncHistoryMessage(
    { message: { protocolMessage: { historySyncNotification: { syncType: 6 } } } }), true,
    'legacy WAMessage shape-o cholbe');

const G = '120363000000000001@g.us';
const BOT = '8801000000001@s.whatsapp.net';
const NEW = '123456789012345@lid';
const msg = (id, text) => ({
    key: { remoteJid: G, id, participant: '8801000000002@s.whatsapp.net' },
    message: { conversation: text },
    messageTimestamp: Math.floor(Date.now() / 1000),
});
const noSleep = async () => {};
const bundle = (receivers) => ({
    message: { messageHistoryBundle: { messageHistoryMetadata: { historyReceivers: receivers } } },
});

(async () => {
    // Record: main + sub scopes separate, ephemeral unwrapped, dup skipped.
    gh.recordMessage(msg('A1', 'hello'), { user: { id: BOT } });
    gh.recordMessage(msg('A1', 'hello again'), { user: { id: BOT } });
    gh.recordMessage({
        key: { remoteJid: G, id: 'A2', participant: '8801000000002@s.whatsapp.net' },
        message: { ephemeralMessage: { message: { conversation: 'disappearing hi' } } },
        messageTimestamp: Math.floor(Date.now() / 1000),
    }, { user: { id: BOT } });
    gh.recordMessage(msg('B1', 'sub only'), { user: { id: '8801000000009@s.whatsapp.net' }, __mahiruSlot: 3 });

    // 1. Normal send: main store (2 msgs, ephemeral inner), LID receiver.
    let sent = null;
    const sockOk = {
        user: { id: BOT },
        groupMetadata: async () => ({
            subject: 'Test Group', memberShareGroupHistoryMode: 'all_member_share',
            participants: [{ id: BOT, admin: null }, { lid: NEW }],
        }),
        sendGroupHistory: async (jid, receivers, messages) => {
            sent = { jid, receivers, messages };
            return bundle(receivers);
        },
    };
    assert.strictEqual(await gh.sendHistoryToNewMembers(
        sockOk, G, [{ lid: NEW, pn: '8801000000003@s.whatsapp.net' }],
        { sleep: noSleep, notifyImpl: async () => { throw new Error('must not notify'); } }), true);
    assert.deepStrictEqual(sent.receivers, [NEW]);
    assert.strictEqual(sent.messages.length, 2, 'dup skipped, sub msg not in main store');
    assert.strictEqual(sent.messages[1].message.conversation, 'disappearing hi', 'ephemeral unwrapped');

    // 2. Sub-bot send uses only its own recorded messages.
    let subSent = null;
    const sockSub = {
        user: { id: '8801000000009@s.whatsapp.net' }, __mahiruSlot: 3,
        groupMetadata: async () => ({
            subject: 'Test Group', memberShareGroupHistoryMode: 'all_member_share',
            participants: [{ id: '8801000000009@s.whatsapp.net' }, { lid: NEW }],
        }),
        sendGroupHistory: async (jid, receivers, messages) => { subSent = messages; return bundle(receivers); },
    };
    assert.strictEqual(await gh.sendHistoryToNewMembers(sockSub, G, [{ lid: NEW }], { sleep: noSleep }), true);
    assert.strictEqual(subSent.length, 1);
    assert.strictEqual(subSent[0].message.conversation, 'sub only');

    gh._historySentAt.clear();
    // 3. Join propagation lag: receiver absent from metadata first,
    //    present on re-check -> bundle still sent (not to nobody).
    let metaCalls = 0;
    const sockLag = {
        user: { id: BOT },
        groupMetadata: async () => ({
            subject: 'Test Group', memberShareGroupHistoryMode: 'all_member_share',
            participants: ++metaCalls < 2 ? [{ id: BOT }] : [{ id: BOT }, { lid: NEW }],
        }),
        sendGroupHistory: async (jid, receivers) => bundle(receivers),
    };
    assert.strictEqual(await gh.sendHistoryToNewMembers(sockLag, G, [{ lid: NEW }], { sleep: noSleep }), true);
    assert.ok(metaCalls >= 2, 'metadata re-checked after propagation wait');

    gh._historySentAt.clear();
    // 4a. admin_share + bot NOT admin + server accepts the bundle:
    //     official history goes without admin (real Baileys result
    //     shape { bundle, sharedMessageKeys }).
    let notices = [];
    let sendCalls = 0;
    const sockNoPerm = {
        user: { id: BOT },
        groupMetadata: async () => ({
            subject: 'Admin Only Group', memberShareGroupHistoryMode: 'admin_share',
            participants: [{ id: BOT, admin: null }, { lid: NEW }],
        }),
        sendGroupHistory: async () => {
            sendCalls++;
            return { bundle: bundle([NEW]), sharedMessageKeys: [{ id: 'A1' }] };
        },
    };
    const opts = { sleep: noSleep, now: Date.now(), notifyImpl: async (t) => notices.push(t) };
    assert.strictEqual(await gh.sendHistoryToNewMembers(sockNoPerm, G, [{ lid: NEW }], opts), true,
        'admin_share non-admin: official bundle attempted, server ack = sent');
    assert.strictEqual(sendCalls, 1, 'send attempted without admin');
    assert.ok(notices.length === 1 && notices[0].includes('✅'), 'success proof notice, failure notice na');
    notices = [];

    gh._historySentAt.clear();
    // 4b. admin_share + bot NOT admin + server rejects (403 error ack):
    //     honest false + ONE throttled Owner notice with both ways out.
    const sockRejected = {
        user: { id: BOT },
        groupMetadata: async () => ({
            subject: 'Admin Only Group', memberShareGroupHistoryMode: 'ADMIN_SHARE',
            participants: [{ id: BOT, admin: null }, { lid: NEW }],
        }),
        sendGroupHistory: async () => {
            const e = new Error('not-authorized');
            e.output = { statusCode: 403 };
            throw e;
        },
    };
    assert.strictEqual(await gh.sendHistoryToNewMembers(sockRejected, G, [{ lid: NEW }], opts), false);
    assert.strictEqual(await gh.sendHistoryToNewMembers(sockRejected, G, [{ lid: NEW }], opts), false);
    assert.strictEqual(notices.length, 1, 'notice throttled, no spam');
    assert.ok(notices[0].includes('Admin Only Group') && notices[0].includes('শুধু admin-রা history share')
        && notices[0].includes('সবার জন্য চালু'), 'clear Bangla reason + both fixes');
    assert.ok(!notices[0].includes(G), 'no raw group JID in notice');

    gh._historySentAt.clear();
    // 4c. Bundle delivered but hidden notice failed (noticeError):
    //     history still went, must report success.
    const sockNoticeFail = {
        user: { id: BOT },
        groupMetadata: async () => ({
            subject: 'Test Group', memberShareGroupHistoryMode: 'all_member_share',
            participants: [{ id: BOT }, { lid: NEW }],
        }),
        sendGroupHistory: async () => ({
            bundle: bundle([NEW]), sharedMessageKeys: [{ id: 'A1' }],
            noticeError: new Error('notice relay failed'),
        }),
    };
    assert.strictEqual(await gh.sendHistoryToNewMembers(sockNoticeFail, G, [{ lid: NEW }],
        { sleep: noSleep, notifyImpl: async () => { throw new Error('must not notify'); } }), true);

    gh._historySentAt.clear();
    // 5. admin_share + bot IS admin: sends.
    const sockAdmin = {
        user: { id: BOT },
        groupMetadata: async () => ({
            subject: 'Admin Only Group', memberShareGroupHistoryMode: 'admin_share',
            participants: [{ id: BOT, admin: 'admin' }, { lid: NEW }],
        }),
        sendGroupHistory: async (jid, receivers) => bundle(receivers),
    };
    assert.strictEqual(await gh.sendHistoryToNewMembers(sockAdmin, G, [{ lid: NEW }], { sleep: noSleep }), true);

    gh._historySentAt.clear();
    // 6. Bundle accepted but receivers empty every time -> retry, then
    //    throttled notice, false (never claim sent).
    notices = [];
    let emptyCalls = 0;
    const sockEmpty = {
        user: { id: BOT },
        groupMetadata: async () => ({
            subject: 'Test Group', memberShareGroupHistoryMode: 'all_member_share',
            participants: [{ id: BOT }, { lid: NEW }],
        }),
        sendGroupHistory: async () => { emptyCalls++; return bundle([]); },
    };
    assert.strictEqual(await gh.sendHistoryToNewMembers(sockEmpty, G, [{ lid: NEW }],
        { sleep: noSleep, now: Date.now(), notifyImpl: async (t) => notices.push(t) }), false);
    assert.strictEqual(emptyCalls, 4, 'retried before giving up');
    assert.strictEqual(notices.length, 1);

    gh._historySentAt.clear();
    // 7. Transient media-upload failure retries and then succeeds
    //    (3b0ad20 behaviour kept).
    let flaky = 0;
    const sockFlakyRetry = {
        user: { id: BOT },
        groupMetadata: async () => ({
            subject: 'Test Group', memberShareGroupHistoryMode: 'all_member_share',
            participants: [{ id: BOT }, { lid: NEW }],
        }),
        sendGroupHistory: async (jid, receivers) => {
            if (++flaky < 2) throw new Error('Media upload failed on all hosts');
            return bundle(receivers);
        },
    };
    assert.strictEqual(await gh.sendHistoryToNewMembers(sockFlakyRetry, G, [{ lid: NEW }],
        { sleep: noSleep, backoffDelays: [0, 0] }), true);
    assert.strictEqual(flaky, 2);

    // 8. No stored messages / no receivers / no sendGroupHistory:
    //    never silent — one throttled Telegram reason notice each.
    notices = [];
    const sockNoStore = {
        user: { id: BOT },
        groupMetadata: async () => ({ subject: 'Empty Group', participants: [{ id: BOT }, { lid: NEW }] }),
        sendGroupHistory: async () => { throw new Error('must not send without messages'); },
    };
    assert.strictEqual(await gh.sendHistoryToNewMembers(
        sockNoStore, '120363000000000099@g.us', [{ lid: NEW }],
        { sleep: noSleep, now: Date.now(), notifyImpl: async (t) => notices.push(t) }), false);
    assert.strictEqual(notices.length, 1);
    assert.ok(notices[0].includes('Empty Group') && notices[0].includes('share করার মতো'),
        'no-store notice names group + reason');

    notices = [];
    assert.strictEqual(await gh.sendHistoryToNewMembers(
        sockOk, G, [{ unknownField: 'x' }],
        { sleep: noSleep, now: Date.now(), notifyImpl: async (t) => notices.push(t) }), false);
    assert.strictEqual(notices.length, 1);
    assert.ok(notices[0].includes('পরিচয়'), 'no-receiver notice explains');

    notices = [];
    gh._historySentAt.clear();
    assert.strictEqual(await gh.sendHistoryToNewMembers(
        { user: { id: BOT } }, G, [{ lid: NEW }],
        { sleep: noSleep, now: Date.now(), notifyImpl: async (t) => notices.push(t) }), false);
    assert.strictEqual(notices.length, 1);
    assert.ok(notices[0].includes('সুবিধা নেই'), 'unavailable notice explains');

    gh._historySentAt.clear();
    // 9. participantAlt-only identity resolves as a receiver.
    let altSent = null;
    const sockAlt = {
        user: { id: BOT },
        groupMetadata: async () => ({
            subject: 'Test Group', memberShareGroupHistoryMode: 'all_member_share',
            participants: [{ id: BOT }, { participantAlt: NEW }],
        }),
        sendGroupHistory: async (jid, receivers) => { altSent = receivers; return bundle(receivers); },
    };
    assert.strictEqual(await gh.sendHistoryToNewMembers(
        sockAlt, G, [{ participantAlt: NEW }], { sleep: noSleep }), true);
    assert.deepStrictEqual(altSent, [NEW]);

    // 10. Join handler: history + welcome duitai public gate-er
    //     baire (Msk 2026-12-15 21:51: duitai jay na), snapshot
    //     diff join-eo duitai chole.
    const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    assert.ok(!/if \(isPublic && \(actionName === 'add'/.test(mainSrc),
        'history send must not be inside the isPublic gate');
    assert.ok(!/if \(isPublic\) \{\s*\n\s*try \{ await handleJoinEvent/.test(mainSrc),
        'welcome not public-only');
    assert.ok(/joinInfo\.realJoin[\s\S]{0,900}sendHistoryToNewMembers\(sock, id, joinInfo\.joiners\)/.test(mainSrc),
        'history runs for snapshot-diff joiners');
    // Duplicate join event (participant + snapshot): bundle ekbar.
    gh._historySentAt.clear();
    let dupCalls = 0;
    const sockDup = { ...sockOk, sendGroupHistory: async (jid, receivers) => { dupCalls++; return bundle(receivers); } };
    assert.strictEqual(await gh.sendHistoryToNewMembers(sockDup, G, [{ lid: NEW }], { sleep: noSleep }), true);
    assert.strictEqual(await gh.sendHistoryToNewMembers(sockDup, G, [{ lid: NEW }], { sleep: noSleep }), true);
    assert.strictEqual(dupCalls, 1, 'duplicate join event: history bundle once');
    // Silent ON: history only, welcome off. Full OFF: nothing.
    assert.ok(/powerMode === 'silent'[\s\S]{0,600}sendHistoryToNewMembers/.test(mainSrc),
        'silent mode still sends history bundle');
    assert.ok(/powerMode === 'off'\) return;/.test(mainSrc),
        'full OFF sends nothing');
    const subSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'subBots.js'), 'utf8');
    assert.ok(/group-participants\.update[\s\S]{0,200}getSubBotMode\(slot\) === 'off'/.test(subSrc),
        'sub silent reaches participant handler, sub OFF does not');

    // 10b. Concurrent duplicate join events, first attempt fails:
    //      the duplicate must RETRY, not return "already sent"
    //      (Msk live 2026-12-16: welcome twice, history never).
    gh._historySentAt.clear();
    let concCalls = 0;
    const sockConc = { ...sockOk, sendGroupHistory: async (jid, receivers) => {
        concCalls++;
        await new Promise(r => setTimeout(r, 30));
        if (concCalls === 1) throw new Error('boom transient-ish');
        return bundle(receivers);
    } };
    const concResults = await Promise.all([
        gh.sendHistoryToNewMembers(sockConc, G, [{ lid: NEW }], { sleep: noSleep, notifyImpl: async () => {} }),
        gh.sendHistoryToNewMembers(sockConc, G, [{ lid: NEW, pn: '8801000000003@s.whatsapp.net' }], { sleep: noSleep, notifyImpl: async () => {} }),
    ]);
    assert.ok(concResults.some(Boolean), 'one concurrent copy eventually sends history');
    assert.strictEqual(concCalls, 2, 'failed first attempt retried by duplicate event');
    // Receiver-not-in-roster inside Baileys: in-loop retry succeeds.
    gh._historySentAt.clear();
    let rosterCalls = 0;
    const sockRoster = { ...sockOk, sendGroupHistory: async (jid, receivers) => {
        if (++rosterCalls < 3) throw new Error('none of the receivers is a participant of the group');
        return bundle(receivers);
    } };
    assert.strictEqual(await gh.sendHistoryToNewMembers(
        sockRoster, G, [{ lid: NEW }], { sleep: noSleep }), true,
        'receiver propagation lag retried in-loop');
    assert.strictEqual(rosterCalls, 3);

    // 11. Empty store (bot newly added, LM Network Zone 2026-12-15):
    //     phone fetch (fetchMessageHistory) -> on-demand sync chunk
    //     recorded -> official bundle sent from fetched messages.
    const G2 = '120363000000000077@g.us';
    const { EventEmitter } = require('events');
    let fetchArgs = null; let fetchedSent = null;
    const sockFetch = {
        user: { id: BOT }, ev: new EventEmitter(),
        groupMetadata: async () => ({
            subject: 'New Group', memberShareGroupHistoryMode: 'all_member_share',
            participants: [{ id: BOT }, { lid: NEW }],
        }),
        fetchMessageHistory: async (count, key, ts) => {
            fetchArgs = { count, key, ts };
            // Baileys-er motoi gate: chunk ashar age
            // shouldSyncHistoryMessage(historyMsg proto) — false hole
            // messaging-history.set kokhonoi emit hoy na (live bug).
            if (!gh.shouldSyncHistoryMessage({ syncType: 6, chunkOrder: 1 })) return 'dropped-by-gate';
            setImmediate(() => sockFetch.ev.emit('messaging-history.set', {
                syncType: 6, // ON_DEMAND
                messages: [
                    { key: { remoteJid: G2, id: 'P2', participant: '8801000000002@s.whatsapp.net' },
                      message: { conversation: 'phone newer' }, messageTimestamp: Math.floor(Date.now() / 1000) - 60 },
                    { key: { remoteJid: G2, id: 'P1', participant: '8801000000002@s.whatsapp.net' },
                      message: { conversation: 'phone older' }, messageTimestamp: Math.floor(Date.now() / 1000) - 120 },
                    { key: { remoteJid: '8801000000002@s.whatsapp.net', id: 'DM1' },
                      message: { conversation: 'dm not recorded' }, messageTimestamp: Math.floor(Date.now() / 1000) },
                ],
            }));
            return 'req-id';
        },
        sendGroupHistory: async (jid, receivers, messages) => { fetchedSent = messages; return bundle(receivers); },
    };
    assert.strictEqual(await gh.sendHistoryToNewMembers(sockFetch, G2, [{ lid: NEW }],
        { sleep: noSleep, historyWaitMs: 2000, notifyImpl: async () => { throw new Error('must not notify'); } }), true,
        'empty store topped up from phone, bundle sent');
    assert.strictEqual(fetchArgs.count, 50);
    assert.strictEqual(fetchArgs.key.remoteJid, G2);
    assert.deepStrictEqual(fetchedSent.map(m => m.message.conversation),
        ['phone older', 'phone newer'], 'fetched sorted chronological, DM excluded');

    // 12. Phone fetch returns nothing -> honest notice, no fake send.
    notices = [];
    const G3 = '120363000000000078@g.us';
    const sockFetchEmpty = {
        user: { id: BOT }, ev: new EventEmitter(),
        groupMetadata: async () => ({ subject: 'Still Empty', participants: [{ id: BOT }, { lid: NEW }] }),
        fetchMessageHistory: async () => 'req-id',
        sendGroupHistory: async () => { throw new Error('must not send without messages'); },
    };
    assert.strictEqual(await gh.sendHistoryToNewMembers(sockFetchEmpty, G3, [{ lid: NEW }],
        { sleep: noSleep, historyWaitMs: 10, now: Date.now(), notifyImpl: async (t) => notices.push(t) }), false);
    assert.strictEqual(notices.length, 1);
    assert.ok(notices[0].includes('phone'), 'notice says phone fetch was tried');

    // Shareable bachai: system/interactive/purano bad, text thake
    const shareable = gh.shareableMessages([
        msg('S1', 'hello shareable'),
        { key: { remoteJid: G, id: 'S2' }, message: { reactionMessage: {} }, messageTimestamp: Math.floor(Date.now()/1000) },
        { key: { remoteJid: G, id: 'S3' }, message: { viewOnceMessage: { message: { interactiveMessage: {} } } }, messageTimestamp: Math.floor(Date.now()/1000) },
        { key: { remoteJid: G, id: 'S4' }, message: { conversation: 'purano' }, messageTimestamp: Math.floor(Date.now()/1000) - 40*24*3600 },
        { key: { remoteJid: G, id: 'S5' }, message: { conversation: 'error status' }, status: 0, messageTimestamp: Math.floor(Date.now()/1000) },
        { key: { remoteJid: G, id: 'S6' }, message: { viewOnceMessage: { message: { imageMessage: {} } } }, messageTimestamp: Math.floor(Date.now()/1000) },
    ]);
    assert.deepStrictEqual(shareable.map(m => m.key.id), ['S1'], 'shareable bachai nai');
    // 13. Invite-link join, PN-addressed group: participant-e lid+pn
    //     dutai, roster id PN — receiver PN form-ei jabe (LID na).
    gh._historySentAt.clear();
    let pnReceivers = null;
    const PN = '8801000000003@s.whatsapp.net';
    const sockPn = {
        user: { id: BOT },
        groupMetadata: async () => ({
            subject: 'PN Group', memberShareGroupHistoryMode: 'all_member_share',
            participants: [{ id: BOT }, { id: PN, lid: NEW }],
        }),
        sendGroupHistory: async (jid, receivers) => { pnReceivers = receivers; return bundle(receivers); },
    };
    assert.strictEqual(await gh.sendHistoryToNewMembers(
        sockPn, G, [{ lid: NEW, pn: PN }], { sleep: noSleep }), true);
    assert.deepStrictEqual(pnReceivers, [PN], 'roster addressing form receiver');

    // 14. First attempt fail -> delayed retry nije thekei jay.
    gh._historySentAt.clear();
    let tries = 0;
    const NEW2 = '999888777666555@lid';
    const sockRetryOnce = {
        user: { id: BOT },
        groupMetadata: async () => ({
            subject: 'Flaky', memberShareGroupHistoryMode: 'all_member_share',
            participants: [{ id: BOT }, { lid: NEW2 }],
        }),
        sendGroupHistory: async (jid, receivers) => {
            if (++tries === 1) throw new Error('boom once');
            return bundle(receivers);
        },
    };
    assert.strictEqual(await gh.sendHistoryToNewMembers(sockRetryOnce, G, [{ lid: NEW2 }],
        { sleep: noSleep, retryDelayMs: 20, notifyImpl: async () => {} }), false);
    await new Promise(r => setTimeout(r, 120));
    assert.strictEqual(tries, 2, 'failed history retried once automatically');
    // Pending retry file-e thake, success-e muche jay (restart resume).
    assert.ok(!gh.readPending('main').some(e => e.receivers.includes(NEW2)), 'pending cleared after retry success');
    // 15. Store khali, join stub-er key-i anchor (Msk 2026-12-26
    //     Free Net & Bypass File: anchor id '' jeto, phone kichui
    //     dito na). Main + sub alada anchor file/scope.
    for (const [slot, G4] of [[undefined, '120363000000000081@g.us'], [7, '120363000000000082@g.us']]) {
        gh._historySentAt.clear();
        const sockAnchor = {
            user: { id: BOT }, __mahiruSlot: slot, ev: new EventEmitter(),
            groupMetadata: async () => ({ subject: 'Anchor Group', participants: [{ id: BOT }, { lid: NEW }] }),
            fetchMessageHistory: async (count, key) => {
                assert.strictEqual(key.id, 'STUB1', 'fetch anchor = join stub key, khali na');
                setImmediate(() => sockAnchor.ev.emit('messaging-history.set', {
                    syncType: 6,
                    messages: [{ key: { remoteJid: G4, id: 'OLD1', participant: '8801000000002@s.whatsapp.net' },
                        message: { conversation: 'ager message' },
                        messageTimestamp: Math.floor(Date.now() / 1000) - 300 }],
                }));
                return 'req';
            },
            sendGroupHistory: async (jid, receivers, messages) => {
                assert.strictEqual(messages.length, 1);
                return bundle(receivers);
            },
        };
        gh.recordAnchor({ key: { remoteJid: G4, id: 'STUB1' }, messageStubType: 31,
            messageTimestamp: Math.floor(Date.now() / 1000) }, sockAnchor);
        assert.strictEqual(await gh.sendHistoryToNewMembers(sockAnchor, G4, [{ lid: NEW }],
            { sleep: noSleep, historyWaitMs: 2000, notifyImpl: async () => {} }), true,
            'khali store-e anchor diye phone theke history elo (slot ' + slot + ')');
    }
    // Anchor scope alada: main-er anchor sub-e nai.
    assert.strictEqual(gh.savedAnchor({ __mahiruSlot: 9 }, '120363000000000081@g.us'), null);

    // 16. Duplicate notice na: join notice-e fol jabe, alada card na.
    notices = [];
    gh._noticeAt.clear(); gh._historySentAt.clear();
    const G5 = '120363000000000083@g.us';
    const sockDupNotice = {
        user: { id: BOT },
        groupMetadata: async () => ({ subject: 'Dup Group', participants: [{ id: BOT }, { lid: NEW }] }),
        sendGroupHistory: async () => { throw new Error('must not send'); },
    };
    assert.strictEqual(await gh.sendHistoryToNewMembers(sockDupNotice, G5, [{ lid: NEW }],
        { sleep: noSleep, suppressStandaloneNotice: true,
          notifyImpl: async (t) => notices.push(t) }), false);
    assert.strictEqual(notices.length, 0, 'join card-ei fol, alada fail card na');
    assert.ok(gh.getLastHistoryResult(sockDupNotice, G5)?.reason.includes('share করার মতো'),
        'join card-er jonno result mone ache');

    // 17. Baileys shareable type: groupInvite/pollV5/event/album jabe,
    //     liveLocation jabe na.
    const types = gh.shareableMessages([
        { key: { remoteJid: G, id: 'T1' }, message: { groupInviteMessage: {} }, messageTimestamp: Math.floor(Date.now()/1000) },
        { key: { remoteJid: G, id: 'T2' }, message: { pollCreationMessageV5: {} }, messageTimestamp: Math.floor(Date.now()/1000) },
        { key: { remoteJid: G, id: 'T3' }, message: { eventMessage: {} }, messageTimestamp: Math.floor(Date.now()/1000) },
        { key: { remoteJid: G, id: 'T4' }, message: { albumMessage: {} }, messageTimestamp: Math.floor(Date.now()/1000) },
        { key: { remoteJid: G, id: 'T5' }, message: { liveLocationMessage: {} }, messageTimestamp: Math.floor(Date.now()/1000) },
    ]);
    assert.deepStrictEqual(types.map(m => m.key.id), ['T1', 'T2', 'T3', 'T4']);
    console.log('check-group-history: OK');
})().catch((e) => { console.error(e); process.exit(1); });
