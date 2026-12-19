// Free AI fallback chain check (Msk 2026-12-19): DeepSeek -> GPTs5,
// persona scrub, backupAI wiring. Network mock, live call na.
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

    const backup = fs.readFileSync('lib/backupAI.js', 'utf8');
    assert.ok(backup.includes("require('./freeAiFallback').chatFreeFallback"), 'backupAI chain wired');
    assert.ok(backup.includes('if (opts.image'), 'photo free-vision guard');
    const imagine = fs.readFileSync('commands/imagine.js', 'utf8');
    assert.ok(imagine.includes('sourceImageMsg') && imagine.includes('imageMessage?.caption'), 'imagine photo+prompt');
    console.log('check-free-ai-fallback PASS');
})().catch(e => { console.error(e); process.exit(1); });
