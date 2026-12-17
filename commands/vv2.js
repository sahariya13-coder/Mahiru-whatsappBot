const fs = require('fs');
const path = require('path');
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const { startLoading } = require('../lib/loadingCard');

const STORE_PATH = path.join(__dirname, '../data/antidelete-store.json');

function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
}

function dmJid(message, senderId) {
  let jid = senderId || message.key.participant || message.key.remoteJid || '';
  if (String(jid).endsWith('@g.us')) {
    jid = message.key.participant || '';
  }
  return String(jid).replace(/:\d+@/, '@');
}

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
        if (idMatch > 0) console.log('[vv2] lookup stanzaId', stanzaId, 'id matched', idMatch, 'entries but no stored file — media was never downloaded on arrival');
    } catch (e) {
        console.log('[vv2] lookup error', e?.message || e);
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

async function vv2Command(sock, chatId, message, senderId) {
  let loading = null;
  const fail = (text) => sock.sendMessage(chatId, { text }, { quoted: message });

  try {
    const ctx =
      message.message?.extendedTextMessage?.contextInfo ||
      message.message?.imageMessage?.contextInfo ||
      message.message?.videoMessage?.contextInfo ||
      message.message?.buttonsResponseMessage?.contextInfo ||
      message.message?.listResponseMessage?.contextInfo;

    if (!ctx?.quotedMessage) {
      return fail('🗑️ Reply to a *view-once* message.\nIt will be sent to your DM.');
    }

    const quotedMsg = ctx.quotedMessage;
    const stanzaId = ctx.stanzaId || '';
    const dest = dmJid(message, senderId);
    if (!dest || dest.endsWith('@g.us') || dest.endsWith('@broadcast')) {
      return fail('❌ Could not find your DM.');
    }

    loading = await startLoading(sock, chatId, { kind: 'View-Once Media', icon: '👁️', quoted: message });
        await loading.set(20);
    // 1) Stored copy captured on arrival (reliable — quoted copy has no media URL).
    if (stanzaId) {
      const stored = await waitForStoredMedia(chatId, stanzaId);
      if (stored) {
        const buffer = fs.readFileSync(stored.path);
        const payload = stored.type === 'video'
          ? { video: buffer, mimetype: 'video/mp4' }
          : stored.type === 'audio'
            ? { audio: buffer, ptt: true, mimetype: 'audio/ogg; codecs=opus' }
            : { image: buffer, mimetype: 'image/jpeg' };
        await loading.complete();
        await sock.sendMessage(dest, payload);
        await loading.remove();
        if (dest !== chatId) {
          await sock.sendMessage(chatId, { text: '✅ আপনার ইনবক্সে পাঠানো হয়েছে।' }, { quoted: message });
        }
        return;
      }
    }

    // 2) Fallback: download from the quoted message itself.
    const hasViewOnce =
      !!quotedMsg.viewOnceMessageV2 ||
      !!quotedMsg.viewOnceMessageV2Extension ||
      !!quotedMsg.viewOnceMessage ||
      !!quotedMsg.viewOnce ||
      !!quotedMsg?.imageMessage?.viewOnce ||
      !!quotedMsg?.videoMessage?.viewOnce ||
      !!quotedMsg?.audioMessage?.viewOnce;

    if (!hasViewOnce) {
      await loading.remove();
      return fail('❌ This is not a view-once message!');
    }

    let actualMsg = null;
    let mtype = null;

    if (quotedMsg.viewOnceMessageV2Extension?.message) {
      actualMsg = quotedMsg.viewOnceMessageV2Extension.message;
      mtype = Object.keys(actualMsg)[0];
    } else if (quotedMsg.viewOnceMessageV2?.message) {
      actualMsg = quotedMsg.viewOnceMessageV2.message;
      mtype = Object.keys(actualMsg)[0];
    } else if (quotedMsg.viewOnceMessage?.message) {
      actualMsg = quotedMsg.viewOnceMessage.message;
      mtype = Object.keys(actualMsg)[0];
    } else if (quotedMsg.imageMessage?.viewOnce) {
      actualMsg = { imageMessage: quotedMsg.imageMessage };
      mtype = 'imageMessage';
    } else if (quotedMsg.videoMessage?.viewOnce) {
      actualMsg = { videoMessage: quotedMsg.videoMessage };
      mtype = 'videoMessage';
    } else if (quotedMsg.audioMessage?.viewOnce) {
      actualMsg = { audioMessage: quotedMsg.audioMessage };
      mtype = 'audioMessage';
    }

    if (!actualMsg || !mtype) {
      await loading.remove();
      return fail('❌ Unsupported view-once message type.');
    }

    const downloadType =
      mtype === 'imageMessage' ? 'image' : mtype === 'videoMessage' ? 'video' : 'audio';

    const mediaStream = await downloadContentFromMessage(actualMsg[mtype], downloadType, {
      reuploadRequest: sock?.updateMediaMessage?.bind(sock)
    });
    let buffer = Buffer.from([]);
    for await (const chunk of mediaStream) {
      buffer = Buffer.concat([buffer, chunk]);
    }

    const caption = actualMsg[mtype]?.caption || '';
    const payload = /video/.test(mtype)
      ? { video: buffer, caption, mimetype: 'video/mp4' }
      : /image/.test(mtype)
        ? { image: buffer, caption, mimetype: 'image/jpeg' }
        : { audio: buffer, ptt: true, mimetype: 'audio/ogg; codecs=opus' };

    await loading.complete();
    await sock.sendMessage(dest, payload);
    await loading.remove();
    if (dest !== chatId) {
      await sock.sendMessage(chatId, { text: '✅ আপনার ইনবক্সে পাঠানো হয়েছে।' }, { quoted: message });
    }
  } catch (error) {
    console.error('[vv2]', error?.message || error);
    if (loading && await loading.fail('View-once মিডিয়া আনা যায়নি। নতুন একটা View-once পাঠিয়ে reply দিয়ে .vv2 লিখুন।')) return;
    await fail('❌ View-once মিডিয়া আনা যায়নি: ' + (error.message || 'Unknown error') + '\n\nনতুন একটা View-once পাঠিয়ে, না খুলে সাথে সাথে reply দিয়ে `.vv2` লিখুন।');
  }
}

module.exports = vv2Command;
