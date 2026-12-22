'use strict';
/** 🎬 Video format বাছাই (Msk 2026-12-22): quality সর্বোচ্চ
 *  720p, লম্বা video হইলে 480p আগে — যাতে file 64MB limit-এর
 *  ভিতরে playable video হিসেবেই যায়, document না হয়.
 *  Sound-সহ (muxed) mp4 আগে, কারণ video-only format-এ sound
 *  থাকে না, webm/vp9 WhatsApp-এ playable নাও হইতে পারে. */
const MAX_HEIGHT = 720;
const LONG_VIDEO_SEC = 600; // 10 minute+ hoile 480p age
const { WA_VIDEO_MAX, WA_MAX_BYTES } = require('./fileRule');

function formatText(format) {
  return [
    format?.mimeType, format?.mime_type, format?.type, format?.ext,
    format?.quality, format?.qualityLabel, format?.audioQuality,
    format?.format_note, format?.format, format?.label, format?.kind,
    format?.codecs, format?.codec, format?.vcodec, format?.acodec,
  ].filter(Boolean).join(' ').toLowerCase();
}

function formatHeight(format) {
  const direct = Number(format?.height || format?.videoHeight);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const match = formatText(format).match(/(2160|1440|1080|720|480|360|240|144)p?\b/);
  return match ? Number(match[1]) : 0;
}

function parseSizeValue(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value !== 'string') return 0;
  const text = value.trim().toLowerCase().replace(/,/g, '').replace(/^[\u2248~]+\s*/, '');
  const match = text.match(/^([\d.]+)\s*(gb|mb|kb|bytes?|b)?$/);
  if (!match) return 0;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  const unit = match[2] || 'b';
  if (unit === 'gb') return amount * 1024 ** 3;
  if (unit === 'mb') return amount * 1024 ** 2;
  if (unit === 'kb') return amount * 1024;
  return amount;
}

/** Format-এর size byte-এ; জানা না থাকলে 0.
 *  সরাসরি size field, না থাকলে bitrate × duration দিয়া হিসাব. */
function formatSizeBytes(format) {
  for (const key of ['contentLength', 'content_length', 'filesize', 'fileSize',
    'filesize_approx', 'size', 'sizeBytes', 'bytes']) {
    const size = parseSizeValue(format?.[key]);
    if (size > 0) return Math.round(size);
  }
  const bitrate = Number(format?.bitrate || format?.averageBitrate ||
    format?.avgBitrate || format?.tbr || 0);
  const durationMs = Number(format?.approxDurationMs || format?.durationMs || 0);
  const durationSec = Number(format?.duration || format?.durationSeconds ||
    format?.lengthSeconds || 0) || (durationMs > 0 ? durationMs / 1000 : 0);
  // bitrate সাধারণত bps; tbr হইলে kbps — ছোট মান হইলে kbps ধরি
  if (bitrate > 0 && durationSec > 0) {
    const bps = bitrate < 100000 ? bitrate * 1000 : bitrate;
    return Math.round((bps * durationSec) / 8);
  }
  return 0;
}

/** Sound আছে কিনা: explicit video-only হইলেই false, বাকি সব
 *  (kind video / অজানা) muxed ধরি — বেশিরভাগ provider এমনই দেয়. */
function hasAudioTrack(format) {
  if (format?.videoOnly === true || format?.video_only === true) return false;
  if (format?.hasAudio === false || format?.audio === false) return false;
  const text = formatText(format);
  if (/video[\s_-]?only|no[\s_-]?audio/.test(text)) return false;
  return true;
}

function isPlayableContainer(format) {
  const text = formatText(format);
  if (/webm|vp9|vp09|av01|av1/.test(text)) return false;
  return true; // mp4/h264 বা অজানা — remux-এ playable হয়
}

function isAudioOnlyFormat(format) {
  if (format?.audioOnly === true || format?.audio_only === true) return true;
  if (format?.hasVideo === false) return true;
  const kind = String(format?.kind || '').toLowerCase();
  if (/^audio([\s_-]?only)?$/.test(kind)) return true;
  const label = String(format?.label || '').trim().toLowerCase();
  return /^(mp3|m4a|opus audio|audio)\b/.test(label);
}

function isVideoFormat(format) {
  // Audio-only format (MP3/M4A) mimeType video/mp4 হইলেও video না —
  // এইটা candidate হইলে WhatsApp-এ black video + sound যায় (Msk
  // 2026-12-16 live: Mahiru API MP3-রে video/mp4 বইলা দেয়)
  if (isAudioOnlyFormat(format)) return false;
  const text = formatText(format);
  // HLS playlist file না, download কইরা playable হয় না
  if (/mpegurl|m3u8|\bhls\b/.test(text) || /\.m3u8(\?|$)/i.test(String(format?.url || '')))
    return false;
  return /video|mp4|webm|m4v/.test(text) ||
    format?.hasVideo === true || format?.videoOnly === true ||
    format?.video_only === true || formatHeight(format) > 0;
}

/** সব video candidate, ভালো quality আগে সাজানো.
 *  একই height-এর অন্য host-এর format fallback হিসেবে থাকে
 *  (একটা source fail হইলে পরেরটা), একই host+height duplicate
 *  বাদ, 2GB-এর বড় জানা size বাদ, সর্বোচ্চ 5টা. */
function formatDurationSec(format) {
  const ms = Number(format?.approxDurationMs || format?.durationMs || 0);
  if (ms > 0) return ms / 1000;
  return Number(format?.duration || format?.durationSeconds ||
    format?.lengthSeconds || 0) || 0;
}

function videoCandidates(formats, maxBytes = WA_VIDEO_MAX) {
  let videos = (formats || []).filter(f => f?.url && isVideoFormat(f) &&
    !(formatSizeBytes(f) > WA_MAX_BYTES));
  // Height cap 720p (Msk 2026-12-22): 1080p+ candidate-i na,
  // jodi 720p ba ojana height-er format thake. Shob-i 720p-er
  // beshi hoile chhoto height age (download-er por 720p-te
  // namiye compress hobe, document na).
  const capped = videos.filter(f => formatHeight(f) <= MAX_HEIGHT);
  const allTall = !capped.length && videos.length > 0;
  if (capped.length) videos = capped;
  const longVideo = videos.some(f => formatDurationSec(f) >= LONG_VIDEO_SEC);
  const heightScore = (f) => {
    const h = formatHeight(f);
    if (allTall) return -h; // chhoto height age
    if (longVideo && h > 0 && h <= 480) return 1000 + h; // lomba video-te 480p age
    return h;
  };
  const score = (f) => [
    hasAudioTrack(f) ? 1 : 0,
    isPlayableContainer(f) ? 1 : 0,
    heightScore(f),
    Number(f.fps || 0),
    Number(f.bitrate || f.averageBitrate || f.tbr || 0),
  ];
  videos.sort((a, b) => {
    const sa = score(a); const sb = score(b);
    for (let i = 0; i < sa.length; i++) if (sa[i] !== sb[i]) return sb[i] - sa[i];
    return 0;
  });
  const out = [];
  const seen = new Set();
  for (const f of videos) {
    let host = '';
    try { host = new URL(f.url).host; } catch {}
    const key = formatHeight(f) + '|' + host;
    if (seen.has(key) || seen.has('url|' + f.url)) continue;
    seen.add(key);
    seen.add('url|' + f.url);
    out.push(f);
    if (out.length >= 5) break;
  }
  return out;
}

/** একটা format বাছাই: 720p cap-এর ভিতরে limit-এ ঢোকে এমন
 *  সবচেয়ে ভালো quality; size অজানা হইলে 720p পর্যন্ত (লম্বা
 *  video হইলে 480p); সবই limit-এর বাইরে হইলে সবচেয়ে ছোট
 *  size-এরটা — ওইটা compress কইরা playable video হইবো,
 *  document না (Msk 2026-12-22). */
function pickVideoFormat(formats, maxBytes = WA_VIDEO_MAX) {
  const candidates = videoCandidates(formats, maxBytes);
  if (!candidates.length) return null;
  const knownFit = candidates.filter(f => {
    const size = formatSizeBytes(f);
    return size > 0 && size <= maxBytes;
  });
  if (knownFit.length) return knownFit[0];
  const unknown = candidates.filter(f => !formatSizeBytes(f));
  if (unknown.length) {
    const longVideo = candidates.some(f => formatDurationSec(f) >= LONG_VIDEO_SEC);
    if (longVideo) {
      const p480 = unknown.find(f => formatHeight(f) > 0 && formatHeight(f) <= 480);
      if (p480) return p480;
    }
    return unknown.find(f => formatHeight(f) > 0 && formatHeight(f) <= MAX_HEIGHT) ||
      unknown[unknown.length - 1];
  }
  return candidates.slice().sort((a, b) =>
    (formatSizeBytes(a) || Infinity) - (formatSizeBytes(b) || Infinity))[0];
}

module.exports = {
  MAX_HEIGHT, LONG_VIDEO_SEC,
  formatHeight, formatDurationSec, formatSizeBytes, hasAudioTrack,
  isAudioOnlyFormat, videoCandidates, pickVideoFormat,
};
