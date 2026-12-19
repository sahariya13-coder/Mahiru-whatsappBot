const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { WATERMARK_TEXT, watermarkBox, addWatermark, withWatermark, guardImageWatermark, markAlreadyWatermarked, stripProviderWatermark } = require('../lib/imageWatermark');

(async () => {
    try { require.resolve('sharp'); } catch (e) { console.log('check-image-watermark SKIP (sharp nai)'); return; }
    assert.strictEqual(WATERMARK_TEXT, 'MSK • Mahiru Shiina');
    // Provider lekha (pollinations.ai) chobir ekdom nicher kinare thake:
    // owner watermark box niche-dan kone flush boshe oita dheke debe,
    // niche alada kore provider lekha dekha jabe na (Msk 2026-12-19)
    for (const [w, h] of [[1024, 1024], [768, 768], [512, 512], [1280, 720]]) {
        const b = watermarkBox(w, h);
        assert.strictEqual(b.left + b.boxW, w, 'box dan kinare flush ' + w + 'x' + h);
        assert.strictEqual(b.top + b.boxH, h, 'box nicher kinare flush ' + w + 'x' + h);
        assert.ok(b.boxH >= Math.round(w * 0.035), 'strip provider lekha dhakar moto lomba');
        assert.ok(b.fontSize <= Math.round(w * 0.025), 'halka choto lekha, ghono boro na');
    }
    const wmSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'imageWatermark.js'), 'utf8');
    assert.ok(!wmSrc.includes('<rect'), 'ghono kalo box thakbe na');
    assert.ok(wmSrc.includes('fill-opacity="0.38"'), 'provider-er cheyeo halka sada lekha');
    assert.ok(wmSrc.includes('.flip()'), 'provider lekha uporer ongsho flip kore dhaka');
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

    // Image gen: kono watermark-i na (Msk 2026-12-20) — provider
    // strip crop, owner watermark bypass
    const stripped = await stripProviderWatermark(src);
    assert.ok(Buffer.isBuffer(stripped) && stripped.length > 1000, 'stripped jpeg');
    const sm = await require('sharp')(stripped).metadata();
    const om = await require('sharp')(src).metadata();
    assert.ok(sm.height < om.height, 'provider strip crop hoyeche');
    const bypass = await withWatermark({ image: stripped });
    assert.strictEqual(bypass.image, stripped, 'image gen-e owner watermark bosbe na');

    const gate = fs.readFileSync(path.join(__dirname, '..', 'lib', 'pairingGate.js'), 'utf8');
    assert.ok(gate.includes('guardImageWatermark'), 'main/sub socket factory wired');
    console.log('check-image-watermark PASS');
})().catch((e) => { console.error(e); process.exit(1); });
