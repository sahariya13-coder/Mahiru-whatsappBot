'use strict';
/**
 * MTProto sender for @Mahiru_shiina1Bot /video and /play (MSK 2026-12-25).
 *
 * POST /mtproto-send  (JSON body, header x-mahiru-token: VIDEO_STICKER_TOKEN)
 *   { chat_id, kind: "video"|"audio", url, caption?, title?, performer?,
 *     duration?, width?, height?, thumbnail_url?, reply_to_message_id? }
 *   -> { ok: true, message_id, bytes } | { ok: false, error }
 *
 * Telebot Creator runs on the Bot API, so a video/audio over the Bot API
 * size ceiling cannot be delivered from there. This endpoint downloads the
 * file on Altare and sends it through Pyrogram (MTProto) as the SAME
 * @Mahiru_shiina1Bot, so the member sees Mahiru, never another bot.
 * The Pyrogram client is one-shot with no_updates: it never polls, so it
 * cannot steal webhook updates from Telebot Creator.
 *
 * Env (values never logged):
 *   MAHIRU_TG_BOT_TOKEN  @Mahiru_shiina1Bot token, owner sets it in Altare
 *   VC_API_ID/VC_API_HASH reused from the compressor sidecar (already set)
 * Missing env -> 503 mtproto-not-configured with the missing NAMES only,
 * and Telebot Creator falls back to its normal small-file path.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const http = require('http');
const { spawn, execFile } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'mtproto-send', 'send.py');
const MAX_BYTES = 500 * 1024 * 1024; // safety cap; Telegram MTProto allows far more
const MAX_BODY = 64 * 1024;
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;
const SEND_TIMEOUT_MS = 15 * 60 * 1000;
const MAX_PARALLEL = 4; // owner ekbare koyekta /video dile 429-e theme jabe na
let active = 0;

function missingEnv(env = process.env) {
  const need = ['MAHIRU_TG_BOT_TOKEN', 'VC_API_ID', 'VC_API_HASH'];
  return need.filter((k) => !String(env[k] || '').trim());
}

// Owner rule: a delivered video/audio carries no link of any kind.
function decodeCaptionText(text) {
  let t = String(text || '');
  // Title %20 %3A %7C akare ashto (owner live 2026-12-26): decode
  for (let i = 0; i < 2 && /%[0-9a-f]{2}/i.test(t); i++) {
    try { t = decodeURIComponent(t.replace(/\+/g, ' ')); } catch { break; }
  }
  return t;
}
function scrubCaption(text) {
  return decodeCaptionText(text)
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\b(?:www\.)?[a-z0-9-]+\.(?:com|net|org|io|app|me|be)\/\S*/gi, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 1024);
}

function validateJob(body) {
  if (!body || typeof body !== 'object') return 'bad body';
  const chatId = Number(body.chat_id);
  if (!Number.isInteger(chatId) || chatId === 0) return 'bad chat_id';
  if (body.kind !== 'video' && body.kind !== 'audio') return 'bad kind';
  // 1080p poth: query/source_url dile Altare nijei download+merge kore.
  if (body.kind === 'video' && (String(body.query || '').trim()
      || String(body.source_url || '').trim())) return null;
  let u;
  try { u = new URL(String(body.url || '')); } catch { return 'bad url'; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return 'bad url';
  return null;
}

function downloadToFile(url, dest, redirects = 0, onProgress = null) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith('https:') ? https : http;
    const req = lib.get(url, { timeout: 60000, headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (redirects >= 5) return reject(new Error('too many redirects'));
        return resolve(downloadToFile(new URL(res.headers.location, url).href, dest, redirects + 1, onProgress));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`download HTTP ${res.statusCode}`)); }
      const out = fs.createWriteStream(dest);
      let bytes = 0;
      const killer = setTimeout(() => req.destroy(new Error('download timeout')), DOWNLOAD_TIMEOUT_MS);
      const totalBytes = Number(res.headers['content-length']) || 0;
      res.on('data', (d) => {
        bytes += d.length;
        if (onProgress) onProgress(bytes, totalBytes);
        if (bytes > MAX_BYTES) req.destroy(new Error('file too large for mtproto path'));
      });
      res.pipe(out);
      out.on('error', (e) => { clearTimeout(killer); reject(e); });
      out.on('finish', () => { clearTimeout(killer); resolve(bytes); });
      req.on('error', (e) => { clearTimeout(killer); reject(e); });
    });
    req.on('timeout', () => req.destroy(new Error('download timeout')));
    req.on('error', reject);
  });
}

function runSender(jobFile, env = process.env) {
  return new Promise((resolve) => {
    const childEnv = {
      ...env,
      API_ID: env.VC_API_ID,
      API_HASH: env.VC_API_HASH,
      BOT_TOKEN: env.MAHIRU_TG_BOT_TOKEN,
      MTPROTO_DATA_DIR: env.MTPROTO_DATA_DIR || path.join(ROOT, 'data', 'mtproto-sender'),
      PYTHONUNBUFFERED: '1',
      PYTHONPATH: [path.join(ROOT, 'data', 'vc-pylibs'), env.PYTHONPATH || '']
        .filter(Boolean).join(path.delimiter),
    };
    const child = spawn(env.VC_PYTHON || 'python3', [SCRIPT, jobFile], { env: childEnv, cwd: ROOT });
    let out = '';
    let err = '';
    const killer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, SEND_TIMEOUT_MS);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(killer); resolve({ ok: false, error: e.message }); });
    child.on('close', () => {
      clearTimeout(killer);
      const line = out.trim().split('\n').filter(Boolean).pop() || '';
      try { resolve(JSON.parse(line)); }
      catch { resolve({ ok: false, error: (err || out || 'sender failed').trim().slice(-300) }); }
    });
  });
}


function formatDuration(sec) {
  sec = Math.round(Number(sec) || 0);
  if (!sec) return null;
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), x = sec % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return (h ? h + ':' : '') + mm + ':' + String(x).padStart(2, '0');
}

// Caption-e Duration --:-- thakle asol man bosao; line na thakle jog koro.
function fillCaptionDuration(caption, durationSec) {
  const d = formatDuration(durationSec);
  if (!d) return caption;
  if (/Duration:\s*--:--/.test(caption)) return caption.replace(/Duration:\s*--:--/, 'Duration: ' + d);
  // Duration: 239s / 239 akare thakle 3:59 dhorone (owner live)
  if (/Duration:\s*\d+\s*s?\b/.test(caption) && !/Duration:\s*\d+:\d{2}/.test(caption))
    return caption.replace(/Duration:\s*\d+\s*s?\b/, 'Duration: ' + d);
  if (/Duration:\s*\d/.test(caption)) return caption;
  return (caption ? caption + '\n' : '') + '⏱ Duration: ' + d;
}

// TBC duration na pathale file thekei ffprobe diye nao (Altare-te ffmpeg ache).
function probeMedia(filePath) {
  return new Promise((resolve) => {
    execFile('ffprobe', ['-v', 'error', '-show_entries',
      'format=duration:stream=codec_type,width,height',
      '-of', 'json', filePath], { timeout: 30000 }, (err, stdout) => {
      if (err) return resolve({});
      try {
        const j = JSON.parse(stdout);
        const v = (j.streams || []).find((x) => x.codec_type === 'video') || {};
        resolve({ duration: Math.round(Number(j.format && j.format.duration) || 0),
          width: v.width || 0, height: v.height || 0 });
      } catch { resolve({}); }
    });
  });
}

// Ek connection-e googlevideo throttle kore; range diye 6 bhage namale druto hoy.
function rangeDownload(url, dest, start, end, onChunk = null) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith('https:') ? https : http;
    const req = lib.get(url, { timeout: 60000, headers: {
      'User-Agent': 'Mozilla/5.0', Range: `bytes=${start}-${end}` } }, (res) => {
      if (res.statusCode !== 206) { res.resume(); return reject(new Error('no range')); }
      const out = fs.createWriteStream(dest, { start, flags: 'r+' });
      if (onChunk) res.on('data', (d) => onChunk(d.length));
      res.pipe(out);
      out.on('error', reject);
      out.on('finish', resolve);
      req.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('range timeout')));
    req.on('error', reject);
  });
}

async function downloadFast(url, dest, onProgress = null) {
  const size = await new Promise((resolve) => {
    const lib = url.startsWith('https:') ? https : http;
    const req = lib.request(url, { method: 'HEAD', timeout: 20000,
      headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
      res.resume();
      resolve(res.statusCode === 200 ? Number(res.headers['content-length']) || 0 : 0);
    });
    req.on('timeout', () => { req.destroy(); resolve(0); });
    req.on('error', () => resolve(0));
    req.end();
  });
  if (!size || size > MAX_BYTES || size < 4 * 1024 * 1024) return downloadToFile(url, dest, 0, onProgress);
  const parts = 6;
  const chunk = Math.ceil(size / parts);
  fs.writeFileSync(dest, '');
  fs.truncateSync(dest, size);
  try {
    let got = 0;
    await Promise.all(Array.from({ length: parts }, (_, i) =>
      rangeDownload(url, dest, i * chunk, Math.min(size - 1, (i + 1) * chunk - 1),
        (n) => { got += n; if (onProgress) onProgress(got, size); })));
    return size;
  } catch {
    return downloadToFile(url, dest, 0, onProgress); // range na cholle ager poth
  }
}

// Owner loading format: kajer naam, 10 box bar, shotangsho, Size/Speed/ETA.
function humanBytes(n) {
  n = Number(n) || 0;
  if (n >= 1024 * 1024 * 1024) return (n / 1073741824).toFixed(2) + ' GB';
  if (n >= 1024 * 1024) return (n / 1048576).toFixed(1) + ' MB';
  if (n >= 1024) return (n / 1024).toFixed(1) + ' KB';
  return n + ' B';
}
function formatLoading(stage, title, done, total, speedBps, elapsedSec) {
  // Owner rule (2026-12-26): Size/Speed/ETA download-er asol mapa
  // hisab, andaje bhua noy.
  // Card lore (owner 2026-12-26 "Edit hoile card ta lore kn"): caption
  // line songkhya/doirgho bodlale Telegram card noray. Tai protita
  // line sthir: title choto ek line, stage nirdisto jaygay, songkhya
  // pad kora, elapsed line sobsomoy. Line barbeo na, kombeo na.
  const icon = stage === 'Uploading' ? '📤' : '📥';
  const shortTitle = decodeCaptionText(title || '').replace(/\s+/g, ' ').slice(0, 28);
  const lines = [icon + ' ' + String(stage).padEnd(11) + (shortTitle ? ': ' + shortTitle : '')];
  const pct = total > 0 ? Math.min(100, (done / total) * 100) : 0;
  const filled = Math.round(pct / 10);
  lines.push('[' + '▰'.repeat(filled) + '▱'.repeat(10 - filled) + '] '
    + pct.toFixed(2).padStart(6) + '%');
  lines.push('📦 Size: ' + humanBytes(done).padStart(9) + ' / '
    + (total ? humanBytes(total) : '--').padStart(9));
  lines.push('⚡ Speed: ' + (humanBytes(speedBps) + '/s').padStart(11));
  const eta = (speedBps > 0 && total > done)
    ? Math.ceil((total - done) / speedBps) + 's' : '--';
  lines.push('⏳ ETA: ' + eta.padStart(6)
    + '  ⏱ ' + String(Math.max(0, Math.floor(elapsedSec || 0))).padStart(4) + 's');
  lines.push('Mahiru Shiina');
  return lines.join('\n');
}

// Quality button (owner 2026-12-26): 360/480/720/1080 jeta click,
// sei quality-i nambe. Age sorbonimno 720 dhora hoto bole 360/480
// click-eo 720 asto. Quality na ele ager moto 1080 default.
function parseQuality(body) {
  if (!body || body.kind !== 'video') return 0;
  const q = Number(body.quality);
  if (!Number.isFinite(q) || q <= 0) return 1080;
  return Math.min(2160, Math.max(144, Math.round(q)));
}

// Chawa quality na paile niche neme sera available quality, video
// obossoi asbe; chawa-r upore uthbe na (360 chaile 720 noy).
function qualityLadder(want) {
  const steps = [1080, 720, 480, 360].filter((q) => q < want);
  return [want, ...steps];
}

// Caption-e chawa quality noy, asol jeta eseche setai thakbe.
function fillCaptionQuality(caption, height) {
  const h = Math.round(Number(height) || 0);
  if (!h) return caption;
  if (/Quality:\s*\d+p/i.test(caption)) {
    return caption.replace(/Quality:\s*\d+p/i, 'Quality: ' + h + 'p');
  }
  return (caption ? caption + '\n' : '') + '🎬 Quality: ' + h + 'p';
}

// Bot API call; folafol log-e ashe (token noy) jate edit fail hole karon
// proman thake, age res.resume() diye sob fail chapa pore jeto.
function botApi(method, payload) {
  return new Promise((resolve) => {
    const body = JSON.stringify(payload);
    const req = https.request({
      hostname: 'api.telegram.org',
      path: '/bot' + process.env.MAHIRU_TG_BOT_TOKEN + '/' + method,
      method: 'POST', timeout: 10000,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, (res) => {
      let data = '';
      res.on('data', (d) => { data += d; });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch { resolve({ ok: false, description: 'bad response ' + res.statusCode }); }
      });
    });
    req.on('error', (e) => resolve({ ok: false, description: e.message }));
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, description: 'timeout' }); });
    req.end(body);
  });
}

// Loading = thumbnail chobi + caption (owner system). Tai edit hobe
// editMessageCaption diye; editMessageText chobir message-e fail kore
// ("there is no text in the message to edit") — Size/Speed/ETA na ashar
// karon etai chilo, ar fail chapa pore jeto bole bojha jayni.
// Caption edit fail hole text edit, tao fail hole thumbnail-soho notun
// loading message diye purono-ta muchbe, jate man obossoi dekha jay.
function makeProgressReporter(chatId, loadingId, title, thumbnailUrl) {
  if (!chatId || !process.env.MAHIRU_TG_BOT_TOKEN) return null;
  let lastEdit = 0, lastPct = -1, startAt = Date.now(), stage0 = null;
  let currentId = loadingId || null, logged = false, replacing = false;
  let verified = false;
  // Nijer loading bosano: thumbnail chobi age, chobi fail hole text
  // loading — jekono bhabei loading message chokhe porte hobe.
  async function sendOwnLoading(text) {
    if (thumbnailUrl) {
      const sent = await botApi('sendPhoto',
        { chat_id: chatId, photo: thumbnailUrl, caption: text });
      if (sent.ok && sent.result && sent.result.message_id) return sent.result.message_id;
      console.log('[MTPROTO] thumbnail loading send fail:',
        String(sent.description || '').slice(0, 200));
    }
    const sent = await botApi('sendMessage', { chat_id: chatId, text });
    return sent.ok && sent.result ? sent.result.message_id : null;
  }
  // Loading sotti ache kina jachai kore edit; na thakle (bhul/mora
  // loading_message_id, TBC photo send fail) nijer thumbnail loading
  // bosiye setar id-i dhore rakhe. Age heartbeat mora id-tei proti
  // second edit kore jeto, nijer loading bostoi na — tai owner
  // video peleo loading/thumbnail kichui dekhten na.
  async function ensureLoading(text) {
    if (currentId) {
      let r = await botApi('editMessageCaption',
        { chat_id: chatId, message_id: currentId, caption: text });
      if (!r.ok && !/message is not modified/i.test(r.description || '')) {
        r = await botApi('editMessageText',
          { chat_id: chatId, message_id: currentId, text });
      }
      if (r.ok || /message is not modified/i.test(r.description || '')) {
        verified = true;
        return true;
      }
      if (!logged) {
        logged = true;
        console.log('[MTPROTO] loading edit fail:', String(r.description || '').slice(0, 200));
      }
      if (replacing) return false;
      replacing = true;
      const oldId = currentId;
      const newId = await sendOwnLoading(text);
      replacing = false;
      if (newId) {
        currentId = newId;
        verified = true;
        if (oldId && oldId !== newId) {
          botApi('deleteMessage', { chat_id: chatId, message_id: oldId });
        }
        return true;
      }
      return false;
    }
    if (replacing) return false;
    replacing = true;
    console.log('[MTPROTO] loading_message_id aseni, nijer loading bosano hocche');
    const newId = await sendOwnLoading(text);
    replacing = false;
    if (newId) { currentId = newId; verified = true; return true; }
    return false;
  }
  const reporter = (stage, done, total) => {
    const now = Date.now();
    if (stage !== stage0) { stage0 = stage; startAt = now; lastPct = -1; lastEdit = 0; }
    const pct = total ? Math.floor((done / total) * 100) : 0;
    if (now - lastEdit < 1000) return;
    lastEdit = now; lastPct = pct;
    const speed = done / Math.max(0.2, (now - startAt) / 1000);
    const text = formatLoading(stage, title, done, total, speed, (now - startAt) / 1000);
    ensureLoading(text).catch(() => {});
  };
  // yt-dlp poth-e byte progress ashe na, tai loading ek jaygay atke
  // thakto. Heartbeat proti 1s-e elapsed second diye caption edit kore,
  // jate owner dekhen kaj cholche; asol byte ele reporter-i bosabe.
  let lastDone = 0, lastTotal = 0, lastStage = 'Preparing', lastRealAt = 0;
  const orig = reporter;
  const wrapped = (stage, done, total) => {
    lastStage = stage; lastDone = done; lastTotal = total; lastRealAt = Date.now();
    orig(stage, done, total);
  };
  wrapped.currentLoadingId = () => currentId;
  // Kaj shurur agei loading chokhe pora nishchit koro: TBC loading
  // thakle setai edit hobe, na thakle Altare nije thumbnail loading
  // bosabe. Download shurur pore noy, age.
  wrapped.start = async () => {
    lastRealAt = Date.now();
    await ensureLoading(formatLoading('Preparing', title, 0, 0, 0));
    return currentId;
  };
  wrapped.heartbeat = (startedAt) => {
    if (Date.now() - lastRealAt < 1500) return; // asol progress cholche
    const sec = Math.floor((Date.now() - startedAt) / 1000);
    const speed = lastDone && lastRealAt
      ? lastDone / Math.max(1, (lastRealAt - startedAt) / 1000) : 0;
const text = formatLoading(lastStage, title, lastDone, lastTotal, speed, sec);
    // Mora id-te edit kore jawa noy: ensureLoading fail hole nijer
    // thumbnail loading bosiye nebe.
    ensureLoading(text).catch(() => {});
  };
  return wrapped;
}

// Fail hole nirob thaka jabe na: TBC 120s timeout-er pore error response
// ar karo kache pouchay na, tai sender nijei loading caption edit kore
// sohoj card dekhabe. Raw karon card-e noy, owner-er card-eo noy
// (2026-12-26 owner: fallback file video noy... card-e esheche),
// detail shudhu log-e.
async function notifyFailure(chatId, loadingId, isOwner, detail) {
  if (!chatId || !process.env.MAHIRU_TG_BOT_TOKEN) return;
  if (detail) console.log('[MTPROTO] fail detail (log only):', String(detail).slice(0, 300));
  const lines = ['😔 দুঃখিত, video-টা আনা গেল না। আবার চেষ্টা করুন।'];
  lines.push('Mahiru Shiina');
  const text = lines.join('\n');
  try {
    if (loadingId) {
      let r = await botApi('editMessageCaption',
        { chat_id: chatId, message_id: loadingId, caption: text });
      if (!r.ok) r = await botApi('editMessageText',
        { chat_id: chatId, message_id: loadingId, text });
      if (r.ok) return;
    }
    await botApi('sendMessage', { chat_id: chatId, text });
  } catch {}
}

async function handleMtprotoSend(req, res, sendJson, tokenOk) {
  if (!tokenOk(req)) return sendJson(res, 401, { ok: false, error: 'unauthorized' });
  const missing = missingEnv();
  if (missing.length) {
    return sendJson(res, 503, { ok: false, error: 'mtproto-not-configured', missing });
  }
  if (active >= MAX_PARALLEL) return sendJson(res, 429, { ok: false, error: 'busy' });

  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY) { req.destroy(); return sendJson(res, 413, { ok: false, error: 'body too large' }); }
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { return sendJson(res, 400, { ok: false, error: 'bad json' }); }
  const bad = validateJob(body);
  if (bad) return sendJson(res, 400, { ok: false, error: bad });

  active += 1;
  let heartbeat = null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-mtproto-'));
  try {
    const ext = body.kind === 'video' ? '.mp4' : '.mp3';
    const filePath = path.join(dir, 'media' + ext);
    const t0 = Date.now();
    const report = makeProgressReporter(Number(body.chat_id), Number(body.loading_message_id) || null, body.title || '', String(body.thumbnail_url || ''));
    console.log('[MTPROTO] request kind=' + body.kind + ' quality=' + (body.quality || '-') + ' loading_id=' + (body.loading_message_id || '-') + ' source=' + (body.query || body.source_url ? 'yes' : 'no'));
    // Download shurur agei thumbnail loading chokhe pora nishchit:
    // TBC loading na thakle/bhul id hole Altare nije bosiye nebe.
    if (report) await report.start();
    heartbeat = report ? setInterval(() => report.heartbeat(t0), 1000) : null;
    if (heartbeat && heartbeat.unref) heartbeat.unref();
    // 1080p (owner 2026-12-26): query/source_url thakle Altare-r
    // videoDownload diye 1080p video-only + audio ffmpeg merge kore
    // sound-soho file banay, parallel range download-e fast. Na paile
    // sobcheye bhalo available quality fallback, silent noy. Fail hoile
    // TBC-r deoa url poth-i fallback.
    const wantQuality = parseQuality(body);
    const source = String(body.query || body.source_url || '').trim();
    let bytes = 0;
    let dlMeta = {};
    if (source) {
      try {
        const { downloadMedia } = require('./videoDownload');
        // Owner-er request-ei cookies poth (personal babohar): TBC
        // body.owner sudhu owner/admin-er belay true pathabe. Age ei
        // flag-i jachchilo na, tai Altare IP-te bot-check-e 1080p
        // fail kore video asto na.
        const dlOpts = {
          maxBytes: 450 * 1024 * 1024,
          deadlineMs: 300000,
          owner: body.owner === true,
          onProgress: report ? (done, total) => report('Downloading', done, total) : null,
        };
        let out = null;
        let lastDlErr = null;
        // Sob quality mile mot 150s: age prottek quality 8 minute
        // kore peto bole loading 434s jhule thakto (owner live).
        const dlDeadline = Date.now() + 300000;
        // /play /song audio: source theke audio-i nambe, video noy;
        // loading ek-i reporter-e (thumbnail, mota bar, Size/Speed/ETA)
        if (body.kind === 'audio') {
          const outA = await downloadMedia(source, 'audio',
            { ...dlOpts, deadlineMs: 300000 });
          fs.writeFileSync(filePath, outA.data);
          bytes = outA.data.length; dlMeta = outA;
        }
        for (const q of body.kind === 'audio' ? [] : qualityLadder(wantQuality)) {
          const leftMs = dlDeadline - Date.now();
          if (leftMs < 30000) { console.log('[MTPROTO] download deadline sesh, porer quality noy'); break; }
          try {
            out = await downloadMedia(source, 'video', { ...dlOpts, maxHeight: q, deadlineMs: leftMs });
            break;
          } catch (e1) {
            lastDlErr = e1;
            console.log(`[MTPROTO] ${q}p fail, porer quality fallback:`,
              String(e1.message || e1).slice(0, 200));
          }
        }
        if (!bytes && !out) throw lastDlErr || new Error('download fail');
        if (out) { fs.writeFileSync(filePath, out.data);
        bytes = out.data.length;
        dlMeta = out; }
        console.log(`[MTPROTO] 1080p poth bytes=${bytes} height=${out.height || '?'} width=${out.width || '?'}`);
      } catch (e) {
        console.log('[MTPROTO] 1080p poth fail, url fallback:', String(e.message || e).slice(0, 200));
        if (!body.url) throw e;
      }
    }
    if (!bytes) {
      bytes = await downloadFast(String(body.url), filePath,
        report ? (done, total) => report('Downloading', done, total) : null);
      // Fallback bytes asol video kina jachai (2026-12-26 live:
      // 1.38 MB eshe duration/width/height 0, send fail to_bytes).
      const head = Buffer.alloc(12);
      const fd = fs.openSync(filePath, 'r');
      fs.readSync(fd, head, 0, 12, 0); fs.closeSync(fd);
      const isMp4 = head.subarray(4, 8).toString() === 'ftyp';
      if (body.kind === 'video' && !isMp4) {
        throw new Error('fallback file video noy (mp4 header nei), bytes=' + bytes);
      }
    }
    if (report) report('Uploading', 0, bytes);
    const downloadMs = Date.now() - t0;
    if (!bytes) throw new Error('empty download');
    let thumbPath = null;
    if (body.thumbnail_url) {
      try {
        const rawThumb = path.join(dir, 'thumb-raw.jpg');
        const t = await downloadToFile(String(body.thumbnail_url), rawThumb);
        if (t) {
          // Telegram thumb cap 200KB/320px: boro thumbnail resize
          // kore bosao, audio/video duitotei (owner: thumbnail ashe nai)
          const small = path.join(dir, 'thumb.jpg');
          const ok = await new Promise((resolve) => {
            execFile('ffmpeg', ['-y', '-i', rawThumb, '-vf', 'scale=320:-2', '-q:v', '5', small],
              { timeout: 30000 }, (err) => resolve(!err));
          });
          if (ok && fs.existsSync(small) && fs.statSync(small).size > 0
              && fs.statSync(small).size <= 200 * 1024) thumbPath = small;
          else if (t <= 200 * 1024) thumbPath = rawThumb;
        }
      } catch { thumbPath = null; }
    }
    if (!thumbPath && body.kind === 'video') {
      // Thumbnail url na ele/boro hole video thekei frame ber kore
      // thumbnail bosao, jate video thumbnail chara na ashe.
      const framePath = path.join(dir, 'frame.jpg');
      const made = await new Promise((resolve) => {
        execFile('ffmpeg', ['-y', '-ss', '1', '-i', filePath,
          '-frames:v', '1', '-vf', 'scale=320:-2', '-q:v', '5', framePath],
          { timeout: 30000 }, (err) => resolve(!err));
      });
      try {
        if (made && fs.statSync(framePath).size > 0
            && fs.statSync(framePath).size <= 200 * 1024) thumbPath = framePath;
      } catch { thumbPath = null; }
    }
    let duration = Number(body.duration) || Number(dlMeta.duration) || 0;
    let width = Number(dlMeta.width) || 0;
    let height = Number(dlMeta.height) || 0;
    if (!duration || (body.kind === 'video' && (!width || !height))) {
      const pr = await probeMedia(filePath);
      duration = duration || pr.duration || 0;
      width = width || pr.width || 0;
      height = height || pr.height || 0;
    }
    const job = {
      chat_id: Number(body.chat_id),
      kind: body.kind,
      file_path: filePath,
      thumb_path: thumbPath,
      caption: body.kind === 'video'
        ? fillCaptionQuality(fillCaptionDuration(scrubCaption(body.caption), duration), height)
        : fillCaptionDuration(scrubCaption(body.caption), duration),
      title: decodeCaptionText(body.title || dlMeta.title || '').slice(0, 200),
      performer: String(body.performer || '').slice(0, 200),
      duration,
      width,
      height,
      reply_to_message_id: Number(body.reply_to_message_id) || null,
      loading_message_id: (report && report.currentLoadingId()) || Number(body.loading_message_id) || null,
    };
    const jobFile = path.join(dir, 'job.json');
    fs.writeFileSync(jobFile, JSON.stringify(job));
    const t1 = Date.now();
    const result = await runSender(jobFile);
    const uploadMs = Date.now() - t1;
    console.log(`[MTPROTO] bytes=${bytes} download_ms=${downloadMs} upload_ms=${uploadMs} duration=${duration} width=${width} height=${height}`);
    if (result.ok) {
      const lid = (report && report.currentLoadingId()) || Number(body.loading_message_id) || null;
      if (lid) await botApi('deleteMessage', { chat_id: Number(body.chat_id), message_id: lid });
      return sendJson(res, 200, { ok: true, message_id: result.message_id, bytes, download_ms: downloadMs, upload_ms: uploadMs, duration, width, height, quality: height || 0, requested_quality: wantQuality }); }
    console.log('[MTPROTO] send fail:', String(result.error || '').slice(0, 300));
    await notifyFailure(Number(body.chat_id),
      (report && report.currentLoadingId()) || Number(body.loading_message_id) || null,
      body.owner === true, result.error);
    return sendJson(res, 502, { ok: false, error: 'mtproto send failed' });
  } catch (e) {
    console.log('[MTPROTO] fail:', String(e.message || e).slice(0, 300));
    await notifyFailure(Number(body.chat_id), Number(body.loading_message_id) || null,
      body.owner === true, e.message || e);
    return sendJson(res, 502, { ok: false, error: 'mtproto send failed' });
  } finally {
    if (heartbeat) clearInterval(heartbeat);
    active -= 1;
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

module.exports = { handleMtprotoSend, missingEnv, scrubCaption, decodeCaptionText, validateJob, formatDuration, fillCaptionDuration, formatLoading, humanBytes, parseQuality, qualityLadder, fillCaptionQuality };
