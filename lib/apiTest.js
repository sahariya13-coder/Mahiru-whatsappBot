'use strict';
/* .apitest (Msk 2026-12-19, 2026-12-20 all-API audit): repo-te bebohrito
   SOB API/host ek command-e test — konta chalu, konta bondho, konota bad
   na. Key/token-r man kokhono card-e jay na, shudhu naam/status/ms.
   Main/sub ek-i handler, control bot-o ek-i runApiTests use kore. */

const TIMEOUT_MS = 9000;

async function probe(fetchImpl, url, opts = {}) {
  const started = Date.now();
  try {
    const limit = opts.timeoutMs || TIMEOUT_MS;
    const res = await Promise.race([
      fetchImpl(url, {
        method: opts.method || 'GET',
        headers: opts.headers || {},
        body: opts.body,
        signal: AbortSignal.timeout(limit),
        redirect: 'follow'
      }),
      new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error('timeout'), { name: 'TimeoutError' })), limit + 1000))
    ]);
    const ms = Date.now() - started;
    try { await res.body?.cancel(); } catch {}
    return { status: res.status, ms };
  } catch (e) {
    return { status: 0, ms: Date.now() - started, error: String(e?.name || e?.message || e).slice(0, 60) };
  }
}

function judge(r, okStatuses, isKeyProbe) {
  if (!r.status) return { icon: '❌', text: 'বন্ধ (' + (r.error === 'TimeoutError' ? 'timeout' : 'connection fail') + ')' };
  if ((okStatuses || [200]).includes(r.status)) return { icon: '✅', text: 'চালু' };
  if (r.status === 429) return { icon: '⚠️', text: 'চালু, rate limit (429)' };
  if (isKeyProbe && (r.status === 401 || r.status === 403)) return { icon: '❌', text: 'key চলছে না (' + r.status + ')' };
  if (r.status === 401 || r.status === 403) return { icon: '⚠️', text: 'সাড়া দিচ্ছে, সরাসরি test আটকেছে (' + r.status + ')' };
  if (r.status >= 500) return { icon: '❌', text: 'বন্ধ (server ' + r.status + ')' };
  return { icon: '⚠️', text: 'সাড়া দিচ্ছে (' + r.status + ')' };
}

const KEY_PROVIDERS = [
  { family: 'gemini', label: 'Gemini AI', modelsUrl: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', auth: 'query' },
  { family: 'groq', label: 'Groq AI', modelsUrl: 'https://api.groq.com/openai/v1/models' },
  { family: 'cerebras', label: 'Cerebras AI', modelsUrl: 'https://api.cerebras.ai/v1/models' },
  { family: 'sambanova', label: 'SambaNova AI', modelsUrl: 'https://api.sambanova.ai/v1/models' },
  { family: 'deepseek', label: 'DeepSeek AI (official)', modelsUrl: 'https://api.deepseek.com/models' },
  { family: 'mistral', label: 'Mistral AI', modelsUrl: 'https://api.mistral.ai/v1/models' },
  { family: 'together', label: 'Together AI', modelsUrl: 'https://api.together.xyz/v1/models' },
  { family: 'openrouter', label: 'OpenRouter AI', modelsUrl: 'https://openrouter.ai/api/v1/models' }
];

// cat = card-er category. Halka probe: bhari download/generation na,
// action trigger kore emon request na (webhook-e shudhu GET).
const PROBES = [
  // 🤖 AI / voice / search
  { cat: '🤖 AI, Voice ও Search', label: 'Vertex AI (Google)', url: 'https://aiplatform.googleapis.com/', ok: [200, 302, 404] },
  { cat: '🤖 AI, Voice ও Search', label: 'DeepSeek (free fallback)', url: 'https://xrahat-deepseek.vercel.app/api/chat?uid=apitest&text=hi', ok: [200] },
  { cat: '🤖 AI, Voice ও Search', label: 'GPTs5 (free fallback)', url: 'https://gpts5.jsdeliv.com/api?f=create&uuid=apitest&fb=&lang_device=en', ok: [200] },
  { cat: '🤖 AI, Voice ও Search', label: 'GPTs6 (free fallback)', url: 'https://gpts6.jsdeliv.com/', ok: [200, 302, 404] },
  { cat: '🤖 AI, Voice ও Search', label: 'Mahiru AI (নিজের)', url: 'https://mahiru-shiina-ai.vercel.app/', ok: [200, 302, 404] },
  { cat: '🤖 AI, Voice ও Search', label: 'freeapi Vision (ছবি)', url: 'https://freeapi.pro/api/imgchat', method: 'POST', body: '{}', headers: { 'content-type': 'application/json' }, ok: [200, 400, 422] },
  { cat: '🤖 AI, Voice ও Search', label: 'ElevenLabs (voice)', url: 'https://api.elevenlabs.io/v1/models', ok: [200, 401] },
  { cat: '🤖 AI, Voice ও Search', label: 'Tavily Search', url: 'https://api.tavily.com/', ok: [200, 302, 404, 405] },
  { cat: '🤖 AI, Voice ও Search', label: 'Brave Search', url: 'https://api.search.brave.com/', ok: [200, 302, 404] },
  { cat: '🤖 AI, Voice ও Search', label: 'Bing Search', url: 'https://www.bing.com/', ok: [200] },
  { cat: '🤖 AI, Voice ও Search', label: 'DuckDuckGo Search', url: 'https://html.duckduckgo.com/html/?q=hi', ok: [200, 202] },
  { cat: '🤖 AI, Voice ও Search', label: 'Jina Reader', url: 'https://r.jina.ai/', ok: [200, 302, 404] },
  { cat: '🤖 AI, Voice ও Search', label: 'Wikimedia', url: 'https://commons.wikimedia.org/', ok: [200] },
  { cat: '🤖 AI, Voice ও Search', label: 'Prime-Web Chatbot', url: 'https://prime-web.netlify.app/', ok: [200, 302, 404] },
  // 🎨 ছবি / sticker / meme / text effect
  { cat: '🎨 ছবি, Sticker ও Meme', label: 'Mahiru AI Imagine (primary)', url: 'https://mahiru-shiina-ai.vercel.app/api/imagine?text=cat', ok: [200], timeoutMs: 30000 },
  { cat: '🎨 ছবি, Sticker ও Meme', label: 'OCR.space (.ocr)', url: 'https://api.ocr.space/', ok: [200, 301, 302, 404] },
  { cat: '🎨 ছবি, Sticker ও Meme', label: 'Pollinations (ছবি বানানো)', url: 'https://image.pollinations.ai/prompt/cat?width=64&height=64&nologo=true', ok: [200], timeoutMs: 20000 },
  { cat: '🎨 ছবি, Sticker ও Meme', label: 'Shizo (ছবি/meme)', url: 'https://shizoapi.onrender.com/', ok: [200, 404] },
  { cat: '🎨 ছবি, Sticker ও Meme', label: 'Shizo.top (pies)', url: 'https://api.shizo.top/', ok: [200, 302, 404] },
  { cat: '🎨 ছবি, Sticker ও Meme', label: 'ePhoto360 (text effect)', url: 'https://en.ephoto360.com/', ok: [200] },
  { cat: '🎨 ছবি, Sticker ও Meme', label: 'Some-Random-API (meme)', url: 'https://api.some-random-api.com/', ok: [200, 302, 404] },
  { cat: '🎨 ছবি, Sticker ও Meme', label: 'Nekos.best (anime)', url: 'https://nekos.best/api/v2/neko', ok: [200] },
  { cat: '🎨 ছবি, Sticker ও Meme', label: 'OtakuGIFs (anime)', url: 'https://api.otakugifs.xyz/', ok: [200, 302, 404] },
  { cat: '🎨 ছবি, Sticker ও Meme', label: 'Giphy (GIF)', url: 'https://api.giphy.com/', ok: [200, 302, 404] },
  { cat: '🎨 ছবি, Sticker ও Meme', label: 'Tenor (emoji/GIF)', url: 'https://tenor.googleapis.com/', ok: [200, 302, 400, 404] },
  { cat: '🎨 ছবি, Sticker ও Meme', label: 'EmojiMix', url: 'https://emojik.vercel.app/', ok: [200, 302, 404] },
  { cat: '🎨 ছবি, Sticker ও Meme', label: 'PopCat (meme/card)', url: 'https://api.popcat.xyz/', ok: [200, 302, 404] },
  { cat: '🎨 ছবি, Sticker ও Meme', label: 'Siputzx (removebg/ss)', url: 'https://api.siputzx.my.id/', ok: [200, 302, 404] },
  { cat: '🎨 ছবি, Sticker ও Meme', label: 'PrinceTech (remini/roseday)', url: 'https://api.princetechn.com/', ok: [200, 302, 404] },
  { cat: '🎨 ছবি, Sticker ও Meme', label: 'KnightBot API (media)', url: 'https://knightbotapi.stream/', ok: [200, 302, 404] },
  { cat: '🎨 ছবি, Sticker ও Meme', label: 'QR Server', url: 'https://api.qrserver.com/v1/create-qr-code/?size=32x32&data=hi', ok: [200] },
  { cat: '🎨 ছবি, Sticker ও Meme', label: 'thum.io (screenshot)', url: 'https://image.thum.io/', ok: [200, 302, 404] },
  // ⬆️ Upload host
  { cat: '⬆️ Upload Host', label: 'Telegra.ph (upload)', url: 'https://telegra.ph/', ok: [200] },
  { cat: '⬆️ Upload Host', label: 'Uguu.se (upload)', url: 'https://uguu.se/', ok: [200, 302] },
  { cat: '⬆️ Upload Host', label: 'Flonime (upload)', url: 'https://flonime.my.id/', ok: [200, 302, 404] },
  { cat: '⬆️ Upload Host', label: 'Qu.ax (upload)', url: 'https://qu.ax/', ok: [200, 302] },
  { cat: '⬆️ Upload Host', label: 'Ezgif (sticker/GIF)', url: 'https://ezgif.com/', ok: [200] },
  { cat: '⬆️ Upload Host', label: 'Imgur (ছবি host)', url: 'https://i.imgur.com/', ok: [200, 302, 404] },
  // 📥 Download
  { cat: '📥 Download', label: 'নিজের Download Server (Altare)', url: 'https://mahiru-api.go.altare.global/health', ok: [200] },
  { cat: '📥 Download', label: 'YouTube', url: 'https://www.youtube.com/', ok: [200] },
  { cat: '📥 Download', label: 'YouTube Thumbnail (ytimg)', url: 'https://i.ytimg.com/', ok: [200, 302, 404] },
  { cat: '📥 Download', label: 'Samplecut (fallback)', url: 'https://api.samplecut.app/v1/downloads', method: 'POST', body: '{}', headers: { 'content-type': 'application/json' }, ok: [200, 400, 401, 403, 404, 422] },
  { cat: '📥 Download', label: 'SnapYT (fallback)', url: 'https://www.snapyt.app/', ok: [200] },
  { cat: '📥 Download', label: 'VidFetch (fallback)', url: 'https://api.vidfetch.dev/v1/downloads', method: 'POST', body: '{}', headers: { 'content-type': 'application/json' }, ok: [200, 400, 401, 403, 404, 422] },
  { cat: '📥 Download', label: 'YT-DL Worker (fallback)', url: 'https://yt-dl.officialhectormanuel.workers.dev/', ok: [200, 400, 404] },
  { cat: '📥 Download', label: 'Prexzy APIs (fallback)', url: 'https://prexzyapis.com/', ok: [200, 302, 404] },
  { cat: '📥 Download', label: 'EliteProtech (fallback)', url: 'https://eliteprotech-apis.zone.id/', ok: [200, 302, 404] },
  { cat: '📥 Download', label: 'Yupra API (fallback)', url: 'https://api.yupra.my.id/', ok: [200, 302, 404] },
  { cat: '📥 Download', label: 'Okatsu API (fallback)', url: 'https://okatsu-rolezapiiz.vercel.app/', ok: [200, 302, 404] },
  { cat: '📥 Download', label: 'Izumi API (fallback)', url: 'https://izumiiiiiiii.dpdns.org/', ok: [200, 302, 404] },
  { cat: '📥 Download', label: 'Savedock MCP (fallback)', url: 'https://mcp.savedock.pro/mcp', method: 'POST', body: '{}', headers: { 'content-type': 'application/json' }, ok: [200, 400, 401, 404, 405, 406] },
  { cat: '📥 Download', label: 'TikTok', url: 'https://www.tiktok.com/', ok: [200] },
  { cat: '📥 Download', label: 'Facebook (Hanggts API)', url: 'https://api.hanggts.xyz/', ok: [200, 302, 404] },
  { cat: '📥 Download', label: 'Sora/Spotify (Okatsu)', url: 'https://okatsu-rolezapiiz.vercel.app/', ok: [200, 302, 404] },
  // 📱 APK source
  { cat: '📱 APK Source', label: 'F-Droid', url: 'https://f-droid.org/', ok: [200] },
  { cat: '📱 APK Source', label: 'APKPure', url: 'https://apkpure.com/', ok: [200, 302] },
  { cat: '📱 APK Source', label: 'Aptoide', url: 'https://ws75.aptoide.com/', ok: [200, 302, 400, 404] },
  { cat: '📱 APK Source', label: 'Uptodown', url: 'https://en.uptodown.com/', ok: [200, 302] },
  // 🌐 সাধারণ API
  { cat: '🌐 সাধারণ', label: 'Translate (Google)', url: 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=bn&dt=t&q=hi', ok: [200] },
  { cat: '🌐 সাধারণ', label: 'Translate (MyMemory)', url: 'https://api.mymemory.translated.net/get?q=hi&langpair=en|bn', ok: [200] },
  { cat: '🌐 সাধারণ', label: 'Translate (Dreaded)', url: 'https://api.dreaded.site/', ok: [200, 302, 404] },
  { cat: '🌐 সাধারণ', label: 'Weather (Open-Meteo)', url: 'https://api.open-meteo.com/v1/forecast?latitude=23.81&longitude=90.41&current_weather=true', ok: [200] },
  { cat: '🌐 সাধারণ', label: 'Geocoding (Open-Meteo)', url: 'https://geocoding-api.open-meteo.com/v1/search?name=Dhaka&count=1', ok: [200] },
  { cat: '🌐 সাধারণ', label: 'Weather (wttr.in)', url: 'https://wttr.in/Dhaka?format=j1', ok: [200] },
  { cat: '🌐 সাধারণ', label: 'Lyrics (LRCLIB)', url: 'https://lrclib.net/api/search?q=hi', ok: [200] },
  { cat: '🌐 সাধারণ', label: 'Lyrics.ovh', url: 'https://api.lyrics.ovh/', ok: [200, 302, 404] },
  { cat: '🌐 সাধারণ', label: 'NewsAPI', url: 'https://newsapi.org/', ok: [200, 302] },
  { cat: '🌐 সাধারণ', label: 'Aladhan (নামাজের সময়)', url: 'https://api.aladhan.com/v1/timingsByCity?city=Dhaka&country=Bangladesh', ok: [200] },
  { cat: '🌐 সাধারণ', label: 'ExchangeRate', url: 'https://api.exchangerate-api.com/v4/latest/USD', ok: [200] },
  { cat: '🌐 সাধারণ', label: 'is.gd (short link)', url: 'https://is.gd/', ok: [200] },
  // 🧩 Legacy config API (config.js)
  { cat: '🧩 Legacy API (config)', label: 'XTeam API', url: 'https://api.xteam.xyz/', ok: [200, 302, 404] },
  { cat: '🧩 Legacy API (config)', label: 'DhamzXploit API', url: 'https://api.dhamzxploit.my.id/', ok: [200, 302, 404] },
  { cat: '🧩 Legacy API (config)', label: 'LolHuman API', url: 'https://api.lolhuman.xyz/', ok: [200, 302, 404] },
  { cat: '🧩 Legacy API (config)', label: 'Violetics API', url: 'https://violetics.pw/', ok: [200, 302, 404] },
  { cat: '🧩 Legacy API (config)', label: 'Neoxr API', url: 'https://api.neoxr.my.id/', ok: [200, 302, 404] },
  { cat: '🧩 Legacy API (config)', label: 'Zenz APIs', url: 'https://zenzapis.xyz/', ok: [200, 302, 404] },
  { cat: '🧩 Legacy API (config)', label: 'Akuari API', url: 'https://api.akuari.my.id/', ok: [200, 302, 404] },
  { cat: '🧩 Legacy API (config)', label: 'Apimu API', url: 'https://apimu.my.id/', ok: [200, 302, 404] },
  { cat: '🧩 Legacy API (config)', label: 'FG-NRTM API', url: 'https://fg-nrtm.ddns.net/', ok: [200, 302, 404] },
  { cat: '🧩 Legacy API (config)', label: 'Bochil API', url: 'http://bochil.ddns.net/', ok: [200, 302, 404] },
  { cat: '🧩 Legacy API (config)', label: 'FGMods API', url: 'https://api-fgmods.ddns.net/', ok: [200, 302, 404] },
  // 🛠️ System: GitHub / Telegram / channel / backup / watchdog
  { cat: '🛠️ System ও Backup', label: 'GitHub API (update)', url: 'https://api.github.com/repos/sahariya13-coder/Mahiru-whatsappBot', ok: [200] },
  { cat: '🛠️ System ও Backup', label: 'GitHub Raw (file)', url: 'https://raw.githubusercontent.com/', ok: [200, 302, 404] },
  { cat: '🛠️ System ও Backup', label: 'Telegram API', url: 'https://api.telegram.org/', ok: [200, 302, 404] },
  { cat: '🛠️ System ও Backup', label: 'WhatsApp Web', url: 'https://web.whatsapp.com/', ok: [200] }
];

// Env-e bosano thaklei test hobe; na thakle ⚠️ "bosano nei".
// URL/token-r man card-e kokhono na — shudhu label/status.
function envProbes(env) {
  const list = [];
  const add = (cat, label, url, opts = {}) => list.push({ cat, label, url, ...opts });
  const missing = (cat, label) => list.push({ cat, label, missing: true });
  const tg = (cat, label, token) => token
    ? add(cat, label, 'https://api.telegram.org/bot' + token + '/getMe', { ok: [200], keyProbe: true })
    : missing(cat, label);
  tg('🛠️ System ও Backup', 'Control Bot (@MskControlBot)', env.TELEGRAM_BOT_TOKEN);
  tg('🛠️ System ও Backup', 'Watchdog Bot (@MSKWatchbot)', env.WATCHDOG_TG_BOT_TOKEN);
  tg('🛠️ System ও Backup', 'Backup Bot (Telegram)', env.BACKUP_TG_BOT_TOKEN);
  if (env.WATCHDOG_WEBHOOK_URL) add('🛠️ System ও Backup', 'Watchdog Webhook (heartbeat)', env.WATCHDOG_WEBHOOK_URL, { ok: [200, 400, 401, 404, 405] });
  else missing('🛠️ System ও Backup', 'Watchdog Webhook (heartbeat)');
  if (env.PRIVATE_REPO_TOKEN) add('🛠️ System ও Backup', 'Private Repo (update/backup)', 'https://api.github.com/repos/sahariya13-coder/Mahiru-whatsappBot-private', { headers: { authorization: 'Bearer ' + env.PRIVATE_REPO_TOKEN }, ok: [200], keyProbe: true });
  else missing('🛠️ System ও Backup', 'Private Repo (update/backup)');
  if (env.UPDATE_ZIP_URL) add('🛠️ System ও Backup', 'Update Zip URL', env.UPDATE_ZIP_URL, { ok: [200, 302] });
  else missing('🛠️ System ও Backup', 'Update Zip URL');
  if (env.SUPABASE_URL) add('🛠️ System ও Backup', 'Supabase', String(env.SUPABASE_URL).replace(/\/$/, '') + '/rest/v1/', { headers: env.SUPABASE_ANON_KEY ? { apikey: env.SUPABASE_ANON_KEY } : {}, ok: [200, 400, 401, 404] });
  else missing('🛠️ System ও Backup', 'Supabase');
  if (env.MAHIRU_AI_API_URL) add('🤖 AI, Voice ও Search', 'Mahiru AI (env URL)', env.MAHIRU_AI_API_URL, { ok: [200, 302, 400, 404, 405] });
  if (env.BACKUP_AI_URL) add('🤖 AI, Voice ও Search', 'Backup AI (env URL)', env.BACKUP_AI_URL, { ok: [200, 302, 400, 404, 405] });
  if (env.REMOTE_ASSET_URL) add('🛠️ System ও Backup', 'Remote Asset URL', env.REMOTE_ASSET_URL, { ok: [200, 302, 404] });
  if (env.PUBLIC_BASE_URL) add('🛠️ System ও Backup', 'Public Base URL (নিজের server)', env.PUBLIC_BASE_URL, { ok: [200, 302, 404] });
  if (env.WATCHDOG_PUBLIC_BASE) add('🛠️ System ও Backup', 'Watchdog Public Base', env.WATCHDOG_PUBLIC_BASE, { ok: [200, 302, 404] });
  const invidious = String(env.YT_INVIDIOUS_BASE || '').split(',').map((s) => s.trim()).filter(Boolean)[0];
  if (invidious) add('📥 Download', 'Invidious (fallback)', invidious.replace(/\/$/, '') + '/api/v1/stats', { ok: [200, 404] });
  else missing('📥 Download', 'Invidious (fallback)');
  if (env.YT_POT_PROVIDER_URL) add('📥 Download', 'PO Token Provider', env.YT_POT_PROVIDER_URL, { ok: [200, 302, 400, 404, 405] });
  else missing('📥 Download', 'PO Token Provider');
  return list;
}

async function runApiTests({ fetchImpl = fetch, getKeys = null, onProgress = null, env = process.env } = {}) {
  const keyOf = getKeys || ((family) => {
    try { return require('./mahiruCore').getKeysByFamily(family) || []; } catch { return []; }
  });
  const jobs = [];
  for (const p of KEY_PROVIDERS) {
    const keys = keyOf(p.family);
    if (!keys.length) {
      jobs.push(Promise.resolve({ cat: '🤖 AI, Voice ও Search', label: p.label, icon: '⚠️', text: 'key বসানো নেই', ms: null }));
      continue;
    }
    const key = keys[0].key;
    const url = p.auth === 'query' ? p.modelsUrl + '&key=' + encodeURIComponent(key) : p.modelsUrl;
    const headers = p.auth === 'query' ? {} : { authorization: 'Bearer ' + key };
    jobs.push(probe(fetchImpl, url, { headers }).then((r) => ({
      cat: '🤖 AI, Voice ও Search', label: p.label + ' (' + keys.length + ' key)', ...judge(r, [200], true), ms: r.ms
    })));
  }
  for (const p of [...PROBES, ...envProbes(env || {})]) {
    if (p.missing) {
      jobs.push(Promise.resolve({ cat: p.cat, label: p.label, icon: '⚠️', text: 'বসানো নেই', ms: null }));
      continue;
    }
    jobs.push(probe(fetchImpl, p.url, p).then((r) => ({
      cat: p.cat, label: p.label, ...judge(r, p.ok, p.keyProbe), ms: r.ms
    })));
  }
  let done = 0;
  const tracked = jobs.map((j) => j.then((r) => {
    done++;
    try { onProgress?.(done, jobs.length); } catch {}
    return r;
  }));
  return Promise.all(tracked);
}

function formatApiTestCard(results, dateText) {
  const ok = results.filter((r) => r.icon === '✅').length;
  const bad = results.filter((r) => r.icon === '❌').length;
  const warn = results.length - ok - bad;
  const lines = [];
  let lastCat = null;
  for (const r of results) {
    if (r.cat && r.cat !== lastCat) { lines.push('│ *' + r.cat + '*'); lastCat = r.cat; }
    lines.push('│ ' + r.icon + ' ' + r.label + ' — ' + r.text + (r.ms != null ? ' (' + r.ms + ' ms)' : ''));
  }
  return [
    '╭───「 ✦ *Mahiru Shiina* ✦ 」───╮',
    '│ 🧪 *API Test* — সব API, কোনটা চালু কোনটা বন্ধ',
    '│ ✅ চালু ' + ok + 'টা • ❌ বন্ধ ' + bad + 'টা • ⚠️ ' + warn + 'টা (মোট ' + results.length + 'টা)',
    '├────────────────────',
    ...lines,
    '├────────────────────',
    '│ 🕒 ' + dateText,
    '╰────────────────────╯'
  ].join('\n');
}

module.exports = { runApiTests, formatApiTestCard, judge, KEY_PROVIDERS, PROBES, envProbes };
