const gTTS = require('gtts');
const fs = require('fs');
const path = require('path');

async function ttsCommand(sock, chatId, text, message, language = 'en') {
    if (!text) {
        await sock.sendMessage(chatId, { text: 'ভয়েসে রূপান্তরের জন্য লেখাটি দিন।' });
        return;
    }

    const fileName = `tts-${Date.now()}.mp3`;
    const filePath = path.join(__dirname, '..', 'assets', fileName);

    const gtts = new gTTS(text, language);
    return new Promise((resolve) => {
    gtts.save(filePath, async function (err) {
        if (err) {
            await sock.sendMessage(chatId, { text: 'TTS অডিও তৈরি করতে সমস্যা হয়েছে।' });
            return resolve(false);
        }

        await sock.sendMessage(chatId, {
            audio: { url: filePath },
            mimetype: 'audio/mpeg'
        }, { quoted: message });

        try { fs.unlinkSync(filePath); } catch {}
        resolve(true);
    });
    });
}

module.exports = ttsCommand;
