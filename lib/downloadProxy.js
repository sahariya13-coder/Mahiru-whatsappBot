'use strict';
/** কিছু provider (snapyt, googlevideo, piped proxy) datacenter IP
 *  reject করে, তাই ওই link Mahiru AI download proxy দিয়া ঘুরাইয়া
 *  আনি. Allowlist-এর বাইরের host direct থাকে. */
const BASE_URL = String(
  process.env.MAHIRU_AI_API_URL || 'https://mahiru-shiina-ai.vercel.app'
).replace(/\/+$/, '');

// Proxy sudhu trusted YouTube media host ney (2026-12-26 live proman:
// snapyt link proxy diye ghurale HTTP 400 Invalid media URL). Tai
// non-YouTube host proxy-te pathale nischit fail, ogulo direct jabe.
const PROXY_HOSTS = new Set([]);

function proxify(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    const allowed = PROXY_HOSTS.has(host) ||
      host === 'googlevideo.com' || host.endsWith('.googlevideo.com') ||
      host === 'googleusercontent.com' || host.endsWith('.googleusercontent.com') ||
      host === 'googleapis.com' || host.endsWith('.googleapis.com');
    if (!allowed) return url;
    return BASE_URL + '/api/download?url=' + encodeURIComponent(url);
  } catch {
    return url;
  }
}

module.exports = { BASE_URL, proxify };
