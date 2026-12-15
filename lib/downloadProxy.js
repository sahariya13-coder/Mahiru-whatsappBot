'use strict';
/** কিছু provider (snapyt, googlevideo, piped proxy) datacenter IP
 *  reject করে, তাই ওই link Mahiru AI download proxy দিয়া ঘুরাইয়া
 *  আনি. Allowlist-এর বাইরের host direct থাকে. */
const BASE_URL = String(
  process.env.MAHIRU_AI_API_URL || 'https://mahiru-shiina-ai.vercel.app'
).replace(/\/+$/, '');

const PROXY_HOSTS = new Set([
  'xrahat-dev.vercel.app', 'xrahat-devv.vercel.app',
  'snapyt.app', 'www.snapyt.app',
  'inv.nadeko.net', 'invidious.nerdvpn.de',
  'yt.chocolatemoo53.com', 'invidious.tiekoetter.com',
]);

function proxify(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    const allowed = PROXY_HOSTS.has(host) ||
      host === 'googlevideo.com' || host.endsWith('.googlevideo.com') ||
      host === 'googleusercontent.com' || host.endsWith('.googleusercontent.com') ||
      host === 'googleapis.com' || host.endsWith('.googleapis.com') ||
      ((host.startsWith('pipedproxy-') || host.startsWith('piped-proxy.') ||
        host.startsWith('proxy.piped.')) &&
        ['kavin.rocks', 'leptons.xyz', 'adminforge.de', 'piped.yt', 'ducks.party', 'private.coffee', 'projectsegfau.lt']
          .some(domain => host.endsWith('.' + domain)));
    if (!allowed) return url;
    return BASE_URL + '/api/download?url=' + encodeURIComponent(url);
  } catch {
    return url;
  }
}

module.exports = { BASE_URL, proxify };
