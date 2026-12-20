'use strict';
/**
 * OCR.space (Msk 2026-12-20: "OCR.space ata add") — chobi theke
 * lekha ber kora. Key shudhu env OCR_SPACE_API_KEY theke asbe,
 * code/card/log-e man kokhono na. Key na thakle porishkar error,
 * chupchap fail na.
 */

const ENDPOINT = 'https://api.ocr.space/parse/image';
// OCR.space free plan-e file 1MB porjonto; base64-e aro boro hoy,
// tai age compress kore nite hobe.
const MAX_BYTES = 900 * 1024;

async function shrinkIfNeeded(buf, mime) {
  if (!buf || buf.length <= MAX_BYTES) return { buf, mime };
  try {
    const sharp = require('sharp');
    let quality = 80;
    let out = buf;
    while (out.length > MAX_BYTES && quality >= 30) {
      out = await sharp(buf).rotate()
        .resize({ width: 1600, withoutEnlargement: true })
        .jpeg({ quality }).toBuffer();
      quality -= 15;
    }
    if (out.length <= MAX_BYTES) return { buf: out, mime: 'image/jpeg' };
  } catch {}
  const e = new Error('ocr image too large');
  e.code = 'OCR_TOO_LARGE';
  throw e;
}

function parseOcrResponse(data) {
  const results = Array.isArray(data?.ParsedResults) ? data.ParsedResults : [];
  const text = results.map(r => String(r?.ParsedText || '')).join('\n').trim();
  if (text) return text;
  const err = [].concat(data?.ErrorMessage || []).filter(Boolean).join(' ');
  const e = new Error(err || 'ocr empty result');
  e.code = /api key|apikey/i.test(err) ? 'OCR_KEY' : 'OCR_EMPTY';
  throw e;
}

async function ocrImage(buffer, mimeType, opts = {}) {
  const key = String(process.env.OCR_SPACE_API_KEY || '').trim();
  if (!key) {
    const e = new Error('OCR_SPACE_API_KEY env bosano nai');
    e.code = 'OCR_NO_KEY';
    throw e;
  }
  const mime = /^image\/(png|jpe?g|webp|gif|bmp)$/i.test(mimeType || '')
    ? mimeType : 'image/jpeg';
  const { buf, mime: sendMime } = await shrinkIfNeeded(buffer, mime);
  const form = new URLSearchParams({
    base64Image: `data:${sendMime};base64,${buf.toString('base64')}`,
    language: opts.language || 'eng',
    isOverlayRequired: 'false',
    scale: 'true',
    OCREngine: '2'
  });
  const res = await require('axios').post(ENDPOINT, form.toString(), {
    timeout: 60000,
    headers: {
      apikey: key,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    validateStatus: () => true
  });
  if (res.status === 401 || res.status === 403) {
    const e = new Error('ocr key rejected ' + res.status);
    e.code = 'OCR_KEY';
    throw e;
  }
  if (res.status !== 200) throw new Error('ocr http ' + res.status);
  return parseOcrResponse(res.data);
}

module.exports = { ocrImage, parseOcrResponse, shrinkIfNeeded, ENDPOINT, MAX_BYTES };
