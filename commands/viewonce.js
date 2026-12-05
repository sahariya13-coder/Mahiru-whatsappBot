const { downloadContentFromMessage } = require('@whiskeysockets/baileys');

function unwrapMessage(msg) {
    let m = msg || {};
    // Ephemeral / disappearing wrapper
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    if (m.viewOnceMessage?.message) return m.viewOnceMessage.message;
    if (m.viewOnceMessageV2?.message) return m.viewOnceMessageV2.message;
    if (m.viewOnceMessageV2Extension?.message) return m.viewOnceMessageV2Extension.message;
    return m;
}

function getQuotedMessage(message) {
    const m = unwrapMessage(message?.message);
    const ctx =
        m.extendedTextMessage?.contextInfo ||
        m.imageMessage?.contextInfo ||
        m.videoMessage?.contextInfo ||
        m.buttonsResponseMessage?.contextInfo ||
        m.listResponseMessage?.contextInfo ||
        m.templateButtonReplyMessage?.contextInfo ||
        null;
    return ctx?.quotedMessage || null;
}

function extractMedia(quoted) {
    if (!quoted) return null;
    const q = unwrapMessage(quoted);
    // viewOnceMessageV2 / V2Extension / viewOnceMessage wrappers
    const inner =
        q.viewOnceMessageV2Extension?.message ||
        q.viewOnceMessageV2?.message ||
        q.viewOnceMessage?.message ||
        q;
    const innerUnwrapped = unwrapMessage(inner);
    if (innerUnwrapped.imageMessage) return { type: 'image', msg: innerUnwrapped.imageMessage };
    if (innerUnwrapped.videoMessage) return { type: 'video', msg: innerUnwrapped.videoMessage };
    if (innerUnwrapped.audioMessage) return { type: 'audio', msg: innerUnwrapped.audioMessage };
    // Direct image/video/audio with viewOnce flag (old format)
    if (q.imageMessage?.viewOnce) return { type: 'image', msg: q.imageMessage };
    if (q.videoMessage?.viewOnce) return { type: 'video', msg: q.videoMessage };
    if (q.audioMessage?.viewOnce) return { type: 'audio', msg: q.audioMessage };
    return null;
}

async function downloadBuffer(mediaMsg, type) {
    const stream = await downloadContentFromMessage(mediaMsg, type);
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    return Buffer.concat(chunks);
}

async function viewonceCommand(sock, chatId, message) {
    try {
        const quoted = getQuotedMessage(message);
        const media = extractMedia(quoted);

        if (!media) {
            await sock.sendMessage(chatId, { text: '❌ একবার দেখা যায় এমন কোনো ছবি অথবা ভিডিওতে রিপ্লাই দিন।' }, { quoted: message });
            return;
        }

        const buffer = await downloadBuffer(media.msg, media.type);
        if (!buffer || !buffer.length) throw new Error('Empty media buffer');

        const caption = media.msg.caption || '';
        if (media.type === 'image') {
            await sock.sendMessage(chatId, { image: buffer, fileName: 'media.jpg', caption }, { quoted: message });
        } else if (media.type === 'video') {
            await sock.sendMessage(chatId, { video: buffer, fileName: 'media.mp4', caption }, { quoted: message });
        } else {
            await sock.sendMessage(chatId, { audio: buffer, ptt: true, mimetype: 'audio/ogg; codecs=opus' }, { quoted: message });
        }
    } catch (error) {
        console.error('[vv]', error?.message || error);
        await sock.sendMessage(chatId, {
            text: '❌ View-once মিডিয়া আনা যায়নি।\n\nসম্ভাব্য কারণ:\n• মিডিয়াটা আগেই খোলা হয়ে গেছে / expired হয়ে গেছে — View-once একবারই download করা যায়\n• Bot মিডিয়াটা পাওয়ার আগেই কেউ খুলে ফেলেছে\n\nনতুন একটা View-once ছবি/ভিডিও পাঠিয়ে, না খুলে সাথে সাথে ওটাতে reply দিয়ে `.vv` লিখুন।'
        }, { quoted: message });
    }
}

module.exports = viewonceCommand;
