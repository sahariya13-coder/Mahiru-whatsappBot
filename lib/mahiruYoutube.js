const axios = require('axios');

const BASE_URL = String(
  process.env.MAHIRU_AI_API_URL || 'https://mahiru-shiina-ai.vercel.app'
).replace(/\/+$/, '');

const client = axios.create({
  timeout: 55000,
  headers: { Accept: 'application/json', 'User-Agent': 'Mahiru-WhatsApp-Bot' }
});

function objectsDeep(value, output = [], seen = new Set()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return output;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) objectsDeep(item, output, seen);
  } else {
    output.push(value);
    for (const item of Object.values(value)) objectsDeep(item, output, seen);
  }
  return output;
}

function firstValue(objects, keys) {
  for (const object of objects) {
    for (const key of keys) {
      const value = object?.[key];
      if (value !== undefined && value !== null && value !== '') return value;
    }
  }
  return null;
}

function normalizeDuration(value, objects = []) {
  const candidates = [value];
  for (const o of objects) for (const k of ['duration','length','lengthSeconds','durationSeconds','timestamp','durationText','duration_string']) if (o?.[k] != null) candidates.push(o[k]);
  for (const x of candidates) {
    if (typeof x === 'string' && x.trim()) {
      const t=x.trim();
      if (/^\d{1,3}:\d{2}(?::\d{2})?$/.test(t)) return t;
      if (/^\d+(?:\.\d+)?$/.test(t)) return fmtSec(Number(t));
    }
    if (typeof x === 'number' && Number.isFinite(x) && x>=0) return fmtSec(x);
    if (x && typeof x === 'object') {
      const t=x.timestamp||x.text||x.simpleText||x.formatted||x.display;
      if (typeof t==='string' && t.trim()) return normalizeDuration(t);
      const n=Number(x.seconds??x.totalSeconds??x.lengthSeconds??x.durationSeconds);
      if (Number.isFinite(n)&&n>=0) return fmtSec(n);
    }
  }
  return '—';
}
function fmtSec(n) { n=Math.floor(n); const h=Math.floor(n/3600),m=Math.floor(n%3600/60),s=n%60; return h ? h+':'+String(m).padStart(2,'0')+':'+String(s).padStart(2,'0') : m+':'+String(s).padStart(2,'0'); }
function normalizeViews(value, objects=[]) {
  const list=[value];
  for(const o of objects) for(const k of ['views','viewCount','view_count','viewCountText','view_count_text']) if(o?.[k]!=null) list.push(o[k]);
  for(const x of list) {
    const v=x&&typeof x==='object'?(x.text||x.simpleText||x.display||x.value||x.count):x;
    if(typeof v==='number'&&Number.isFinite(v)) return v;
    if(typeof v==='string'&&v.trim()) { const t=v.trim(); if(/\bviews?\b/i.test(t)||/[KMB]\b/i.test(t)) return t; const n=Number(t.replace(/,/g,'')); if(Number.isFinite(n)) return n; }
  }
  return null;
}

function normalizeVideo(item) {
  const objects = objectsDeep(item);
  const id = String(firstValue(objects, ['videoId', 'video_id', 'id', 'videoID']) || '');
  let url = firstValue(objects, ['url', 'videoUrl', 'video_url', 'link']);
  if (!url && /^[a-zA-Z0-9_-]{11}$/.test(id)) {
    url = 'https://www.youtube.com/watch?v=' + id;
  }
  if (typeof url !== 'string' || !/youtube\.com|youtu\.be/i.test(url)) return null;

  const title = firstValue(objects, ['title', 'name']) || 'YouTube Video';
  const thumbnail =
    firstValue(objects, ['thumbnail', 'thumbnailUrl', 'thumbnail_url', 'image']) ||
    (id ? 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg' : null);
  const rawDuration = firstValue(objects, ['timestamp', 'durationText', 'duration_string', 'duration', 'lengthSeconds', 'durationSeconds']);
  const duration = normalizeDuration(rawDuration, objects);
  const rawViews = firstValue(objects, ['views', 'viewCount', 'view_count', 'viewCountText', 'view_count_text']);
  const views = normalizeViews(rawViews, objects);

  return { id, url, title: String(title), thumbnail, timestamp: String(duration), views };
}

function findVideos(data) {
  const objects = objectsDeep(data);
  const found = [];
  const seen = new Set();

  for (const object of objects) {
    const normalized = normalizeVideo(object);
    if (!normalized) continue;
    const key = normalized.id || normalized.url;
    if (!seen.has(key)) {
      seen.add(key);
      found.push(normalized);
    }
  }
  return found;
}

async function search(query, type = 'video') {
  const { data } = await client.get(BASE_URL + '/api/search', {
    params: { q: query, type }
  });
  if (data?.success === false) throw new Error(data.error || 'YouTube search failed');
  const videos = findVideos(data);
  if (!videos.length) throw new Error('No YouTube search results found');
  return videos;
}

function extractYouTubeId(input) {
  const text = String(input || '').trim();
  const match =
    text.match(/(?:youtube\.com\/(?:watch\?.*?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i) ||
    text.match(/^([a-zA-Z0-9_-]{11})$/);
  return match?.[1] || null;
}

async function videoDetails(input) {
  const id = extractYouTubeId(input);
  if (!id) throw new Error('Invalid YouTube video ID');

  const { data } = await client.get(BASE_URL + '/api/video', { params: { id } });
  if (data?.success === false) throw new Error(data.error || 'Could not get video details');

  const video = findVideos(data)[0];
  if (!video) throw new Error('YouTube video details are unavailable');
  return video;
}

function findFormatObjects(data) {
  const objects = objectsDeep(data);
  const formats = [];
  const seen = new Set();

  for (const object of objects) {
    const url = firstValue([object], ['url', 'downloadUrl', 'download_url', 'directUrl', 'direct_url', 'download']);
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) continue;
    if (/youtube\.com\/(watch|shorts|embed)|youtu\.be\//i.test(url)) continue;
    if (!/(googlevideo\.com|\.mp4|\.m4a|\.webm|\.mp3|\.m4v)/i.test(url) &&
        !firstValue([object], ['mimeType', 'mime_type', 'quality', 'qualityLabel', 'audioQuality', 'itag', 'label', 'kind', 'ext'])) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    formats.push({ ...object, url });
  }
  return formats;
}

function formatText(format) {
  return [
    format.mimeType, format.mime_type, format.type, format.ext,
    format.quality, format.qualityLabel, format.audioQuality,
    format.format_note, format.format, format.label, format.kind
  ].filter(Boolean).join(' ').toLowerCase();
}

function pickAudioFormat(formats) {
  const isVideoKind = f => /video/.test(String(f.kind || '').toLowerCase());
  return formats.find(f => String(f.kind || '').toLowerCase() === 'audio') ||
    formats.find(f => !isVideoKind(f) && /audio|mp3|m4a|opus/.test(formatText(f))) ||
    formats.find(f => f.audioOnly === true || f.audio_only === true || f.hasAudio === true) ||
    null;
}

// Limit-এর ভিতরে playable, quality ভালো — lib/videoFormat.js (Msk)
const { pickVideoFormat, videoCandidates, formatSizeBytes } = require('./videoFormat');

// Datacenter IP reject করা provider-এর link proxy দিয়া — lib/downloadProxy.js
const { proxify } = require('./downloadProxy');

async function getFormats(input) {
  const id = extractYouTubeId(input);
  const url = id ? 'https://www.youtube.com/watch?v=' + id : String(input || '').trim();
  if (!/^https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//i.test(url)) {
    throw new Error('Only YouTube URLs are supported');
  }

  // Upstream majhe majhe khali format dey (2026-12-26 proman:
  // piped/invidious/snapyt/altare sob fail diagnostics-e chilo) —
  // ekbar retry, tao na paile diagnostics-soho error owner log-e.
  let data, formats = [];
  for (let attempt = 1; attempt <= 2; attempt++) {
    ({ data } = await client.get(BASE_URL + '/api/formats', { params: { url } }));
    formats = findFormatObjects(data).map(f => ({ ...f, rawUrl: f.url, url: proxify(f.url) }));
    if (formats.length) break;
    if (attempt === 1) await new Promise(r => setTimeout(r, 1500));
  }
  if (!formats.length) {
    const diag = data?.diagnostics ? ' diagnostics=' + JSON.stringify(data.diagnostics).slice(0, 300) : '';
    throw new Error((data?.error || 'No downloadable formats returned by YouTube API') + diag);
  }

  return {
    raw: data,
    formats,
    audio: pickAudioFormat(formats),
    video: pickVideoFormat(formats),
    title: String(firstValue(objectsDeep(data), ['title', 'name']) || 'YouTube Media')
  };
}

// Duration/Views faka thakle puron (Msk 2026-12-22): prothom
// search pothe egulo thake na, card-e "Duration: —, Views:
// Unavailable" asto. Age videoDetails, tao faka hoile yt-search
// (caller dey) diye ek-i video-r tothyo merge. Prottek dhape
// timeout, fail hoile ager tothyoi thake — download atkabe na.
function missingInfo(v) {
  const d = v?.timestamp ?? v?.duration;
  const noDur = d == null || d === '' || d === '—' || d === 'Unavailable';
  const views = v?.views ?? v?.viewCount ?? v?.view_count;
  return noDur || views == null || views === '';
}
function mergeVideoInfo(base, extra) {
  if (!base || !extra) return base;
  const out = { ...base };
  const d = extra.timestamp ?? extra.duration;
  const bd = out.timestamp ?? out.duration;
  if ((bd == null || bd === '' || bd === '—' || bd === 'Unavailable') && d != null && d !== '' && d !== '—')
    out.timestamp = typeof d === 'object' ? (d.timestamp || d.text || fmtSec(Number(d.seconds) || 0)) : d;
  const views = extra.views ?? extra.viewCount ?? extra.view_count;
  if ((out.views ?? out.viewCount ?? out.view_count) == null && views != null) out.views = views;
  if (!out.thumbnail && extra.thumbnail) out.thumbnail = extra.thumbnail;
  if ((!out.title || out.title === 'YouTube Video' || out.title === 'YouTube Audio') && extra.title)
    out.title = extra.title;
  if (!out.url && extra.url) out.url = extra.url;
  if (!out.id && extra.id) out.id = extra.id;
  return out;
}
function withTimeout(promise, ms) {
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, reject) => {
      const t = setTimeout(() => reject(new Error('info timeout')), ms);
      t.unref?.();
    }),
  ]);
}
async function fillMissingInfo(video, ytsFn) {
  if (!video || !missingInfo(video)) return video;
  let out = video;
  const id = out.id || extractYouTubeId(out.url || '');
  if (id) {
    try { out = mergeVideoInfo(out, await withTimeout(videoDetails(id), 15000)); } catch {}
  }
  if (missingInfo(out) && typeof ytsFn === 'function') {
    try {
      const q = id || out.title || '';
      if (q) {
        const r = await withTimeout(ytsFn(q), 20000);
        const list = r?.videos || [];
        // Shudhu ek-i video-r tothyo merge hobe: id na mille onno
        // video-r Views/Duration bosbe na (Msk 2026-12-26: Views 18 bhul).
        const hit = id ? list.find(v => (v.videoId || v.id) === id) : null;
        if (hit) out = mergeVideoInfo(out, hit);
      }
    } catch {}
  }
  return out;
}

module.exports = { BASE_URL, search, videoDetails, getFormats, extractYouTubeId,
  pickVideoFormat, videoCandidates, formatSizeBytes,
  missingInfo, mergeVideoInfo, fillMissingInfo };
