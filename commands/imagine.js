const axios = require('axios');
const { startLoading } = require('../lib/loadingCard');
const { fetchBuffer } = require('../lib/myfunc');

async function imagineCommand(sock, chatId, message) {
    let loading = null;
    try {
        // Prompt: text, chobir caption, ba quoted chobi + prompt
        // (Msk 2026-12-19: chobi diye prompt dile oi chobi onujayi
        // notun chobi). Caption-e .imagine thakleo cholbe.
        const inner = message.message?.ephemeralMessage?.message || message.message || {};
        const prompt = inner.conversation?.trim() ||
                      inner.extendedTextMessage?.text?.trim() ||
                      inner.imageMessage?.caption?.trim() || '';
        const imagePrompt = prompt.replace(/^\.(imagine|flux|dalle)\b/i, '').trim();
        const quoted = inner.extendedTextMessage?.contextInfo?.quotedMessage;
        const quotedInner = quoted?.ephemeralMessage?.message || quoted || {};
        const sourceImageMsg = inner.imageMessage ? message
            : (quotedInner.imageMessage ? { key: message.key, message: quoted } : null);
        
        if (!imagePrompt) {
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
        let basePrompt = imagePrompt;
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
                if (desc) basePrompt = `${desc}. Change/apply: ${imagePrompt}`;
                await loading.set(45);
            } catch (e) { console.warn('[IMAGINE] source image describe fail:', e?.message || e); }
        }

        // Enhance the prompt with quality keywords
        const enhancedPrompt = enhancePrompt(basePrompt);

        // Make API request
        const response = await axios.get(`https://shizoapi.onrender.com/api/ai/imagine?apikey=shizo&query=${encodeURIComponent(enhancedPrompt)}`, {
            responseType: 'arraybuffer'
        });

        // Convert response to buffer
        const imageBuffer = Buffer.from(response.data);

        await loading.complete();
        await sock.sendMessage(chatId, {
            image: imageBuffer,
            caption: `🎨 আপনার বর্ণনা অনুযায়ী তৈরি ছবি: "${imagePrompt}"`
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