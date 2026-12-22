const yts = require('yt-search');
const api = require('../lib/api');
const youtubeApi = require('../lib/mahiruYoutube');
const { startLoading } = require('../lib/loadingCard');
const { formatViews } = require('../lib/formatViews');
// Nijer Altare yt-dlp download (MSK): bahirer API bondho hoileo
// WhatsApp .play/.song cholbe; prothom poth, fail hoile bahirer chain.
const { downloadMedia } = require('../lib/videoDownload');
const { isCookiesOwner } = require('../lib/cookiesOwner');


function extractYouTubeId(input) {
  return youtubeApi.extractYouTubeId(input);
}

async function resolveVideoInfo(query) {
  if (/youtube\.com|youtu\.be/i.test(query) || extractYouTubeId(query)) {
    const id = extractYouTubeId(query);
    if (!id) throw new Error('Invalid YouTube URL');
    try {
      return await youtubeApi.fillMissingInfo(await youtubeApi.videoDetails(id), yts);
    } catch {
      return {
        id,
        url: 'https://www.youtube.com/watch?v=' + id,
        title: 'YouTube Audio',
        timestamp: '—',
        thumbnail: 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg'
      };
    }
  }

  try {
    const videos = await youtubeApi.search(query, 'video');
    // Duration/Views faka thakle fallback tothyo diye puron
    if (videos.length) return youtubeApi.fillMissingInfo(videos[0], yts);
  } catch (error) {
    console.log('[song] Mahiru YouTube search failed:', error.message);
  }

  const result = await yts(query);
  const video = result?.videos?.[0];
  if (!video?.url) throw new Error('কোনো গান পাওয়া যায়নি।');
  return video;
}

function formatDuration(x) {
  if(typeof x==='string'&&x.trim()&&x!=='[object Object]') return x.trim();
  if(typeof x==='number'&&Number.isFinite(x)&&x>=0) return fmtSeconds(x);
  if(x&&typeof x==='object') { const t=x.timestamp||x.text||x.simpleText||x.formatted; if(typeof t==='string'&&t.trim()) return t.trim(); const n=Number(x.seconds??x.totalSeconds??x.lengthSeconds??x.durationSeconds); if(Number.isFinite(n)&&n>=0) return fmtSeconds(n); }
  return 'Unavailable';
}
function fmtSeconds(n) { n=Math.floor(n); const h=Math.floor(n/3600),m=Math.floor(n%3600/60),s=n%60; return h?h+':'+String(m).padStart(2,'0')+':'+String(s).padStart(2,'0'):m+':'+String(s).padStart(2,'0'); }

async function samplecutSongDownload(videoUrl) {
  const response = await fetch('https://api.samplecut.app/v1/downloads', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Client-Name': 'Mahiru-WhatsApp-Bot'
    },
    body: JSON.stringify({ url: videoUrl }),
    signal: AbortSignal.timeout(120000)
  });

  const raw = await response.text();
  let data;
  try { data = JSON.parse(raw); }
  catch { throw new Error('Samplecut invalid response (' + response.status + ')'); }

  if (!response.ok) {
    throw new Error(data?.error?.message || 'Samplecut request failed (' + response.status + ')');
  }
  const url = data?.download_url;
  if (!url || !/^https?:\/\//i.test(url)) throw new Error('Samplecut returned no valid download URL');
  return { url, title: data.title || null, filename: data.filename || null };
}

// Provider URL paoa manei download hobe na: googlevideo/proxy URL
// majhe majhe download-e http 403 dey (.play pal pal, Msk
// 2026-12-19). Tai prottek provider-er URL diye asol download+send
// attempt hobe, fail hoile porer provider — prothom URL-ei atke
// loading shoho error na.
async function tryAudioProviders(videoUrl, attempt) {
  const providers = [
    ['Mahiru YouTube API', async () => {
      const result = await youtubeApi.getFormats(videoUrl);
      if (!result.audio?.url) throw new Error('No audio format available');
      return { url: result.audio.url, title: result.title };
    }],
    ['Samplecut', () => samplecutSongDownload(videoUrl)],
    ['VidFetch', () => api.vidFetchSongDownload(videoUrl)],
    ['Mahiru legacy', () => api.knightSongDownload(videoUrl, 1)],
    ['Hector', () => api.hectorSongDownload(videoUrl, 1)],
    ['Prince', () => api.princeSongDownload(videoUrl, 1)],
    ['Prexzy', () => api.prexzySongDownload(videoUrl)],
    ['EliteProTech', () => api.getEliteProTechDownloadByUrl(videoUrl)],
    ['Yupra', () => api.getYupraDownloadByUrl(videoUrl)],
    ['Okatsu', () => api.getOkatsuDownloadByUrl(videoUrl)],
    ['Izumi', () => api.getIzumiDownloadByUrl(videoUrl)],
    ['SaveDock', () => api.saveDockSongDownload(videoUrl)]
  ];

  // Mot somoy sima (Msk 2026-12-22): 12 provider ek ek kore
  // osim somoy nibe na. Provider URL ana 45s, download baki
  // budget-er moddhe abort hobe — duplicate send-er jhuki nai.
  const deadline = Date.now() + 4 * 60 * 1000;
  for (const [name, download] of providers) {
    if (Date.now() > deadline - 10000) break;
    try {
      const result = await Promise.race([
        Promise.resolve().then(download),
        new Promise((_, reject) => {
          const t = setTimeout(() => reject(new Error(name + ' timeout')),
            Math.min(45000, Math.max(5000, deadline - Date.now())));
          t.unref?.();
        }),
      ]);
      const url = result?.download_url || result?.download || result?.dl_url || result?.url;
      if (!url || !/^https?:\/\//i.test(url)) throw new Error('API returned no valid audio URL');
      if (api.isIpLockedCdn?.(url)) throw new Error('API returned an IP-locked YouTube URL');
      console.log('[song] Provider selected:', name);
      await attempt({
        url,
        title: result.title || null,
        filename: result.filename || null,
        thumbnail: result.thumbnail || null,
        timeoutMs: Math.max(15000, deadline - Date.now())
      });
      console.log('[song] Audio sent through provider:', name);
      return;
    } catch (error) {
      console.log('[song] ' + name + ' failed:', error.message);
    }
  }

  throw new Error('সব Audio API ব্যর্থ হয়েছে।');
}

async function songCommand(sock, chatId, message, commandText = '') {
  let loading = null;
  try {
    // commandText is supplied by main.js so transcribed voice commands are not lost.
    const raw = String(commandText ||
      message.message?.conversation ||
      message.message?.extendedTextMessage?.text ||
      message.message?.imageMessage?.caption ||
      message.message?.videoMessage?.caption ||
      '').trim();
    const query = raw.replace(/^\.(?:play|song|mp3|ytmp3)\s*/i, '').trim();

    if (!query) {
      await sock.sendMessage(chatId, {
        text: 'ব্যবহার: .play গানের নাম অথবা YouTube লিংক'
      }, { quoted: message });
      return;
    }

    const video = await resolveVideoInfo(query);
    const videoId = extractYouTubeId(video.url);
    const thumbnail =
      video.thumbnail ||
      (videoId ? 'https://i.ytimg.com/vi/' + videoId + '/hqdefault.jpg' : null);
    const duration = formatDuration(video.timestamp || video.duration || video.lengthSeconds);

    const songCaption =
      '🎵 Downloading: *' + (video.title || 'YouTube Audio') + '*\n' +
      '⏱ Duration: ' + duration + '\n' +
      '👀 Views: ' + formatViews(video.views ?? video.viewCount ?? video.view_count) + '\n' +
      '✨ *Mahiru Shiina*';

    // Thumbnail + loading 1-100 edit (Msk 2026-12-17); 100 hole
    // audio asbe, tarpor thumbnail-soho loading delete
    loading = await startLoading(sock, chatId, {
      imageUrl: thumbnail, info: songCaption,
      kind: 'Audio', quoted: message,
    });
        await loading.set(20);

    await loading.set(20);
    // Prothom poth: nijer yt-dlp (ek-i server, token/HTTP lagbe na)
    let own = null;
    try {
      await loading.set(50);
      const stopBeat = loading.heartbeat();
      try { own = await downloadMedia(video.url, 'audio', { owner: await isCookiesOwner(sock, chatId, message) }); } finally { stopBeat(); }
    } catch (error) {
      console.log('[song] Mahiru yt-dlp failed, bahirer API try:', error?.message || error);
    }
    if (own) {
      await loading.set(92);
      await loading.complete();
      const fileRule = require('../lib/fileRule');
      await sock.sendMessage(chatId, fileRule.waContent({
        buffer: own.data, size: own.data.length, mime: own.mime || 'audio/mp4',
        fileName: (String(own.title || video.title || 'Mahiru-Song')
          .replace(/[^\w\s-]/g, '').trim().slice(0, 80) || 'Mahiru-Song') + '.m4a',
        caption: songCaption,
      }), { quoted: message });
      await loading.remove();
      console.log('[song] Audio sent via Mahiru yt-dlp');
      return;
    }
    await loading.set(35);
    // Boro hoileo file-i (document), link na (Msk file rule).
    // Ek provider-er URL download-e 403 hoile porer provider try.
    await tryAudioProviders(video.url, async (audio) => {
      await require('../lib/fileRule').sendUrlAsWaFile(sock, chatId, audio.url, {
        timeout: audio.timeoutMs || 3 * 60 * 1000,
        mime: 'audio/mpeg', caption: songCaption, quoted: message,
        onProgress: (b, total) => loading.setBytes(b, total, 35, 92),
        onBeforeSend: () => loading.complete(),
        fileName: (String(audio.title || video.title || 'Mahiru-Song')
          .replace(/[^\w\s-]/g, '').trim().slice(0, 80) || 'Mahiru-Song') + '.mp3',
      });
    });

    await loading.remove();
  } catch (error) {
    console.error('[song] Command failed:', error.message);
    const errText = error.message === 'সব Audio API ব্যর্থ হয়েছে।'
      ? 'সব Audio API এই মুহূর্তে কাজ করছে না। পরে আবার চেষ্টা করুন।'
      : 'গান প্রসেস করা যায়নি: ' + String(error.message || 'Unknown error').slice(0, 180);
    const shown = loading ? await loading.fail(errText) : false;
    if (!shown) await sock.sendMessage(chatId, {
      text: '❌ ' + errText
    }, { quoted: message });
  }
}

module.exports = songCommand;
