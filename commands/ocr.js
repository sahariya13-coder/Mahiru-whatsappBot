'use strict';
/**
 * .ocr (Msk 2026-12-20): OCR.space diye chobi theke lekha.
 *  - chobir caption-e .ocr, ba chobite reply diye .ocr
 *  - result Copy button card-e (copyable jinis card-ei, code
 *    block na — owner niyom)
 *  - sesh result per-bot alada data file-e (main data/ocr.json,
 *    prottek sub data/sub-<slot>/ocr.json — botScope)
 * Main/sub ek-i handler, data alada.
 */
const fs = require('fs');
const { startLoading } = require('../lib/loadingCard');
const { ocrImage } = require('../lib/ocrSpace');
const { decodeQr } = require('../lib/qrDecode');
const { scopedDataPath } = require('../lib/botScope');

const LANGS = new Set(['eng', 'ben', 'hin', 'ara', 'urd', 'chi_sim', 'jpn', 'kor', 'rus', 'spa', 'fra', 'deu']);

function unwrap(m) {
  let x = m || {};
  for (let i = 0; i < 5; i++) {
    const n = x.ephemeralMessage?.message || x.viewOnceMessage?.message ||
      x.viewOnceMessageV2?.message || x.viewOnceMessageV2Extension?.message;
    if (!n) break;
    x = n;
  }
  return x;
}

function sourceImage(message, chatId) {
  const inner = unwrap(message.message);
  const ctx = inner.extendedTextMessage?.contextInfo || inner.imageMessage?.contextInfo || {};
  const quotedInner = unwrap(ctx.quotedMessage);
  if (inner.imageMessage) {
    return { msg: { key: message.key, message: inner }, mime: inner.imageMessage.mimetype };
  }
  if (quotedInner.imageMessage) {
    return {
      msg: {
        key: { remoteJid: chatId, id: ctx.stanzaId || message.key?.id, participant: ctx.participant, fromMe: false },
        message: quotedInner
      },
      mime: quotedInner.imageMessage.mimetype
    };
  }
  return null;
}

function saveLastOcr(chatId, text) {
  try {
    const file = scopedDataPath('ocr.json');
    let data = {};
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch {}
    data.last = { chatId, text: text.slice(0, 4000), at: new Date().toISOString() };
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file);
  } catch {}
}

async function ocrCommand(sock, chatId, message) {
  const inner = unwrap(message.message);
  const raw = inner.conversation || inner.extendedTextMessage?.text ||
    inner.imageMessage?.caption || '';
  const isQr = /^\.qr\b/i.test(raw.trim());
  const arg = raw.replace(/^\.(?:ocr|or|qr)\b/i, '').trim().toLowerCase();
  const language = LANGS.has(arg) ? arg : 'eng';
  const src = sourceImage(message, chatId);
  if (!src) {
    await sock.sendMessage(chatId, {
      text: isQr
        ? '🔳 QR code-এর ছবি দিন — ছবির caption-এ *.qr* লিখুন, অথবা ছবিতে reply দিয়ে *.qr* লিখুন।\nQR-এর ভিতরের message বের করে Copy card-এ দেওয়া হবে।'
        : '📷 ছবি দিন — ছবির caption-এ *.ocr* / *.or* লিখুন, অথবা ছবিতে reply দিয়ে *.ocr* লিখুন।\nছবির লেখা (QR হলে ভিতরের message) বের করে Copy card-এ দেওয়া হবে।'
    }, { quoted: message });
    return;
  }

  let loading = null;
  try {
    loading = await startLoading(sock, chatId, { kind: isQr ? 'QR' : 'OCR', icon: isQr ? '🔳' : '📷', quoted: message }).catch(() => null);
    if (loading) await loading.set(25).catch(() => {});

    let downloadMediaMessage = null;
    try { ({ downloadMediaMessage } = require('@whiskeysockets/baileys')); }
    catch { try { ({ downloadMediaMessage } = require('baileys')); } catch {} }
    if (!downloadMediaMessage) throw new Error('media download unavailable');
    const buf = await downloadMediaMessage(src.msg, 'buffer', {}, {
      logger: { info() {}, error() {}, warn() {}, debug() {}, trace() {}, child() { return this; } },
      reuploadRequest: sock?.updateMediaMessage
    });
    if (!buf?.length) throw new Error('image download empty');
    if (loading) await loading.set(55).catch(() => {});

    // QR chobi hole age QR decode — bhitore message/link tai asol.
    const qrText = await decodeQr(buf).catch(() => null);
    if (isQr && !qrText) {
      const e = new Error('qr not found'); e.code = 'QR_EMPTY'; throw e;
    }
    const text = qrText || await ocrImage(buf, src.mime, { language });
    saveLastOcr(chatId, text);
    if (loading) { await loading.complete().catch(() => {}); await loading.remove().catch(() => {}); }

    const body = (qrText ? '🔳 *QR code-এর message*\n\n' : '📷 *ছবির লেখা (OCR)*\n\n') + text.slice(0, 3500);
    // Copy card: asol cta_copy button card-er bhitore. Button
    // fail hoile sendButtons nijei plain fallback pathay.
    const r = await require('../lib/waPairSystem').sendButtons(
      sock, chatId, body,
      [{ text: qrText ? '📋 Copy message' : '📋 Copy লেখা', copyCode: text.slice(0, 4000) }],
      message, { noSeparateFallback: true }).catch(() => null);
    if (!r?.key) {
      await sock.sendMessage(chatId, { text: body }, { quoted: message });
    }
  } catch (e) {
    console.warn('[OCR] fail:', e?.code || '', e?.message || e);
    const msg = e?.code === 'QR_EMPTY'
      ? '❌ ছবিতে QR code পড়া যায়নি। পরিষ্কার, সোজা QR ছবি দিয়ে চেষ্টা করুন।'
      : e?.code === 'OCR_NO_KEY'
      ? '⚙️ OCR এখনো চালু হয়নি — server-এ OCR key বসানো বাকি। Owner-কে জানান।'
      : e?.code === 'OCR_KEY'
        ? '❌ OCR key কাজ করছে না। Owner-কে জানান।'
        : e?.code === 'OCR_TOO_LARGE'
          ? '❌ ছবিটা অনেক বড় — ছোট ছবি দিয়ে আবার চেষ্টা করুন।'
          : e?.code === 'OCR_EMPTY'
            ? '❌ ছবিতে পড়ার মতো লেখা পাওয়া যায়নি। পরিষ্কার ছবি দিয়ে চেষ্টা করুন।'
            : '❌ ছবির লেখা বের করা যায়নি। পরে আবার চেষ্টা করুন।';
    if (loading && await loading.fail(msg).catch(() => false)) return;
    await sock.sendMessage(chatId, { text: msg }, { quoted: message });
  }
}

module.exports = { ocrCommand, sourceImage };
