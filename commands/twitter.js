const axios = require('axios');
const { startLoading } = require('../lib/loadingCard');
const settings = require('../settings');
const APIs = require('../lib/api');

const processedMessages = new Set();

const TWITTER_PATTERNS = [
  /https?:\/\/(?:www\.)?(?:twitter|x)\.com\//i,
  /https?:\/\/(?:mobile\.)?twitter\.com\//i,
];

function caption(quality) {
  const bot = (settings.botName || 'Mahiru Shiina').toUpperCase();
  let text = `*DOWNLOADED BY ${bot}*`;
  if (quality) text += `\n\n📹 Quality: ${quality}`;
  return text;
}

async function resolveMedia(url) {
  try {
    return await APIs.getTwitterElite(url);
  } catch (err) {
    console.log('[twitter] Elite failed:', err.message);
  }
  return APIs.getTwitterPrince(url);
}

function pickBestVideo(videos) {
  if (!videos?.length) return null;
  const scored = videos.map((v) => {
    const label = String(v.quality || v.label || '');
    const match = label.match(/(\d{3,4})p/i);
    return { url: v.url, quality: label || 'best', score: match ? parseInt(match[1], 10) : 0 };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0];
}

async function sendVideo(sock, chatId, message, videoUrl, quality, loading) {
  const fileRule = require('../lib/fileRule');
  await fileRule.sendUrlAsWaFile(sock, chatId, videoUrl, {
    mime: 'video/mp4', fileName: 'twitter-video.mp4', caption: caption(quality),
    quoted: message,
    onProgress: (b, total) => loading?.setBytes(b, total, 20, 92),
    onBeforeSend: () => loading?.complete(),
    headers: { 'User-Agent': APIs.UA, Accept: 'application/json', Referer: 'https://x.com/' },
  });
}

async function sendImage(sock, chatId, message, imageUrl, loading) {
  const fileRule = require('../lib/fileRule');
  await fileRule.sendUrlAsWaFile(sock, chatId, imageUrl, {
    mime: 'image/jpeg', fileName: 'twitter-image.jpg', caption: caption(),
    quoted: message,
    onProgress: (b, total) => loading?.setBytes(b, total, 20, 92),
    onBeforeSend: () => loading?.complete(), headers: { 'User-Agent': APIs.UA, Referer: 'https://x.com/' },
  });
}

async function sendAudio(sock, chatId, message, audioUrl, loading) {
  const fileRule = require('../lib/fileRule');
  await fileRule.sendUrlAsWaFile(sock, chatId, audioUrl, {
    mime: 'audio/mpeg', fileName: 'twitter_audio.mp3', caption: caption('128kbps MP3'),
    quoted: message,
    onProgress: (b, total) => loading?.setBytes(b, total, 20, 92),
    onBeforeSend: () => loading?.complete(), headers: { 'User-Agent': APIs.UA },
  });
}

async function twitterCommand(sock, chatId, message) {
  let loading = null;
  try {
    if (processedMessages.has(message.key.id)) return;
    processedMessages.add(message.key.id);
    setTimeout(() => processedMessages.delete(message.key.id), 5 * 60 * 1000);

    const text =
      message.message?.conversation || message.message?.extendedTextMessage?.text || '';
    const urlMatch = text.match(/https?:\/\/[^\s]+/i);
    const url = urlMatch ? urlMatch[0] : '';

    if (!url) {
      return sock.sendMessage(
        chatId,
        { text: 'Twitter / X লিংক দিন।\nব্যবহার: `.twitter <লিংক>`' },
        { quoted: message }
      );
    }
    if (!TWITTER_PATTERNS.some((p) => p.test(url))) {
      return sock.sendMessage(
        chatId,
        { text: '❌ ভুল লিংক। `x.com` অথবা `twitter.com` পোস্টের লিংক দিন।' },
        { quoted: message }
      );
    }

    loading = await startLoading(sock, chatId, { kind: 'Twitter / X Media', icon: '🐦', quoted: message });
        await loading.set(20);
    const media = await resolveMedia(url);
    await loading.set(20);
    const best = pickBestVideo(media.videos);

    if (best) {
      await sendVideo(sock, chatId, message, best.url, best.quality, loading);
      await loading.remove();
      return;
    }
    if (media.thumbnail) {
      await sendImage(sock, chatId, message, media.thumbnail, loading);
      await loading.remove();
      return;
    }
    if (media.mp3Url) {
      await sendAudio(sock, chatId, message, media.mp3Url, loading);
      await loading.remove();
      return;
    }

    if (!(await loading.fail('এই পোস্টে ডাউনলোডযোগ্য মিডিয়া পাওয়া যায়নি।')))
      await sock.sendMessage(chatId, { text: '❌ এই পোস্টে ডাউনলোডযোগ্য মিডিয়া পাওয়া যায়নি।' }, { quoted: message });
  } catch (err) {
    console.error('[twitter]', err?.message || err);
    if (loading && await loading.fail('Twitter / X থেকে ডাউনলোড করা যায়নি। অন্য লিংক দিয়ে চেষ্টা করুন।')) return;
    await sock.sendMessage(
      chatId,
      { text: '❌ Twitter / X থেকে ডাউনলোড করা যায়নি। অন্য লিংক দিয়ে চেষ্টা করুন।' },
      { quoted: message }
    );
  }
}

module.exports = twitterCommand;
