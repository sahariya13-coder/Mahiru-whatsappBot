'use strict';
/**
 * Mahiru Shiina — nijer video/audio download endpoint (MSK)
 * POST /video-download  { url | query, type: "video" | "audio" }
 * Header: x-mahiru-token: <VIDEO_STICKER_TOKEN> (eki token)
 * Returns: file bytes, header-e X-Mahiru-Title / X-Mahiru-Duration
 * Free public API bondho hoye jay bole nijer Altare server-e yt-dlp diye download.
 * yt-dlp na thakle data/yt-pylibs-e nije install kore nebe.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const MAX_BYTES = 50 * 1024 * 1024;
const PYLIBS = path.join(process.cwd(), 'data', 'yt-pylibs');
let busy = false;
let installPromise = null;

function run(cmd, args, env, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true, env: { ...process.env, ...(env || {}) } });
    let out = ''; let err = '';
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} reject(new Error('timeout')); }, timeoutMs || 180000);
    child.stdout.on('data', (c) => { out += c.toString(); });
    child.stderr.on('data', (c) => { err += c.toString(); });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error((err || out).trim().split('\n').slice(-2).join(' ') || `exit ${code}`));
    });
  });
}

async function ensureYtDlp() {
  const env = { PYTHONPATH: PYLIBS };
  try { await run('python3', ['-m', 'yt_dlp', '--version'], env, 30000); return env; } catch {}
  if (!installPromise) {
    installPromise = (async () => {
      fs.mkdirSync(PYLIBS, { recursive: true });
      await run('python3', ['-m', 'pip', 'install', '--target', PYLIBS, '-q', 'yt-dlp'], {}, 300000);
    })().finally(() => { installPromise = null; });
  }
  await installPromise;
  return env;
}

async function downloadMedia(input, type) {
  const text = String(input || '').trim();
  if (!text) throw new Error('url/query nei');
  const target = /youtube\.com|youtu\.be/i.test(text) ? text : `ytsearch1:${text}`;
  const env = await ensureYtDlp();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-vdl-'));
  try {
    const fmt = type === 'audio'
      ? 'bestaudio[ext=m4a]/bestaudio'
      : 'best[height<=720][ext=mp4]/best[height<=720]/bv*[height<=720]+ba/bv*+ba/best';
    const out = await run('python3', [
      '-m', 'yt_dlp', '--no-warnings', '--no-playlist', '--no-simulate',
      '-f', fmt, '--max-filesize', '50M',
      '--print', '%(title)s\t%(duration)s',
      '-o', path.join(dir, 'media.%(ext)s'),
      target,
    ], env, 300000);
    const [title, duration] = String(out).trim().split('\n').pop().split('\t');
    const file = fs.readdirSync(dir).map((f) => path.join(dir, f))
      .sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];
    if (!file) throw new Error('download hoyni');
    const data = fs.readFileSync(file);
    if (!data.length || data.length > MAX_BYTES) throw new Error('file 50MB-er beshi');
    return { data, title: title || 'Mahiru', duration: Number(duration) || 0, mime: type === 'audio' ? 'audio/mp4' : 'video/mp4' };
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
  busy = true;
  try {
    const out = await downloadMedia(body.url || body.query, type);
    res.writeHead(200, {
      'Content-Type': out.mime,
      'Content-Length': out.data.length,
      'X-Mahiru-Title': encodeURIComponent(out.title),
      'X-Mahiru-Duration': String(out.duration),
      'Content-Disposition': `attachment; filename="mahiru.${type === 'audio' ? 'm4a' : 'mp4'}"`,
    });
    res.end(out.data);
  } catch (e) {
    sendJson(res, 422, { ok: false, error: String(e.message || 'download failed').slice(0, 200) });
  } finally { busy = false; }
}

module.exports = { handleVideoDownload, downloadMedia };
