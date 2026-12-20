const gTTS = require('gtts');
const fs = require('fs');
const path = require('path');
const { startLoading } = require('../lib/loadingCard');

async function ttsCommand(sock, chatId, text, message, language = 'en') {
    if (!text) {
        await sock.sendMessage(chatId, { text: 'ভয়েসে রূপান্তরের জন্য লেখাটি দিন।' });
        return;
    }

    // Main/sub ek-i ms-e file name mile jabe na
    const fileName = `tts-${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2, 8)}.mp3`;
    const filePath = path.join(__dirname, '..', 'assets', fileName);

    let loading = null;
    try {
        loading = await startLoading(sock, chatId, { kind: 'Voice Audio', icon: '🎙️', quoted: message });
        await loading.set(20);
        const gtts = new gTTS(text, language);
        await new Promise((resolve, reject) => {
            gtts.save(filePath, (err) => err ? reject(err) : resolve());
        });
        await loading.complete();
        await sock.sendMessage(chatId, {
            audio: { url: filePath },
            mimetype: 'audio/mpeg'
        }, { quoted: message });
        await loading.remove();
        return true;
    } catch (e) {
        console.error('[TTS] error:', e?.message || e);
        if (loading && await loading.fail('TTS অডিও তৈরি করতে সমস্যা হয়েছে।').catch(() => false)) return false;
        await sock.sendMessage(chatId, { text: '❌ TTS অডিও তৈরি করতে সমস্যা হয়েছে।' }, { quoted: message }).catch(() => {});
        return false;
    } finally {
        try { fs.unlinkSync(filePath); } catch {}
    }
}

module.exports = ttsCommand;
