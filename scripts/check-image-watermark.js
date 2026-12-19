const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { WATERMARK_TEXT, addWatermark, withWatermark, guardImageWatermark, markAlreadyWatermarked } = require('../lib/imageWatermark');

(async () => {
    try { require.resolve('sharp'); } catch (e) { console.log('check-image-watermark SKIP (sharp nai)'); return; }
    assert.strictEqual(WATERMARK_TEXT, 'MSK • Mahiru Shiina');
    const src = fs.readFileSync(path.join(__dirname, '..', 'assets', 'bot_image.jpg'));
    const out = await addWatermark(src);
    assert.ok(Buffer.isBuffer(out) && out.length > 1000, 'watermarked jpeg buffer');
    assert.strictEqual(out[0], 0xff); assert.strictEqual(out[1], 0xd8); // JPEG magic

    const marked = await withWatermark({ image: src, caption: 'test' });
    assert.ok(Buffer.isBuffer(marked.image) && marked.caption === 'test');

    const text = { text: 'hello' };
    assert.strictEqual(await withWatermark(text), text, 'text untouched');

    let sent = null;
    const sock = { sendMessage: async (jid, content) => { sent = content; return { ok: true }; } };
    guardImageWatermark(sock);
    await sock.sendMessage('x@s.whatsapp.net', { image: src });
    assert.ok(Buffer.isBuffer(sent.image) && sent.image.length > 1000, 'sendMessage wraps image');

    // Double watermark na: marked buffer abar pathale (retry) eki thakbe
    const retry = await withWatermark({ image: marked.image });
    assert.strictEqual(retry.image, marked.image, 'retry-te double watermark na');
    const preMarked = markAlreadyWatermarked(Buffer.from(src));
    const pre = await withWatermark({ image: preMarked });
    assert.strictEqual(pre.image, preMarked, 'age theke watermark thakle abar na');
    const flagged = { image: src, __mahiruWatermarked: true };
    assert.strictEqual(await withWatermark(flagged), flagged, 'flag thakle abar na');

    const gate = fs.readFileSync(path.join(__dirname, '..', 'lib', 'pairingGate.js'), 'utf8');
    assert.ok(gate.includes('guardImageWatermark'), 'main/sub socket factory wired');
    console.log('check-image-watermark PASS');
})().catch((e) => { console.error(e); process.exit(1); });
