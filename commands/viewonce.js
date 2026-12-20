const fs = require('fs');
const path = require('path');
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const { startLoading } = require('../lib/loadingCard');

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
            // After backup restore / host move the absolute mediaPath is
            // stale; the file itself sits in data/antidelete-media/.
            if (record.mediaPath) {
                const local = path.join(__dirname, '../data/antidelete-media', path.basename(record.mediaPath));
                if (fs.existsSync(local)) return { type: record.mediaType || '', path: local };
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
    let loading = null;
    try {
        loading = await startLoading(sock, chatId, { kind: 'View-Once Media', icon: '👁️', quoted: message });
        await loading.set(20);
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
                await loading.complete(); await loading.remove();
                return;
            }
        }

        // 2) Fallback: download from the quoted message itself.
        const media = extractMedia(quoted);
        if (!media) {
            if (!(await loading.fail('একবার দেখা যায় এমন কোনো ছবি অথবা ভিডিওতে রিপ্লাই দিন।')))
                await sock.sendMessage(chatId, { text: '❌ একবার দেখা যায় এমন কোনো ছবি অথবা ভিডিওতে রিপ্লাই দিন।' }, { quoted: message });
            return;
        }

        const buffer = await downloadBuffer(media.msg, media.type, sock);
        if (!buffer || !buffer.length) throw new Error('Empty media buffer');

        await loading.complete();
        const caption = media.msg.caption || '';
        if (media.type === 'image') {
            await sock.sendMessage(chatId, { image: buffer, fileName: 'media.jpg', caption }, { quoted: message });
        } else if (media.type === 'video') {
            await sock.sendMessage(chatId, { video: buffer, fileName: 'media.mp4', caption }, { quoted: message });
        } else {
            await sock.sendMessage(chatId, { audio: buffer, ptt: true, mimetype: 'audio/ogg; codecs=opus' }, { quoted: message });
        }
        await loading.remove();
    } catch (error) {
        console.error('[vv]', error?.message || error);
        if (loading && await loading.fail('View-once মিডিয়া আনা যায়নি।')) return;
        await sock.sendMessage(chatId, {
            text: '❌ View-once মিডিয়া আনা যায়নি।\n\nকারণ: bot এখন WhatsApp-এ web linked-device হিসেবে আছে, আর WhatsApp web device-এ view-once-এর আসল ছবি/ভিডিও পাঠায় না — খালি খোলস আসে, তাই save করার মতো কিছুই bot পায় নাই। Code দিয়ে এটা আনা যাবে না।\n\nসমাধান: bot-কে Android device হিসেবে আবার pair করতে হবে (session delete করে নতুন করে link)। তুমি বললে ওইটা করে দিবো। আপাতত sender-কে normal ছবি/ভিডিও পাঠাইতে বলো।'
        }, { quoted: message });
    }
}

module.exports = viewonceCommand;
