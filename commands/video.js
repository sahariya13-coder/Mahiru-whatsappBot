const yts = require('yt-search');
const settings = require('../settings');
const APIs = require('../lib/api');
const youtubeApi = require('../lib/mahiruYoutube');
const { fetchWhatsAppVideoFile } = require('../lib/waVideo');
const { snapytVideoCandidates } = require('../lib/snapyt');
const fileRule = require('../lib/fileRule');
const { hasAudioTrack } = require('../lib/videoFormat');
const { startLoading } = require('../lib/loadingCard');
const fs = require('fs');
const os = require('os');
const path = require('path');
// Nijer Altare yt-dlp download (MSK): bahirer API bondho hoileo
// WhatsApp .video cholbe; prothom poth, fail hoile bahirer chain.
const { downloadMedia } = require('../lib/videoDownload');
const { isCookiesOwner } = require('../lib/cookiesOwner');

function isYouTubeUrl(text) {
  return /youtube\.com|youtu\.be/i.test(text);
}

function extractUrl(text) {
  const match = String(text || '').match(/https?:\/\/[^\s]+/i);
  return match ? match[0] : String(text || '').trim();
}

function formatInfo(video) {
  return '🎬 Downloading: *' + (video.title || 'YouTube Video') +
    '*\n⏱ Duration: ' + fmtDuration(video.timestamp || video.duration) +
    '\n👀 Views: ' + fmtViews(video.views ?? video.viewCount ?? video.view_count);
}
function fmtDuration(x) {
  if(typeof x==='string'&&x.trim()&&x!=='[object Object]') return x.trim();
  if(typeof x==='number'&&Number.isFinite(x)) return fmtSeconds(x);
  if(x&&typeof x==='object') { const t=x.timestamp||x.text||x.simpleText||x.formatted; if(typeof t==='string'&&t.trim()) return t.trim(); const n=Number(x.seconds??x.totalSeconds??x.lengthSeconds); if(Number.isFinite(n)&&n>=0) return fmtSeconds(n); }
  return '—';
}
function fmtSeconds(n) { n=Math.floor(n); const h=Math.floor(n/3600),m=Math.floor(n%3600/60),s=n%60; return h?h+':'+String(m).padStart(2,'0')+':'+String(s).padStart(2,'0'):m+':'+String(s).padStart(2,'0'); }
function fmtViews(x) {
  if(x&&typeof x==='object') x=x.text||x.simpleText||x.display||x.value||x.count;
  if(typeof x==='number'&&Number.isFinite(x)) return x.toLocaleString('en-US');
  if(typeof x==='string'&&x.trim()) { const t=x.trim(); if(/\bviews?\b/i.test(t)||/[KMB]\b/i.test(t)) return t; const n=Number(t.replace(/,/g,'')); if(Number.isFinite(n)) return n.toLocaleString('en-US'); }
  return 'Unavailable';
}

// Size জানা না থাকলে HEAD/range দিয়া আগে মাপি — limit-এর বাইরের
// বড় format পুরা download না কইরাই পরের quality-তে যাওয়া যায়.
async function probeSize(url) {
  const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36' };
  try {
    const head = await fetch(url, { method: 'HEAD', headers,
      signal: AbortSignal.timeout(10000), redirect: 'follow' });
    const length = Number(head.headers?.get?.('content-length')) || 0;
    if (length > 0) return length;
  } catch {}
  try {
    const res = await fetch(url, { headers: { ...headers, Range: 'bytes=0-0' },
      signal: AbortSignal.timeout(10000), redirect: 'follow' });
    const range = res.headers?.get?.('content-range') || '';
    const total = Number(range.split('/')[1]) || 0;
    try { await res.body?.cancel?.(); } catch {}
    if (total > 0) return total;
    const length = Number(res.headers?.get?.('content-length')) || 0;
    // Range ignore কইরা পুরা file দিলে content-length-ই আসল size
    if (res.status === 200 && length > 1) return length;
  } catch {}
  return 0;
}

async function downloadWithRetry(name, candidate, onProgress) {
  const download = typeof candidate === 'string' ? candidate : candidate.url;
  const audioUrl = typeof candidate === 'string' ? null : candidate.audioUrl;
  // Retry a closed CDN connection once, then continue to the next candidate.
  let lastError;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const file = await fetchWhatsAppVideoFile(download, {}, { audioUrl, onProgress, onStage: (n) => onProgress?.(0, 0, 'stage:' + n) });
      console.log('[video] Downloaded via ' + name + (attempt > 1 ? ' (retry)' : ''));
      return file;
    } catch (error) {
      lastError = error;
      console.log('[video] ' + name + ' transfer attempt ' + attempt + ' failed:', error?.message || error);
      if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 1200));
    }
  }
  throw lastError || new Error('Video transfer failed');
}

async function resolveVideo(videoUrl, onProgress, owner) {
  // Prothom poth: nijer yt-dlp (ek-i server, token/HTTP lagbe na)
  try {
    onProgress?.(0, 0, 'stage:50');
    const out = await downloadMedia(videoUrl, 'video', { owner: owner === true });
    const tmp = path.join(os.tmpdir(), 'mahiru-wa-video-' + Date.now() + '.mp4');
    fs.writeFileSync(tmp, out.data);
    onProgress?.(0, 0, 'stage:92');
    console.log('[video] Downloaded via Mahiru yt-dlp');
    return {
      title: out.title || 'Video', provider: 'Mahiru yt-dlp',
      file: { path: tmp, size: out.data.length, cleanup: () => { try { fs.unlinkSync(tmp); } catch {} } },
    };
  } catch (error) {
    console.log('[video] Mahiru yt-dlp failed, bahirer API try:', error?.message || error);
  }
  const steps = [
    ['Mahiru YouTube API', async () => {
      const result = await youtubeApi.getFormats(videoUrl);
      const audio = result.audio || null;
      const candidates = youtubeApi.videoCandidates(result.formats, fileRule.WA_VIDEO_MAX)
        .map(f => {
          // Video-only adaptive format-এ sound নাই — audio track
          // আলাদা download কইরা mux হইবো, size-এ audio-ও ধরি
          const needsAudio = !hasAudioTrack(f) && audio?.url;
          return {
            url: f.url,
            size: youtubeApi.formatSizeBytes(f) +
              (needsAudio ? youtubeApi.formatSizeBytes(audio) : 0),
            ...(needsAudio ? { audioUrl: audio.url } : {}),
          };
        });
      if (!candidates.length && result.video?.url)
        candidates.push({ url: result.video.url, size: youtubeApi.formatSizeBytes(result.video) });
      if (!candidates.length) throw new Error('No video format available');
      return { title: result.title, candidates };
    }],
    ['Mahiru legacy', () => APIs.knightVideoDownload(videoUrl)],
    // Snapyt (Msk-এর দেওয়া file): format list সহ, candidate trial
    ['Snapyt', () => snapytVideoCandidates(videoUrl)],
    ['Prince', () => APIs.princeVideoDownload(videoUrl)],
    ['Hector', () => APIs.hectorVideoDownload(videoUrl)]
    // EliteProTech (404 deployment gone), Yupra (ENOTFOUND),
    // Okatsu (upstream SSL fail) 2026-12-15 check-এ dead — বাদ
  ];

  const failures = [];
  for (const [name, run] of steps) {
    let fallbackFile = null; // limit-এর বাইরের সবচেয়ে ভালো quality (file হইবো)
    let fallbackCandidate = null;  // probe-এ বড় জানা, download করা হয় নাই
    try {
      const result = await run();
      let candidates = result?.candidates;
      if (!candidates?.length) {
        const download = result?.download || result?.dl_url || result?.dl || result?.url;
        if (!download || !/^https?:\/\//i.test(download)) {
          throw new Error('Provider returned no valid download URL');
        }
        candidates = [{ url: download, size: 0 }];
      }
      candidates = candidates.filter(c => c?.url && /^https?:\/\//i.test(c.url)).slice(0, 5);
      if (!candidates.length) throw new Error('Provider returned no valid download URL');

      // Limit-এর ভিতরে playable, quality ভালো (Msk): ভালো quality
      // আগে try, limit পার হইলে পরের quality; কোনোটাই না ঢুকলে
      // সবচেয়ে ভালোটাই আগের মতো file/document হইয়া যাবে.
      let lastError;
      for (let i = 0; i < candidates.length; i++) {
        const candidate = candidates[i];
        const hasNext = i < candidates.length - 1;
        let size = candidate.size || 0;
        if (!size && candidates.length > 1) size = await probeSize(candidate.url);
        if (size > fileRule.WA_MAX_BYTES) {
          // 2GB-এর বড় WhatsApp-এ file হিসেবেও যাবে না, skip
          console.log('[video] ' + name + ' candidate ' + fileRule.fmtSize(size) + ' 2GB-এর বড়, skip');
          continue;
        }
        if (size > fileRule.WA_VIDEO_MAX && hasNext) {
          if (!fallbackCandidate && !fallbackFile) fallbackCandidate = candidate;
          console.log('[video] ' + name + ' candidate ' + fileRule.fmtSize(size) +
            ' limit-এর বাইরে, পরের quality try');
          continue;
        }
        let file;
        try {
          file = await downloadWithRetry(name, candidate, onProgress);
        } catch (error) {
          lastError = error;
          if (hasNext) continue;
          throw error;
        }
        if (file.size <= fileRule.WA_VIDEO_MAX) {
          if (fallbackFile) fallbackFile.cleanup();
          return { title: result.title || 'Video', file, provider: name };
        }
        // Download-এর পরেও limit-এর বাইরে: পরের quality থাকলে
        // এইটা fallback রাইখা আগাই, না থাকলে এইটাই file
        if (hasNext) {
          if (!fallbackFile) fallbackFile = file; else file.cleanup();
          continue;
        }
        if (fallbackFile) { file.cleanup(); file = fallbackFile; fallbackFile = null; }
        return { title: result.title || 'Video', file, provider: name };
      }
      if (fallbackFile) {
        const file = fallbackFile; fallbackFile = null;
        return { title: result.title || 'Video', file, provider: name };
      }
      if (fallbackCandidate) {
        const file = await downloadWithRetry(name, fallbackCandidate, onProgress);
        return { title: result.title || 'Video', file, provider: name };
      }
      throw lastError || new Error('Video transfer failed');
    } catch (error) {
      if (fallbackFile) fallbackFile.cleanup();
      failures.push(name + ': ' + String(error?.message || error).slice(0, 180));
      console.log('[video] ' + name + ' failed:', error?.message || error);
    }
  }

  throw new Error('সব Video source ব্যর্থ হয়েছে। ' + failures.join(' | '));
}

async function resolveSearch(query) {
  try {
    const videos = await youtubeApi.search(query, 'video');
    if (videos.length) return videos[0];
  } catch (error) {
    console.log('[video] Mahiru YouTube search failed:', error.message);
  }

  const search = await yts(query);
  const video = search?.videos?.[0];
  if (!video) throw new Error('কোনো ফলাফল পাওয়া যায়নি।');
  return video;
}

async function videoCommand(sock, chatId, message) {
  let loading = null;
  try {
    const text =
      message.message?.conversation || message.message?.extendedTextMessage?.text || '';
    const query = text.replace(/^\.(?:video|ytmp4|ytv|ytvid)\s*/i, '').trim();

    if (!query) {
      return sock.sendMessage(
        chatId,
        { text: 'ব্যবহার: .video <ভিডিওর নাম অথবা YouTube লিংক>' },
        { quoted: message }
      );
    }

    let preview;
    let videoUrl;

    if (isYouTubeUrl(query) || youtubeApi.extractYouTubeId(query)) {
      videoUrl = extractUrl(query);
      const id = youtubeApi.extractYouTubeId(videoUrl);
      try {
        preview = await youtubeApi.videoDetails(id);
      } catch {
        preview = {
          title: 'YouTube Video',
          thumbnail: id ? 'https://i.ytimg.com/vi/' + id + '/sddefault.jpg' : null
        };
      }
    } else {
      preview = await resolveSearch(query);
      videoUrl = preview.url;
    }

    // Thumbnail + loading 1-100 edit (Msk 2026-12-17); 100 hole
    // video asbe, tarpor thumbnail-soho loading delete
    loading = await startLoading(sock, chatId, {
      imageUrl: preview.thumbnail, info: formatInfo(preview),
      kind: 'Video', quoted: message,
    });
        await loading.set(20);

    await loading.set(15);
    const stopBeat = loading.heartbeat();
    let dl;
    try { dl = await resolveVideo(videoUrl, (bytes, total, part) => {
        if (String(part).startsWith('stage:')) loading.set(Number(String(part).slice(6)));
        else if (part === 'audio') loading.setBytes(bytes, total, 80, 90);
        else loading.setBytes(bytes, total, 15, 80);
    }, await isCookiesOwner(sock, chatId, message)); } finally { stopBeat(); }
    await loading.complete();
    const botName = settings.botName || 'Mahiru Shiina';
    const title = dl.title || preview.title || 'Video';
    const fileName = (title.replace(/[^\w\s-]/g, '').trim() || 'video') + '.mp4';

    // Limit-er bhitore playable video, quality bhalo; limit par
    // hoile ager motoi file/document, link na (Msk)
    try {
      await sock.sendMessage(chatId, fileRule.waContent({
        filePath: dl.file.path, size: dl.file.size, mime: 'video/mp4', fileName,
        caption: '*' + title + '*\n\n> *_ডাউনলোড করেছে ' + botName + '_*',
      }), { quoted: message });
    } finally { dl.file.cleanup(); }
    await loading.remove();
  } catch (err) {
    console.error('[video]', err?.message || err);
    const errText = 'ডাউনলোড ব্যর্থ হয়েছে: ' + (err?.message || 'Unknown error');
    const shown = loading ? await loading.fail(errText) : false;
    if (!shown) await sock.sendMessage(chatId, {
      text: '❌ ' + errText
    }, { quoted: message });
  }
}

module.exports = videoCommand;
