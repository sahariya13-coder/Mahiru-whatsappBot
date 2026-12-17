const axios = require('axios');
const { startLoading } = require('../lib/loadingCard');
const settings = require('../settings');
const APIs = require('../lib/api');

const processedMessages = new Set();

const FB_PATTERNS = [
  /https?:\/\/(?:www\.|m\.)?facebook\.com\//i,
  /https?:\/\/(?:www\.|m\.)?fb\.com\//i,
  /https?:\/\/fb\.watch\//i,
];

function extractUrl(text) {
  const match = String(text || '').match(/https?:\/\/[^\s]+/i);
  return match ? match[0] : '';
}

async function hanggtsFacebookDownload(url) {
  const { data } = await axios.get('https://api.hanggts.xyz/download/facebook', {
    params: { url },
    timeout: 30000,
    headers: { Accept: '*/*', 'User-Agent': APIs.UA },
    validateStatus: (s) => s >= 200 && s < 500,
  });

  let download =
    data?.result?.media?.video_hd ||
    data?.result?.media?.video_sd ||
    data?.result?.url ||
    data?.result?.download ||
    data?.result?.video ||
    data?.data?.url ||
    data?.data?.download ||
    data?.url ||
    data?.download ||
    null;

  if (typeof data?.result === 'string' && data.result.startsWith('http')) download = data.result;
  if (!download || !/^https?:\/\//i.test(download)) throw new Error('Hanggts returned no video');

  return {
    title: data?.result?.info?.title || data?.result?.title || data?.title || 'Facebook Video',
    download,
  };
}

async function resolveFacebook(url) {
  try {
    return await APIs.knightFacebookDownload(url);
  } catch (err) {
    console.log('[facebook] Mahiru Shiina failed:', err?.message || err);
  }
  return hanggtsFacebookDownload(url);
}

async function sendVideo(sock, chatId, message, videoUrl, title, loading) {
  const bot = (settings.botName || 'Mahiru Shiina').toUpperCase();
  const caption = title ? `*DOWNLOADED BY ${bot}*\n\n📝 ${title}` : `*DOWNLOADED BY ${bot}*`;
  // Boro hoileo file-i, link na (Msk file rule, 2GB porjonto stream)
  const fileRule = require('../lib/fileRule');
  await fileRule.sendUrlAsWaFile(sock, chatId, videoUrl, {
    mime: 'video/mp4', fileName: 'facebook-video.mp4', caption, quoted: message,
    headers: { 'User-Agent': APIs.UA, Accept: 'video/mp4,video/*,*/*', Referer: 'https://www.facebook.com/' },
    onProgress: (b, total) => loading?.setBytes(b, total, 20, 92),
    onBeforeSend: () => loading?.complete(),
  });
}

async function facebookCommand(sock, chatId, message) {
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
        { text: 'Facebook লিংক দিন।\nউদাহরণ: `.fb https://facebook.com/reel/...`' },
        { quoted: message }
      );
    }
    if (!FB_PATTERNS.some((p) => p.test(url))) {
      return sock.sendMessage(
        chatId,
        { text: 'এটি সঠিক Facebook লিংক নয়।' },
        { quoted: message }
      );
    }

    loading = await startLoading(sock, chatId, { kind: 'Facebook Video', icon: '🎬', quoted: message });
        await loading.set(20);
    const dl = await resolveFacebook(url);
    if (!dl?.download || !/^https?:\/\//i.test(dl.download)) {
      throw new Error('Invalid download response');
    }

    await loading.set(20);
    await sendVideo(sock, chatId, message, dl.download, dl.title, loading);
    await loading.remove();
  } catch (err) {
    console.error('[facebook]', err?.message || err);
    if (loading && await loading.fail('Facebook ভিডিও ডাউনলোড করা যায়নি। অন্য লিংক দিয়ে চেষ্টা করুন।')) return;
    await sock.sendMessage(
      chatId,
      { text: '❌ Facebook ভিডিও ডাউনলোড করা যায়নি। অন্য লিংক দিয়ে চেষ্টা করুন।' },
      { quoted: message }
    );
  }
}

module.exports = facebookCommand;
