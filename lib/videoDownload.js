'use strict';
/**
 * Mahiru Shiina — nijer video/audio download endpoint (MSK)
 * POST /video-download  { url | query, type: "video" | "audio" }
 * Header: x-mahiru-token: <VIDEO_STICKER_TOKEN> (eki token)
 * Returns: file bytes, header-e X-Mahiru-Title / X-Mahiru-Duration
 * Free public API bondho hoye jay bole nijer Altare server-e yt-dlp diye download.
 * yt-dlp na thakle nije ene nebe, pip lagbe na (Altare Node image-e
 * pip nei): PyPI wheel unzip -> GitHub standalone binary -> zipapp -> pip.
 * Fail hoile console log-e exact error, response JSON-eo error detail thakbe.
 */
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const path = require('path');
const https = require('https');
const http = require('http');
const zlib = require('zlib');
const { spawn } = require('child_process');

const MAX_BYTES = 50 * 1024 * 1024;
const PYLIBS = path.join(process.cwd(), 'data', 'yt-pylibs');
const YT_DIR = path.join(process.cwd(), 'data', 'yt-dlp-bin');
const YT_BIN = path.join(YT_DIR, process.arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux');
const YT_ZIPAPP = path.join(YT_DIR, 'yt-dlp.zipapp');
let busy = false;
let installPromise = null;
let runnerCache = null;

function logErr(stage, e, extra) {
  const msg = String((e && e.message) || e || 'unknown error');
  console.error(`[VIDEO-DOWNLOAD] ${stage} fail${extra ? ` (${extra})` : ''}: ${msg}`);
  return msg;
}

function run(cmd, args, env, timeoutMs) {
  return new Promise((resolve, reject) => {
    // secret env child process-e deoa hobe na (cookies/PO token sudhu
    // file/arg diye jabe, env diye na)
    const baseEnv = { ...process.env };
    delete baseEnv.YT_COOKIES_B64;
    delete baseEnv.YT_COOKIES_OWNER_TOKEN;
    delete baseEnv.YT_PO_TOKEN;
    delete baseEnv.YT_VISITOR_DATA;
    const child = spawn(cmd, args, { windowsHide: true, env: { ...baseEnv, ...(env || {}) } });
    let out = ''; let err = '';
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} reject(new Error(`timeout ${timeoutMs || 180000}ms: ${cmd} ${args.slice(0, 3).join(' ')}`)); }, timeoutMs || 180000);
    child.stdout.on('data', (c) => { out += c.toString(); });
    child.stderr.on('data', (c) => { err += c.toString(); });
    child.on('error', (e) => { clearTimeout(timer); reject(new Error(`${cmd} chalano jayni: ${e.message}`)); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error((err || out).trim().split('\n').filter(Boolean).slice(-5).join(' | ') || `exit ${code}`));
    });
  });
}

function pyEnv() {
  const prev = process.env.PYTHONPATH;
  return { PYTHONPATH: prev ? `${PYLIBS}${path.delimiter}${prev}` : PYLIBS };
}

// pip chara file download (redirect shoho), size cap ache
function fetchBuffer(url, maxBytes, timeoutMs, hops) {
  return new Promise((resolve, reject) => {
    const lib = /^http:/i.test(url) ? http : https;
    const req = lib.get(url, { headers: { 'User-Agent': 'Mahiru-Shiina/1.0' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if ((hops || 0) >= 5) return reject(new Error(`beshi redirect: ${url}`));
        return resolve(fetchBuffer(new URL(res.headers.location, url).href, maxBytes, timeoutMs, (hops || 0) + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`HTTP ${res.statusCode}: ${url}`)); }
      const chunks = []; let total = 0;
      res.on('data', (c) => {
        total += c.length;
        if (total > maxBytes) { req.destroy(); reject(new Error(`file beshi boro: ${url}`)); return; }
        chunks.push(c);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.setTimeout(timeoutMs || 120000, () => req.destroy(new Error(`download timeout: ${url}`)));
    req.on('error', reject);
  });
}

// wheel = zip file; pip chara khulte chhoto unzip (store + deflate)
function unzipTo(buf, dest) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('zip na, EOCD pawa jayni');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error('zip central directory bhul');
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    off += 46 + nameLen + extraLen + commentLen;
    if (!name || name.endsWith('/')) continue;
    const target = path.join(dest, name);
    if (!target.startsWith(dest + path.sep)) continue; // zip-slip guard
    if (buf.readUInt32LE(localOff) !== 0x04034b50) throw new Error('zip local header bhul');
    const dataStart = localOff + 30 + buf.readUInt16LE(localOff + 26) + buf.readUInt16LE(localOff + 28);
    const comp = buf.subarray(dataStart, dataStart + compSize);
    const data = method === 0 ? Buffer.from(comp)
      : method === 8 ? zlib.inflateRawSync(comp)
      : (() => { throw new Error(`zip method ${method} support nei`); })();
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
  }
}

// PyPI theke wheel ene pip chara PYLIBS-e khule deoa
async function installWheel(pkg) {
  const meta = JSON.parse((await fetchBuffer(`https://pypi.org/pypi/${pkg}/json`, 5 * 1024 * 1024, 60000)).toString());
  const wheel = (meta.urls || []).find((u) => u.filename && u.filename.endsWith('.whl'));
  if (!wheel) throw new Error(`${pkg} wheel pawa jayni`);
  const buf = await fetchBuffer(wheel.url, 30 * 1024 * 1024, 180000);
  fs.mkdirSync(PYLIBS, { recursive: true });
  unzipTo(buf, PYLIBS);
  console.log(`[VIDEO-DOWNLOAD] ${pkg} wheel bosano hoyeche (pip chara)`);
}

async function tryRunner(cmd, prefix, env, label) {
  try {
    const v = await run(cmd, [...prefix, '--version'], env, 60000);
    console.log(`[VIDEO-DOWNLOAD] yt-dlp cholche: ${label} ${String(v).trim().split('\n')[0]}`);
    return { cmd, prefix, env, label };
  } catch (e) { logErr('yt-dlp check', e, label); return null; }
}

async function ensureYtDlp() {
  if (runnerCache) return runnerCache;
  const env = pyEnv();
  const candidates = () => [
    ['python3', ['-m', 'yt_dlp'], env, 'python module'],
    [YT_BIN, [], {}, 'standalone binary'],
    ['python3', [YT_ZIPAPP], {}, 'zipapp'],
  ];
  for (const [cmd, prefix, e, label] of candidates()) {
    if ((label !== 'python module') && !fs.existsSync(label === 'zipapp' ? YT_ZIPAPP : YT_BIN)) continue;
    const r = await tryRunner(cmd, prefix, e, label);
    if (r) { runnerCache = r; return r; }
  }
  if (!installPromise) {
    installPromise = (async () => {
      // 1) pip chara: PyPI wheel (yt-dlp + JS challenge script yt-dlp-ejs,
      //    mane yt-dlp[default]-er mul ongsho) unzip kore PYLIBS-e
      // 2) GitHub release standalone binary (python-o lagbe na)
      // 3) GitHub zipapp (python3 diye chole)
      // 4) shesh fallback: ensurepip/pip thakle pip install yt-dlp[default]
      const steps = [
        async () => { await installWheel('yt-dlp'); try { await installWheel('yt-dlp-ejs'); } catch (e) { logErr('yt-dlp-ejs wheel', e, 'ejs chara cholbe'); } },
        async () => {
          fs.mkdirSync(YT_DIR, { recursive: true });
          const name = path.basename(YT_BIN);
          const buf = await fetchBuffer(`https://github.com/yt-dlp/yt-dlp/releases/latest/download/${name}`, 80 * 1024 * 1024, 300000);
          fs.writeFileSync(YT_BIN, buf); fs.chmodSync(YT_BIN, 0o755);
          console.log('[VIDEO-DOWNLOAD] yt-dlp standalone binary namano hoyeche');
        },
        async () => {
          fs.mkdirSync(YT_DIR, { recursive: true });
          const buf = await fetchBuffer('https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp', 30 * 1024 * 1024, 180000);
          fs.writeFileSync(YT_ZIPAPP, buf);
          console.log('[VIDEO-DOWNLOAD] yt-dlp zipapp namano hoyeche');
        },
        async () => {
          fs.mkdirSync(PYLIBS, { recursive: true });
          try { await run('python3', ['-m', 'ensurepip', '--upgrade'], {}, 180000); } catch (e) { logErr('ensurepip', e, 'pip thakle cholbe'); }
          const pipTries = [
            ['python3', ['-m', 'pip', 'install', '--target', PYLIBS, '--upgrade', '-q', 'yt-dlp[default]']],
            ['python3', ['-m', 'pip', 'install', '--target', PYLIBS, '--upgrade', '-q', '--break-system-packages', 'yt-dlp[default]']],
            ['pip3', ['install', '--target', PYLIBS, '--upgrade', '-q', 'yt-dlp']],
          ];
          let lastErr = null;
          for (const [cmd, args] of pipTries) {
            try { await run(cmd, args, {}, 300000); return; } catch (e) { lastErr = e; logErr('yt-dlp pip install', e, cmd); }
          }
          throw lastErr || new Error('pip install hoyni');
        },
      ];
      let lastErr = null;
      for (const step of steps) {
        try {
          await step();
          for (const [cmd, prefix, e, label] of candidates()) {
            if ((label !== 'python module') && !fs.existsSync(label === 'zipapp' ? YT_ZIPAPP : YT_BIN)) continue;
            const r = await tryRunner(cmd, prefix, e, label);
            if (r) return r;
          }
          throw new Error('install er poro yt-dlp cholche na');
        } catch (e) { lastErr = e; logErr('yt-dlp install', e, 'porer poth chesta hobe'); }
      }
      throw new Error(`yt-dlp ana jayni (pip chara sob poth fail): ${String(lastErr && lastErr.message || lastErr).slice(0, 300)}`);
    })().finally(() => { installPromise = null; });
  }
  runnerCache = await installPromise;
  return runnerCache;
}

// YouTube bot-check ("Sign in to confirm you're not a bot") server IP-te
// sob client-ei ashle login cookies lage. Owner env-e YT_COOKIES_B64
// (base64 Netscape cookies.txt) bosaben; decode kore data/yt-cookies.txt-e
// 0600 mode-e rakha hoy, --cookies diye yt-dlp-ke deoa hoy. Man kokhono
// log/chat-e jabe na. yt-dlp cookies rotate kore file-e likhe dey, tai
// env bodlalei sudhu notun kore lekha hoy (hash mile gele chhoya hoy na).
const COOKIES_FILE = path.join(process.cwd(), 'data', 'yt-cookies.txt');
const COOKIES_HASH = path.join(process.cwd(), 'data', 'yt-cookies.sha256');
function cookiesFile() {
  const b64 = String(process.env.YT_COOKIES_B64 || '').trim();
  if (!b64) {
    // Private repo theke update-e asa file (public repo-te ei folder
    // khali, .gitignore-e cookies/* bondho — asol file commit hobe na)
    const placed = path.join(process.cwd(), 'cookies', 'yt-cookies.txt');
    try {
      if (fs.existsSync(placed) && fs.statSync(placed).size > 0) return placed;
    } catch {}
    return null;
  }
  try {
    const hash = crypto.createHash('sha256').update(b64).digest('hex');
    let oldHash = '';
    try { oldHash = fs.readFileSync(COOKIES_HASH, 'utf8').trim(); } catch {}
    if (oldHash !== hash || !fs.existsSync(COOKIES_FILE)) {
      const text = Buffer.from(b64, 'base64').toString('utf8');
      if (!/youtube\.com|google\.com/.test(text) || !text.includes('\t')) {
        throw new Error('YT_COOKIES_B64 Netscape cookies.txt na');
      }
      fs.mkdirSync(path.dirname(COOKIES_FILE), { recursive: true });
      fs.writeFileSync(COOKIES_FILE, text, { mode: 0o600 });
      try { fs.chmodSync(COOKIES_FILE, 0o600); } catch {}
      fs.writeFileSync(COOKIES_HASH, hash, { mode: 0o600 });
      console.log('[VIDEO-DOWNLOAD] cookies file bosano hoyeche (YT_COOKIES_B64 theke)');
    }
    return COOKIES_FILE;
  } catch (e) { logErr('cookies', e, 'cookies chara chesta hobe'); return null; }
}

function videoIdFrom(text) {
  const m = String(text || '').match(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

// Cookies chara bikolpo poth: Invidious-compatible instance. Public
// instance-gulo ekhon API bondho/403 (2026-12-19 jachai), tai default
// kono instance bosano nei; owner kajer instance pele env
// YT_INVIDIOUS_BASE-e (comma diye ekadhik) bosale yt-dlp fail-er por
// ei poth try hobe.
async function invidiousFallback(text, isUrl, type) {
  const bases = String(process.env.YT_INVIDIOUS_BASE || '')
    .split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
  if (!bases.length) return null;
  let lastErr = null;
  for (const base of bases) {
    try {
      let id = isUrl ? videoIdFrom(text) : null;
      if (!id) {
        const q = encodeURIComponent(isUrl ? text : text);
        const found = JSON.parse((await fetchBuffer(
          `${base}/api/v1/search?q=${q}&type=video`, 5 * 1024 * 1024, 30000)).toString());
        const first = (Array.isArray(found) ? found : []).find((v) => v && v.videoId);
        if (!first) throw new Error('search-e video pawa jayni');
        id = first.videoId;
      }
      const info = JSON.parse((await fetchBuffer(
        `${base}/api/v1/videos/${id}`, 10 * 1024 * 1024, 30000)).toString());
      let stream = null;
      if (type === 'audio') {
        stream = (info.adaptiveFormats || [])
          .filter((f) => f && f.url && /^audio\//.test(f.type || ''))
          .sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0))[0];
      } else {
        stream = (info.formatStreams || [])
          .filter((f) => f && f.url)
          .sort((a, b) => {
            const ha = parseInt(a.resolution, 10) || 0;
            const hb = parseInt(b.resolution, 10) || 0;
            return (hb <= 720 ? hb : 0) - (ha <= 720 ? ha : 0);
          })[0];
      }
      if (!stream || !stream.url) throw new Error('stream pawa jayni');
      const data = await fetchBuffer(stream.url, MAX_BYTES, 180000);
      if (!data.length) throw new Error('file khali');
      console.log(`[VIDEO-DOWNLOAD] Invidious fallback-e download hoyeche (${base})`);
      return {
        data, title: info.title || 'Mahiru',
        duration: Number(info.lengthSeconds) || 0,
        mime: type === 'audio' ? 'audio/mp4' : 'video/mp4',
      };
    } catch (e) { lastErr = e; logErr('invidious fallback', e, base); }
  }
  if (lastErr) throw lastErr;
  return null;
}

// opts.owner === true hoilei cookies poth cholbe (owner-er personal
// cookies, onno user/sub-bot/sudo keu pabe na; tara cookies chara
// client + bahirer fallback pabe). Default bondho.
async function downloadMedia(input, type, opts) {
  const text = String(input || '').trim();
  if (!text) throw new Error('url/query nei');
  const isUrl = /^https?:\/\//i.test(text);
  const target = isUrl ? text : `ytsearch1:${text}`;
  const yt = await ensureYtDlp();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-vdl-'));
  try {
    // Halka format age: 480p progressive mp4 (merge lagbe na, druto
    // name), na paile 480p merge, sheshe jekono best/worst.
    // "No video formats found" hoile format selector-e atke na theke
    // porer client-e jaoa hoy (niche break logic).
    const fmts = type === 'audio'
      ? ['bestaudio[ext=m4a][abr<=128]/bestaudio[abr<=128]/bestaudio', 'bestaudio/best', 'worstaudio/worst']
      : ['best[height<=480][ext=mp4]/best[height<=480]/bv*[height<=480]+ba[ext=m4a]/bv*[height<=480]+ba/best[height<=480]',
         'best[ext=mp4]/best/bv*+ba', 'best/worst'];
    // YouTube JS challenge-e node runtime lage. Server IP-te "Sign in to
    // confirm you're not a bot" ashle cookies chara client bodle bodle
    // chesta: tv_embedded/android_vr/mweb/ios/android/web — ekta fail
    // hoile porerta. Server-e CA bundle na thakle SSL fail hoy, tai
    // client chesta-gulo cert check chara.
    // PO token thakle env theke asbe (code-e secret na): YT_PO_TOKEN
    // (jemon web.gvs+TOKEN), YT_VISITOR_DATA, ar bgutil provider thakle
    // YT_POT_PROVIDER_URL.
    const poArgs = [];
    if (process.env.YT_PO_TOKEN) poArgs.push(`po_token=${process.env.YT_PO_TOKEN}`);
    if (process.env.YT_VISITOR_DATA) poArgs.push(`visitor_data=${process.env.YT_VISITOR_DATA}`);
    const potProvider = process.env.YT_POT_PROVIDER_URL
      ? `youtubepot-bgutilhttp:base_url=${process.env.YT_POT_PROVIDER_URL}` : null;
    // PO token na thakle web/mweb-e YouTube format lukiye dey
    // ("No video formats found"); formats=missing_pot dile PO token
    // chara format-o list-e ashe. Cookies sudhu web-family client-e
    // kaj kore, tai cookies attempt age web_safari/web/mweb.
    // tv/android_vr/ios-te PO token lage na, cookies chara fallback.
    const mkAttempt = (c, cookies, timeoutMs) => ({
      client: `youtube:player_client=${c};formats=missing_pot${poArgs.length ? `;${poArgs.join(';')}` : ''}`,
      clientName: c,
      noCert: true,
      cookies: cookies || null,
      timeoutMs,
    });
    const ck = (opts && opts.owner === true) ? cookiesFile() : null;
    const attempts = [
      ...(ck ? [mkAttempt('web_safari', ck, 40000), mkAttempt('web', ck, 30000), mkAttempt('mweb', ck, 25000)] : []),
      mkAttempt('tv', null, 25000),
      mkAttempt('android_vr', null, 25000),
      mkAttempt('ios', null, 20000),
      mkAttempt('tv_embedded', null, 20000),
      mkAttempt('android', null, 20000),
      mkAttempt('web', null, 20000),
    ];
    // TPY/Telegram timeout 120s: mot 110s deadline, attempt jotoi
    // thakuk er beshi cholbe na
    const deadline = Date.now() + 110000;
    let lastErr = null;
    for (const { client, clientName, noCert, cookies, timeoutMs } of attempts) {
      if (Date.now() > deadline - 5000) break;
      for (const fmt of fmts) {
        try {
          const args = [
            ...yt.prefix, '--no-warnings', '--no-playlist', '--no-simulate',
            '--socket-timeout', '10', '--retries', '2', '--fragment-retries', '2',
            '--concurrent-fragments', '8', '--http-chunk-size', '10M', '--no-mtime',
            '--js-runtimes', `node:${process.execPath}`,
            '-f', fmt, '--max-filesize', '50M',
            '--print', '%(title)s\t%(duration)s',
            '-o', path.join(dir, 'media.%(ext)s'),
          ];
          if (cookies) args.push('--cookies', cookies);
          if (client) args.push('--extractor-args', client);
          if (potProvider) args.push('--extractor-args', potProvider);
          if (noCert) args.push('--no-check-certificates');
          args.push(target);
          const out = await run(yt.cmd, args, yt.env, Math.max(8000, Math.min(timeoutMs, deadline - Date.now())));
          const [title, duration] = String(out).trim().split('\n').pop().split('\t');
          const file = fs.readdirSync(dir).map((f) => path.join(dir, f))
            .filter((f) => fs.statSync(f).isFile())
            .sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];
          if (!file) throw new Error('download hoyni, file aseni');
          const data = fs.readFileSync(file);
          if (!data.length) throw new Error('file khali');
          if (data.length > MAX_BYTES) throw new Error('file 50MB-er beshi');
          return { data, title: title || 'Mahiru', duration: Number(duration) || 0, mime: type === 'audio' ? 'audio/mp4' : 'video/mp4' };
        } catch (e) {
          lastErr = e;
          // log-e client-er naam sudhu, PO token/cookies man kokhono na
          logErr('download', e, `type=${type} fmt=${fmt} client=${clientName}${cookies ? ' cookies=owner' : ''}${noCert ? ' noCert' : ''} target=${isUrl ? 'url' : 'search'}`);
          // porer chesta-r age ordhek file muche feli
          for (const f of fs.readdirSync(dir)) { try { fs.rmSync(path.join(dir, f), { force: true }); } catch {} }
          // format-er somossa na hoile onno fmt diye labh nai, porer attempt-e jai
          if (!/format|merge|ffmpeg|postprocess/i.test(String(e.message || ''))) break;
        }
      }
    }
    // yt-dlp sob poth fail: env-e instance thakle Invidious fallback
    try {
      const alt = await invidiousFallback(text, isUrl, type);
      if (alt) return alt;
    } catch (e) { logErr('alt fallback', e, `type=${type}`); }
    throw lastErr || new Error('download failed');
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

async function handleVideoDownload(req, res, sendJson, tokenOk) {
  if (!tokenOk(req)) return sendJson(res, 401, { ok: false, error: 'unauthorized' });
  if (busy) return sendJson(res, 429, { ok: false, error: 'busy, try again' });
  const chunks = [];
  for await (const c of req) chunks.push(c);
  let body = {};
  try { body = JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch {}
  const type = body.type === 'audio' ? 'audio' : 'video';
  // Cookies poth sudhu owner-er: alada secret header
  // x-mahiru-owner-token env YT_COOKIES_OWNER_TOKEN-er sathe mille
  // tobei. Telegram bot sudhu owner-er request-ei ei header pathabe;
  // env na thakle cookies poth endpoint-e kokhonoi cholbe na.
  const ownerSecret = String(process.env.YT_COOKIES_OWNER_TOKEN || '');
  const given = String((req.headers && req.headers['x-mahiru-owner-token']) || '');
  const owner = Boolean(ownerSecret) && given.length === ownerSecret.length
    && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(ownerSecret));
  busy = true;
  try {
    const out = await downloadMedia(body.url || body.query, type, { owner });
    res.writeHead(200, {
      'Content-Type': out.mime,
      'Content-Length': out.data.length,
      'X-Mahiru-Title': encodeURIComponent(out.title),
      'X-Mahiru-Duration': String(out.duration),
      'Content-Disposition': `attachment; filename="mahiru.${type === 'audio' ? 'm4a' : 'mp4'}"`,
    });
    res.end(out.data);
  } catch (e) {
    const detail = logErr('endpoint', e, `type=${type}`);
    sendJson(res, 422, { ok: false, error: detail.slice(0, 500) });
  } finally { busy = false; }
}

module.exports = {
  handleVideoDownload, downloadMedia,
  _test: { cookiesFile, videoIdFrom, invidiousFallback },
};
