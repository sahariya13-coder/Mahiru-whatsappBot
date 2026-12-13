'use strict';
// Regression: view-once photo must never be silent in Telegram.
//  - wrapper + media keys  -> downloaded and forwarded
//  - flag-style viewOnce   -> detected (old code missed it)
//  - wrapper, no keys      -> Bangla unavailable notice, no fake success
//  - empty shell           -> grace wait, notice only if content never comes
const assert = require('assert');
const { inspectViewOnce, handleViewOnce, createEmptyShellTracker } = require('../lib/viewOnceForward');

const base = {
    senderName: 'Murad', isGroup: true, groupName: 'Bot test',
    chatId: '120363@g.us', msgId: 'ABC123', participant: '123@lid',
    caption: 'dekho', time: 1765500000000
};

(async () => {
    // 1. Wrapper view-once WITH media keys -> forward photo.
    let sentMedia = null; let notices = [];
    const withKeys = { key: { id: 'ABC123' }, message: { viewOnceMessageV2: { message: { imageMessage: { url: 'https://x/y', directPath: '/v/x', mediaKey: Buffer.from('k'), mimetype: 'image/jpeg', caption: 'dekho' } } } } };
    let r = await handleViewOnce(withKeys, {
        ...base,
        download: async () => Buffer.from('jpeg-bytes'),
        sendMedia: async (p) => { sentMedia = p; return true; },
        sendNotice: async (t) => { notices.push(t); return true; }
    });
    assert.strictEqual(r.forwarded, true, 'media with keys must forward');
    assert.strictEqual(sentMedia.type, 'image');
    assert.ok(sentMedia.caption.includes('View-Once') && sentMedia.caption.includes('Murad') && sentMedia.caption.includes('Bot test'));
    assert.strictEqual(notices.length, 0, 'no unavailable notice when forwarded');

    // 2. Flag-style viewOnce (no wrapper) -> detected and forwarded.
    const flagStyle = { message: { imageMessage: { viewOnce: true, url: 'https://x/y', mediaKey: Buffer.from('k') } } };
    assert.strictEqual(inspectViewOnce(flagStyle).viewOnce, true, 'flag viewOnce detected');
    sentMedia = null;
    r = await handleViewOnce(flagStyle, {
        ...base, isGroup: false,
        download: async () => Buffer.from('x'),
        sendMedia: async (p) => { sentMedia = p; return true; },
        sendNotice: async (t) => { notices.push(t); return true; }
    });
    assert.strictEqual(r.forwarded, true, 'flag-style must forward');

    // 3. Wrapper WITHOUT media keys (web limit) -> notice, no download attempt.
    notices = [];
    const noKeys = { message: { viewOnceMessage: { message: { imageMessage: { mimetype: 'image/jpeg' } } } } };
    r = await handleViewOnce(noKeys, {
        ...base,
        download: async () => { throw new Error('must not download without keys'); },
        sendMedia: async () => { throw new Error('must not send'); },
        sendNotice: async (t) => { notices.push(t); return true; }
    });
    assert.strictEqual(r.forwarded, false);
    assert.strictEqual(notices.length, 1, 'unavailable notice sent');
    assert.ok(notices[0].includes('Murad') && notices[0].includes('Bot test') && notices[0].includes('ছবি'));
    assert.ok(notices[0].includes('forward করা গেল না') && notices[0].includes('normal photo'));

    // 4. Download fails -> notice instead of silence/fake success.
    notices = [];
    r = await handleViewOnce(withKeys, {
        ...base,
        download: async () => { throw new Error('403'); },
        sendMedia: async () => true,
        sendNotice: async (t) => { notices.push(t); return true; }
    });
    assert.strictEqual(r.forwarded, false);
    assert.strictEqual(notices.length, 1, 'download failure must notice');

    // 5. Normal photo is not view-once.
    assert.strictEqual(inspectViewOnce({ message: { imageMessage: { url: 'u' } } }).viewOnce, false);

    // 6. Empty shell: notice after grace; resolved shell stays silent.
    assert.strictEqual(inspectViewOnce({ message: {} }).emptyShell, true);
    const expired = [];
    const tracker = createEmptyShellTracker({ delayMs: 30, onExpire: (m) => expired.push(m) });
    tracker.note('chat|id1', { msgId: 'id1' });
    tracker.note('chat|id2', { msgId: 'id2' });
    assert.strictEqual(tracker.resolve('chat|id2'), true, 'late content resolves shell');
    await new Promise(res => setTimeout(res, 70));
    assert.deepStrictEqual(expired.map(m => m.msgId), ['id1'], 'only unresolved shell notices');

    console.log('check-viewonce: all assertions passed');
})().catch((e) => { console.error(e); process.exit(1); });
