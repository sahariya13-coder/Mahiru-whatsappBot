const fs = require('fs');
const path = require('path');
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');

const STORE_PATH = path.join(__dirname, '../data/antidelete-store.json');

function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
}

function unwrapMessage(msg) {
    let m = msg || {};
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    if (m.viewOnceMessage?.message) return m.viewOnceMessage.message;
    if (m.viewOnceMessageV2?.message) return m.viewOnceMessageV2.message;
    if (m.viewOnceMessageV2Extension?.message) return m.viewOnceMessageV2Extension.message;
    return m;
}

function getQuotedInfo(message) {
    const m = unwrapMessage(message?.message);
    const ctx =
        m.extendedTextMessage?.contextInfo ||
        m.imageMessage?.contextInfo ||
        m.videoMessage?.contextInfo ||
        m.buttonsResponseMessage?.contextInfo ||
        m.listResponseMessage?.contextInfo ||
        m.templateButtonReplyMessage?.contextInfo ||
        null;
    return { quoted: ctx?.quotedMessage || null, stanzaId: ctx?.stanzaId || '', ctx };
}

function extractMedia(quoted) {
    if (!quoted) return null;
    const q = unwrapMessage(quoted);
    const inner =
        q.viewOnceMessageV2Extension?.message ||
        q.viewOnceMessageV2?.message ||
        q.viewOnceMessage?.message ||
        q;
    const innerUnwrapped = unwrapMessage(inner);
    if (innerUnwrapped.imageMessage) return { type: 'image', msg: innerUnwrapped.imageMessage };
    if (innerUnwrapped.videoMessage) return { type: 'video', msg: innerUnwrapped.videoMessage };
    if (innerUnwrapped.audioMessage) return { type: 'audio', msg: innerUnwrapped.audioMessage };
    if (q.imageMessage?.viewOnce) return { type: 'image', msg: q.imageMessage };
    if (q.videoMessage?.viewOnce) return { type: 'video', msg: q.videoMessage };
    if (q.audioMessage?.viewOnce) return { type: 'audio', msg: q.audioMessage };
    return null;
}

// Antidelete already downloads every incoming message's media on arrival
// (commands/antidelete.js storeMessage) and saves it under
// data/antidelete-media/ with the record in data/antidelete-store.json.
// The ORIGINAL message still has its media URL, but WhatsApp strips
// url/directPath from the QUOTED copy, so downloading from the quote
// fails with "No valid media URL or directPath present in message".
// The stored copy is therefore the reliable source for .vv.
function bareId(jid) {
    return String(jid || '').split(':')[0].split('@')[0];
}

function findStoredMedia(chatId, stanzaId) {
    try {
        if (!stanzaId || !fs.existsSync(STORE_PATH)) return null;
        const entries = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
        if (!Array.isArray(entries)) return null;
        let idMatch = 0;
        for (const entry of entries) {
            const record = Array.isArray(entry) ? entry[1] : entry;
            if (!record || record.id !== stanzaId) continue;
            idMatch++;
            // Compare only the bare user part: the same chat can arrive as
            // @lid on one message and @s.whatsapp.net on another, and a
            // strict remoteJid check would silently discard the stored copy.
            if (record.remoteJid && chatId && bareId(record.remoteJid) !== bareId(chatId)) continue;
            if (record.mediaPath && fs.existsSync(record.mediaPath)) {
                return { type: record.mediaType || '', path: record.mediaPath };
            }
        }
        if (idMatch > 0) console.log('[vv] lookup stanzaId', stanzaId, 'id matched', idMatch, 'entries but no stored file — media was never downloaded on arrival');
    } catch (e) {
        console.log('[vv] lookup error', e?.message || e);
    }
    return null;
}

async function waitForStoredMedia(chatId, stanzaId, timeoutMs = 12000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() <= deadline) {
        const found = findStoredMedia(chatId, stanzaId);
        if (found) return found;
        await sleep(500);
    }
    return findStoredMedia(chatId, stanzaId);
}

async function downloadBuffer(mediaMsg, type, sock) {
    // The quoted copy has no url/directPath, but it still carries the
    // mediaKey — ask the sender's phone to re-upload the media so Baileys
    // gets a fresh URL instead of throwing "No valid media URL".
    const stream = await downloadContentFromMessage(mediaMsg, type, {
        reuploadRequest: sock?.updateMediaMessage?.bind(sock)
    });
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    return Buffer.concat(chunks);
}

async function viewonceCommand(sock, chatId, message) {
    try {
        const { quoted, stanzaId } = getQuotedInfo(message);

        // 1) Stored copy captured on arrival (reliable).
        if (stanzaId) {
            const stored = await waitForStoredMedia(chatId, stanzaId);
            if (stored) {
                const buffer = fs.readFileSync(stored.path);
                const caption = extractMedia(quoted)?.msg?.caption || '';
                if (stored.type === 'video') {
                    await sock.sendMessage(chatId, { video: buffer, fileName: 'media.mp4', caption }, { quoted: message });
                } else if (stored.type === 'audio') {
                    await sock.sendMessage(chatId, { audio: buffer, ptt: true, mimetype: 'audio/ogg; codecs=opus' }, { quoted: message });
                } else {
                    await sock.sendMessage(chatId, { image: buffer, fileName: 'media.jpg', caption }, { quoted: message });
                }
                return;
            }
        }

        // 2) Fallback: download from the quoted message itself.
        const media = extractMedia(quoted);
        if (!media) {
            await sock.sendMessage(chatId, { text: '❌ একবার দেখা যায় এমন কোনো ছবি অথবা ভিডিওতে রিপ্লাই দিন।' }, { quoted: message });
            return;
        }

        const buffer = await downloadBuffer(media.msg, media.type, sock);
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
            text: '❌ View-once মিডিয়া আনা যায়নি।\n\nWhatsApp quoted মেসেজ থেকে মিডিয়ার লিংক দেয় না, তাই bot আসার সময়ই মিডিয়াটা save করে রাখে। এই কপিটা পাওয়া যায়নি — সম্ভবত মিডিয়াটা bot restart-এর আগে পাঠানো হয়েছিল, অথবা আগেই খোলা হয়ে গেছে।\n\nনতুন একটা View-once ছবি/ভিডিও পাঠিয়ে, না খুলে সাথে সাথে ওটাতে reply দিয়ে `.vv` লিখুন।'
        }, { quoted: message });
    }
}

module.exports = viewonceCommand;
