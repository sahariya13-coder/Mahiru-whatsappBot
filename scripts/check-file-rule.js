'use strict';
/** Msk file rule test: WhatsApp 2GB porjonto file, link shudhu beshi hoile.
 *  Boro video/image/audio document file hisebe jabe, stream+temp clean. */
const assert = require('assert');
const fs = require('fs');
const fr = require('../lib/fileRule');

assert.strictEqual(fr.WA_MAX_BYTES, 2 * 1024 * 1024 * 1024);
// waContent bachaai
assert.ok(fr.waContent({ buffer: Buffer.alloc(1), size: 10, mime: 'video/mp4' }).video);
assert.ok(fr.waContent({ buffer: Buffer.alloc(1), size: 100 * 1024 * 1024, mime: 'video/mp4', fileName: 'v.mp4' }).document,
    '100MB video document file');
assert.ok(fr.waContent({ buffer: Buffer.alloc(1), size: 1500 * 1024 * 1024, mime: 'application/vnd.android.package-archive', fileName: 'a.apk' }).document);
assert.ok(fr.waContent({ buffer: Buffer.alloc(1), size: 20 * 1024 * 1024, mime: 'image/jpeg', fileName: 'i.jpg' }).document);
assert.ok(fr.waContent({ buffer: Buffer.alloc(1), size: 5 * 1024 * 1024, mime: 'audio/mpeg' }).audio);

const bigFetch = (mb) => async () => {
    const chunk = Buffer.alloc(1024 * 1024, 7);
    let left = mb;
    return { ok: true, status: 200,
        headers: { get: () => String(mb * 1024 * 1024) },
        body: new ReadableStream({ pull(c) {
            if (left-- <= 0) return c.close();
            c.enqueue(chunk);
        } }) };
};
(async () => {
    // 80MB video URL -> document file, link na, temp clean
    let sent = null;
    const sock = { sendMessage: async (jid, content) => { sent = content; } };
    const out = await fr.sendUrlAsWaFile(sock, 'g@g.us', 'https://x/v.mp4', {
        fetchImpl: bigFetch(80), mime: 'video/mp4', fileName: 'v.mp4', caption: 'cap' });
    assert.strictEqual(out.how, 'file');
    assert.strictEqual(out.asDocument, true);
    assert.ok(sent.document?.url, 'document file path');
    assert.ok(!fs.existsSync(sent.document.url), 'temp cleaned');

    // 2GB-er beshi declared -> file-too-big (caller tokhon-i link/error)
    await assert.rejects(
        fr.downloadToTemp('https://x/big', { fetchImpl: bigFetch(2100) }),
        /file-too-big/);

    // Telegram downloader cap: 60MB > 49MB send limit
    await assert.rejects(
        fr.downloadToTemp('https://x/v', { fetchImpl: bigFetch(60), maxBytes: fr.TG_SEND_MAX_BYTES }),
        /file-too-big/);

    // Prize vault disk store: add -> fileStore, delete -> file gone
    process.chdir(require('path').join(__dirname, '..'));
    const gf = require('../lib/groupFeatures5');
    const rec = gf.addPrize({ name: 'T', type: 'file', mime: 'video/mp4',
        fileName: 't.mp4', data: Buffer.alloc(1024, 3).toString('base64') });
    assert.ok(rec.fileStore && !rec.data, 'disk store, base64 na');
    assert.ok(fs.existsSync(gf.prizeFilePath(rec)));
    assert.ok(gf.deletePrize(rec.id));
    assert.ok(!fs.existsSync(gf.prizeFilePath(rec)), 'delete-e file clean');

    // Stall: byte asa bondho hoile abort, card jome thakbe na
    // (Msk 2026-12-22; age 30 minute timeout chilo)
    assert.ok(fr.DOWNLOAD_TIMEOUT_MS <= 10 * 60 * 1000, 'download timeout simito');
    const stallFetch = (url, opts) => Promise.resolve({
        ok: true, status: 200,
        headers: { get: () => '1000000' },
        body: new ReadableStream({
            start(c) {
                c.enqueue(Buffer.alloc(1024, 1));
                opts.signal.addEventListener('abort', () => {
                    try { c.error(opts.signal.reason || new Error('aborted')); } catch {}
                });
            }
        }) });
    await assert.rejects(
        fr.downloadToTemp('https://x/stall', { fetchImpl: stallFetch, stallTimeout: 120 }),
        /stall|abort/i, 'stall hoile download abort');

    console.log('check-file-rule: PASS');
})().catch((e) => { console.error(e); process.exit(1); });
