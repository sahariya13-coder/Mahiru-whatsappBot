'use strict';
// Boro file part system (Msk 2026-12-25): backup 42.9 MB hole fail
// na kore 18 MB part-e jabe, restore-e sob part jora hobe; reply/
// broadcast-e part ele jora diye WhatsApp-e jabe. Bot API upload
// 50 MB, getFile download 20 MB — part download limit-er niche.
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const fp = require('../lib/fileParts');

// 42.9 MB asol akarer file: part, prottekta 18 MB-er niche, ulta
// order-e jora dile hubohu asol file.
const big = crypto.randomBytes(Math.floor(42.9 * 1024 * 1024));
const parts = fp.splitBuffer(big, 'AmarBot-Backup-test.bin');
assert.ok(parts.length >= 3, '42.9MB -> 3 part, got ' + parts.length);
for (const p of parts) assert.ok(p.buffer.length <= fp.BACKUP_PART_BYTES, 'part download limit-er niche');
assert.ok(parts.every(p => fp.isPartFileName(p.fileName)), 'part file name');
const joined = fp.joinParts([...parts].reverse().map(p => p.buffer));
assert.strictEqual(joined.fileName, 'AmarBot-Backup-test.bin');
assert.ok(joined.buffer.equals(big), 'jora file hubohu asol');
// Kom part / bhul part = reject, ordhek na.
assert.throws(() => fp.joinParts(parts.slice(1).map(p => p.buffer)), /Part baki/);
const other = fp.splitBuffer(crypto.randomBytes(20 * 1024 * 1024), 'x.bin');
assert.throws(() => fp.joinParts([parts[0].buffer, other[1].buffer, parts[2].buffer]), /ek file-er na|milche na/);
// Chhoto file ek file-ei, header chara.
const small = fp.splitBuffer(Buffer.from('hello'), 'a.txt');
assert.strictEqual(small.length, 1); assert.strictEqual(small[0].part, false);

// Boro user-bot backup: fail na, part ashe, jora diye inspect hoy.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-parts-'));
try {
    fs.mkdirSync(path.join(root, 'session-sub1'), { recursive: true });
    fs.mkdirSync(path.join(root, 'data', 'sub-1'), { recursive: true });
    fs.writeFileSync(path.join(root, 'session-sub1', 'creds.json'), JSON.stringify({ registered: true, me: { id: 'fake' } }));
    fs.writeFileSync(path.join(root, 'session-sub1', 'pre-key-1.json'), '{}');
    fs.writeFileSync(path.join(root, 'data', 'sub-1', 'big.json'),
        JSON.stringify({ blob: crypto.randomBytes(24 * 1024 * 1024).toString('base64') }));
    const ub = require('../lib/userBotBackup');
    const made = ub.createUserBotBackup({ root, slot: 1, ownerTgId: '1001', includeSession: true });
    assert.ok(made.buffer.length > 20 * 1024 * 1024, 'backup 20MB-er beshi: ' + made.buffer.length);
    assert.ok(made.parts.length >= 2, 'backup part hoyeche');
    for (const p of made.parts) assert.ok(p.buffer.length <= fp.BACKUP_PART_BYTES);
    const back = fp.joinParts(made.parts.map(p => p.buffer));
    const info = ub.inspectUserBotBackup(back.buffer, made.key, { slot: 1, ownerTgId: '1001' });
    assert.ok(info.fileCount >= 2, 'jora backup inspect ok');
} finally { fs.rmSync(root, { recursive: true, force: true }); }

// Control bot: reply-te part ele jora diye WhatsApp-e; restore-e
// part ele confirm screen (confirm chapbo na — restore hobe na).
const tc = require('../lib/telegramControl');
const sent = []; const waSent = [];
const fileBytes = new Map();
const fetchImpl = async (url, opts) => {
    if (String(url).includes('/file/bot')) {
        const id = String(url).split('/').pop();
        return { ok: true, arrayBuffer: async () => fileBytes.get(id) || Buffer.from('x') };
    }
    let body = {}; try { body = JSON.parse(opts.body || '{}'); } catch {}
    sent.push({ method: String(url).split('/').pop(), body });
    const result = String(url).endsWith('/getFile')
        ? { file_path: 'docs/' + body.file_id }
        : { message_id: 99, entities: [{ type: 'custom_emoji' }] };
    return { ok: true, json: async () => ({ ok: true, result }) };
};
const sock = {
    user: { id: '999@s.whatsapp.net', name: 'Mahiru Shiina' },
    authState: { creds: { registered: true } }, __mahiruConnectionState: 'open',
    ws: { readyState: 1 },
    groupFetchAllParticipating: async () => ({ '123@g.us': { subject: 'Bot test' } }),
    sendMessage: async (chatId, content) => { waSent.push({ chatId, content }); return { key: { id: 'o' + waSent.length } }; }
};
const chat = { chatId: '123@g.us', isGroup: true, groupName: 'Bot test', name: '', phone: '', lid: '',
    lastTime: 1, lastPreview: 'hi', unread: 0, messages: [{ msgId: 'm1', text: 'hi', senderName: 'Murad', time: 1 }] };
const inbox = { listChats: () => [chat], getChat: (id) => id === chat.chatId ? chat : null,
    get: () => ({ ...chat.messages[0], chatId: chat.chatId, isGroup: true }),
    list: () => [], record: () => {}, markRead: () => {}, getIgnoreOwn: () => false, setIgnoreOwn: () => {} };
const deps = { mediaGroupDelayMs: 30,
    config: { token: 'test-token', chatId: '111', adminIds: ['111'] },
    mainAdmins: [], subBotAdmins: [], subAdmins: { 1: '444' },
    fetchImpl, getSock: () => sock, telegramInbox: inbox,
    subBots: { getSubBotSocket: () => sock, getSubBotMode: () => 'normal',
        listSubBots: () => [{ slot: 1, status: 'connected' }] } };
const cb = (uid, data) => ({ callback_query: { id: 'cb', from: { id: uid }, data,
    message: { message_id: 5, chat: { id: uid, type: 'private' } } } });
const msg = (uid, extra) => ({ message: { message_id: 6, from: { id: uid },
    chat: { id: uid, type: 'private' }, ...extra } });
const wait = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
    // Reply part: 2 part-e bhag kora file, ekta ekta kore pathano.
    const payload = crypto.randomBytes(1024 * 100);
    const rparts = fp.splitBuffer(payload, 'movie.mkv', { maxPartBytes: 60 * 1024 });
    assert.strictEqual(rparts.length, 2);
    rparts.forEach((p, i) => fileBytes.set('rp' + i, p.buffer));
    await tc.handleTelegramUpdate(cb(444, 'inbox'), deps);
    const pr = await tc.handleTelegramUpdate(cb(444, 'inboxchatreply:0'), deps);
    assert.strictEqual(pr.action, 'inbox-chat-reply-prompt');
    for (let i = 0; i < 2; i++) {
        const r = await tc.handleTelegramUpdate(msg(444, { caption: i === 0 ? 'boro file' : '',
            document: { file_id: 'rp' + i, file_name: rparts[i].fileName,
                mime_type: 'application/octet-stream', file_size: rparts[i].buffer.length } }), deps);
        assert.strictEqual(r.action, 'media-group-collecting', 'part ' + i);
        await wait(250);
    }
    const c = await tc.handleTelegramUpdate(cb(444, 'custbtn:send'), deps);
    assert.strictEqual(c.action, 'custbtn-sent', 'part jora confirm, got ' + c.action);
    assert.strictEqual(waSent.length, 1);
    assert.strictEqual(waSent[0].content.fileName, 'movie.mkv');
    const sentBuf = waSent[0].content.document;
    assert.ok(Buffer.isBuffer(sentBuf) && sentBuf.equals(payload), 'WhatsApp-e hubohu jora file');

    // Restore part: plain backup part pathale confirm screen.
    const plain = require('zlib').gzipSync(Buffer.from(JSON.stringify({
        app: 'Mahiru WhatsApp Bot', format: 1, createdAt: new Date().toISOString(),
        files: { 'data/x.json': crypto.randomBytes(4096).toString('base64') } })));
    const bparts = fp.splitBuffer(plain, 'Mahiru-Backup-test.json.gz', { maxPartBytes: 1200 });
    assert.ok(bparts.length >= 2);
    bparts.forEach((p, i) => fileBytes.set('bp' + i, p.buffer));
    let last = null;
    for (let i = 0; i < bparts.length; i++) {
        last = await tc.handleTelegramUpdate(msg(111, {
            document: { file_id: 'bp' + i, file_name: bparts[i].fileName,
                mime_type: 'application/octet-stream', file_size: bparts[i].buffer.length } }), deps);
    }
    assert.strictEqual(last.action, 'restore-confirm-prompt', 'restore part confirm, got ' + last.action);
    console.log('check-large-file-parts: OK');
})().catch(e => { console.error(e); process.exit(1); });
