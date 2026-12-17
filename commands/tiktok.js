const { ttdl } = require('ruhend-scraper');
const settings = require('../settings');
const APIs = require('../lib/api');
const { fetchWhatsAppVideoFile, slideshowToWhatsAppVideo } = require('../lib/waVideo');
const fileRule = require('../lib/fileRule');
const { startLoading } = require('../lib/loadingCard');

const processedMessages = new Set();

const TT_PATTERNS = [
  /https?:\/\/(?:www\.)?tiktok\.com\//i,
  /https?:\/\/(?:vm\.)?tiktok\.com\//i,
  /https?:\/\/(?:vt\.)?tiktok\.com\//i,
];

function extractUrl(text) {
  const match = String(text || '').match(/https?:\/\/[^\s]+/i);
  return match ? match[0].replace(/[)\]>.,]+$/g, '') : '';
}

function tikTokUrlVariants(url) {
  const variants = [url];
  const m = String(url).match(/^(https?:\/\/(?:vt|vm)\.tiktok\.com\/)([A-Za-z0-9]+)(\/?.*)?$/i);
  if (!m) return variants;
  const upper = `${m[1]}${m[2].toUpperCase()}${m[3] || '/'}`;
  const lower = `${m[1]}${m[2].toLowerCase()}${m[3] || '/'}`;
  for (const v of [upper, lower]) {
    if (!variants.includes(v)) variants.push(v);
  }
  return variants;
}

function captionFor(title) {
  const bot = (settings.botName || 'Mahiru Shiina').toUpperCase();
  return title ? `*DOWNLOADED BY ${bot}*\n\n📝 ${title}` : `*DOWNLOADED BY ${bot}*`;
}

const TT_HEADERS = {
  Referer: 'https://www.tiktok.com/',
  Origin: 'https://www.tiktok.com',
  'Accept-Encoding': 'identity',
};

/** ruhend ttdl: { video, video_hd } or older { data: [...] } */
async function scraperTikTokDownload(url) {
  const data = await ttdl(url);
  const direct =
    data?.video_hd || data?.video || data?.video_wm || data?.hdplay || data?.play || null;
  if (direct && /^https?:\/\//i.test(direct)) {
    return {
      title: data.title || 'TikTok Video',
      thumbnail: data.cover || null,
      download: direct,
    };
  }
  if (data?.data?.length) {
    const video =
      data.data.find((m) => m.type === 'video' || /\.(mp4|mov|webm)$/i.test(m.url || '')) ||
      data.data[0];
    if (video?.url) {
      return { title: data.title || 'TikTok Video', download: video.url };
    }
  }
  throw new Error('No video URL found');
}

async function resolveTikTok(url) {
  const errors = [];

  for (const candidate of tikTokUrlVariants(url)) {
    try {
      const dl = await APIs.knightTikTokDownload(candidate);
      // Real mp4
      if (dl?.download && /^https?:\/\//i.test(dl.download)) {
        console.log(`[tiktok] Mahiru Shiina OK video (${candidate})`);
        return dl;
      }
      // Photo-mode post: images + audio → render as video (TikTok style)
      if (dl?.images?.length) {
        console.log(`[tiktok] Mahiru Shiina OK slideshow (${candidate}) images=${dl.images.length}`);
        return dl;
      }
      console.log(`[tiktok] Mahiru Shiina skipped (${candidate})`);
    } catch (err) {
      errors.push(`Mahiru Shiina: ${err?.message || err}`);
      console.log(`[tiktok] Mahiru Shiina failed:`, err?.message || err);
    }
  }

  for (const candidate of tikTokUrlVariants(url)) {
    try {
      const dl = await scraperTikTokDownload(candidate);
      if (dl?.download) {
        console.log(`[tiktok] ttdl OK (${candidate})`);
        return dl;
      }
    } catch (err) {
      errors.push(`ttdl: ${err?.message || err}`);
      console.log(`[tiktok] ttdl failed:`, err?.message || err);
    }
  }

  throw new Error(errors[0] || 'All TikTok sources failed');
}

async function tiktokCommand(sock, chatId, message) {
  let loading = null;
  try {
    if (processedMessages.has(message.key.id)) return;
    processedMessages.add(message.key.id);
    setTimeout(() => processedMessages.delete(message.key.id), 5 * 60 * 1000);

    const text =
      message.message?.conversation || message.message?.extendedTextMessage?.text || '';
    const url = extractUrl(text);

    if (!url) {
      return sock.sendMessage(
        chatId,
        { text: 'TikTok লিংক দিন।\nউদাহরণ: `.tiktok https://vm.tiktok.com/...`' },
        { quoted: message }
      );
    }
    if (!TT_PATTERNS.some((p) => p.test(url))) {
      return sock.sendMessage(
        chatId,
        { text: 'এটি সঠিক TikTok লিংক নয়।' },
        { quoted: message }
      );
    }

    loading = await startLoading(sock, chatId, { kind: 'TikTok Video', icon: '🎬', quoted: message });
        await loading.set(20);
    const dl = await resolveTikTok(url);
    await loading.set(20);
    if (dl.images?.length && !dl.download) {
      await loading.set(50);
      const video = await slideshowToWhatsAppVideo(dl.images, dl.audio || null, TT_HEADERS);
      await loading.complete();
      await sock.sendMessage(chatId,
        fileRule.waContent({ buffer: video, size: video.length, mime: 'video/mp4',
          fileName: 'tiktok.mp4', caption: captionFor(dl.title) }),
        { quoted: message });
    } else if (dl.download) {
      // Boro hoileo file-i (document), link na (Msk file rule)
      const f = await fetchWhatsAppVideoFile(dl.download, TT_HEADERS, { onProgress: (b, total) => loading.setBytes(b, total, 20, 88), onStage: () => loading.set(92) });
      await loading.complete();
      try {
        await sock.sendMessage(chatId,
          fileRule.waContent({ filePath: f.path, size: f.size, mime: 'video/mp4',
            fileName: 'tiktok.mp4', caption: captionFor(dl.title) }),
          { quoted: message });
      } finally { f.cleanup(); }
    } else {
      throw new Error('Invalid download response');
    }
    await loading.remove();
  } catch (err) {
    console.error('[tiktok]', err?.message || err);
    if (loading && await loading.fail('TikTok ভিডিও ডাউনলোড করা যায়নি। অন্য লিংক দিয়ে চেষ্টা করুন।')) return;
    await sock.sendMessage(
      chatId,
      { text: '❌ TikTok ভিডিও ডাউনলোড করা যায়নি। অন্য লিংক দিয়ে চেষ্টা করুন।' },
      { quoted: message }
    );
  }
}

module.exports = tiktokCommand;
