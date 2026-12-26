const yts = require('yt-search');
const settings = require('../settings');
const APIs = require('../lib/api');
const youtubeApi = require('../lib/mahiruYoutube');
const { fetchWhatsAppVideoFile, ensurePlayableVideo } = require('../lib/waVideo');
const { snapytVideoCandidates } = require('../lib/snapyt');
const fileRule = require('../lib/fileRule');
const { hasAudioTrack } = require('../lib/videoFormat');
const { startLoading } = require('../lib/loadingCard');
const { formatViews } = require('../lib/formatViews');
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
  const viewsText = formatViews(video.views ?? video.viewCount ?? video.view_count);
  return '🎬 Downloading: *' + (video.title || 'YouTube Video') +
    '*\n⏱ Duration: ' + fmtDuration(video.timestamp || video.duration) +
    (viewsText && viewsText !== 'Unavailable' ? '\n👀 Views: ' + viewsText : '');
}
function fmtDuration(x) {
  if(typeof x==='string'&&x.trim()&&x!=='[object Object]') return x.trim();
  if(typeof x==='number'&&Number.isFinite(x)) return fmtSeconds(x);
  if(x&&typeof x==='object') { const t=x.timestamp||x.text||x.simpleText||x.formatted; if(typeof t==='string'&&t.trim()) return t.trim(); const n=Number(x.seconds??x.totalSeconds??x.lengthSeconds); if(Number.isFinite(n)&&n>=0) return fmtSeconds(n); }
  return '—';
}
function fmtSeconds(n) { n=Math.floor(n); const h=Math.floor(n/3600),m=Math.floor(n%3600/60),s=n%60; return h?h+':'+String(m).padStart(2,'0')+':'+String(s).padStart(2,'0'):m+':'+String(s).padStart(2,'0'); }

// Size জানা না থাকলে HEAD/range দিয়া আগে মাপি — limit-এর বাইরের
// বড় format পুরা download না কইরাই পরের quality-তে যাওয়া যায়.
async function probeSize(url) {
  const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36' };
  try {
    const head = await fetch(url, { method: 'HEAD', headers,
      signal: AbortSignal.timeout(20000), redirect: 'follow' });
    const length = Number(head.headers?.get?.('content-length')) || 0;
    if (length > 0) return length;
  } catch {}
  try {
    const res = await fetch(url, { headers: { ...headers, Range: 'bytes=0-0' },
      signal: AbortSignal.timeout(20000), redirect: 'follow' });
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

// Bahirer provider chain-er mot somoy sima (Msk 2026-12-22):
// age 5 provider x 5 candidate x 2 retry x 30 minute hote parto,
// error pete osim deri. Ekhon mot 4 minute, prottek provider
// 60s, download baki somoyer moddhe — somoy par hoile card-e error.
const EXTERNAL_BUDGET_MS = 8 * 60 * 1000;
function raceTimeout(promise, ms, label) {
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, reject) => {
      const t = setTimeout(() => reject(new Error(label + ' timeout')), ms);
      t.unref?.();
    }),
  ]);
}
async function downloadWithRetry(name, candidate, onProgress, deadline) {
  const download = typeof candidate === 'string' ? candidate : candidate.url;
  const audioUrl = typeof candidate === 'string' ? null : candidate.audioUrl;
  let lastError;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const remaining = deadline ? deadline - Date.now() : 6 * 60 * 1000;
    if (remaining < 15000) break;
    try {
      const file = await fetchWhatsAppVideoFile(download, {}, {
        audioUrl, onProgress, timeoutMs: Math.min(remaining, 6 * 60 * 1000),
        onStage: (n) => onProgress?.(0, 0, 'stage:' + n),
      });
      console.log('[video] Downloaded via ' + name + (attempt > 1 ? ' (retry)' : ''));
      return file;
    } catch (error) {
      lastError = error;
      console.log('[video] ' + name + ' transfer attempt ' + attempt + ' failed:', error?.message || error);
      // Processing timeout-e puro download+encode abar na: ek-i
      // fol hobe, budget sesh hoye porer provider bad porto.
      if (attempt < 2 && !/processing timeout/i.test(String(error?.message || '')) &&
          (!deadline || deadline - Date.now() > 30000))
        await new Promise(resolve => setTimeout(resolve, 1200));
      else break;
    }
  }
  throw lastError || new Error('Video transfer failed (সময় শেষ)');
}

async function resolveVideo(videoUrl, onProgress, owner) {
  // Prothom poth: nijer yt-dlp (ek-i server, token/HTTP lagbe na)
  const failures = [];
  try {
    const out = await downloadMedia(videoUrl, 'video', { owner: owner === true,
      onProgress: (b, total) => onProgress?.(b, total, 'video') });
    const tmp = path.join(os.tmpdir(), 'mahiru-wa-video-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(16).slice(2) + '.mp4');
    fs.writeFileSync(tmp, out.data);
    onProgress?.(out.data.length, out.data.length, 'stage:process');
    // Height 720p cap + 64MB-er beshi hoile compress playable
    const size = await ensurePlayableVideo(tmp);
    console.log('[video] Downloaded via Mahiru yt-dlp');
    return {
      title: out.title || 'Video', provider: 'Mahiru yt-dlp',
      file: { path: tmp, size, cleanup: () => { try { fs.unlinkSync(tmp); } catch {} } },
    };
  } catch (error) {
    failures.push('Mahiru yt-dlp: ' + String(error?.message || error).slice(0, 180));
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
    // Snapyt (Msk-এর দেওয়া file): format list সহ, candidate trial
    ['Snapyt', () => snapytVideoCandidates(videoUrl)],
    ['Prince', () => APIs.princeVideoDownload(videoUrl)],
    ['Hector', () => APIs.hectorVideoDownload(videoUrl)],
    // Legacy seshe: or encode-e 180s timeout kheye Snapyt/Prince/
    // Hector budget-i peto na (2026-12-26 error report).
    ['Mahiru legacy', () => APIs.knightVideoDownload(videoUrl)]
    // EliteProTech (404 deployment gone), Yupra (ENOTFOUND),
    // Okatsu (upstream SSL fail) 2026-12-15 check-এ dead — বাদ
  ];

  const deadline = Date.now() + EXTERNAL_BUDGET_MS;
  // Shob provider-ei limit-er bhitore na paile shesh upay:
  // shobcheye chhoto boro candidate/file compress kore playable
  // (document na — Msk 2026-12-22)
  let oversizeCandidate = null; // {name, title, candidate, size}
  let oversizeFile = null;      // {title, file, provider}
  for (let stepIdx = 0; stepIdx < steps.length; stepIdx++) {
    const [name, run] = steps[stepIdx];
    if (Date.now() > deadline - 10000) {
      failures.push(name + ': সময় শেষ');
      continue;
    }
    // Porer provider-gulor jonno somoy rekhe ei provider cholbe:
    // ekta-i puro budget kheye baki sob bad porbe na.
    const reserveMs = (steps.length - stepIdx - 1) * 35000;
    const providerDeadline = Math.max(Date.now() + 20000, deadline - reserveMs);
    try {
      const result = await raceTimeout(run(), Math.min(120000, Math.max(5000, providerDeadline - Date.now())), name);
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

      // Limit-এর ভিতরে playable, quality ভালো (Msk 2026-12-22):
      // size জানা না থাকলে download-এর আগেই মাপা বাধ্যতামূলক
      // (একটাই candidate হইলেও); 64MB-র বড় candidate download
      // না কইরা পরের ছোট quality/provider. সবই বড় হইলে শেষে
      // সবচেয়ে ছোট বড়টা compress কইরা playable, document না.
      let lastError;
      for (let i = 0; i < candidates.length; i++) {
        const candidate = candidates[i];
        const hasNext = i < candidates.length - 1;
        let size = candidate.size || 0;
        if (!size) {
          size = await probeSize(candidate.url);
          if (candidate.audioUrl) size += await probeSize(candidate.audioUrl);
        }
        if (size > fileRule.WA_MAX_BYTES) {
          console.log('[video] ' + name + ' candidate ' + fileRule.fmtSize(size) + ' 2GB-এর বড়, skip');
          continue;
        }
        if (size > fileRule.WA_VIDEO_MAX) {
          if (!oversizeCandidate || size < oversizeCandidate.size)
            oversizeCandidate = { name, title: result.title || 'Video', candidate, size };
          console.log('[video] ' + name + ' candidate ' + fileRule.fmtSize(size) +
            ' limit-এর বাইরে, download না কইরা পরের quality try');
          continue;
        }
        let file;
        try {
          file = await downloadWithRetry(name, candidate, onProgress, providerDeadline);
        } catch (error) {
          lastError = error;
          if (hasNext) continue;
          throw error;
        }
        if (file.size <= fileRule.WA_VIDEO_MAX) {
          if (oversizeFile) { oversizeFile.file.cleanup(); oversizeFile = null; }
          return { title: result.title || 'Video', file, provider: name };
        }
        // Download-এর পরেও limit-এর বাইরে (probe মাপতে পারে নাই
        // বা re-encode-এ বড় হইছে): সবচেয়ে ছোটটা রাইখা আগাই,
        // শেষে compress হইবো
        if (!oversizeFile || file.size < oversizeFile.file.size) {
          if (oversizeFile) oversizeFile.file.cleanup();
          oversizeFile = { title: result.title || 'Video', file, provider: name };
        } else file.cleanup();
      }
      throw lastError || new Error('Limit-এর ভিতরে কোনো quality নাই');
    } catch (error) {
      failures.push(name + ': ' + String(error?.message || error).slice(0, 180));
      console.log('[video] ' + name + ' failed:', error?.message || error);
    }
  }

  // সব quality/provider-ই 64MB-র বড়: document না, সবচেয়ে
  // ছোট বড়টা compress কইরা playable video (Msk 2026-12-22)
  if (oversizeFile) {
    const { title, file, provider } = oversizeFile;
    file.size = await ensurePlayableVideo(file.path);
    console.log('[video] Oversize file compress kore playable, provider ' + provider);
    return { title, file, provider };
  }
  if (oversizeCandidate) {
    const { name, title, candidate } = oversizeCandidate;
    console.log('[video] Shob quality boro, shobcheye chhoto boro candidate ' +
      'download+compress kore playable: ' + name);
    const file = await downloadWithRetry(name, candidate, onProgress,
      Date.now() + 6 * 60 * 1000);
    return { title, file, provider: name };
  }

  throw new Error('সব Video source ব্যর্থ হয়েছে। ' + failures.join(' | '));
}

async function resolveSearch(query) {
  try {
    const videos = await youtubeApi.search(query, 'video');
    // Duration/Views faka thakle fallback tothyo diye puron
    if (videos.length) return youtubeApi.fillMissingInfo(videos[0], yts);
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
        preview = await youtubeApi.fillMissingInfo(await youtubeApi.videoDetails(id), yts);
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
      kind: 'Video', quoted: message, manual: true, showStats: true,
    });

    const stopBeat = loading.heartbeat();
    let dl;
    try { dl = await resolveVideo(videoUrl, (bytes, total, part) => {
        if (part === 'stage:process') loading.set(loading.pct, { note: 'প্রসেস হচ্ছে', pending: false });
        else if (String(part).startsWith('stage:')) loading.set(loading.pct, { note: 'প্রসেস হচ্ছে', pending: false });
        else if (part === 'audio') loading.setBytes(bytes, total, 80, 90);
        else loading.setBytes(bytes, total, 5, 90);
    }, await isCookiesOwner(sock, chatId, message)); } finally { stopBeat(); }
    await loading.complete();
    const botName = settings.botName || 'Mahiru Shiina';
    const title = dl.title || preview.title || 'Video';
    const fileName = (title.replace(/[^\w\s-]/g, '').trim() || 'video') + '.mp4';

    // Playable video-i jabe (720p cap, boro hoile compress);
    // caption-e title-er shathe Duration/Views (Msk 2026-12-22),
    // metadata na paile bhua man na, oi line-i thakbe na
    const durText = fmtDuration(preview.timestamp || preview.duration);
    const viewsText = formatViews(preview.views ?? preview.viewCount ?? preview.view_count);
    const caption = '*' + title + '*' +
      (durText && durText !== '—' ? '\n⏱ Duration: ' + durText : '') +
      (viewsText && viewsText !== 'Unavailable' ? '\n👀 Views: ' + viewsText : '') +
      '\n\n> *_ডাউনলোড করেছে ' + botName + '_*';
    try {
      await sock.sendMessage(chatId, fileRule.waContent({
        filePath: dl.file.path, size: dl.file.size, mime: 'video/mp4', fileName,
        caption,
      }), { quoted: message });
    } finally { dl.file.cleanup(); }
    await loading.remove();
  } catch (err) {
    console.error('[video]', err?.message || err);
    // Member-er kache raw provider error na, sohoj Bangla card;
    // bistarito upore console-e owner report-e jabe.
    const errText = 'ভিডিওটা এই মুহূর্তে ডাউনলোড করা যাচ্ছে না। কিছুক্ষণ পরে আবার চেষ্টা করুন।';
    const shown = loading ? await loading.fail(errText) : false;
    if (!shown) await sock.sendMessage(chatId, {
      text: '❌ ' + errText
    }, { quoted: message });
  }
}

module.exports = videoCommand;
module.exports.__test = { resolveVideo, downloadWithRetry, EXTERNAL_BUDGET_MS };
