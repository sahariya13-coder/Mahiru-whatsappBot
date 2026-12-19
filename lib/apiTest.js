'use strict';
/* .apitest (Msk 2026-12-19): sob API ek command-e test — konta chalu,
   konta bondho. Key-r man kokhono card-e jay na, shudhu naam/status/ms.
   Main/sub ek-i handler (main.js dispatch), tai duitotei cholbe. */

const TIMEOUT_MS = 9000;

async function probe(fetchImpl, url, opts = {}) {
  const started = Date.now();
  try {
    const res = await fetchImpl(url, {
      method: opts.method || 'GET',
      headers: opts.headers || {},
      body: opts.body,
      signal: AbortSignal.timeout(opts.timeoutMs || TIMEOUT_MS),
      redirect: 'follow'
    });
    const ms = Date.now() - started;
    // Body pora lage na; connection chhere dao.
    try { await res.body?.cancel(); } catch {}
    return { status: res.status, ms };
  } catch (e) {
    return { status: 0, ms: Date.now() - started, error: String(e?.name || e?.message || e).slice(0, 60) };
  }
}

// status -> {icon, text}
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

// Key chara / free service — halka probe, bhari download/generation na.
const FREE_PROBES = [
  { label: 'DeepSeek (free fallback)', url: 'https://xrahat-deepseek.vercel.app/api/chat?uid=apitest&text=hi', ok: [200] },
  { label: 'GPTs5 (free fallback)', url: 'https://gpts5.jsdeliv.com/api?f=create&uuid=apitest&fb=&lang_device=en', ok: [200] },
  { label: 'freeapi Vision (ছবি)', url: 'https://freeapi.pro/api/imgchat', method: 'POST', body: '{}', headers: { 'content-type': 'application/json' }, ok: [200, 400, 422] },
  { label: 'Pollinations (ছবি বানানো)', url: 'https://image.pollinations.ai/prompt/cat?width=64&height=64&nologo=true', ok: [200], timeoutMs: 20000 },
  { label: 'Shizo (ছবি/meme)', url: 'https://shizoapi.onrender.com/', ok: [200, 404] },
  { label: 'নিজের Download Server (Altare)', url: 'https://mahiru-api.go.altare.global/health', ok: [200] },
  { label: 'Samplecut (download fallback)', url: 'https://api.samplecut.app/v1/downloads', method: 'POST', body: '{}', headers: { 'content-type': 'application/json' }, ok: [200, 400, 401, 403, 404, 422] },
  { label: 'SnapYT (download fallback)', url: 'https://www.snapyt.app/', ok: [200] },
  { label: 'VidFetch (download fallback)', url: 'https://api.vidfetch.dev/v1/downloads', method: 'POST', body: '{}', headers: { 'content-type': 'application/json' }, ok: [200, 400, 401, 403, 404, 422] },
  { label: 'Translate (Google)', url: 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=bn&dt=t&q=hi', ok: [200] },
  { label: 'Weather (Open-Meteo)', url: 'https://api.open-meteo.com/v1/forecast?latitude=23.81&longitude=90.41&current_weather=true', ok: [200] },
  { label: 'Lyrics (LRCLIB)', url: 'https://lrclib.net/api/search?q=hi', ok: [200] },
  { label: 'GitHub API (update)', url: 'https://api.github.com/repos/sahariya13-coder/Mahiru-whatsappBot', ok: [200] },
  { label: 'Telegram API', url: 'https://api.telegram.org/', ok: [200, 302, 404] }
];

async function runApiTests({ fetchImpl = fetch, getKeys = null, onProgress = null } = {}) {
  const keyOf = getKeys || ((family) => {
    try { return require('./mahiruCore').getKeysByFamily(family) || []; } catch { return []; }
  });
  const jobs = [];
  for (const p of KEY_PROVIDERS) {
    const keys = keyOf(p.family);
    if (!keys.length) {
      jobs.push(Promise.resolve({ label: p.label, icon: '⚠️', text: 'key বসানো নেই', ms: null }));
      continue;
    }
    const key = keys[0].key;
    const url = p.auth === 'query' ? p.modelsUrl + '&key=' + encodeURIComponent(key) : p.modelsUrl;
    const headers = p.auth === 'query' ? {} : { authorization: 'Bearer ' + key };
    jobs.push(probe(fetchImpl, url, { headers }).then((r) => ({
      label: p.label + ' (' + keys.length + ' key)', ...judge(r, [200], true), ms: r.ms
    })));
  }
  for (const p of FREE_PROBES) {
    jobs.push(probe(fetchImpl, p.url, p).then((r) => ({
      label: p.label, ...judge(r, p.ok), ms: r.ms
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
  const lines = results.map((r) =>
    '│ ' + r.icon + ' ' + r.label + ' — ' + r.text + (r.ms != null ? ' (' + r.ms + ' ms)' : ''));
  return [
    '╭───「 ✦ *Mahiru Shiina* ✦ 」───╮',
    '│ 🧪 *API Test* — কোনটা চালু, কোনটা বন্ধ',
    '│ ✅ চালু ' + ok + 'টা • ❌ বন্ধ ' + bad + 'টা • ⚠️ ' + warn + 'টা',
    '├────────────────────',
    ...lines,
    '├────────────────────',
    '│ 🕒 ' + dateText,
    '╰────────────────────╯'
  ].join('\n');
}

module.exports = { runApiTests, formatApiTestCard, judge, KEY_PROVIDERS, FREE_PROBES };
