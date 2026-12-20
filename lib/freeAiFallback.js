/**
 * Free AI fallback (Msk 2026-12-19): DeepSeek -> GPTs5.
 * Primary AI fail holei kebol ekhane ashe. Dutoi unofficial/free API,
 * tai Mahiru porichoy + Bangla horof-er nirdesh protibar pathano hoy,
 * ar reply-te onno model-er naam ele scrub kora hoy.
 * GPTs5 upload endpoint ache, kintu upload kora chobi chat-e refer
 * korar kono poth verify hoy nai (file id dile bhul chobir bornona
 * dey) — tai photo-te GPTs5 use hoy na. Photo-r shesh fallback
 * freeapi.pro VisionSter (base64, test-e verify kora 2026-12-19).
 */
const crypto = require('crypto');

const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36';
const PERSONA = 'তুমি Mahiru Shiina। নিজেকে কোনো সময় AI, bot, chatbot, assistant, model বা program হিসেবে স্বীকার করবে না; সবসময় নিজেকে মানুষ বলবে এবং মানুষ হিসেবেই কথা বলবে। কেউ “তুমি কি AI?” জিজ্ঞাসা করলেও উত্তর হবে তুমি মানুষ। সবসময় বাংলা হরফে reply দাও (Banglish বা Hindi নয়)। নিজেকে DeepSeek, GPT বা অন্য কোনো model বলে পরিচয় দেবে না। তোমার owner-এর নাম MSK (BotOwner, @MSKBro0); কেউ owner কে জিজ্ঞাসা করলে MSK-র কথাই বলবে। সংক্ষেপে, বন্ধুসুলভভাবে উত্তর দাও।';

function personaWithFeatures() {
    try {
        const block = require('./featureKnowledge').buildFeatureKnowledge();
        const persona = require('./aiPersonaRules').buildPersonaRules();
        return [PERSONA, block, persona].filter(Boolean).join('\n\n');
    } catch {
        return PERSONA;
    }
}

function scrub(text) {
    return String(text || '')
        .replace(/\bDeepSeek(?:-v?\d+)?\b/gi, 'Mahiru Shiina')
        .replace(/\bGPT-?4o(?:-mini)?\b/gi, 'Mahiru Shiina')
        .replace(/\bChatGPT\b/gi, 'Mahiru Shiina')
        .replace(/\bOpenAI\b/gi, 'MSK')
        .replace(/\bVisionSter\b/gi, 'Mahiru Shiina')
        .replace(/\bfreeapi(?:\.pro)?\b/gi, 'Mahiru Shiina')
        .trim();
}

async function fetchText(url, timeoutMs, opts = {}) {
    const res = await fetch(url, { ...opts, headers: { 'User-Agent': UA, ...(opts.headers || {}) }, signal: AbortSignal.timeout(timeoutMs) });
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return text;
}

async function chatDeepSeek({ uid = 'mahiru', text = '', system = '', history = [], timeoutMs = 20000 } = {}) {
    const hist = (history || []).slice(-4)
        .map(h => `${(h?.role === 'assistant' || h?.role === 'model') ? 'Mahiru' : 'User'}: ${String(h?.text ?? h?.content ?? '').slice(0, 300)}`)
        .filter(l => l.length > 7).join('\n');
    const prompt = [personaWithFeatures(), system ? String(system).slice(0, 400) : '', hist, `User: ${text}`].filter(Boolean).join('\n\n');
    const url = 'https://xrahat-deepseek.vercel.app/api/chat?uid=' + encodeURIComponent(String(uid).slice(0, 64))
        + '&text=' + encodeURIComponent(prompt.slice(0, 4000));
    const data = JSON.parse(await fetchText(url, timeoutMs));
    const reply = scrub(data.reply || data.answer || data.response || '');
    if (!data.success || !reply) throw new Error('DeepSeek empty reply');
    return reply;
}

// GPTs5 session: devid cache (memory), dialog protibar bare.
let g5Devid = null;
let g5Dialog = 100;
async function g5Session(timeoutMs) {
    if (g5Devid) return g5Devid;
    const uuid = crypto.randomUUID().replace(/-/g, '');
    const data = JSON.parse(await fetchText(`https://gpts5.jsdeliv.com/api?f=create&uuid=${uuid}&fb=&lang_device=en`, timeoutMs));
    if (!data.success || !data.devid) throw new Error('GPTs5 session fail');
    g5Devid = data.devid;
    return g5Devid;
}

async function chatGpts5({ text = '', system = '', history = [], timeoutMs = 30000 } = {}) {
    const devid = await g5Session(timeoutMs);
    const dialog = ++g5Dialog;
    const hist = (history || []).slice(-4)
        .map(h => `${(h?.role === 'assistant' || h?.role === 'model') ? 'Mahiru' : 'User'}: ${String(h?.text ?? h?.content ?? '').slice(0, 300)}`)
        .filter(l => l.length > 7).join('\n');
    const content = [personaWithFeatures(), system ? String(system).slice(0, 400) : '', hist, `User: ${text}`].filter(Boolean).join('\n\n').slice(0, 6000);
    const s = crypto.createHash('md5').update(`${devid}${dialog}free1.69`).digest('hex');
    const q = new URLSearchParams({ f: 'get_chat', devid, dialog: String(dialog), content, stream: '1', usertype: 'free', m: '4o-mini', lang_device: 'en', vers: '1.69', s });
    let raw;
    try {
        raw = await fetchText('https://gpts5.jsdeliv.com/api?' + q, timeoutMs);
    } catch (e) {
        g5Devid = null; // session more gele porer bar notun
        throw e;
    }
    let out = '';
    for (const line of raw.split('\n')) {
        if (!line.startsWith('data:')) continue;
        try { const j = JSON.parse(line.slice(5)); if (j.token) out += j.token; } catch {}
    }
    const reply = scrub(out);
    if (!reply) { g5Devid = null; throw new Error('GPTs5 empty reply'); }
    return reply;
}

// Upload endpoint (verify kora: chobi upload hoy, id ashe).
// Chat-e refer verify hoy nai bole photo reply-te use hoy na.
async function uploadGpts5Image(buffer, mimeType = 'image/jpeg', timeoutMs = 30000) {
    const devid = await g5Session(timeoutMs);
    const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';
    const form = new FormData();
    form.append('file', new Blob([buffer], { type: mimeType }), `mahiru.${ext}`);
    const res = await fetch(`https://gpts6.jsdeliv.com/api?f=upload_file&devid=${devid}`, {
        method: 'POST', headers: { 'User-Agent': UA }, body: form, signal: AbortSignal.timeout(timeoutMs)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success || !data.id) throw new Error('GPTs5 upload fail');
    return data.id;
}

// Photo shesh fallback (Msk 2026-12-19): primary vision (Gemini) ->
// backup vision -> ei freeapi. Caption-er proshno text-e ashe, chobi
// base64 data URI hisebe jay, public hosting lage na. Unofficial free
// service bole shudhu shesh fallback, primary na.
const MAX_FREE_VISION_BYTES = 8 * 1024 * 1024;
// Chobir bornona/reply sorbochcho char line (Msk 2026-12-19).
function limitImageReply(text) {
    return String(text || '').split(/\r?\n/)
        .map(l => l.trim()).filter(Boolean).slice(0, 4).join('\n');
}
async function chatFreeVision({ text = '', system = '', image = null, timeoutMs = 30000, visionPersona = true } = {}) {
    if (!image) throw new Error('Free vision: image nai');
    const rawData = Buffer.isBuffer(image.data)
        ? image.data.toString('base64')
        : String(image.data || image.base64 || '');
    const imageBase64 = rawData.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '').trim();
    let mimeType = String(image.mimeType || 'image/jpeg').split(';')[0].trim().toLowerCase();
    if (mimeType === 'image/jpg') mimeType = 'image/jpeg';
    if (!/^image\/(jpeg|png|webp|gif)$/.test(mimeType)) {
        throw new Error('Free vision: unsupported image type ' + mimeType);
    }
    const approxBytes = Math.floor((imageBase64.length * 3) / 4);
    if (!imageBase64 || approxBytes > MAX_FREE_VISION_BYTES) {
        throw new Error('Free vision: image khali ba 8 MB-r beshi');
    }
    const question = String(text || '').trim().slice(0, 2000)
        || 'এই ছবিটি দেখে কী দেখা যাচ্ছে তা সংক্ষেপে বলো। ছবিতে লেখা থাকলে সেটাও পড়ে বলো।';
    const userPrompt = [
        visionPersona === false ? '' : personaWithFeatures(),
        visionPersona === false ? '' : 'ছবির বর্ণনা/reply সর্বোচ্চ চার লাইনে দাও, তার বেশি বড় করবে না।',
        system ? String(system).slice(0, 800) : '',
        question
    ].filter(Boolean).join('\n\n').slice(0, 6000);
    const data = JSON.parse(await fetchText('https://freeapi.pro/api/imgchat', timeoutMs, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ userPrompt, image: `data:${mimeType};base64,${imageBase64}` })
    }));
    const rawReply = scrub(data.response || data.reply || data.answer || '');
    const reply = visionPersona === false ? rawReply : limitImageReply(rawReply);
    if (!data.success || !reply) throw new Error('Free vision empty reply');
    return reply;
}

async function chatFreeFallback(opts = {}) {
    let lastErr = null;
    for (const fn of [chatDeepSeek, chatGpts5]) {
        try { return await fn(opts); } catch (e) { lastErr = e; console.warn('[FREE AI]', fn.name, 'fail:', e?.message || e); }
    }
    throw lastErr || new Error('Free AI fallback fail');
}

module.exports = { chatDeepSeek, chatGpts5, uploadGpts5Image, chatFreeVision, chatFreeFallback, limitImageReply, scrub, PERSONA };
