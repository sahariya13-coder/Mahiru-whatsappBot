// Free AI fallback chain check (Msk 2026-12-19): DeepSeek -> GPTs5,
// free vision (freeapi) shesh fallback, char-line sima, persona
// scrub, backupAI wiring. Network mock, live call na.
const assert = require('assert');
const fs = require('fs');
const free = require('../lib/freeAiFallback');

(async () => {
    const calls = [];
    global.fetch = async (url) => {
        calls.push(String(url));
        if (String(url).includes('xrahat-deepseek')) {
            return { ok: true, status: 200, text: async () => JSON.stringify({ success: true, reply: 'আমি DeepSeek, হ্যালো!' }) };
        }
        throw new Error('unexpected ' + url);
    };
    const r1 = await free.chatFreeFallback({ uid: 'u1', text: 'হ্যালো' });
    assert.ok(r1.includes('Mahiru Shiina') && !/DeepSeek/.test(r1), 'persona scrub');
    assert.ok(decodeURIComponent(calls[0]).includes('বাংলা হরফে'), 'Bangla instruction sent');

    // DeepSeek fail -> GPTs5 SSE
    global.fetch = async (url) => {
        const u = String(url);
        if (u.includes('xrahat-deepseek')) return { ok: false, status: 500, text: async () => 'err' };
        if (u.includes('f=create')) return { ok: true, status: 200, text: async () => JSON.stringify({ success: true, devid: 'abc123' }) };
        if (u.includes('f=get_chat')) {
            assert.ok(u.includes('s=') && u.includes('dialog='), 'signature params');
            return { ok: true, status: 200, text: async () => 'data: {"token":"হ্যালো "}\n\ndata: {"token":"বস"}\n\ndata: {"token":null,"finish":"stop"}\n' };
        }
        throw new Error('unexpected ' + u);
    };
    const r2 = await free.chatFreeFallback({ uid: 'u1', text: 'হ্যালো' });
    assert.strictEqual(r2, 'হ্যালো বস');

    // Free vision: base64 + caption proshno, persona/Bangla/char-line
    // nirdesh prompt-e, reply chhete sorbochcho char line.
    let visionBody = null;
    global.fetch = async (url, opts) => {
        assert.ok(String(url).includes('freeapi.pro/api/imgchat'), 'free vision endpoint');
        visionBody = JSON.parse(opts.body);
        return { ok: true, status: 200, text: async () => JSON.stringify({
            success: true, response: 'লাইন ১\nলাইন ২\nলাইন ৩\nলাইন ৪\nলাইন ৫\nলাইন ৬' }) };
    };
    const r3 = await free.chatFreeVision({
        text: 'ছবিতে কী আছে?',
        image: { data: Buffer.from('fake-png'), mimeType: 'image/png' }
    });
    assert.strictEqual(r3.split('\n').length, 4, 'vision reply max 4 lines');
    assert.ok(visionBody.image.startsWith('data:image/png;base64,'), 'vision base64 data URI');
    assert.ok(visionBody.userPrompt.includes('Mahiru Shiina'), 'vision persona');
    assert.ok(visionBody.userPrompt.includes('বাংলা হরফে'), 'vision Bangla instruction');
    assert.ok(visionBody.userPrompt.includes('সর্বোচ্চ চার লাইনে'), 'vision 4-line instruction');
    assert.ok(visionBody.userPrompt.includes('ছবিতে কী আছে?'), 'caption question sent');
    assert.strictEqual(free.limitImageReply('a\n\nb\nc\nd\ne'), 'a\nb\nc\nd', 'limitImageReply');

    const backup = fs.readFileSync('lib/backupAI.js', 'utf8');
    assert.ok(backup.includes("require('./freeAiFallback').chatFreeFallback"), 'backupAI chain wired');
    assert.ok(backup.includes("require('./freeAiFallback').chatFreeVision"), 'backup vision -> free vision wired');
    assert.ok(backup.includes('if (opts.image'), 'photo free-vision guard');
    const core = fs.readFileSync('lib/mahiruCore.js', 'utf8');
    assert.ok(core.includes('সর্বোচ্চ চার লাইনে') && core.includes('slice(0, 4)'), 'core photo 4-line limit');
    const imagine = fs.readFileSync('commands/imagine.js', 'utf8');
    assert.ok(imagine.includes('sourceImageMsg') && imagine.includes('imageMessage?.caption'), 'imagine photo+prompt');
    assert.ok(imagine.includes('visionPersona: false'), 'imagine internal describe exempt');
    console.log('check-free-ai-fallback PASS');
})().catch(e => { console.error(e); process.exit(1); });
