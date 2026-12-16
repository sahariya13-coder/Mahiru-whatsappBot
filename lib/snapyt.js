'use strict';
/** 🎬 Snapyt video source (Msk-এর দেওয়া youtube_down file থাইকা):
 *  nonce -> video submit -> preview page -> format list.
 *  Download link proxy দিয়া ঘুরাই, কারণ snapyt datacenter IP
 *  reject করে (403). Direct flow fail হইলে caller পরের
 *  source-এ যাবে, bot আটকাবে না. */
const { proxify } = require('./downloadProxy');
const { videoCandidates, formatSizeBytes, hasAudioTrack, isAudioOnlyFormat } = require('./videoFormat');

const AJAX_URL = 'https://www.snapyt.app/wp-admin/admin-ajax.php';
const SITE = 'https://www.snapyt.app/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function decodeHtml(text) {
  return String(text || '')
    .replace(/&#038;/g, '&').replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"').replace(/&#039;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

function parseFormats(html) {
  const formats = [];
  const re = /<option\b[^>]*>/g;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const tag = m[0];
    const value = /value="(\d+)"/.exec(tag);
    if (!value) continue;
    const attr = (name) => {
      const found = new RegExp('data-' + name + '="([^"]*)"').exec(tag);
      return found ? decodeHtml(found[1]).trim() : '';
    };
    const download = attr('force');
    if (!/^https?:\/\//i.test(download)) continue;
    formats.push({
      fmt: parseInt(value[1], 10),
      label: attr('label') || 'Format ' + value[1],
      size: attr('size'),
      kind: attr('kind') || 'video+audio',
      download,
      url: proxify(download),
    });
  }
  const seen = new Set();
  return formats.filter(f => (seen.has(f.fmt) ? false : (seen.add(f.fmt), true)));
}

function parseTitle(html) {
  const match = /<title[^>]*>([^<]+)<\/title>/i.exec(String(html || ''));
  const title = match ? decodeHtml(match[1]).trim() : '';
  return title && !/snapyt/i.test(title) ? title : null;
}

async function snapytVideoCandidates(videoUrl, fetchImpl = fetch) {
  const cookies = [];
  const rememberCookies = (res) => {
    const set = res.headers?.getSetCookie?.() ||
      (res.headers?.get?.('set-cookie') ? [res.headers.get('set-cookie')] : []);
    for (const cookie of set) cookies.push(String(cookie).split(';')[0]);
  };
  const headers = (extra = {}) => ({
    'User-Agent': UA,
    Referer: SITE,
    ...(cookies.length ? { Cookie: cookies.join('; ') } : {}),
    ...extra,
  });
  const ajaxHeaders = () => headers({
    'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    'X-Requested-With': 'XMLHttpRequest',
  });

  const nonceRes = await fetchImpl(AJAX_URL, {
    method: 'POST', headers: ajaxHeaders(), body: 'action=vd_fresh_nonce',
    signal: AbortSignal.timeout(30000),
  });
  rememberCookies(nonceRes);
  const nonceJson = await nonceRes.json().catch(() => null);
  if (!nonceRes.ok || !nonceJson?.success || !nonceJson.data?.nonce)
    throw new Error('Snapyt nonce HTTP ' + nonceRes.status);

  const body = new URLSearchParams({
    action: 'process_video_url', video_url: videoUrl, security: nonceJson.data.nonce,
  });
  const submitRes = await fetchImpl(AJAX_URL, {
    method: 'POST', headers: ajaxHeaders(), body,
    signal: AbortSignal.timeout(60000),
  });
  rememberCookies(submitRes);
  const submitJson = await submitRes.json().catch(() => null);
  if (!submitRes.ok || !submitJson?.success || !submitJson.data?.redirect)
    throw new Error('Snapyt submit HTTP ' + submitRes.status);

  const previewRes = await fetchImpl(submitJson.data.redirect, {
    headers: headers(), signal: AbortSignal.timeout(60000),
  });
  if (!previewRes.ok) throw new Error('Snapyt preview HTTP ' + previewRes.status);
  const html = await previewRes.text();
  const formats = parseFormats(html);
  const audio = formats.find(f => isAudioOnlyFormat(f)) || null;
  const candidates = videoCandidates(formats)
    .map(f => {
      const needsAudio = !hasAudioTrack(f) && audio;
      return {
        url: f.url,
        size: formatSizeBytes(f) + (needsAudio ? formatSizeBytes(audio) : 0),
        ...(needsAudio ? { audioUrl: audio.url } : {}),
      };
    });
  if (!candidates.length) throw new Error('Snapyt কোনো video format দেয় নাই');
  return { title: parseTitle(html), candidates };
}

module.exports = { parseFormats, parseTitle, snapytVideoCandidates };
