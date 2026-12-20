'use strict';
// Regression (Msk 2026-12-13 09:00): new member joins, welcome never comes.
// Baileys v7 group-participants.update can carry LIDMapping objects
// ({ lid, pn }) with no id/jid; handleJoinEvent read only id/jid, so the
// joiner was skipped as "no JID". Also: groupMetadata 'forbidden' right
// after a join killed the whole welcome, and redelivered add events
// could double-welcome. groups.upsert (restart snapshot) must stay silent
// — that gate lives in main.js and is asserted statically below.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const dataFile = path.join(ROOT, 'data', 'userGroupData.json');
const backup = fs.existsSync(dataFile) ? fs.readFileSync(dataFile) : null;
const histFile = path.join(process.cwd(), 'data', 'group-history.json');
const histBackup = fs.existsSync(histFile) ? fs.readFileSync(histFile) : null;
const restore = () => {
    backup ? fs.writeFileSync(dataFile, backup) : fs.rmSync(dataFile, { force: true });
    histBackup ? fs.writeFileSync(histFile, histBackup) : fs.rmSync(histFile, { force: true });
};

const { handleJoinEvent, resolveParticipantJids } = require('../commands/welcome');

const G = '120363000000000000@g.us';
function mockSock({ metadataFails = false } = {}) {
    const sent = [];
    return {
        sent,
        user: { id: '8801000000000:1@s.whatsapp.net', lid: '111111111111111:1@lid' },
        store: { chats: { [G]: { name: 'Bot test' } } },
        groupMetadata: async () => {
            if (metadataFails) throw new Error('forbidden');
            return {
                subject: 'Bot test', desc: 'test group',
                participants: [
                    { id: '111111111111111@lid', phoneNumber: '8801000000000@s.whatsapp.net' },
                    { id: '222222222222222@lid', phoneNumber: '8801999999999@s.whatsapp.net', notify: 'Murad' }
                ]
            };
        },
        sendMessage: async (chatId, content) => {
            sent.push({ chatId, content });
            return { key: { id: 'w' + sent.length } };
        }
    };
}

(async () => {
    try {
        // 1. Participant shapes all resolve (the actual bug).
        assert.deepStrictEqual(
            resolveParticipantJids({ lid: '222@lid', pn: '8801999@s.whatsapp.net' }),
            { mentionJid: '222@lid', phoneJid: '8801999@s.whatsapp.net', jids: ['222@lid', '8801999@s.whatsapp.net'] });
        assert.strictEqual(resolveParticipantJids('333@s.whatsapp.net').mentionJid, '333@s.whatsapp.net');
        assert.strictEqual(resolveParticipantJids({ id: '444:2@lid' }).mentionJid, '444@lid');
        assert.strictEqual(resolveParticipantJids({ phoneNumber: '8801888888888' }).phoneJid, '8801888888888@s.whatsapp.net');
        assert.strictEqual(resolveParticipantJids({}).mentionJid, '');

        // 2. {lid,pn} joiner (no id/jid) gets the welcome, tagged.
        let sock = mockSock();
        await handleJoinEvent(sock, G, [{ lid: '222222222222222@lid', pn: '8801999999999@s.whatsapp.net' }]);
        assert.strictEqual(sock.sent.length, 1, 'welcome sent for {lid,pn} joiner');
        const body = sock.sent[0].content.text || sock.sent[0].content.caption || '';
        assert.ok(body.includes('Welcome to the Bot test'), body);
        assert.ok(body.includes('স্বাগতম @222222222222222'), body);
        assert.ok(body.includes('Member: #2'), body);
        // Welcome = tag/Name/ID/Member only, never the phone number
        // (Msk 2026-12-14 screenshot: Number line under স্বাগতম).
        assert.ok(!body.includes('Number:'), 'no Number line: ' + body);
        assert.ok(!body.includes('8801999999999'), 'no phone number in welcome: ' + body);
        assert.ok(body.includes('Name: Murad'), body);
        assert.ok(body.includes('ID: 222222222222222@lid'), body);
        const welcomeSrc = fs.readFileSync(path.join(ROOT, 'commands', 'welcome.js'), 'utf8');
        assert.ok(!welcomeSrc.includes('📱 Number'), 'welcome source has no Number line');
        assert.ok((sock.sent[0].content.mentions || []).includes('222222222222222@lid'), 'real mention');
        assert.ok(body.includes('.rules') || body.includes('RULES'), 'RULES button/hint: ' + body);
        // Ager rup (Msk 2026-12-20 "etar moto"): rules lekha
        // card-er bhitorei, niche RULES 📜 button, image na.
        assert.ok(body.includes('🌸 সবাইকে সম্মান করবে।'), 'rules line 1: ' + body);
        assert.ok(body.includes('🚫 কোনো Spam বা অশালীন আচরণ করা যাবে না।'), 'rules line 2: ' + body);
        assert.ok(body.includes('⚠️ Group-এর Rules মেনে চলবে।'), 'rules line 3: ' + body);
        assert.ok(body.includes('.rules'), 'RULES button id: ' + body);
        assert.ok(!sock.sent[0].content.image, 'welcome-e image header na');

        // 3. Redelivered same add event: no duplicate welcome.
        await handleJoinEvent(sock, G, [{ lid: '222222222222222@lid', pn: '8801999999999@s.whatsapp.net' }]);
        assert.strictEqual(sock.sent.length, 1, 'duplicate join event deduped');

        // 3b. Concurrent duplicate join events (participant update +
        //     snapshot diff + stub at once, Msk live 2026-12-16:
        //     welcome twice in two LM groups). Claim is atomic
        //     BEFORE send, so only one copy sends even while the
        //     first send is still in flight.
        sock = mockSock();
        const slowSend = sock.sendMessage;
        sock.sendMessage = async (...a) => {
            await new Promise(r => setTimeout(r, 60));
            return slowSend(...a);
        };
        const Gc = '120363000000000777@g.us'; // fresh group: dedupe state from §2 must not leak in
        await Promise.all([
            handleJoinEvent(sock, Gc, [{ lid: '222222222222222@lid', pn: '8801999999999@s.whatsapp.net' }]),
            handleJoinEvent(sock, Gc, [{ lid: '222222222222222@lid' }]),
            handleJoinEvent(sock, Gc, [{ pn: '8801999999999@s.whatsapp.net' }]),
        ]);
        assert.strictEqual(sock.sent.length, 1, 'concurrent join copies: welcome once');

        // 3c. Identity forms differ per source (stub PN-only, then
        //     participant LID-only): roster enrichment makes the
        //     dedupe keys overlap, second copy still skipped.
        sock = mockSock();
        const Gd = '120363000000000888@g.us';
        await handleJoinEvent(sock, Gd, [{ pn: '8801999999999@s.whatsapp.net' }]);
        await handleJoinEvent(sock, Gd, [{ lid: '222222222222222@lid' }]);
        assert.strictEqual(sock.sent.length, 1, 'PN-only then LID-only: welcome once');

        // 4. groupMetadata forbidden: welcome still sends (cached name).
        sock = mockSock({ metadataFails: true });
        await handleJoinEvent(sock, G, [{ id: '555555555555555@lid' }]);
        assert.strictEqual(sock.sent.length, 1, 'welcome sent despite metadata forbidden');
        // Text card rup — notun member-er tag + real mention thakbe.
        const body4 = sock.sent[0].content.text || sock.sent[0].content.caption || '';
        assert.ok(body4.includes('@555555555555555'), 'tag in text/caption: ' + body4);
        assert.ok((sock.sent[0].content.mentions || []).includes('555555555555555@lid'),
            'real mention in text/caption path');

        // 5. Bot/owner self-join: no welcome.
        sock = mockSock();
        await handleJoinEvent(sock, G, [{ lid: '111111111111111@lid', pn: '8801000000000@s.whatsapp.net' }]);
        assert.strictEqual(sock.sent.length, 0, 'self-join gets no welcome');

        // 6. Multiple joiners at once: each welcomed once.
        sock = mockSock();
        await handleJoinEvent(sock, G, [
            { lid: '666666666666666@lid' }, { lid: '777777777777777@lid' }
        ]);
        assert.strictEqual(sock.sent.length, 2, 'both joiners welcomed');

        // 7. groups.upsert snapshot join (Msk 2026-12-15: History
        //    send kore na, welcome-o dey na). First snapshot seeds
        //    (restart spam na), porer snapshot-e notun member = join.
        const tracker = require('../lib/joinTracker');
        const tSock = { user: { id: '8801000000000@s.whatsapp.net' } };
        assert.deepStrictEqual(tracker.diffSnapshot(tSock, G, [
            { id: '111111111111111@lid' }, { lid: '222222222222222@lid', pn: '8801999999999@s.whatsapp.net' },
        ]), [], 'first snapshot seeds only, no welcome spam');
        const diff = tracker.diffSnapshot(tSock, G, [
            { id: '111111111111111@lid' }, { phoneNumber: '8801999999999@s.whatsapp.net' },
            { lid: '999999999999999@lid' },
        ]);
        assert.strictEqual(diff.length, 1, 'snapshot diff = only the new member');
        assert.strictEqual(diff[0].lid, '999999999999999@lid');
        assert.deepStrictEqual(tracker.diffSnapshot(tSock, G, [
            { id: '111111111111111@lid' }, { lid: '999999999999999@lid' },
        ]), [], 'same snapshot again: no re-join');
        const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
        assert.ok(/diffSnapshot\(sock, id, participants\)/.test(main),
            'main diffs groups.upsert snapshot for real joiners');
        assert.ok(/handleJoinEvent\(sock, id, joinInfo\.joiners\)/.test(main),
            'welcome runs for snapshot-diff joiners');
        assert.ok(!/if \(isPublic\) \{\s*\n\s*try \{ await handleJoinEvent/.test(main),
            'welcome not public-only (private mode-eo jabe)');

        // 8. History bundle trigger: {lid,pn} joiner must be a receiver
        //    (same root cause silently emptied receivers before).
        const gh = require('../lib/groupHistory');
        gh.recordMessage({ key: { remoteJid: G, id: 'HIST1', participant: '222222222222222@lid' },
            message: { conversation: 'ager message' }, messageTimestamp: Math.floor(Date.now()/1000) });
        const histCalls = [];
        const histSock = { user: { id: '8801000000000:1@s.whatsapp.net', lid: '111111111111111:1@lid' },
            sendGroupHistory: async (g, receivers, msgs) => { histCalls.push({ g, receivers, msgs }); } };
        const histOk = await gh.sendHistoryToNewMembers(histSock, G,
            [{ lid: '888888888888888@lid', pn: '8801777777777@s.whatsapp.net' }]);
        assert.strictEqual(histOk, true, 'history bundle sent');
        assert.deepStrictEqual(histCalls[0].receivers, ['888888888888888@lid']);
        assert.ok(histCalls[0].msgs.some(m => m.key.id === 'HIST1'), 'stored messages in bundle');
        // Bot's own join: no history to itself.
        const selfOk = await gh.sendHistoryToNewMembers(histSock, G,
            [{ lid: '111111111111111@lid', pn: '8801000000000@s.whatsapp.net' }]);
        assert.strictEqual(selfOk, false, 'no history bundle to bot itself');
        assert.strictEqual(histCalls.length, 1);

        // Leave/goodbye format
        const gb = require('../commands/goodbye');
        const gbText = gb.formatGoodbyeMessage(null, '@Murad', 'Bot test', '15/12/2026', '10:11:00 PM');
        assert.ok(gbText.includes('GoodBye!! @Murad') && gbText.includes('15/12/2026 | 10:11:00 PM'), gbText);
        assert.ok(main.includes('handleLeaveEvent(sock, id, participants)'), 'leave handler wired');
        // 9. Restart/.update baseline persistence + community stub
        //    (Msk 2026-12-16 00:09: update agei disilo, tao join-e
        //    welcome/History ase nai). In-memory baseline died on
        //    restart, join snapshot seed-swallowed the joiner.
        const os = require('os');
        const trackerFile = path.join(os.tmpdir(), 'mahiru-join-tracker-test-' + process.pid + '.json');
        process.env.MAHIRU_JOIN_TRACKER_FILE = trackerFile;
        const trackerPath = require.resolve('../lib/joinTracker');
        delete require.cache[trackerPath];
        const t1 = require('../lib/joinTracker');
        const G2 = '120363111111111111@g.us';
        assert.deepStrictEqual(t1.diffSnapshot(tSock, G2, [{ id: '111111111111111@lid' }]), [],
            'first snapshot seeds');
        t1.flushBaseline();
        delete require.cache[trackerPath]; // simulate restart
        const t2 = require('../lib/joinTracker');
        const afterRestart = t2.diffSnapshot(tSock, G2, [
            { id: '111111111111111@lid' }, { lid: '333333333333333@lid' }]);
        assert.strictEqual(afterRestart.length, 1,
            'join after restart diffs against persisted baseline, not seed-swallowed');
        // seedAllGroups fills missing groups only, no welcome spam.
        const G3 = '120363222222222222@g.us';
        const seedSock = { ...tSock, groupFetchAllParticipating: async () => ({
            [G3]: { id: G3, participants: [{ id: '111111111111111@lid' }] },
            [G2]: { id: G2, participants: [{ id: '111111111111111@lid' }, { lid: '444444444444444@lid' }] },
        }) };
        assert.strictEqual(await t2.seedAllGroups(seedSock), 1, 'only missing group seeded');
        assert.strictEqual(t2.diffSnapshot(tSock, G3, [
            { id: '111111111111111@lid' }, { lid: '555555555555555@lid' }]).length, 1,
            'join after connect-seed diffs');
        // Community stub join parses (JSON param + jid param), old/
        // append stubs never re-welcome.
        const nowSec = Math.floor(Date.now() / 1000);
        const stub = t2.stubJoinUpdate({ key: { remoteJid: G2, participant: '666666666666666@lid' },
            messageStubType: 27, messageTimestamp: nowSec,
            messageStubParameters: [JSON.stringify({ lid: '666666666666666@lid', pn: '8801666666666@s.whatsapp.net' })] },
            { type: 'notify' });
        assert.ok(stub && stub.action === 'add' && stub.participants.length === 1, 'community stub join parsed');
        assert.strictEqual(t2.stubJoinUpdate({ key: { remoteJid: G2 }, messageStubType: 27,
            messageTimestamp: nowSec - 3600, messageStubParameters: ['666666666666666@lid'] },
            { type: 'notify' }), null, 'old stub ignored');
        // Invite-link join (31, numeric-string shape) fresh stub,
        // append batch-eo real join (Msk 2026-12-16 manual prompt).
        const inviteStub = t2.stubJoinUpdate({ key: { remoteJid: G2 }, messageStubType: '31',
            messageTimestamp: nowSec, messageStubParameters: ['666666666666666@lid'] },
            { type: 'append' });
        assert.ok(inviteStub && inviteStub.participants.length === 1, 'invite-link fresh append stub = join');
        assert.strictEqual(t2.stubJoinUpdate({ key: { remoteJid: G2 }, messageStubType: 31,
            messageTimestamp: nowSec - 3600, messageStubParameters: ['666666666666666@lid'] },
            { type: 'append' }), null, 'old invite stub ignored');
        // Invite stub-e parameters khali, joiner sudhu author-e
        // (Msk 2026-12-17 screenshot): author fallback join hobe.
        const authorStub = t2.stubJoinUpdate(
            { key: { remoteJid: G2, participant: '777777777777777@lid' },
              messageStubType: 31, messageTimestamp: nowSec, messageStubParameters: [] },
            { type: 'notify' });
        assert.ok(authorStub && authorStub.action === 'invite' &&
            authorStub.participants[0] === '777777777777777@lid',
            'invite stub author fallback');
        const indexSrc = fs.readFileSync(path.join(ROOT, 'index.js'), 'utf8');
        const subSrc = fs.readFileSync(path.join(ROOT, 'lib', 'subBots.js'), 'utf8');
        assert.ok(indexSrc.includes('stubJoinUpdate') && indexSrc.includes('seedAllGroups'),
            'main wires stub join + connect seed');
        assert.ok(subSrc.includes('stubJoinUpdate') && subSrc.includes('seedAllGroups'),
            'sub wires stub join + connect seed');
        fs.rmSync(trackerFile, { force: true });
        delete process.env.MAHIRU_JOIN_TRACKER_FILE;

        console.log('check-welcome-join: ALL PASS');
    } finally { restore(); }
})().catch(e => { restore(); console.error(e); process.exit(1); });
