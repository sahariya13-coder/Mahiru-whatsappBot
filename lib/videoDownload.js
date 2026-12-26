'use strict';
/**
 * Mahiru Shiina — nijer video/audio download endpoint (MSK)
 * POST /video-download  { url | query, type: "video" | "audio" }
 * GET  /video-stream?id=<videoId>&height=480  (direct stream, Range/seek shoho)
 * GET  /video-stream?info=1&id=<videoId>  (direct format list JSON)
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
// Endpoint unlimited parallel (owner nirdesh 2026-12-20, jhuki
// janano hoyeche): jotogulo request asbe sob ekbare cholbe, queue
// ba busy/429 reject nei. endpointActive shudhu hisab rakhar jonno.
let endpointActive = 0;

function acquireEndpointSlot() {
  endpointActive += 1;
  return Promise.resolve();
}

function releaseEndpointSlot() {
  endpointActive = Math.max(0, endpointActive - 1);
}
let installPromise = null;
let runnerCache = null;

function logErr(stage, e, extra) {
  let msg = String((e && e.message) || e || 'unknown error');
  // Log-e secret man kokhonoi noy (2026-12-26 startup echo report)
  for (const k of ['SAMPLECUT_API_KEY', 'YT_COOKIES_OWNER_TOKEN', 'YT_PO_TOKEN']) {
    const v = String(process.env[k] || '');
    if (v.length > 8) msg = msg.split(v).join('[redacted]');
  }
  // console.error na: index.js-er hook prottek console.error owner-ke
  // MAHIRU ERROR REPORT pathay. Majher attempt fail (bot-check, format,
  // search) shudhu log-e thakbe; sob fallback sesh hoile command-er
  // final error ekbar report hobe (2026-12-19 4:29 PM owner error).
  console.log(`[VIDEO-DOWNLOAD] ${stage} fail${extra ? ` (${extra})` : ''}: ${msg}`);
  return msg;
}

function run(cmd, args, env, timeoutMs) {
  return new Promise((resolve, reject) => {
    // secret env child process-e deoa hobe na (cookies/PO token sudhu
    // file/arg diye jabe, env diye na)
    const baseEnv = { ...process.env };
    delete baseEnv.YT_COOKIES_B64;
    delete baseEnv.YT_COOKIES_OWNER_TOKEN;
    delete baseEnv.SAMPLECUT_API_KEY;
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

// Download howa file-er asol duration ffprobe diye mapa:
// samplecut/snapyt pothe duration 0 thakto, header-e 0 jeto
// (2026-12-19 owner report: title thik, duration 0).
// ffprobe na thakle/fail hoile 0, caller ager duration use korbe.
async function probeDuration(data, type) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-probe-'));
  const file = path.join(dir, `media.${type === 'audio' ? 'm4a' : 'mp4'}`);
  try {
    fs.writeFileSync(file, data);
    const out = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], null, 15000);
    const sec = Math.round(parseFloat(String(out).trim()));
    return Number.isFinite(sec) && sec > 0 ? sec : 0;
  } catch (e) {
    logErr('ffprobe duration', e, `type=${type}`);
    return 0;
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

// Download howa file asol video kina ffprobe stream diye jachai
// (2026-12-26 live: samplecut 9.5MB file audio-only chilo, video
// bole bad porto). Samplecut API sudhu mp3/wav audio dey, tai
// video chaile audio-only dhora porle onno format/provider hobe.
async function probeStreams(data) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-probe-'));
  const file = path.join(dir, 'media.bin');
  try {
    fs.writeFileSync(file, data);
    const out = await run('ffprobe', ['-v', 'error', '-show_entries',
      'stream=codec_type,height', '-of', 'csv=p=0', file], null, 30000);
    let video = false, audio = false, height = 0;
    for (const line of String(out).split('\n')) {
      const parts = line.trim().split(',');
      if (parts[0] === 'video') { video = true; height = Math.max(height, Number(parts[1]) || 0); }
      if (parts[0] === 'audio') audio = true;
    }
    return { video, audio, height };
  } catch { return { video: false, audio: false, height: 0 }; }
  finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
}
let samplecutAudioOnlyKnown = false;

function pyEnv() {
  const prev = process.env.PYTHONPATH;
  return { PYTHONPATH: prev ? `${PYLIBS}${path.delimiter}${prev}` : PYLIBS };
}

// pip chara file download (redirect shoho), size cap ache
function fetchBuffer(url, maxBytes, timeoutMs, hops, headers, onProgress) {
  return new Promise((resolve, reject) => {
    const lib = /^http:/i.test(url) ? http : https;
    const req = lib.get(url, { headers: headers || { 'User-Agent': 'Mahiru-Shiina/1.0' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if ((hops || 0) >= 5) return reject(new Error(`beshi redirect: ${url}`));
        return resolve(fetchBuffer(new URL(res.headers.location, url).href, maxBytes, timeoutMs, (hops || 0) + 1, headers, onProgress));
      }
      if (res.statusCode !== 200 && res.statusCode !== 206) {
        const ech = []; let et = 0;
        res.on('data', (c) => { if (et < 2048) { ech.push(c); et += c.length; } });
        res.on('end', () => reject(new Error(`stream HTTP ${res.statusCode} ${res.statusMessage || ''} pot=${/[?&]pot=/.test(url) ? 'ache' : 'nei'} body=${sanitizeStreamText(Buffer.concat(ech).toString()) || '(khali)'}`)));
        res.on('error', reject);
        return;
      }
      const chunks = []; let total = 0;
      const declared = Number(res.headers['content-length']) || 0;
      res.on('data', (c) => {
        total += c.length;
        if (total > maxBytes) { req.destroy(); reject(new Error(`file beshi boro: ${url}`)); return; }
        chunks.push(c);
        // Asol byte progress (owner 2026-12-26): total na thaka
        // stream-eo Size/Speed loading-e jabe, 0 B-te atke noy.
        if (onProgress) onProgress(total, declared);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.setTimeout(Math.min(timeoutMs || 90000, 90000), () => req.destroy(new Error(`download timeout: ${url}`)));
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
const AUTH_COOKIE_NAMES = ['SAPISID', '__Secure-3PAPISID', 'LOGIN_INFO', 'SID', 'HSID', 'SSID', 'APISID', '__Secure-1PSID', '__Secure-3PSID'];
// Cookies sotti valid kina: shudhu nam, domain, meyad, row songkhya —
// man kokhono log/chat-e na. Truncated row (field <7), expired row,
// duplicate nam (google+youtube eki nam header-e gele auth bhange)
// dhora pore.
function inspectCookies(text) {
  const now = Math.floor(Date.now() / 1000);
  const rows = []; let bad = 0;
  for (const line of String(text || '').split('\n')) {
    const clean = line.replace(/^#HttpOnly_/, '');
    if (!clean || clean.startsWith('#')) continue;
    const p = clean.split('\t');
    if (p.length < 7 || !p[5]) { bad++; continue; }
    rows.push({ domain: p[0], expiry: Number(p[4]) || 0, name: p[5], valueLen: String(p[6] || '').length });
  }
  const names = new Set(rows.map((r) => r.name));
  const dup = [...names].filter((n) => rows.filter((r) => r.name === n).length > 1);
  const expired = rows.filter((r) => r.expiry && r.expiry < now);
  const auth = {};
  for (const n of AUTH_COOKIE_NAMES) {
    const hits = rows.filter((r) => r.name === n);
    if (hits.length) auth[n] = hits.map((r) => `${r.domain} meyad=${r.expiry ? new Date(r.expiry * 1000).toISOString().slice(0, 10) : 'session'}${r.expiry && r.expiry < now ? ' EXPIRED' : ''} len=${r.valueLen}`).join(', ');
  }
  const hasAuth = Boolean(names.has('SAPISID') || names.has('__Secure-3PAPISID') || names.has('LOGIN_INFO'));
  return { rows: rows.length, bad, names, dup, expired: expired.length, auth, hasAuth };
}
function logCookiesHealth(source, text) {
  const h = inspectCookies(text);
  console.log(`[VIDEO-DOWNLOAD] cookies health source=${source} rows=${h.rows} truncated=${h.bad} expired=${h.expired} duplicate=[${h.dup.join(',')}] auth=${h.hasAuth ? 'ache' : 'NEI'}`);
  for (const n of AUTH_COOKIE_NAMES) {
    console.log(`[VIDEO-DOWNLOAD] cookies ${n}: ${h.auth[n] || 'NEI'}`);
  }
  if (!h.hasAuth) console.log('[VIDEO-DOWNLOAD] cookies load FAIL: SAPISID/__Secure-3PAPISID/LOGIN_INFO kichui nei, cookies invalid/truncated hote pare, cookies chara chesta hobe');
  return h;
}
const COOKIES_HASH = path.join(process.cwd(), 'data', 'yt-cookies.sha256');
function cookiesFile() {
  const b64 = String(process.env.YT_COOKIES_B64 || '').trim();
  if (!b64) {
    // Private repo theke update-e asa file (public repo-te ei folder
    // khali, .gitignore-e cookies/* bondho — asol file commit hobe na)
    const placed = path.join(process.cwd(), 'cookies', 'yt-cookies.txt');
    try {
      if (fs.existsSync(placed) && fs.statSync(placed).size > 0) {
        const text = fs.readFileSync(placed, 'utf8');
        console.log(`[VIDEO-DOWNLOAD] cookies load hoyeche source=cookies/yt-cookies.txt size=${fs.statSync(placed).size}`);
        if (!logCookiesHealth('cookies/yt-cookies.txt', text).hasAuth) return null;
        // yt-dlp cookies file-e rotate kore likhe dey, asol file
        // nosto hole porer run-e bot-check. Tai protibar copy.
        const copy = path.join(process.cwd(), 'data', 'yt-cookies-run.txt');
        fs.mkdirSync(path.dirname(copy), { recursive: true });
        fs.writeFileSync(copy, text, { mode: 0o600 });
        return copy;
      }
      console.log('[VIDEO-DOWNLOAD] cookies load FAIL: YT_COOKIES_B64 env nei, cookies/yt-cookies.txt file-o nei/khali');
    } catch (e) {
      console.log(`[VIDEO-DOWNLOAD] cookies load FAIL: placed file pora jayni (${String(e.message || e).slice(0, 120)})`);
    }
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
      console.log(`[VIDEO-DOWNLOAD] cookies load hoyeche source=YT_COOKIES_B64 size=${text.length} sapisid=${/SAPISID/.test(text)}`);
    }
    return logCookiesHealth('YT_COOKIES_B64', fs.readFileSync(COOKIES_FILE, 'utf8')).hasAuth ? COOKIES_FILE : null;
  } catch (e) {
    console.log(`[VIDEO-DOWNLOAD] cookies load FAIL: YT_COOKIES_B64 decode/validate hoyni (${String(e.message || e).slice(0, 160)}), cookies chara chesta hobe`);
    return null;
  }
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


// ── PO token generation (2026-12-19, owner onumoti) ────────────────
// Altare log: cookies healthy, search result=8, kintu MWEB adaptive
// format cipher/url=0, WEB/TV UNPLAYABLE, yt-dlp sob client fail —
// GVS PO token chara YouTube asol stream dey na (403/format lukano).
// Tai container-er bhitorei BotGuard diye PO token banano hoy
// (bgutils-js + age thekei thaka jsdom), token cache shoho.
// Player token visitorData-r sathe, GVS token videoId-r sathe bandha.
// Token man kokhono log/chat-e na, shudhu len log hobe.
let poCache = null; // { visitorData, playerToken, at }
const gvsCache = new Map(); // videoId -> { token, at }
const PO_TTL = 50 * 60 * 1000;
let poPromise = null;

async function mintPoToken(identifier) {
  const { JSDOM } = require('jsdom');
  const { BG } = await import('bgutils-js');
  const dom = new JSDOM('<!DOCTYPE html><html><head></head><body></body></html>',
    { url: 'https://www.youtube.com/', pretendToBeVisual: true });
  const saved = {};
  const setGlobal = (k, v) => {
    saved[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    try { Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true }); } catch {}
  };
  setGlobal('window', dom.window);
  setGlobal('document', dom.window.document);
  setGlobal('navigator', dom.window.navigator);
  setGlobal('location', dom.window.location);
  setGlobal('HTMLElement', dom.window.HTMLElement);
  setGlobal('Node', dom.window.Node);
  setGlobal('getComputedStyle', dom.window.getComputedStyle);
  setGlobal('requestAnimationFrame', (cb) => setTimeout(() => cb(Date.now()), 16));
  setGlobal('cancelAnimationFrame', clearTimeout);
  try {
    const bgConfig = {
      fetch: (u, o) => fetch(u, o),
      globalObj: globalThis,
      identifier,
      requestKey: 'O43z0dpjhgX20SCx4KAo',
    };
    const challenge = await BG.Challenge.create(bgConfig);
    if (!challenge) throw new Error('BotGuard challenge pawa jayni');
    const interp = challenge.interpreterJavascript
      && challenge.interpreterJavascript.privateDoNotAccessOrElseSafeScriptWrappedValue;
    if (!interp) throw new Error('BotGuard interpreter pawa jayni');
    // eslint-disable-next-line no-new-func
    new Function(interp)();
    const result = await BG.PoToken.generate({
      program: challenge.program, globalName: challenge.globalName, bgConfig,
    });
    if (!result || !result.poToken) throw new Error('PO token banano jayni');
    return result.poToken;
  } finally {
    for (const [k, desc] of Object.entries(saved)) {
      try {
        if (desc) Object.defineProperty(globalThis, k, desc);
        else delete globalThis[k];
      } catch {}
    }
    try { dom.window.close(); } catch {}
  }
}

async function fetchVisitorData() {
  const res = await fetch('https://www.youtube.com/youtubei/v1/visitor_id?prettyPrint=false', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion: '2.20251218.01.00', hl: 'en', gl: 'US' } } }),
  });
  const json = await res.json();
  const vd = json && json.responseContext && json.responseContext.visitorData;
  if (!vd) throw new Error('visitorData pawa jayni');
  return vd;
}

// videoId thakle GVS token-o banabe (yt-dlp web.gvs+TOKEN).
// Fail hoile null, purono poth cholbe.
async function getPoTokens(videoId) {
  try {
    if (!poPromise) {
      poPromise = (async () => {
        if (poCache && Date.now() - poCache.at < PO_TTL) return poCache;
        const visitorData = await fetchVisitorData();
        const playerToken = await mintPoToken(visitorData);
        poCache = { visitorData, playerToken, at: Date.now() };
        console.log(`[VIDEO-DOWNLOAD] PO token banano hoyeche playerLen=${playerToken.length} visitorLen=${visitorData.length}`);
        return poCache;
      })().finally(() => { poPromise = null; });
    }
    const base = await poPromise;
    let gvsToken = null;
    if (videoId) {
      const hit = gvsCache.get(videoId);
      if (hit && Date.now() - hit.at < PO_TTL) gvsToken = hit.token;
      else {
        gvsToken = await mintPoToken(videoId);
        gvsCache.set(videoId, { token: gvsToken, at: Date.now() });
        console.log(`[VIDEO-DOWNLOAD] GVS PO token banano hoyeche len=${gvsToken.length}`);
      }
    }
    return { ...base, gvsToken, videoId: videoId || null };
  } catch (e) {
    logErr('PO token', e, 'token chara purono poth cholbe');
    return null;
  }
}

// signatureTimestamp (sts): WEB/MWEB player-e na dile UNPLAYABLE,
// format cipher hoye ashe. Player JS theke ene 6 ghonta cache.
let stsCache = null;
async function getSignatureTimestamp() {
  if (stsCache && Date.now() - stsCache.at < 6 * 60 * 60 * 1000) return stsCache.sts;
  try {
    const page = (await fetchBuffer('https://www.youtube.com/', 3 * 1024 * 1024, 20000)).toString();
    const m = page.match(/\/s\/player\/([A-Za-z0-9_-]+)\//);
    if (!m) throw new Error('player id pawa jayni');
    const js = (await fetchBuffer(
      `https://www.youtube.com/s/player/${m[1]}/player_ias.vflset/en_US/base.js`,
      6 * 1024 * 1024, 30000)).toString();
    // Prothom match chhoto bhul man (20802) aste pare, asol sts
    // lomba (20802001) — sob match theke sobcheye boro ta ni.
    const all = [...js.matchAll(/signatureTimestamp[:=](\d{5,})/g)].map((m) => Number(m[1]));
    if (!all.length) throw new Error('signatureTimestamp pawa jayni');
    stsCache = { sts: Math.max(...all), at: Date.now() };
    console.log(`[VIDEO-DOWNLOAD] signatureTimestamp paoa geche sts=${stsCache.sts}`);
    return stsCache.sts;
  } catch (e) {
    logErr('signatureTimestamp', e, 'sts chara chesta hobe');
    return null;
  }
}

// ── Innertube direct poth (2026-12-19 gobhir fix) ──────────────────
// yt-dlp web/mweb client-e PO token (GVS) chara YouTube format lukiye
// dey ("No video formats found"), cookies thakleo. Kintu IOS/ANDROID
// Innertube client-e streamingData-te direct url shoho format ashe
// (local-e jachai: IOS/ANDROID OK, 14+ format, Range download chole).
// Tai prothom poth Innertube, yt-dlp fallback. Owner request-e
// cookies Cookie header + SAPISIDHASH diye jabe (man log-e na),
// onno user cookies chara. Live stream skip (download atke jabe).
const INNERTUBE_CLIENTS = [
  { name: 'IOS', id: '5', ctx: { clientName: 'IOS', clientVersion: '20.10.4', deviceMake: 'Apple', deviceModel: 'iPhone16,2', osName: 'iOS', osVersion: '18.3.2.22D82', hl: 'en', gl: 'US' }, ua: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)' },
  { name: 'ANDROID', id: '3', ctx: { clientName: 'ANDROID', clientVersion: '20.10.38', osName: 'Android', osVersion: '14', androidSdkVersion: 34, hl: 'en', gl: 'US' }, ua: 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip' },
  { name: 'ANDROID_VR', id: '28', ctx: { clientName: 'ANDROID_VR', clientVersion: '1.65.10', deviceMake: 'Oculus', deviceModel: 'Quest 3', osName: 'Android', osVersion: '12L', androidSdkVersion: 32, hl: 'en', gl: 'US' }, ua: 'com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip' },
  { name: 'WEB', id: '1', ctx: { clientName: 'WEB', clientVersion: '2.20251218.01.00', hl: 'en', gl: 'US' }, ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' },
  { name: 'MWEB', id: '2', ctx: { clientName: 'MWEB', clientVersion: '2.20251218.01.00', hl: 'en', gl: 'US' }, ua: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' },
  { name: 'TV', id: '7', ctx: { clientName: 'TVHTML5', clientVersion: '7.20250101.19.00', hl: 'en', gl: 'US' }, ua: 'Mozilla/5.0 (SMART-TV; Linux; Tizen 6.0) AppleWebkit/538.1 (KHTML, like Gecko) SamsungBrowser/1.0 TV Safari/538.1' },
];

function cookieHeaderFromFile(file) {
  try {
    const now = Math.floor(Date.now() / 1000);
    const byName = new Map();
    let sapisid = ''; let papisid = '';
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const clean = line.replace(/^#HttpOnly_/, '');
      if (!clean || clean.startsWith('#')) continue;
      const p = clean.split('\t');
      if (p.length < 7 || !p[5] || !p[6]) continue;
      // Shudhu youtube domain: google.com-er eki namer cookie header-e
      // duplicate hoye gele YouTube auth bhange. Expired-o bad.
      if (!/(^|\.)youtube\.com$/i.test(p[0])) continue;
      const expiry = Number(p[4]) || 0;
      if (expiry && expiry < now) continue;
      const rank = p[0] === '.youtube.com' ? 2 : p[0] === 'www.youtube.com' ? 1 : 0;
      const prev = byName.get(p[5]);
      if (!prev || rank >= prev.rank) byName.set(p[5], { rank, pair: `${p[5]}=${p[6]}` });
      if (p[5] === 'SAPISID') sapisid = p[6];
      if (p[5] === '__Secure-3PAPISID') papisid = p[6];
    }
    const pairs = [...byName.values()].map((v) => v.pair);
    if (!pairs.length) return null;
    sapisid = sapisid || papisid;
    const headers = { Cookie: pairs.join('; ') };
    if (sapisid) {
      const ts = Math.floor(Date.now() / 1000);
      const hash = crypto.createHash('sha1')
        .update(`${ts} ${sapisid} https://www.youtube.com`).digest('hex');
      headers.Authorization = `SAPISIDHASH ${ts}_${hash}`;
      headers['X-Origin'] = 'https://www.youtube.com';
    }
    return headers;
  } catch { return null; }
}

function innertubePost(client, endpoint, payload, cookieHeaders, timeoutMs) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ context: { client: client.ctx }, ...payload });
    const req = https.request({
      hostname: 'www.youtube.com',
      path: `/youtubei/v1/${endpoint}?prettyPrint=false`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': client.ua,
        'X-YouTube-Client-Name': client.id,
        'X-YouTube-Client-Version': client.ctx.clientVersion,
        ...(cookieHeaders || {}),
      },
    }, (res) => {
      const chunks = []; let total = 0;
      res.on('data', (c) => { total += c.length; if (total > 20 * 1024 * 1024) req.destroy(new Error('innertube response boro')); else chunks.push(c); });
      res.on('end', () => {
        try { const j = JSON.parse(Buffer.concat(chunks).toString()); j._httpStatus = res.statusCode; resolve(j); }
        catch { reject(new Error(`innertube ${endpoint} HTTP ${res.statusCode} JSON na`)); }
      });
      res.on('error', reject);
    });
    req.setTimeout(timeoutMs || 15000, () => req.destroy(new Error(`innertube ${endpoint} timeout`)));
    req.on('error', reject);
    req.end(body);
  });
}

// Stream header client onujayi: WEB/MWEB-e browser-er moto
// Origin/Referer na dile googlevideo majhe majhe 403 dey (Altare
// live itag=18 HTTP error, karon log-e chilo na). Error hoile puro
// status + statusMessage + body-r prothom ongsho log hobe (pot/token
// man kokhono na, body thekeo muche).
function streamHeaders(client, range) {
  const ua = typeof client === 'string' ? client : (client && client.ua) || 'Mozilla/5.0';
  const name = typeof client === 'string' ? '' : (client && client.name) || '';
  const h = { 'User-Agent': ua, Accept: '*/*', 'Accept-Language': 'en-US,en;q=0.9' };
  if (range) h.Range = range;
  if (name === 'WEB' || name === 'MWEB' || name === 'TV') {
    h.Origin = 'https://www.youtube.com';
    h.Referer = 'https://www.youtube.com/';
  }
  return h;
}
function sanitizeStreamText(s) {
  return String(s || '')
    .replace(/(\b(?:pot|token|sig|signature|lsig)=)[^&\s"']+/gi, '$1[muche-doa]')
    .replace(/\s+/g, ' ').slice(0, 300);
}

// Range chunk parallel download: googlevideo ekta connection-e
// throttle kore, chunk-e druto name (local jachai).
function fetchRange(url, start, end, client, timeoutMs, hops) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: streamHeaders(client, `bytes=${start}-${end}`) }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if ((hops || 0) >= 5) return reject(new Error('beshi redirect'));
        return resolve(fetchRange(new URL(res.headers.location, url).href, start, end, client, timeoutMs, (hops || 0) + 1));
      }
      if (res.statusCode !== 206 && res.statusCode !== 200) {
        const chunks = []; let total = 0;
        res.on('data', (c) => { if (total < 2048) { chunks.push(c); total += c.length; } });
        res.on('end', () => reject(new Error(
          `stream HTTP ${res.statusCode} ${res.statusMessage || ''} range=${start}-${end} pot=${/[?&]pot=/.test(url) ? 'ache' : 'nei'} body=${sanitizeStreamText(Buffer.concat(chunks).toString()) || '(khali)'}`)));
        res.on('error', reject);
        return;
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        // 200 mane Range maneni, puro file esheche — prothom chunk
        // chara bakigulo fele dite hobe, na hole file noshto hobe.
        if (res.statusCode === 200 && start > 0) return resolve(buf.subarray(start, end + 1));
        if (res.statusCode === 200 && buf.length > end - start + 1) return resolve(buf.subarray(0, end - start + 1));
        resolve(buf);
      });
      res.on('error', reject);
    }).on('error', (e) => reject(new Error(`stream network fail range=${start}-${end}: ${e.message}`)))
      .setTimeout(timeoutMs || 30000, function () { this.destroy(new Error(`stream timeout range=${start}-${end}`)); });
  });
}

async function downloadStream(fmt, client, deadline, capBytes, onProgress) {
  try {
    return await downloadStreamOnce(fmt, client, deadline, capBytes, onProgress);
  } catch (e) {
    // pot diye 403 hoile ekbar pot chara: pot vul/expire hoile
    // googlevideo puro stream atke dey, pot chara kokhono chole.
    if (/stream HTTP 403/.test(String(e.message || '')) && /[?&]pot=/.test(fmt.url || '')) {
      const stripped = { ...fmt, url: fmt.url.replace(/([?&])pot=[^&]*&?/, (m, q) => (q === '?' ? '?' : '')).replace(/[?&]$/, '') };
      console.log(`[VIDEO-DOWNLOAD] stream 403 pot shoho, pot chara retry itag=${fmt.itag || '?'}`);
      return downloadStreamOnce(stripped, client, deadline, capBytes, onProgress);
    }
    throw e;
  }
}

async function downloadStreamOnce(fmt, client, deadline, capBytes, onProgress) {
  const cap = capBytes || MAX_BYTES;
  const total = Number(fmt.contentLength) || 0;
  // Mot size download shurur agei loading-e (owner 2026-12-26:
  // Size 0 B noy, download howa + mot dutai dekhabe). Kintu bhul
  // total noy: bitrate*duration-er tulonay onek choto contentLength
  // (780 KB dekhiyechilo puro video-te) hole total ajana dhora hobe.
  const expected = Number(fmt._expectedBytes) || 0;
  const reportTotal = (total && (!expected || total >= expected * 0.25)) ? total : 0;
  if (onProgress && reportTotal) onProgress(0, reportTotal);
  if (!fmt.url) throw new Error('format-e direct url nei');
  if (total > cap) throw new Error('file cap-er beshi');
  if (!total) {
    const left = Math.max(5000, deadline - Date.now());
    const buf = await fetchBuffer(fmt.url, cap, left, 0, streamHeaders(client), onProgress);
    if (!buf.length) throw new Error('file khali');
    return buf;
  }
  const CH = 2 * 1024 * 1024;
  let gotBytes = 0;
  const parts = new Array(Math.ceil(total / CH));
  let next = 0;
  async function worker() {
    while (next < parts.length) {
      const i = next++;
      const start = i * CH;
      const end = Math.min(total - 1, start + CH - 1);
      const left = deadline - Date.now();
      if (left < 3000) throw new Error('deadline sesh, download atke chilo');
      try {
        parts[i] = await fetchRange(fmt.url, start, end, client, Math.min(20000, left));
        gotBytes += parts[i].length;
        if (onProgress) onProgress(gotBytes, reportTotal);
      } catch (e) {
        const left2 = deadline - Date.now();
        if (left2 < 3000) throw e;
        await new Promise((r) => setTimeout(r, 800));
        parts[i] = await fetchRange(fmt.url, start, end, client, Math.min(20000, left2));
        gotBytes += parts[i].length;
        if (onProgress) onProgress(gotBytes, reportTotal);
      }
    }
  }
  await Promise.all(Array.from({ length: 8 }, () => worker()));
  const buf = Buffer.concat(parts);
  if (buf.length < total * 0.9) throw new Error('download incomplete');
  return buf;
}

function extractVideoIds(node, out, depth) {
  if (!node || typeof node !== 'object' || (depth || 0) > 12 || out.length >= 24) return;
  if (typeof node.videoId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(node.videoId)) out.push(node.videoId);
  for (const v of Object.values(node)) {
    if (Array.isArray(v)) v.forEach((x) => extractVideoIds(x, out, (depth || 0) + 1));
    else if (v && typeof v === 'object') extractVideoIds(v, out, (depth || 0) + 1);
  }
}

// Search result-er duration/live agei jana: videoRenderer-e
// lengthText ("3:45") ar LIVE badge thake. 1-10 minute-er normal
// video age, tarpor chhoto (<1min), tarpor 10-20min; live ar
// 20min-er beshi ekdom bad (samplecut-e live stream 422/timeout
// hoto, 2026-12-19 live).
function parseLengthText(t) {
  const p = String(t || '').trim().split(':').map(Number);
  if (!p.length || p.some((n) => !Number.isFinite(n))) return 0;
  return p.reduce((a, n) => a * 60 + n, 0);
}
function extractSearchResults(node, out, depth) {
  if (!node || typeof node !== 'object' || (depth || 0) > 14 || out.length >= 24) return;
  const vr = node.videoRenderer || node.compactVideoRenderer || node.gridVideoRenderer;
  if (vr && typeof vr.videoId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(vr.videoId)) {
    const len = parseLengthText(vr.lengthText && (vr.lengthText.simpleText
      || (vr.lengthText.runs || []).map((r) => r.text).join('')));
    const badgeText = JSON.stringify(vr.badges || vr.thumbnailOverlays || '');
    const live = /"LIVE"|BADGE_STYLE_TYPE_LIVE|liveBadge/i.test(badgeText);
    out.push({ id: vr.videoId, len, live });
  }
  for (const v of Object.values(node)) {
    if (Array.isArray(v)) v.forEach((x) => extractSearchResults(x, out, (depth || 0) + 1));
    else if (v && typeof v === 'object') extractSearchResults(v, out, (depth || 0) + 1);
  }
}
function rankSearchResults(results) {
  const seen = new Set(); const uniq = [];
  for (const r of results) { if (!seen.has(r.id)) { seen.add(r.id); uniq.push(r); } }
  const rank = (r) => (r.live || r.len > 1200) ? 9
    : (r.len >= 60 && r.len <= 600) ? 0
    : (r.len > 0 && r.len < 60) ? 1
    : !r.len ? 2 : 3;
  return uniq.filter((r) => rank(r) < 9)
    .sort((a, b) => rank(a) - rank(b)).slice(0, 8);
}

// Search ar player alada: search prothome cookies chara sob client-e
// (owner cookies + ANDROID client-e search response-e videoId-i
// asheni), cookies diye search shudhu shesh fallback. Player-e owner
// cookies jabe (niche pass). Fail hoile response-er structure log
// (top key + error status/message, cookie man na) jate karon bojha jay.
async function resolveSearchIds(text, cookieHeaders, deadline) {
  const byName = Object.fromEntries(INNERTUBE_CLIENTS.map((c) => [c.name, c]));
  const tries = [
    ...['IOS', 'ANDROID', 'WEB', 'MWEB', 'ANDROID_VR', 'TV'].map((n) => ({ client: byName[n], headers: null, label: 'cookies=none' })),
    ...(cookieHeaders ? ['WEB', 'MWEB'].map((n) => ({ client: byName[n], headers: cookieHeaders, label: 'cookies=owner' })) : []),
  ];
  let lastErr = null;
  // Duration filter: <4min (EgQQARgB) age — local jachai-e etai
  // kaj kore (133/190/208s normal video), medium filter innertube
  // mane na. Tarpor medium/normal/short-clip fallback.
  // clip filter. "lofi beats" normal search-e sob ghontar
  // compilation/live, sob >20min bole bad giye fail hoto (local
  // jachai 2026-12-19). Result duration diyeo sajano thake.
  for (const searchParams of ['EgQQARgB', 'EgQQARgC', 'EgIQAQ==', 'EgIYAQ==']) {
  for (const t of tries) {
    if (!t.client || Date.now() > deadline - 5000) break;
    try {
      const found = await innertubePost(t.client, 'search', { query: text, params: searchParams },
        t.headers, Math.min(12000, Math.max(3000, deadline - Date.now())));
      const results = [];
      extractSearchResults(found, results, 0);
      let ranked = rankSearchResults(results);
      if (!ranked.length && !results.length) {
        // Renderer structure na mille purono id extraction fallback
        const rawIds = [];
        extractVideoIds(found, rawIds, 0);
        ranked = [...new Set(rawIds)].slice(0, 8).map((id) => ({ id, len: 0, live: false }));
      }
      const ids = ranked.map((r) => r.id);
      const errInfo = found && found.error
        ? ` error=${found.error.code || ''} ${String(found.error.message || found.error.status || '').slice(0, 140)}` : '';
      console.log(`[VIDEO-DOWNLOAD] innertube search client=${t.client.name} ${t.label} result=${ids.length} durations=[${ranked.map((r) => r.len || '?').join(',')}] bad-gelo=${results.length - ranked.length}${errInfo}`);
      if (ids.length) return ids;
      lastErr = new Error(`search-e upojukto video pawa jayni (client=${t.client.name} ${t.label}${errInfo})`);
    } catch (e) {
      lastErr = e;
      logErr('innertube search', e, `client=${t.client.name} ${t.label} porer client hobe`);
    }
  }
  }
  throw lastErr || new Error('search-e video pawa jayni');
}

async function innertubeDownload(text, isUrl, type, ck, deadline, po, qopts) {
  const maxHeight = (qopts && qopts.maxHeight) || 720;
  const capBytes = (qopts && qopts.maxBytes) || MAX_BYTES;
  const onProgress = qopts && qopts.onProgress;
  // Owner request-e cookies pass age, sob client-e; fail hoile
  // cookies chara pass fallback.
  const byName = Object.fromEntries(INNERTUBE_CLIENTS.map((c) => [c.name, c]));
  const pick = (names) => names.map((n) => byName[n]).filter(Boolean);
  // Owner hoile cookies SOB client-e age (bot-check retry shoho):
  // cookies chara attempt-e "Sign in to confirm you're not a bot"
  // error owner-er kachei report hoye jacchilo (2026-12-19 4:26 PM).
  // Primary: Innertube WEB/MWEB direct stream (sts+PO token) —
  // Altare IP-te yt-dlp sob client-e list-formats count=0, kintu
  // Innertube WEB-e adaptive URL ashe (2026-12-19 live log).
  const passes = [];
  const ownerHeaders0 = ck ? cookieHeaderFromFile(ck) : null;
  if (ck && !ownerHeaders0) console.log('[VIDEO-DOWNLOAD] cookies load FAIL: file theke Cookie header banano jayni (SAPISID/cookie line nei), cookies pass bad');
  // 2026-12-26 live log: cookies thik (auth ache, meyad 2028),
  // bot-check nei, kintu WEB/MWEB player OK hoyeo adaptive
  // url=0 cipher=0 progressive=0 — WEB ekhon SABR-only, asol
  // stream URL dey na. Tai PO-token chara chole emon client
  // (ANDROID_VR/TV) age, WEB/MWEB pore, cookies-none WEB/MWEB
  // repeat ekdom seshe (deadline kheye felto).
  // 2026-12-26 22:27 live: ANDROID_VR cookies=owner (Cookie +
  // SAPISIDHASH Authorization + X-Origin) status=unknown adaptive=0,
  // cookies=none LOGIN_REQUIRED. Web auth header VR client-e
  // YouTube grohon kore na bole error response (playabilityStatus-i
  // nei). Cookies ANDROID_VR-e chole, kintu shudhu Cookie header-e,
  // tai age cookie-only pass, tarpor full-auth onno client-e.
  if (ownerHeaders0) passes.push({ label: 'cookies=owner-cookie-only', headers: { Cookie: ownerHeaders0.Cookie },
    clients: pick(['ANDROID_VR']) });
  if (ownerHeaders0) passes.push({ label: 'cookies=owner', headers: ownerHeaders0,
    clients: pick(['TV', 'IOS', 'ANDROID']) });
  passes.push({ label: 'cookies=none', headers: null,
    clients: pick(['ANDROID_VR', 'TV', 'IOS', 'ANDROID']) });
  if (ownerHeaders0) passes.push({ label: 'cookies=owner', headers: ownerHeaders0,
    clients: pick(['WEB', 'MWEB']) });
  passes.push({ label: 'cookies=none', headers: null, clients: pick(['MWEB', 'WEB']) });
  const directId = isUrl ? videoIdFrom(text) : null;
  let ids = directId ? [directId] : [];
  if (!ids.length) {
    const ownerHeaders = ck ? cookieHeaderFromFile(ck) : null;
    try {
      ids = await resolveSearchIds(text, ownerHeaders, Math.min(deadline, Date.now() + 30000));
    } catch (e) {
      // Search fail: yt-dlp ytsearch fallback downloadMedia-te hobe
      logErr('innertube search sob client', e, 'yt-dlp ytsearch fallback hobe');
      e.ids = [];
      throw e;
    }
  }
  let lastErr = null;
  const longIds = new Set();
  for (const pass of passes) {
    for (const client of pass.clients) {
      if (Date.now() > deadline - 8000) break;
      try {
        for (const id of ids) {
          if (longIds.has(id)) continue;
          if (Date.now() > deadline - 8000) break;
          const isWebFamily = client.name === 'WEB' || client.name === 'MWEB';
          const sts = isWebFamily ? await getSignatureTimestamp() : null;
          const playerClient = (isWebFamily && po && po.visitorData)
            ? { ...client, ctx: { ...client.ctx, visitorData: po.visitorData } } : client;
          const info = await innertubePost(playerClient, 'player',
            { videoId: id,
              playbackContext: { contentPlaybackContext: {
                html5Preference: 'HTML5_PREF_WANTS',
                ...(sts ? { signatureTimestamp: sts } : {}),
              } },
              ...(isWebFamily && po && po.playerToken
                ? { serviceIntegrityDimensions: { poToken: po.playerToken } } : {}),
            },
            pass.headers, Math.min(12000, deadline - Date.now()));
          const status = info.playabilityStatus && info.playabilityStatus.status;
          const sd0 = info.streamingData || {};
          const adAll = sd0.adaptiveFormats || [];
          const prAll = sd0.formats || [];
          const apiErr = info.error ? ` apiError=${info.error.code || ''}/${info.error.status || ''} ${String(info.error.message || '').slice(0, 160)}` : '';
          console.log(`[VIDEO-DOWNLOAD] innertube player client=${client.name} ${pass.label} http=${info._httpStatus || '?'} status=${status || 'unknown'} adaptive=${adAll.length}(url ${adAll.filter((f) => f.url).length}, cipher ${adAll.filter((f) => f.signatureCipher).length}) progressive=${prAll.length}(url ${prAll.filter((f) => f.url).length}) reason=${String((info.playabilityStatus && info.playabilityStatus.reason) || '').slice(0, 120)}${apiErr}`);
          const sabrOnly = status === 'OK' && !adAll.some((f) => f.url || f.signatureCipher)
            && !prAll.some((f) => f.url || f.signatureCipher);
          if (sabrOnly) {
            console.log(`[VIDEO-DOWNLOAD] innertube ${client.name} SABR-only, stream URL nei, porer client hobe`);
            lastErr = new Error(`innertube ${client.name} SABR-only stream URL nei`);
            break;
          }
          if (status !== 'OK') {
            lastErr = new Error(`innertube ${client.name} ${pass.label} ${status || 'unknown'}: ${(info.playabilityStatus && info.playabilityStatus.reason) || ''}`.trim());
            if (status === 'LOGIN_REQUIRED' || status === 'UNPLAYABLE') break;
            continue;
          }
          const vd = info.videoDetails || {};
          if (!directId && Number(vd.lengthSeconds) > 1200) {
            longIds.add(id);
            lastErr = new Error('search result onek lomba, porer ta');
            continue;
          }
          if (vd.isLiveContent) {
            // Live stream search-e age ashe (lofi live), m3u8 chara
            // format nei, download atke jay — puropuri bad.
            longIds.add(id);
            lastErr = new Error('live stream, download hobe na');
            continue;
          }
          // googlevideo stream URL-e GVS PO token pot= param na dile
          // 403 PO-token gate (Altare live). Prottek videoId-r jonno
          // alada GVS token mint kore URL-e bosai (man log-e na).
          let gvs = po && po.gvsToken && po.videoId === id ? po.gvsToken : null;
          if (isWebFamily && !gvs && Date.now() < deadline - 10000) {
            try { const fresh = await getPoTokens(id); if (fresh && fresh.gvsToken) { gvs = fresh.gvsToken; po = fresh; } } catch {}
          }
          // pot encoding: GVS token base64url dhacher, encodeURIComponent
          // diye bosanoi thik; token-e % thakle double-encode hobe bole
          // age decode kore ni. Log-e shudhu length + charset class.
          let potParam = '';
          if (gvs) {
            let raw = String(gvs).trim();
            try { if (/%[0-9A-Fa-f]{2}/.test(raw)) raw = decodeURIComponent(raw); } catch {}
            potParam = encodeURIComponent(raw);
            console.log(`[VIDEO-DOWNLOAD] innertube stream pot param bosano client=${client.name} ${pass.label} potLen=${raw.length} charset=${/^[A-Za-z0-9\-_]+={0,2}$/.test(raw) ? 'base64url' : 'onno'}`);
          }
          const withPot = (f) => (potParam && f.url && !/[?&]pot=/.test(f.url))
            ? { ...f, url: f.url + (f.url.includes('?') ? '&' : '?') + 'pot=' + potParam } : f;
          const adaptive = adAll.filter((f) => f.url).map(withPot);
          const progressive = prAll.filter((f) => f.url).map(withPot);
          const title = vd.title || 'Mahiru';
          const duration = Number(vd.lengthSeconds) || 0;
          const fits = (f, cap) => !Number(f.contentLength) || Number(f.contentLength) <= (cap || capBytes);
          try {
            if (type === 'audio') {
              // Format shithil: mp4 age, na paile jekono audio (webm/opus-o)
              const cands = [
                ...adaptive.filter((f) => /^audio\/mp4/.test(f.mimeType || '') && fits(f))
                  .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0)),
                ...adaptive.filter((f) => /^audio\//.test(f.mimeType || '') && !/^audio\/mp4/.test(f.mimeType || '') && fits(f))
                  .sort((a, b) => (a.bitrate || 0) - (b.bitrate || 0)),
                ...progressive.filter((f) => fits(f)).sort((a, b) => (a.height || 0) - (b.height || 0)),
              ].slice(0, 8);
              if (!cands.length) { lastErr = new Error(`audio format nei/50MB beshi (adaptive url=${adaptive.length})`); continue; }
              let audioErr = null;
              for (const fmt of cands) {
                try {
                  console.log(`[VIDEO-DOWNLOAD] innertube audio format client=${client.name} ${pass.label} itag=${fmt.itag} mime=${String(fmt.mimeType || '').split(';')[0]} size=${Number(fmt.contentLength) || '?'}`);
                  const data = await downloadStream(fmt, client, deadline);
                  console.log(`[VIDEO-DOWNLOAD] innertube ${client.name} audio download hoyeche ${pass.label}`);
                  return { data, title, duration, mime: String(fmt.mimeType || 'audio/mp4').split(';')[0] };
                } catch (e) { audioErr = e; logErr('innertube audio format', e, `client=${client.name} ${pass.label} itag=${fmt.itag} porer format hobe`); }
              }
              throw audioErr || new Error('audio download fail');
            }
            const afmt = adaptive.filter((f) => /^audio\//.test(f.mimeType || ''))
              .sort((a, b) => ((/^audio\/mp4/.test(b.mimeType || '') ? 1 : 0) - (/^audio\/mp4/.test(a.mimeType || '') ? 1 : 0))
                || ((a.bitrate || 0) - (b.bitrate || 0)))
              .find((f) => fits(f, 12 * 1024 * 1024))
              || adaptive.filter((f) => /^audio\//.test(f.mimeType || ''))
                .sort((a, b) => (a.bitrate || 0) - (b.bitrate || 0))[0];
            const audioBytes = afmt ? (Number(afmt.contentLength) || 0) : 0;
            // Format ekdom shithil: 480/720 age, na paile jekono
            // height/mime available format, ekta fail hoile porerta
            const vcandsRaw = [
              ...adaptive.filter((f) => /^video\//.test(f.mimeType || '') && (f.height || 9999) <= maxHeight
                && (!Number(f.contentLength) || Number(f.contentLength) + audioBytes <= capBytes))
                .sort((a, b) => ((b.height || 0) - (a.height || 0))
                  || ((/avc1/.test(b.mimeType || '') ? 1 : 0) - (/avc1/.test(a.mimeType || '') ? 1 : 0))
                  || ((a.bitrate || 0) - (b.bitrate || 0))),
              // Progressive-o chawa quality-r modhye sera-ta age,
              // chawa-r uporer-ta ekdom seshe fallback.
              ...progressive.filter((f) => fits(f) && (f.height || 9999) <= maxHeight)
                .sort((a, b) => (b.height || 0) - (a.height || 0)),
              ...adaptive.filter((f) => /^video\//.test(f.mimeType || '') && fits(f))
                .sort((a, b) => (a.bitrate || 0) - (b.bitrate || 0)),
              ...progressive,
              ...adaptive.filter((f) => /^video\//.test(f.mimeType || '')),
            ];
            const seenItag = new Set();
            const vcands = vcandsRaw.filter((f) => {
              const k = String(f.itag || f.url || '');
              if (seenItag.has(k)) return false;
              seenItag.add(k); return true;
            }).slice(0, 8);
            if (!vcands.length) { lastErr = new Error(`video format nei (adaptive url=${adaptive.length} progressive url=${progressive.length})`); continue; }
            // Audio age namai: audio preview gate-e 403 hoile boro
            // video bar bar namiye deadline nosto hobe na, porer
            // id/client/samplecut-e druto jabe.
            let abufPromise = null;
            const hasProgressive = progressive.some((f) => fits(f));
            if (afmt && !hasProgressive) {
              // Audio ar video ekbare parallel name, por por noy (speed).
              abufPromise = downloadStream(afmt, client, deadline, capBytes);
              abufPromise.catch(() => {});
            }
            let videoErr = null;
            for (const vfmt of vcands) {
             try {
            console.log(`[VIDEO-DOWNLOAD] innertube video format client=${client.name} ${pass.label} itag=${vfmt.itag} mime=${String(vfmt.mimeType || '').split(';')[0]} height=${vfmt.height || '?'} size=${Number(vfmt.contentLength) || '?'} audioItag=${afmt ? afmt.itag : 'nei'}`);
            vfmt._expectedBytes = (Number(vfmt.bitrate) || 0) * duration / 8;
            const vbuf = await downloadStream(vfmt, client, deadline, capBytes, onProgress);
            if (!afmt || progressive.includes(vfmt)) {
              console.log(`[VIDEO-DOWNLOAD] innertube ${client.name} video download hoyeche ${pass.label}`);
              return { data: vbuf, title, duration, mime: 'video/mp4', height: vfmt.height || 0, width: vfmt.width || 0 };
            }
            try {
              const abuf = abufPromise ? await abufPromise : await downloadStream(afmt, client, deadline, capBytes);
              const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-mux-'));
              try {
                const vf = path.join(dir, 'v.in'); const af = path.join(dir, 'a.in');
                const of = path.join(dir, 'out.mp4');
                fs.writeFileSync(vf, vbuf); fs.writeFileSync(af, abuf);
                const left = Math.max(5000, deadline - Date.now());
                await run('ffmpeg', ['-y', '-v', 'error', '-i', vf, '-i', af,
                  '-c', 'copy', '-shortest', '-movflags', '+faststart', of], {}, left);
                const data = fs.readFileSync(of);
                if (!data.length || data.length > capBytes) throw new Error('mux file thik nei');
                console.log(`[VIDEO-DOWNLOAD] innertube ${client.name} video+audio mux hoyeche ${pass.label}`);
                return { data, title, duration, mime: 'video/mp4', height: vfmt.height || 0, width: vfmt.width || 0 };
              } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
            } catch (muxErr) {
              // Mux fail (vp9/opus copy na hole) progressive thakle seta,
              // na thakle video-only — khali haate ferot na
              logErr('innertube mux', muxErr, `client=${client.name} ${pass.label} progressive fallback hobe`);
              const pfmt = progressive.filter((f) => fits(f))
                .sort((a, b) => (b.height || 0) - (a.height || 0))[0];
              if (pfmt) {
                const data = await downloadStream(pfmt, client, deadline, capBytes, onProgress);
                return { data, title, duration, mime: 'video/mp4', height: vfmt.height || 0, width: vfmt.width || 0 };
              }
              throw muxErr;
            }
             } catch (e) { videoErr = e; logErr('innertube video format', e, `client=${client.name} ${pass.label} itag=${vfmt.itag} porer format hobe`); }
            }
            throw videoErr || new Error('video download fail');
          } catch (dlErr) {
            lastErr = dlErr;
            logErr('innertube download', dlErr, `client=${client.name} ${pass.label} type=${type} porer result/client hobe`);
            continue;
          }
        }
      } catch (e) {
        lastErr = e;
        logErr('innertube', e, `client=${client.name} ${pass.label} type=${type}`);
      }
    }
  }
  const fail = lastErr || new Error('innertube fail');
  fail.ids = ids.filter((id) => !longIds.has(id));
  throw fail;
}


// Format fail hoile --list-formats-er sarangsho log (itag/ext/height
// sudhu, URL/token/cookies man kokhono na) — Altare vs local
// parthokko bujhte.
async function logListFormats(yt, client, cookies, target) {
  try {
    const args = [...yt.prefix, '--no-warnings', '--no-playlist', '--skip-download',
      '--socket-timeout', '30', '--js-runtimes', `node:${process.execPath}`, '-F'];
    if (cookies) args.push('--cookies', cookies);
    if (client) args.push('--extractor-args', client);
    args.push('--no-check-certificates', target);
    const out = await run(yt.cmd, args, yt.env, 30000);
    const rows = String(out).split('\n')
      .filter((l) => /^\S+\s+(mp4|webm|m4a|mp3|opus)\s/.test(l.trim()))
      .map((l) => l.trim().split(/\s+/).slice(0, 3).join('/'));
    console.log(`[VIDEO-DOWNLOAD] list-formats sarangsho count=${rows.length} ${rows.slice(0, 25).join(' ')}`);
  } catch (e) {
    console.log(`[VIDEO-DOWNLOAD] list-formats-o fail: ${String(e.message || e).slice(0, 200)}`);
  }
}


// Samplecut/Snapyt fallback (yt-dlp-r age): Altare IP-te yt-dlp
// count=0, kintu Samplecut-e /play audio esheche (2026-12-19 live).
// Prottek search result ek ek kore, retry shoho.
async function samplecutDownload(videoUrl, type, deadline) {
  // Samplecut ekhon API key chara 401 api_key_required dey
  // (2026-12-26 proman). Key env SAMPLECUT_API_KEY-te thakle Bearer
  // header-e jabe, na thakle somoy nosto na kore sathe sathe skip.
  const apiKey = String(process.env.SAMPLECUT_API_KEY || '').trim();
  if (!apiKey) {
    console.log('[VIDEO-DOWNLOAD] samplecut skip: SAMPLECUT_API_KEY env nei, key chara 401 ashe');
    throw new Error('samplecut key nei');
  }
  if (type === 'video' && samplecutAudioOnlyKnown)
    throw new Error('samplecut audio-only jana ache, video-te skip');
  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (Date.now() > deadline - 8000) break;
    try {
      const res = await fetch('https://api.samplecut.app/v1/downloads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Client-Name': 'Mahiru-WhatsApp-Bot', Authorization: 'Bearer ' + apiKey },
        body: JSON.stringify({ url: videoUrl }),
        signal: AbortSignal.timeout(Math.max(30000, Math.min(210000, deadline - Date.now()))),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || !/^https?:\/\//i.test(data.download_url || ''))
        throw new Error('Samplecut HTTP ' + res.status + ' ' + String((data && data.error && data.error.message) || '').slice(0, 120));
      const { proxify } = require('./downloadProxy');
      const buf = await fetchBuffer(proxify(data.download_url), MAX_BYTES,
        Math.max(8000, deadline - Date.now()));
      if (!buf.length) throw new Error('Samplecut file khali');
      const streams = await probeStreams(buf);
      console.log(`[VIDEO-DOWNLOAD] samplecut download hoyeche type=${type} attempt=${attempt} size=${buf.length} video=${streams.video} audio=${streams.audio} height=${streams.height}`);
      if (type === 'video' && !streams.video) {
        samplecutAudioOnlyKnown = true;
        throw new Error('samplecut audio-only, onno format/provider hobe');
      }
      if (type === 'audio' && !streams.audio && !streams.video)
        throw new Error('samplecut file-e audio stream nei');
      return { data: buf, title: data.title || 'Mahiru', duration: Number(data.duration) || 0,
        height: streams.height, mime: type === 'audio' ? 'audio/mp4' : 'video/mp4' };
    } catch (e) {
      lastErr = e;
      logErr('samplecut', e, `type=${type} attempt=${attempt}`);
      if (attempt < 2) await new Promise((r) => setTimeout(r, 1500));
    }
  }
  throw lastErr || new Error('samplecut fail');
}

async function snapytDownload(videoUrl, type, deadline) {
  if (type !== 'video') throw new Error('snapyt sudhu video');
  const { snapytVideoCandidates } = require('./snapyt');
  const out = await snapytVideoCandidates(videoUrl);
  const snapHeaders = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36', Referer: 'https://www.snapyt.app/' };
  let lastErr = null;
  for (const cand of (out.candidates || []).slice(0, 4)) {
    if (Date.now() > deadline - 8000) break;
    try {
      const vbuf = await fetchBuffer(cand.url, MAX_BYTES, Math.max(8000, deadline - Date.now()), 0, snapHeaders);
      if (!vbuf.length) throw new Error('snapyt file khali');
      if (!cand.audioUrl) {
        const streams = await probeStreams(vbuf);
        if (!streams.video) throw new Error('snapyt candidate audio-only, porer candidate hobe');
        console.log(`[VIDEO-DOWNLOAD] snapyt download hoyeche size=${vbuf.length} height=${streams.height}`);
        return { data: vbuf, title: out.title || 'Mahiru', duration: 0, mime: 'video/mp4' };
      }
      const abuf = await fetchBuffer(cand.audioUrl, MAX_BYTES, Math.max(8000, deadline - Date.now()), 0, snapHeaders);
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-snapyt-'));
      try {
        const vf = path.join(dir, 'v.in'); const af = path.join(dir, 'a.in');
        const of = path.join(dir, 'out.mp4');
        fs.writeFileSync(vf, vbuf); fs.writeFileSync(af, abuf);
        await run('ffmpeg', ['-y', '-v', 'error', '-i', vf, '-i', af,
          '-c', 'copy', '-shortest', '-movflags', '+faststart', of], {},
          Math.max(5000, deadline - Date.now()));
        const data = fs.readFileSync(of);
        if (!data.length || data.length > MAX_BYTES) throw new Error('snapyt mux thik nei');
        console.log(`[VIDEO-DOWNLOAD] snapyt mux download hoyeche size=${data.length}`);
        return { data, title: out.title || 'Mahiru', duration: 0, mime: 'video/mp4' };
      } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
    } catch (e) { lastErr = e; logErr('snapyt candidate', e, 'porer candidate hobe'); }
  }
  throw lastErr || new Error('snapyt fail');
}

async function externalFallback(text, isUrl, type, searchIds, deadline) {
  const ids = searchIds && searchIds.length ? searchIds.slice(0, 4)
    : (isUrl && videoIdFrom(text) ? [videoIdFrom(text)] : []);
  if (!ids.length) throw new Error('external fallback-e video id nei');
  let lastErr = null;
  for (const id of ids) {
    const url = 'https://www.youtube.com/watch?v=' + id;
    for (const [name, fn] of [['samplecut', samplecutDownload], ['snapyt', snapytDownload]]) {
      if (Date.now() > deadline - 8000) break;
      try { return await fn(url, type, deadline); }
      catch (e) { lastErr = e; logErr('external fallback', e, `${name} id=${id} porer ta hobe`); }
    }
  }
  throw lastErr || new Error('external fallback fail');
}

// opts.owner === true hoilei cookies poth cholbe (owner-er personal
// cookies, onno user/sub-bot/sudo keu pabe na; tara cookies chara
// client + bahirer fallback pabe). Default bondho.
async function downloadMedia(input, type, opts) {
  const text = String(input || '').trim();
  if (!text) throw new Error('url/query nei');
  const isUrl = /^https?:\/\//i.test(text);
  const target = isUrl ? text : `ytsearch1:${text}`;
  // Mot deadline 100s: loading jeno kokhono atke na thake, deadline-e
  // error fire asbe. Prothom poth Innertube (format sotti ashe),
  // fail hoile baki somoye yt-dlp fallback.
  const maxHeight = Math.min(2160, Math.max(144, Number(opts && opts.maxHeight) || 720));
  const capBytes = Math.max(MAX_BYTES, Number(opts && opts.maxBytes) || MAX_BYTES);
  const deadline = Date.now() + (Number(opts && opts.deadlineMs) || 300000);
  const isOwner = Boolean(opts && opts.owner === true);
  const ckEarly = isOwner ? cookiesFile() : null;
  console.log(`[VIDEO-DOWNLOAD] download shuru type=${type} owner=${isOwner} cookies=${ckEarly ? 'loaded' : (isOwner ? 'MISSING-owner-kintu-cookies-nei' : 'none-non-owner')}`);
  if (isOwner && !ckEarly) console.log('[VIDEO-DOWNLOAD] cookies load FAIL: owner request kintu cookies file/env pawa jayni, bot-check ashte pare');
  let searchIds = [];
  // PO token age baniye ni (cache thakle druto): Innertube WEB/MWEB
  // player-e playerToken, yt-dlp-te GVS token lagbe.
  let po = await getPoTokens(isUrl ? videoIdFrom(text) : null);
  try {
    return await innertubeDownload(text, isUrl, type, ckEarly,
      Date.now() + Math.min(deadline - Date.now(), Math.max(55000, (deadline - Date.now()) * 0.7)), po,
      { maxHeight, maxBytes: capBytes, onProgress: opts && opts.onProgress });
  } catch (e) {
    searchIds = Array.isArray(e.ids) ? e.ids : [];
    logErr('innertube sob client', e, `type=${type} samplecut/snapyt fallback hobe searchIds=${searchIds.length}`);
    if (Date.now() > deadline - 15000) throw e;
  }
  // Samplecut/Snapyt age (Altare-te kaj koreche), yt-dlp sheshe
  // (Altare IP-te count=0). External-e 35s porjonto somoy.
  // 1080p chaile external (720p dhacher) poth skip: somoy nosto na kore
  // soja yt-dlp 1080p selector-e jaoa hoy, speed fast thake.
  try {
    // Quality button-e nirdisto quality chaile (360/480/1080) external
    // poth skip: ora nijer quality dey, chawa quality mane na.
    // Quality path-eo samplecut age (externalFallback-e prothom),
    // audio-only hoile snapyt/onno provider, tarpor yt-dlp.
    return await externalFallback(text, isUrl, type, searchIds,
      Math.min(deadline - 30000, Date.now() + 240000));
  } catch (e) {
    logErr('samplecut/snapyt sob', e, `type=${type} yt-dlp shesh fallback hobe`);
    if (Date.now() > deadline - 10000) throw e;
  }
  // yt-dlp target: search result paile sei video-gulo ek ek kore,
  // na paile ytsearch fallback (query diye yt-dlp nije search korbe)
  const ytTargets = searchIds.length
    ? searchIds.slice(0, 3).map((id) => `https://www.youtube.com/watch?v=${id}`)
    : [target];
  if (!isUrl && !searchIds.length) console.log('[VIDEO-DOWNLOAD] yt-dlp ytsearch fallback cholbe (innertube search fail)');
  const yt = await ensureYtDlp();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-vdl-'));
  try {
    // Halka format age: 480p progressive mp4 (merge lagbe na, druto
    // name), na paile 480p merge, sheshe jekono best/worst.
    // "No video formats found" hoile format selector-e atke na theke
    // porer client-e jaoa hoy (niche break logic).
    // Format ekdom shithil: pochonder ta na paile jekono available
    // format (worst shoho) — "Requested format is not available"
    // diye theme jabe na (2026-12-19 owner error).
    // Quality button (2026-12-26): selector chawa height-i manbe,
    // age 720 chaileo 480 age asto. Video-only hoile audio merge
    // kore sound-soho; chawa quality ekdom na paile seshe best.
    const fmts = type === 'audio'
      ? ['bestaudio[ext=m4a][abr<=96]/bestaudio[ext=m4a][abr<=128]/bestaudio/best', 'ba/b/worstaudio/worst', 'best/worst']
      : [`bv*[height<=${maxHeight}][ext=mp4]+ba[ext=m4a]/bv*[height<=${maxHeight}]+ba/best[height<=${maxHeight}]/best`,
         'bv*+ba/b/best/worst', 'best/worst'];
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
    // formats=missing_pot default-e dile PO chara format list-e
    // eshe 403/format-not-available hoy (2026-12-26 live), tai
    // shudhu sesh attempt-e. PO chara chole: android_vr,
    // web_embedded, tv (cookies shoho) — egulo age.
    const mkAttempt = (c, cookies, timeoutMs, missingPot) => ({
      client: `youtube:player_client=${c}${missingPot ? ';formats=missing_pot' : ''}${poArgs.length ? `;${poArgs.join(';')}` : ''}`,
      clientName: c,
      noCert: true,
      cookies: cookies || null,
      timeoutMs,
    });
    const ck = ckEarly;
    // GVS PO token videoId-r sathe bandha: prottek target id-r jonno
    // alada mint kore yt-dlp-ke web.gvs+TOKEN deoa hoy.
    const baseAttempts = ck ? [
      mkAttempt('android_vr', ck, 25000),
      mkAttempt('android_vr', null, 25000),
      mkAttempt('web_embedded', ck, 20000),
      mkAttempt('tv', ck, 20000),
      mkAttempt('web_safari', ck, 25000),
      mkAttempt('mweb', ck, 20000),
      mkAttempt('web', ck, 20000),
      mkAttempt('tv_embedded', ck, 20000),
      mkAttempt('ios', null, 20000),
      mkAttempt('android_vr', null, 20000, true),
    ] : [
      mkAttempt('android_vr', null, 25000),
      mkAttempt('web_embedded', null, 20000),
      mkAttempt('tv_embedded', null, 20000),
      mkAttempt('ios', null, 20000),
      mkAttempt('web_safari', null, 20000),
      mkAttempt('mweb', null, 20000),
      mkAttempt('android_vr', null, 20000, true),
    ];
    // TPY/Telegram timeout 120s: mot 100s deadline (upore), attempt
    // jotoi thakuk er beshi cholbe na
    let lastErr = null;
    const listedFormats = new Set();
    for (let ti = 0; ti < ytTargets.length; ti++) {
    const target = ytTargets[ti];
    const targetId = videoIdFrom(target);
    const poAttempts = [];
    if (targetId && Date.now() < deadline - 20000) {
      const fresh = await getPoTokens(targetId);
      if (fresh && fresh.gvsToken) {
        po = fresh;
        // Local proman cookies chara mweb+pot-e download hoyeche, kintu
        // Altare-te owner cookies + PO token eksathe dile sob format
        // "Requested format is not available" — BotGuard visitorData
        // cookies account-er sathe mile na bole mismatch hote pare.
        // Tai PO poth age cookies chara (local-er hubuhu), tarpor
        // cookies diye fallback. Format selector-o local-er tai (fmts).
        for (const c of ['mweb', 'web']) {
          poAttempts.push({
            client: `youtube:player_client=${c};po_token=${c}.gvs+${fresh.gvsToken}${fresh.playerToken ? `,${c}.player+${fresh.playerToken}` : ''};visitor_data=${fresh.visitorData}`,
            clientName: `${c}+pot`,
            noCert: true,
            cookies: null,
            timeoutMs: 90000,
          });
        }
        if (ck) for (const c of ['mweb', 'web']) {
          poAttempts.push({
            client: `youtube:player_client=${c};po_token=${c}.gvs+${fresh.gvsToken}${fresh.playerToken ? `,${c}.player+${fresh.playerToken}` : ''};visitor_data=${fresh.visitorData}`,
            clientName: `${c}+pot`,
            noCert: true,
            cookies: ck,
            timeoutMs: 60000,
          });
        }
      }
    }
    // Owner cookies thakle android_vr+cookies sobar age: age
    // poAttempts (mweb/web pot cookies chara 35s kore) deadline
    // kheye felto, android_vr owner retry astoi na (22:27 live).
    const attempts = ck ? [...baseAttempts, ...poAttempts] : [...poAttempts, ...baseAttempts];
    const useAttempts = ti === 0 ? attempts : attempts.slice(0, 4);
    const attemptQueue = [...useAttempts];
    const triedAttempt = new Set();
    for (let ai = 0; ai < attemptQueue.length; ai++) {
      const { client, clientName, noCert, cookies, timeoutMs } = attemptQueue[ai];
      triedAttempt.add(`${clientName}|${cookies ? 'ck' : 'none'}`);
      if (Date.now() > deadline - 5000) break;
      for (const fmt of fmts) {
        console.log(`[VIDEO-DOWNLOAD] yt-dlp chesta client=${clientName} ${cookies ? 'cookies=owner' : 'cookies=none'} type=${type} fmt=${fmt}`);
        try {
          const args = [
            ...yt.prefix, '--no-warnings', '--no-playlist', '--no-simulate',
            '--socket-timeout', '30', '--retries', '2', '--fragment-retries', '2',
            '--concurrent-fragments', '8', '--http-chunk-size', '10M', '--no-mtime',
            '--js-runtimes', `node:${process.execPath}`,
            '-f', fmt, '--max-filesize', Math.floor(capBytes / 1048576) + 'M',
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
          if (data.length > capBytes) throw new Error('file cap-er beshi');
          return { data, title: title || 'Mahiru', duration: Number(duration) || 0, mime: type === 'audio' ? 'audio/mp4' : 'video/mp4' };
        } catch (e) {
          lastErr = e;
          // log-e client-er naam sudhu, PO token/cookies man kokhono na
          logErr('download', e, `type=${type} fmt=${fmt} client=${clientName}${cookies ? ' cookies=owner' : ''}${noCert ? ' noCert' : ''} target=${isUrl ? 'url' : 'search'}`);
          // porer chesta-r age ordhek file muche feli
          for (const f of fs.readdirSync(dir)) { try { fs.rmSync(path.join(dir, f), { force: true }); } catch {} }
          if (/format is not available|no video formats/i.test(String(e.message || '')) && !listedFormats.has(`${clientName}|${cookies ? 'ck' : 'none'}`)) {
            listedFormats.add(`${clientName}|${cookies ? 'ck' : 'none'}`);
            console.log(`[VIDEO-DOWNLOAD] format fail client=${clientName} ${cookies ? 'cookies=owner' : 'cookies=none'}, list-formats sarangsho neoa hocche`);
            await logListFormats(yt, client, cookies, target);
          }
          if (/not a bot|sign in to confirm/i.test(String(e.message || ''))) {
            // Bot-check retry sotti hobe: eki client owner cookies
            // diye sathe sathe queue-r samne (age shudhu log hoto,
            // porer attempt onno client chilo, retry asto na).
            const baseClient = clientName.replace(/\+pot$/, '');
            if (ck && !cookies && !triedAttempt.has(`${baseClient}|ck`)) {
              attemptQueue.splice(ai + 1, 0, mkAttempt(baseClient, ck, 60000));
              console.log(`[VIDEO-DOWNLOAD] bot-check esheche client=${clientName} cookies chara, eki client cookies=owner diye ekhoni retry hobe`);
            } else {
              console.log(`[VIDEO-DOWNLOAD] bot-check esheche client=${clientName} ${cookies ? 'cookies=owner diyeo' : 'cookies chara'}, porer attempt-e onno client-e retry hobe`);
            }
            break;
          }
          // format-er somossa na hoile onno fmt diye labh nai, porer attempt-e jai
          if (!/format|merge|ffmpeg|postprocess/i.test(String(e.message || ''))) break;
        }
      }
    }
    }
    // yt-dlp sob poth fail: quality button-eo shesh fallback hisebe
    // external (samplecut key thakle / snapyt direct) try hobe,
    // somoy thakle. Age quality chaile external ekdom skip chilo,
    // Altare IP-te YouTube na dile button-e video asto na.
    if (Date.now() < deadline - 15000) {
      try {
        return await externalFallback(text, isUrl, type, searchIds, deadline - 5000);
      } catch (e) { logErr('external shesh fallback', e, `type=${type}`); }
    }
    // env-e instance thakle Invidious fallback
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
  // Unlimited parallel: queue/reject nei, sob request ekbare cholbe
  const chunks = [];
  for await (const c of req) chunks.push(c);
  let body = {};
  try { body = JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch {}
  await acquireEndpointSlot();
  try {
    return await runVideoDownload(req, res, sendJson, body);
  } finally {
    releaseEndpointSlot();
  }
}

async function runVideoDownload(req, res, sendJson, body) {
  const type = body.type === 'audio' ? 'audio' : 'video';
  // Cookies poth sudhu owner-er: alada secret header
  // x-mahiru-owner-token env YT_COOKIES_OWNER_TOKEN-er sathe mille
  // tobei. Telegram bot sudhu owner-er request-ei ei header pathabe;
  // env na thakle cookies poth endpoint-e kokhonoi cholbe na.
  const ownerSecret = String(process.env.YT_COOKIES_OWNER_TOKEN || '');
  const given = String((req.headers && req.headers['x-mahiru-owner-token']) || '');
  const owner = Boolean(ownerSecret) && given.length === ownerSecret.length
    && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(ownerSecret));
  try {
    // Watchdog: 105s-e sesh na hoile error, loading atke thakbe na.
    const out = await Promise.race([
      downloadMedia(body.url || body.query, type, { owner,
        maxHeight: type === 'video' ? (Number(body.quality) || Number(body.max_height) || 720) : 720,
        maxBytes: Number(body.quality) > 720 ? 450 * 1024 * 1024 : undefined,
        deadlineMs: 300000 }),
      new Promise((_, reject) => setTimeout(
        () => reject(new Error('download deadline sesh, abar try korun')),
        310000)),
    ]);
    // Header-e asol duration: ffprobe diye mapa, na mille
    // download pother duration (audio/video duitotei)
    const probed = await probeDuration(out.data, type);
    const duration = probed || Number(out.duration) || 0;
    console.log(`[VIDEO-DOWNLOAD] endpoint type=${type} size=${out.data.length} duration=${duration} (ffprobe=${probed} path=${Number(out.duration) || 0})`);
    res.writeHead(200, {
      'Content-Type': out.mime,
      'Content-Length': out.data.length,
      'X-Mahiru-Title': encodeURIComponent(out.title),
      'X-Mahiru-Duration': String(duration),
      'X-Mahiru-Height': String(out.height || 0),
      'Content-Disposition': `attachment; filename="mahiru.${type === 'audio' ? 'm4a' : 'mp4'}"`,
    });
    res.end(out.data);
  } catch (e) {
    logErr('endpoint', e, `type=${type}`);
    sendJson(res, 422, { ok: false, error: 'download failed' });
  }
}

// Direct stream mode (owner nirdesh 2026-12-20): puro file download
// na kore progressive (video+audio ek stream) googlevideo theke
// sorasori player-e pipe hobe. RAM-e file thake na, Range/seek
// player-er Range header upstream-e pathiye kaj kore, sound stream-ei
// ache. GET /video-stream?id=<videoId>&height=480 (token header lagbe)
// GET /video-stream?info=1&id=<videoId> -> format list JSON (website
// player race-er jonno). Progressive na thakle adaptive video-only
// + audio kind shoho jabe, stream-e video-only bachbe (player alada
// audio melabe); kono format-i na thakle 422, website tokhon onno
// source (Snapyt) diye chalabe.
const directStreamCache = new Map();
const DIRECT_STREAM_TTL = 10 * 60 * 1000;

function pickDirectFormat(formats, height, kind) {
  const all = [...(formats || [])].filter((f) => f && f.url);
  if (!all.length) return null;
  // Player alada audio chaile kind=audio: sera bitrate-er audio stream.
  if (kind === 'audio') {
    return all.filter((f) => f.kind === 'audio')
      .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0] || null;
  }
  const byHeightDesc = (list) => list.sort((a, b) => (b.height || 0) - (a.height || 0));
  const progressive = byHeightDesc(all.filter((f) => f.kind !== 'video-only' && f.kind !== 'audio'));
  const videoOnly = byHeightDesc(all.filter((f) => f.kind === 'video-only'));
  // kind=video-only sposhto chaile adaptive-i; noile progressive age,
  // progressive ekdom na thaklei video-only (player alada audio melabe).
  // Age shudhu progressive neoa hoto bole adaptive-only video-te
  // formats fanka ar stream 422 hoto (8of5w7RgcTc, 2026-12-21).
  const pool = kind === 'video-only' ? videoOnly
    : progressive.length ? progressive : videoOnly;
  if (!pool.length) return null;
  const want = Number(height) || 0;
  if (want > 0) {
    return pool.find((f) => (f.height || 0) <= want) || pool[pool.length - 1];
  }
  return pool.find((f) => (f.height || 0) <= 480)
    || pool.find((f) => (f.height || 0) <= 720) || pool[0];
}

// Public (cookies chara) direct stream client krom (2026-12-21 fix):
// datacenter IP-te WEB/MWEB age LOGIN_REQUIRED (bot-check) diye
// somoy kheye felto, ANDROID_VR kromei chilo na bole onek Bangla
// video 422 hoto (xhuiCTSLVNw shoho). Mobile/VR client age, web
// family pore (PO token diye), TV sheshe. Owner cookies pass alada
// (personal only) — website/public request-e cookies kokhonoi na.
const DIRECT_STREAM_PUBLIC_CLIENTS = ['IOS', 'ANDROID', 'ANDROID_VR', 'WEB', 'MWEB', 'TV'];

// Log-e karon dekhano hobe, kintu secret kokhonoi na: URL, pot,
// po_token, visitor_data, cookie jatiyo man muche chhoto kore.
function sanitizeLogReason(value, secrets) {
  let out = String(value || '');
  for (const secret of secrets || []) {
    if (secret) out = out.split(String(secret)).join('<redacted>');
  }
  out = out
    .replace(/https?:\/\/\S+/gi, '<url>')
    .replace(/(po_token|visitor_data|pot|cookie|authorization)=[^\s;&]+/gi, '$1=<redacted>')
    .replace(/\s+/g, ' ')
    .trim();
  return out.slice(0, 200);
}

// Promise-er jonno simito opekkha: somoy par hoile fallback man
// firbe, asol kaj background-e cholte thakbe (PO mint web-family
// chara onno client-ke atke rakhbe na).
function withTimeoutValue(promise, timeoutMs, fallback) {
  if (!(timeoutMs > 0)) return Promise.resolve(fallback);
  return Promise.race([
    Promise.resolve(promise).catch(() => fallback),
    new Promise((resolve) => setTimeout(() => resolve(fallback), timeoutMs)),
  ]);
}

// yt-dlp -J format list theke direct stream format bachai.
// Progressive (video+audio) age, na thakle adaptive video-only +
// alada audio (player melabe) — Innertube pother eki shape.
function parseYtDlpDirectFormats(info) {
  const raw = Array.isArray(info && info.formats) ? info.formats : [];
  const mapped = [];
  for (const f of raw) {
    if (!f || !/^https?:\/\//i.test(String(f.url || ''))) continue;
    if (f.has_drm) continue;
    const protocol = String(f.protocol || '');
    if (/m3u8|dash|ism|f4m/i.test(protocol)) continue; // manifest, sorasori stream na
    const vcodec = String(f.vcodec || 'none');
    const acodec = String(f.acodec || 'none');
    const hasVideo = vcodec !== 'none' && Number(f.height) > 0;
    const hasAudio = acodec !== 'none';
    if (!hasVideo && !hasAudio) continue; // storyboard ityadi
    const kind = hasVideo && hasAudio ? 'video+audio' : hasVideo ? 'video-only' : 'audio';
    const ext = String(f.ext || '').toLowerCase();
    const baseMime = kind === 'audio'
      ? (ext === 'webm' || /opus/.test(acodec) ? 'audio/webm' : 'audio/mp4')
      : (ext === 'webm' || /vp0?9|av01/.test(vcodec) ? 'video/webm' : 'video/mp4');
    const codecs = [hasVideo ? vcodec : '', hasAudio ? acodec : '']
      .filter((c) => c && c !== 'none').join(', ');
    mapped.push({
      itag: Number(f.format_id) || f.format_id || '',
      url: String(f.url),
      mimeType: codecs ? `${baseMime}; codecs="${codecs}"` : baseMime,
      width: Number(f.width) || undefined,
      height: hasVideo ? Number(f.height) || 0 : 0,
      fps: Number(f.fps) || undefined,
      bitrate: Math.round((Number(f.tbr) || Number(f.vbr) || Number(f.abr) || 0) * 1000) || undefined,
      contentLength: Number(f.filesize || f.filesize_approx) || undefined,
      kind,
      hasAudio: kind !== 'video-only',
    });
  }
  const prefMp4 = (a, b) =>
    ((/mp4|avc1|mp4a/.test(b.mimeType || '') ? 1 : 0) - (/mp4|avc1|mp4a/.test(a.mimeType || '') ? 1 : 0))
    || ((b.fps || 0) - (a.fps || 0)) || ((a.bitrate || 0) - (b.bitrate || 0));
  const dedupeByHeight = (list) => {
    const seen = new Set();
    return [...list].sort(prefMp4).filter((f) => {
      const k = String(f.height || f.itag);
      if (seen.has(k)) return false;
      seen.add(k); return true;
    }).sort((a, b) => (b.height || 0) - (a.height || 0));
  };
  const progressive = dedupeByHeight(mapped.filter((f) => f.kind === 'video+audio'));
  const adaptiveVideo = dedupeByHeight(mapped.filter((f) => f.kind === 'video-only'));
  const audioAll = mapped.filter((f) => f.kind === 'audio')
    .sort((a, b) => ((/^audio\/mp4/.test(b.mimeType || '') ? 1 : 0)
      - (/^audio\/mp4/.test(a.mimeType || '') ? 1 : 0))
      || ((b.bitrate || 0) - (a.bitrate || 0)));
  const audio = audioAll.filter((f, i) => i === 0
    || (f.mimeType || '').split(';')[0] !== (audioAll[0].mimeType || '').split(';')[0]).slice(0, 2);
  return {
    title: (info && info.title) || 'Mahiru',
    duration: Number(info && info.duration) || 0,
    rawCount: raw.length,
    progressive,
    adaptiveVideo,
    audio,
    formats: [...progressive, ...adaptiveVideo, ...audio],
  };
}

// Innertube sob client fail hoile yt-dlp -J (dump-json) fallback.
// Cookies chara-i cholbe sobsomoy (owner cookies personal only,
// website/public-e na; ei potheo na). PO token thakle web-family
// client-e gvs token + visitor_data jabe (man log-e na). Mot
// deadline simito (~35s caller theke), proti attempt-e karon log.
async function resolveDirectStreamYtDlp(id, poPromise, deadline) {
  const byName = Object.fromEntries(INNERTUBE_CLIENTS.map((c) => [c.name, c]));
  const attempts = [
    { yt: 'android_vr', client: byName.ANDROID_VR, webFamily: false },
    { yt: 'web_embedded', client: byName.WEB, webFamily: false },
    { yt: 'tv_embedded', client: byName.TV, webFamily: false },
    { yt: 'web_safari', client: byName.WEB, webFamily: true },
    { yt: 'mweb', client: byName.MWEB, webFamily: true },
  ];
  // PO mint age thekei background-e cholche; ekhane olpo opekkha,
  // na paile token charai chesta (formats=missing_pot diye).
  const po = await withTimeoutValue(poPromise,
    Math.min(4000, Math.max(0, deadline - Date.now() - 15000)), null);
  const gvs = po && po.gvsToken && po.videoId === id ? po.gvsToken : null;
  const secrets = [gvs, po && po.visitorData, po && po.playerToken].filter(Boolean);
  console.log(`[VIDEO-DOWNLOAD] direct stream yt-dlp fallback shuru id=${id} po=${gvs ? `ache len=${gvs.length}` : 'nei'} cookies=none`);
  const yt = await withTimeoutValue(ensureYtDlp(),
    Math.min(10000, Math.max(0, deadline - Date.now() - 12000)), null);
  if (!yt) throw new Error('yt-dlp fallback: yt-dlp prostut hoyni deadline-er moddhe');
  let lastErr = null;
  let adaptiveFallback = null;
  for (let i = 0; i < attempts.length; i++) {
    const attempt = attempts[i];
    const remaining = deadline - Date.now();
    if (remaining < 6000) break;
    // Baki somoy baki attempt-gulote vag: ekta dhire attempt
    // porer-guloke (bishesh kore android_vr) kheye felbe na
    const timeoutMs = Math.max(6000,
      Math.min(12000, Math.floor(remaining / (attempts.length - i))));
    const extractor = [`player_client=${attempt.yt}`];
    if (attempt.webFamily && gvs) {
      extractor.push(`po_token=${attempt.yt}.gvs+${gvs}`);
      if (po.visitorData) extractor.push(`visitor_data=${po.visitorData}`);
    } else if (attempt.webFamily) {
      extractor.push('formats=missing_pot');
    }
    const args = [...yt.prefix, '-J', '--no-warnings', '--no-playlist',
      '--socket-timeout', '30', '--retries', '1', '--extractor-retries', '1',
      '--js-runtimes', `node:${process.execPath}`,
      '--extractor-args', `youtube:${extractor.join(';')}`,
      '--no-check-certificates',
      `https://www.youtube.com/watch?v=${id}`];
    try {
      const out = await run(yt.cmd, args, yt.env, timeoutMs);
      const text = String(out || '');
      const start = text.indexOf('{');
      const end = text.lastIndexOf('}');
      if (start < 0 || end <= start) throw new Error('yt-dlp JSON aseni');
      const info = JSON.parse(text.slice(start, end + 1));
      const parsed = parseYtDlpDirectFormats(info);
      console.log(`[VIDEO-DOWNLOAD] direct stream yt-dlp client=${attempt.yt} cookies=none po=${attempt.webFamily && gvs ? 'ache' : 'nei'} status=OK rawFormats=${parsed.rawCount} progressive=${parsed.progressive.length} videoOnly=${parsed.adaptiveVideo.length} audio=${parsed.audio.length} heights=[${[...parsed.progressive, ...parsed.adaptiveVideo].map((f) => f.height || '?').join(',')}]`);
      if (!parsed.progressive.length && !parsed.adaptiveVideo.length) {
        lastErr = new Error(`yt-dlp ${attempt.yt} format nei (raw=${parsed.rawCount})`);
        continue;
      }
      const result = {
        title: parsed.title, duration: parsed.duration,
        client: attempt.client, formats: parsed.formats,
      };
      // Progressive, ba sound-complete adaptive (video-only+audio)
      // pelei firiye dao; sudhu video-only (sound nei) hoile porer
      // client-e sound shoho khonja choluk.
      if (parsed.progressive.length || parsed.audio.length) return result;
      if (!adaptiveFallback) adaptiveFallback = result;
      lastErr = new Error(`yt-dlp ${attempt.yt} audio nei, sudhu video-only`);
    } catch (e) {
      const reason = sanitizeLogReason(e && e.message, secrets);
      lastErr = new Error(`yt-dlp ${attempt.yt} fail: ${reason}`);
      console.log(`[VIDEO-DOWNLOAD] direct stream yt-dlp client=${attempt.yt} cookies=none po=${attempt.webFamily && gvs ? 'ache' : 'nei'} status=fail reason="${reason}"`);
    }
  }
  if (adaptiveFallback) return adaptiveFallback;
  throw lastErr || new Error('yt-dlp fallback fail');
}

async function resolveDirectStream(id, owner) {
  const key = `${id}|${owner ? 'owner' : 'public'}`;
  const hit = directStreamCache.get(key);
  if (hit && Date.now() - hit.at < DIRECT_STREAM_TTL) return hit.info;
  const deadline = Date.now() + 25000;
  const byName = Object.fromEntries(INNERTUBE_CLIENTS.map((c) => [c.name, c]));
  const pick = (names) => names.map((n) => byName[n]).filter(Boolean);
  const ck = owner ? cookiesFile() : null;
  const ownerHeaders = ck ? cookieHeaderFromFile(ck) : null;
  const passes = [];
  if (ownerHeaders) passes.push({ label: 'cookies=owner', headers: ownerHeaders, clients: pick(['WEB', 'MWEB']) });
  passes.push({ label: 'cookies=none', headers: null, clients: pick(DIRECT_STREAM_PUBLIC_CLIENTS) });
  // PO mint background-e shuru: IOS/ANDROID/ANDROID_VR/TV age
  // cholbe, mint-er jonno atke thakbe na. Sudhu web-family
  // (WEB/MWEB) client-e simito somoy opekkha kore token nebe.
  let po = null;
  const poPromise = getPoTokens(id).then((p) => { if (p) po = p; return p; }).catch(() => null);
  let lastErr = null;
  // Adaptive-only (video-only+audio) result pele rekhe diye progressive
  // khonja cholbe; sheshe progressive na paile etai firbe, 422 noy.
  let adaptiveFallback = null;
  for (const pass of passes) {
    for (const client of pass.clients) {
      if (Date.now() > deadline - 5000) break;
      try {
        const isWebFamily = client.name === 'WEB' || client.name === 'MWEB';
        if (isWebFamily && !po) {
          po = await withTimeoutValue(poPromise,
            Math.min(8000, Math.max(0, deadline - Date.now() - 5000)), null);
          if (!po) console.log(`[VIDEO-DOWNLOAD] direct stream client=${client.name} ${pass.label} PO token ekhono aseni, token chara chesta hobe`);
        }
        const sts = isWebFamily
          ? await withTimeoutValue(getSignatureTimestamp(),
            Math.min(6000, Math.max(0, deadline - Date.now() - 5000)), null)
          : null;
        const playerClient = (isWebFamily && po && po.visitorData)
          ? { ...client, ctx: { ...client.ctx, visitorData: po.visitorData } } : client;
        const info = await innertubePost(playerClient, 'player',
          { videoId: id,
            playbackContext: { contentPlaybackContext: {
              html5Preference: 'HTML5_PREF_WANTS',
              ...(sts ? { signatureTimestamp: sts } : {}),
            } },
            ...(isWebFamily && po && po.playerToken
              ? { serviceIntegrityDimensions: { poToken: po.playerToken } } : {}),
          },
          pass.headers, Math.min(12000, Math.max(3000, deadline - Date.now())));
        const status = info.playabilityStatus && info.playabilityStatus.status;
        const reason = sanitizeLogReason(
          (info.playabilityStatus && (info.playabilityStatus.reason
            || (Array.isArray(info.playabilityStatus.messages)
              ? info.playabilityStatus.messages.join(' ') : ''))) || '',
          [po && po.gvsToken, po && po.visitorData, po && po.playerToken]);
        const sdRaw = info.streamingData || {};
        const prRaw = sdRaw.formats || [];
        const adRaw = sdRaw.adaptiveFormats || [];
        console.log(`[VIDEO-DOWNLOAD] direct stream client=${client.name} ${pass.label} status=${status || 'unknown'} reason="${reason}" progressive=${prRaw.length}(url ${prRaw.filter((f) => f.url).length}) adaptive=${adRaw.length}(url ${adRaw.filter((f) => f.url).length}, cipher ${adRaw.filter((f) => f.signatureCipher).length})`);
        if (status !== 'OK') {
          lastErr = new Error(`direct stream ${client.name} ${pass.label} ${status || 'unknown'}${reason ? `: ${reason}` : ''}`);
          continue;
        }
        const vd = info.videoDetails || {};
        if (vd.isLiveContent) throw new Error('live stream direct hobe na');
        let gvs = po && po.gvsToken && po.videoId === id ? po.gvsToken : null;
        if (isWebFamily && !gvs && Date.now() < deadline - 8000) {
          const fresh = await withTimeoutValue(getPoTokens(id),
            Math.max(0, deadline - Date.now() - 5000), null);
          if (fresh && fresh.gvsToken) { gvs = fresh.gvsToken; po = fresh; }
        }
        let potParam = '';
        if (gvs) {
          let raw = String(gvs).trim();
          try { if (/%[0-9A-Fa-f]{2}/.test(raw)) raw = decodeURIComponent(raw); } catch {}
          potParam = encodeURIComponent(raw);
        }
        const withPot = (f) => (potParam && f.url && !/[?&]pot=/.test(f.url))
          ? { ...f, url: f.url + (f.url.includes('?') ? '&' : '?') + 'pot=' + potParam } : f;
        const sd = info.streamingData || {};
        // Progressive (video+audio) + adaptive video-only + adaptive
        // audio — kind shoho, jate player video-only-r sathe alada
        // audio melate pare. Cookies owner personal-i thakbe: website
        // request-e owner token jay na bole cookies pass chole na,
        // tai public pothei adaptive lagbe (cookies sobar jonno noy).
        const tag = (f, kind) => ({ ...withPot(f), kind, hasAudio: kind !== 'video-only' });
        const prefMp4 = (a, b) =>
          ((/mp4|avc1|mp4a/.test(b.mimeType || '') ? 1 : 0) - (/mp4|avc1|mp4a/.test(a.mimeType || '') ? 1 : 0))
          || ((b.fps || 0) - (a.fps || 0)) || ((a.bitrate || 0) - (b.bitrate || 0));
        const dedupeByHeight = (list) => {
          const seen = new Set();
          return [...list].sort(prefMp4).filter((f) => {
            const k = String(f.height || f.itag);
            if (seen.has(k)) return false;
            seen.add(k); return true;
          }).sort((a, b) => (b.height || 0) - (a.height || 0));
        };
        const progressive = dedupeByHeight((sd.formats || [])
          .filter((f) => f.url && /^video\//.test(f.mimeType || ''))
          .map((f) => tag(f, 'video+audio')));
        const adaptiveVideo = dedupeByHeight((sd.adaptiveFormats || [])
          .filter((f) => f.url && /^video\//.test(f.mimeType || '') && (f.height || 0) > 0)
          .map((f) => tag(f, 'video-only')));
        const audioAll = (sd.adaptiveFormats || [])
          .filter((f) => f.url && /^audio\//.test(f.mimeType || ''))
          .map((f) => tag(f, 'audio'))
          .sort((a, b) => ((/^audio\/mp4/.test(b.mimeType || '') ? 1 : 0)
            - (/^audio\/mp4/.test(a.mimeType || '') ? 1 : 0))
            || ((b.bitrate || 0) - (a.bitrate || 0)));
        // Sera mp4 audio + (thakle) sera onno audio — player-er pochondo
        const audio = audioAll.filter((f, i) => i === 0
          || (f.mimeType || '').split(';')[0] !== (audioAll[0].mimeType || '').split(';')[0]).slice(0, 2);
        const formats = [...progressive, ...adaptiveVideo, ...audio];
        console.log(`[VIDEO-DOWNLOAD] direct stream resolve client=${client.name} ${pass.label} progressive=${progressive.length} videoOnly=${adaptiveVideo.length} audio=${audio.length} heights=[${[...progressive, ...adaptiveVideo].map((f) => f.height || '?').join(',')}]`);
        if (!progressive.length && !adaptiveVideo.length) {
          lastErr = new Error(`direct stream format nei (${client.name})`);
          continue;
        }
        const out = { title: vd.title || 'Mahiru', duration: Number(vd.lengthSeconds) || 0, client, formats };
        if (!progressive.length) {
          // Sound-complete adaptive (video-only+audio) age rakho,
          // tobu onno client/pass-e progressive khonja choluk
          if (!adaptiveFallback || (audio.length && !adaptiveFallback.formats.some((f) => f.kind === 'audio'))) {
            adaptiveFallback = out;
          }
          lastErr = new Error(`direct stream progressive nei, adaptive ache (${client.name})`);
          continue;
        }
        directStreamCache.set(key, { at: Date.now(), info: out });
        if (directStreamCache.size > 100) directStreamCache.delete(directStreamCache.keys().next().value);
        return out;
      } catch (e) {
        lastErr = e;
        logErr('direct stream resolve', e, `client=${client.name} ${pass.label}`);
      }
    }
  }
  if (adaptiveFallback) {
    directStreamCache.set(key, { at: Date.now(), info: adaptiveFallback });
    if (directStreamCache.size > 100) directStreamCache.delete(directStreamCache.keys().next().value);
    return adaptiveFallback;
  }
  // Innertube sob client fail (jemon datacenter bot-check
  // LOGIN_REQUIRED): yt-dlp -J fallback, cookies chara, ~35s simito.
  try {
    const out = await resolveDirectStreamYtDlp(id, poPromise, Date.now() + 35000);
    directStreamCache.set(key, { at: Date.now(), info: out });
    if (directStreamCache.size > 100) directStreamCache.delete(directStreamCache.keys().next().value);
    return out;
  } catch (e) {
    const innertubeReason = sanitizeLogReason(lastErr && lastErr.message);
    throw new Error(`direct stream resolve fail: innertube[${innertubeReason || 'unknown'}] ${sanitizeLogReason(e && e.message)}`);
  }
}

function proxyDirectStream(req, res, sendJson, info, fmt, retried) {
  const upstream = https.get(fmt.url,
    { headers: streamHeaders(info.client, req.headers && req.headers.range) }, (up) => {
      if ([301, 302, 303, 307, 308].includes(up.statusCode) && up.headers.location) {
        up.resume();
        return proxyDirectStream(req, res, sendJson, info,
          { ...fmt, url: new URL(up.headers.location, fmt.url).href }, retried);
      }
      if (up.statusCode === 403 && !retried && /[?&]pot=/.test(fmt.url || '')) {
        up.resume();
        const stripped = { ...fmt, url: fmt.url.replace(/([?&])pot=[^&]*&?/, (m, q) => (q === '?' ? '?' : '')).replace(/[?&]$/, '') };
        console.log('[VIDEO-DOWNLOAD] direct stream 403 pot shoho, pot chara retry');
        return proxyDirectStream(req, res, sendJson, info, stripped, true);
      }
      if (up.statusCode !== 200 && up.statusCode !== 206) {
        const chunks = []; let total = 0;
        up.on('data', (c) => { if (total < 2048) { chunks.push(c); total += c.length; } });
        up.on('end', () => {
          logErr('direct stream proxy', new Error(`stream HTTP ${up.statusCode} ${up.statusMessage || ''} body=${sanitizeStreamText(Buffer.concat(chunks).toString()) || '(khali)'}`));
          if (!res.headersSent) sendJson(res, 502, { ok: false, error: `direct stream HTTP ${up.statusCode}` });
          else res.destroy();
        });
        return;
      }
      const headers = {
        'Content-Type': String(fmt.mimeType || 'video/mp4').split(';')[0],
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store',
        'X-Mahiru-Title': encodeURIComponent(info.title),
        'X-Mahiru-Duration': String(info.duration || 0),
        'X-Mahiru-Height': String(fmt.height || 0),
      };
      if (up.headers['content-length']) headers['Content-Length'] = up.headers['content-length'];
      if (up.headers['content-range']) headers['Content-Range'] = up.headers['content-range'];
      res.writeHead(up.statusCode, headers);
      up.on('error', () => res.destroy());
      req.on('close', () => up.destroy());
      up.pipe(res);
    });
  upstream.on('error', (e) => {
    logErr('direct stream proxy', e);
    if (!res.headersSent) sendJson(res, 502, { ok: false, error: 'direct stream network fail' });
    else res.destroy();
  });
  upstream.setTimeout(60000, () => upstream.destroy(new Error('direct stream timeout')));
}

async function handleVideoStream(req, res, sendJson, tokenOk) {
  if (!tokenOk(req)) return sendJson(res, 401, { ok: false, error: 'unauthorized' });
  let query = {};
  try { query = Object.fromEntries(new URL(req.url, 'http://mahiru.local').searchParams); } catch {}
  const id = /^[A-Za-z0-9_-]{11}$/.test(String(query.id || ''))
    ? String(query.id) : videoIdFrom(query.url || '');
  if (!id) return sendJson(res, 400, { ok: false, error: 'video id/url nei' });
  const ownerSecret = String(process.env.YT_COOKIES_OWNER_TOKEN || '');
  const given = String((req.headers && req.headers['x-mahiru-owner-token']) || '');
  const owner = Boolean(ownerSecret) && given.length === ownerSecret.length
    && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(ownerSecret));
  await acquireEndpointSlot();
  try {
    const info = await resolveDirectStream(id, owner);
    if (query.info) {
      return sendJson(res, 200, {
        ok: true, title: info.title, duration: info.duration,
        formats: info.formats.map((f) => {
          const mimeType = String(f.mimeType || (f.kind === 'audio' ? 'audio/mp4' : 'video/mp4'));
          const codecs = ((mimeType.match(/codecs="([^"]+)"/) || [])[1] || '')
            .split(',').map((s) => s.trim()).filter(Boolean);
          const acodec = codecs.find((c) => /^(mp4a|opus|vorbis|ac-3|ec-3)/i.test(c)) || '';
          const vcodec = codecs.find((c) => /^(avc1|hev1|hvc1|vp0?9|av01)/i.test(c)) || '';
          const fps = Number(f.fps) || 0;
          return {
            label: f.kind === 'audio'
              ? `Audio${f.bitrate ? ` ${Math.round(f.bitrate / 1000)}kbps` : ''}`
              : `${f.height || 360}p${fps > 30 ? Math.round(fps) : ''}`,
            height: f.kind === 'audio' ? 0 : (f.height || 360),
            width: Number(f.width) || undefined,
            fps: fps || undefined,
            bitrate: Number(f.bitrate) || undefined,
            contentLength: Number(f.contentLength) || undefined,
            kind: f.kind || 'video+audio',
            hasAudio: f.kind !== 'video-only',
            ...(acodec ? { acodec } : {}),
            ...(vcodec ? { vcodec } : {}),
            ext: /webm/.test(mimeType) ? 'webm'
              : f.kind === 'audio' ? (/ogg|opus/.test(mimeType) ? 'opus' : 'm4a') : 'mp4',
            mimeType,
            // Phone/browser sorasori googlevideo theke anbe (owner nirdesh
            // 2026-12-20): server sudhu link dey, stream load user-er phone-e।
            // Link IP-bound hole website proxy fallback-e jabe।
            url: f.url,
          };
        }),
      });
    }
    const wantKind = ['audio', 'video-only', 'video+audio'].includes(String(query.kind || ''))
      ? String(query.kind) : '';
    const fmt = pickDirectFormat(info.formats, query.height, wantKind);
    if (!fmt) return sendJson(res, 422, { ok: false, error: 'direct stream format nei' });
    return proxyDirectStream(req, res, sendJson, info, fmt, false);
  } catch (e) {
    logErr('direct stream endpoint', e);
    if (!res.headersSent) return sendJson(res, 422, { ok: false, error: 'download failed' });
    return res.destroy();
  } finally {
    releaseEndpointSlot();
  }
}

module.exports = {
  handleVideoDownload, handleVideoStream, downloadMedia,
  _test: { acquireEndpointSlot, releaseEndpointSlot, ENDPOINT_PARALLEL_MAX: Infinity, endpointState: () => ({ active: endpointActive, waiting: 0 }), cookiesFile, videoIdFrom, invidiousFallback, innertubeDownload, cookieHeaderFromFile, inspectCookies, resolveSearchIds, extractVideoIds, extractSearchResults, rankSearchResults, streamHeaders, sanitizeStreamText, getPoTokens, getSignatureTimestamp, INNERTUBE_CLIENTS, innertubePost, probeDuration, pickDirectFormat, resolveDirectStream, parseYtDlpDirectFormats, sanitizeLogReason, DIRECT_STREAM_PUBLIC_CLIENTS },
};
