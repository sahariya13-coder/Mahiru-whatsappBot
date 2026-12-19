const axios = require('axios');
const { startLoading } = require('../lib/loadingCard');
const { fetchBuffer } = require('../lib/myfunc');

async function imagineCommand(sock, chatId, message) {
    let loading = null;
    try {
        // Prompt: text, chobir caption, ba quoted chobi + prompt
        // (Msk 2026-12-19: chobi diye prompt dile oi chobi onujayi
        // notun chobi). Caption-e .imagine thakleo cholbe.
        const unwrap = (m) => { let x = m || {}; for (let i = 0; i < 5; i++) { const n = x.ephemeralMessage?.message || x.viewOnceMessage?.message || x.viewOnceMessageV2?.message || x.viewOnceMessageV2Extension?.message; if (!n) break; x = n; } return x; };
        const inner = unwrap(message.message);
        const prompt = inner.conversation?.trim() ||
                      inner.extendedTextMessage?.text?.trim() ||
                      inner.imageMessage?.caption?.trim() || '';
        const imagePrompt = prompt.replace(/^\.(imagine|flux|dalle)\b/i, '').trim();
        const quoted = inner.extendedTextMessage?.contextInfo?.quotedMessage;
        const quotedInner = unwrap(quoted);
        const ctx = inner.extendedTextMessage?.contextInfo || inner.imageMessage?.contextInfo || {};
        const sourceImageMsg = inner.imageMessage ? { key: message.key, message: inner }
            : (quotedInner.imageMessage ? { key: { remoteJid: chatId, id: ctx.stanzaId || message.key?.id, participant: ctx.participant, fromMe: false }, message: quotedInner } : null);
        
        const effectivePrompt = imagePrompt || (sourceImageMsg ? 'recreate this image in the same style' : '');
        if (!effectivePrompt) {
            await sock.sendMessage(chatId, {
                text: 'ছবি তৈরির বর্ণনা দিন।\nউদাহরণ: .imagine পাহাড়ের ওপর সুন্দর সূর্যাস্ত'
            }, {
                quoted: message
            });
            return;
        }

        loading = await startLoading(sock, chatId, { kind: 'AI Image', icon: '🎨', quoted: message });
        await loading.set(20);

        // Chobi thakle age vision diye bornona, tarpor prompt miliye
        // notun chobi (asol chobi edit na, bornona-vittik generate).
        let basePrompt = effectivePrompt;
        if (sourceImageMsg) {
            try {
                let downloadMediaMessage = null;
                try { ({ downloadMediaMessage } = require('@whiskeysockets/baileys')); }
                catch { try { ({ downloadMediaMessage } = require('baileys')); } catch {} }
                const buf = await downloadMediaMessage(sourceImageMsg, 'buffer', {},
                    { logger: { info() {}, error() {}, warn() {}, debug() {}, trace() {}, child() { return this; } },
                      reuploadRequest: sock?.updateMediaMessage });
                const desc = await require('../lib/backupAI').chatWithBackupAI({
                    text: 'Describe this image in English in one detailed sentence for image generation: subject, colors, style, background.',
                    // Bhitorer English bornona, user reply na — Bangla/
                    // char-line sima ekhane lagbe na.
                    visionPersona: false,
                    image: { data: buf, mimeType: (inner.imageMessage || quotedInner.imageMessage)?.mimetype || 'image/jpeg' }
                });
                if (!desc) throw new Error('source image describe empty');
                basePrompt = `${desc}. Change/apply: ${effectivePrompt}`;
                await loading.set(45);
            } catch (e) {
                // Chobi deya hoyeche kintu pora jayni — somporkohin chobi
                // baniye deya jabe na, sothik error dite hobe.
                console.warn('[IMAGINE] source image describe fail:', e?.message || e);
                throw new Error('source image could not be read');
            }
        }

        // Enhance the prompt with quality keywords
        const enhancedPrompt = enhancePrompt(basePrompt);

        // Image API: Mahiru-ai nijer endpoint primary (Msk 2026-12-20),
        // pollinations + shizo fallback. Asol image kina magic byte
        // diye jachai — error JSON/HTML ele porer API-te jabe.
        await loading.set(60);
        const rawImage = await fetchImagineImage(enhancedPrompt);
        // Image gen chobite kono watermark-i na (Msk 2026-12-20):
        // provider-er (pollinations.ai) lekha niche crop kore bad,
        // owner watermark-o bosbe na (socket guard bypass mark).
        const imageBuffer = await require('../lib/imageWatermark').stripProviderWatermark(rawImage);
        await loading.set(90);

        await loading.complete();
        await sock.sendMessage(chatId, {
            image: imageBuffer,
            caption: `🎨 আপনার বর্ণনা অনুযায়ী তৈরি ছবি: "${effectivePrompt}"`
        }, {
            quoted: message
        });
        await loading.remove();
    } catch (error) {
        console.error('Error in imagine command:', error);
        if (loading && await loading.fail('ছবি তৈরি করা যায়নি। পরে আবার চেষ্টা করুন।')) return;
        await sock.sendMessage(chatId, {
            text: '❌ ছবি তৈরি করা যায়নি। পরে আবার চেষ্টা করুন।'
        }, {
            quoted: message
        });
    }
}

function isImageBuffer(buf) {
    if (!buf || buf.length < 1024) return false;
    const jpeg = buf[0] === 0xff && buf[1] === 0xd8;
    const png = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    const webp = buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
    return jpeg || png || webp;
}

async function fetchImagineImage(prompt) {
    const seed = Math.floor(Math.random() * 1000000);
    const urls = [
        `https://mahiru-shiina-ai.vercel.app/api/imagine?text=${encodeURIComponent(prompt.slice(0, 500))}`,
        `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt.slice(0, 500))}?width=1024&height=1024&nologo=true&seed=${seed}`,
        `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt.slice(0, 300))}?width=768&height=768&nologo=true&model=turbo&seed=${seed + 1}`,
        `https://shizoapi.onrender.com/api/ai/imagine?apikey=shizo&query=${encodeURIComponent(prompt)}`
    ];
    let lastErr = null;
    for (const url of urls) {
        try {
            const response = await axios.get(url, {
                responseType: 'arraybuffer',
                timeout: 90000,
                headers: { 'User-Agent': 'Mozilla/5.0 (compatible; MahiruBot/3.0)' }
            });
            const buf = Buffer.from(response.data);
            if (isImageBuffer(buf)) return buf;
            lastErr = new Error(`not an image (${buf.length} bytes) from ${new URL(url).hostname}`);
        } catch (e) {
            lastErr = e;
            console.warn('[IMAGINE] image api fail:', new URL(url).hostname, e?.response?.status || e?.message || e);
        }
    }
    throw lastErr || new Error('all image APIs failed');
}

// Function to enhance the prompt
function enhancePrompt(prompt) {
    // Quality enhancing keywords
    const qualityEnhancers = [
        'high quality',
        'detailed',
        'masterpiece',
        'best quality',
        'ultra realistic',
        '4k',
        'highly detailed',
        'professional photography',
        'cinematic lighting',
        'sharp focus'
    ];

    // Randomly select 3-4 enhancers
    const numEnhancers = Math.floor(Math.random() * 2) + 3; // Random number between 3-4
    const selectedEnhancers = qualityEnhancers
        .sort(() => Math.random() - 0.5)
        .slice(0, numEnhancers);

    // Combine original prompt with enhancers
    return `${prompt}, ${selectedEnhancers.join(', ')}`;
}

module.exports = imagineCommand; 