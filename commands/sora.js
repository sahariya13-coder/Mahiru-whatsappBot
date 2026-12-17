const axios = require('axios');
const { startLoading } = require('../lib/loadingCard');

async function soraCommand(sock, chatId, message) {
    let loading = null;
    try {
        const rawText = message.message?.conversation?.trim() ||
            message.message?.extendedTextMessage?.text?.trim() ||
            message.message?.imageMessage?.caption?.trim() ||
            message.message?.videoMessage?.caption?.trim() ||
            '';

        // Extract prompt after command keyword or use quoted text
        const used = (rawText || '').split(/\s+/)[0] || '.sora';
        const args = rawText.slice(used.length).trim();
        const quoted = message.message?.extendedTextMessage?.contextInfo?.quotedMessage;
        const quotedText = quoted?.conversation || quoted?.extendedTextMessage?.text || '';
        const input = args || quotedText;

        if (!input) {
            await sock.sendMessage(chatId, { text: 'ভিডিও তৈরির বর্ণনা দিন। উদাহরণ: .sora নীল ছোট চুলের অ্যানিমে মেয়ে' }, { quoted: message });
            return;
        }

        loading = await startLoading(sock, chatId, { kind: 'AI Video', icon: '🎬', quoted: message });
        await loading.set(20);
        const apiUrl = `https://okatsu-rolezapiiz.vercel.app/ai/txt2video?text=${encodeURIComponent(input)}`;
        const { data } = await axios.get(apiUrl, { timeout: 60000, headers: { 'user-agent': 'Mozilla/5.0' } });

        const videoUrl = data?.videoUrl || data?.result || data?.data?.videoUrl;
        if (!videoUrl) {
            throw new Error('No videoUrl in API response');
        }

        await loading.complete();
        await sock.sendMessage(chatId, {
            video: { url: videoUrl },
            mimetype: 'video/mp4',
            caption: `বর্ণনা: ${input}`
        }, { quoted: message });
        await loading.remove();
    } catch (error) {
        console.error('[SORA] error:', error?.message || error);
        if (loading && await loading.fail('ভিডিও তৈরি করা যায়নি। পরে অন্য বর্ণনা দিয়ে চেষ্টা করুন।')) return;
        await sock.sendMessage(chatId, { text: 'ভিডিও তৈরি করা যায়নি। পরে অন্য বর্ণনা দিয়ে চেষ্টা করুন।' }, { quoted: message });
    }
}

module.exports = soraCommand;


