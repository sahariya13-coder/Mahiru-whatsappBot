'use strict';
/**
 * Mahiru Shiina — nijer video/audio download endpoint (MSK)
 * POST /video-download  { url | query, type: "video" | "audio" }
 * Header: x-mahiru-token: <VIDEO_STICKER_TOKEN> (eki token)
 * Returns: file bytes, header-e X-Mahiru-Title / X-Mahiru-Duration
 * Free public API bondho hoye jay bole nijer Altare server-e yt-dlp diye download.
 * yt-dlp na thakle data/yt-pylibs-e nije install kore nebe.
 * Fail hoile console log-e exact error, response JSON-eo error detail thakbe.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const MAX_BYTES = 50 * 1024 * 1024;
const PYLIBS = path.join(process.cwd(), 'data', 'yt-pylibs');
let busy = false;
let installPromise = null;

function logErr(stage, e, extra) {
  const msg = String((e && e.message) || e || 'unknown error');
  console.error(`[VIDEO-DOWNLOAD] ${stage} fail${extra ? ` (${extra})` : ''}: ${msg}`);
  return msg;
}

function run(cmd, args, env, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true, env: { ...process.env, ...(env || {}) } });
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

async function ensureYtDlp() {
  const env = pyEnv();
  try { await run('python3', ['-m', 'yt_dlp', '--version'], env, 30000); return env; } catch (e) {
    logErr('yt-dlp check', e, 'install chesta hobe');
  }
  if (!installPromise) {
    installPromise = (async () => {
      fs.mkdirSync(PYLIBS, { recursive: true });
      // yt-dlp[default] = YouTube JS challenge script shoho; na hoile shudhu yt-dlp
      const tries = [
        ['python3', ['-m', 'pip', 'install', '--target', PYLIBS, '--upgrade', '-q', 'yt-dlp[default]']],
        ['python3', ['-m', 'pip', 'install', '--target', PYLIBS, '--upgrade', '-q', '--break-system-packages', 'yt-dlp[default]']],
        ['pip3', ['install', '--target', PYLIBS, '--upgrade', '-q', 'yt-dlp']],
        ['python3', ['-m', 'ensurepip', '--upgrade']],
      ];
      let lastErr = null;
      for (const [cmd, args] of tries) {
        try {
          await run(cmd, args, {}, 300000);
          await run('python3', ['-m', 'yt_dlp', '--version'], env, 30000);
          console.log('[VIDEO-DOWNLOAD] yt-dlp install hoyeche');
          return;
        } catch (e) { lastErr = e; logErr('yt-dlp install', e, cmd); }
      }
      throw new Error(`yt-dlp install hoyni: ${String(lastErr && lastErr.message || lastErr).slice(0, 300)}`);
    })().finally(() => { installPromise = null; });
  }
  await installPromise;
  return env;
}

async function downloadMedia(input, type) {
  const text = String(input || '').trim();
  if (!text) throw new Error('url/query nei');
  const isUrl = /^https?:\/\//i.test(text);
  const target = isUrl ? text : `ytsearch1:${text}`;
  const env = await ensureYtDlp();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-vdl-'));
  try {
    const fmts = type === 'audio'
      ? ['bestaudio[ext=m4a]/bestaudio', 'bestaudio/best', 'worstaudio/worst']
      : ['best[height<=720][ext=mp4]/best[height<=720]/bv*[height<=720]+ba/bv*+ba/best',
         'best[ext=mp4]/best', 'best/worst'];
    // YouTube JS challenge-e node runtime lage; android client fallback-o thakbe.
    // Server-e CA bundle na thakle SSL fail hoy, tai shesh chesta cert check chara.
    const attempts = [
      { client: null, noCert: false },
      { client: null, noCert: true },
      { client: 'youtube:player_client=android,web', noCert: true },
      { client: 'youtube:player_client=tv,mweb,web', noCert: true },
    ];
    let lastErr = null;
    for (const { client, noCert } of attempts) {
      for (const fmt of fmts) {
        try {
          const args = [
            '-m', 'yt_dlp', '--no-warnings', '--no-playlist', '--no-simulate',
            '--js-runtimes', `node:${process.execPath}`,
            '-f', fmt, '--max-filesize', '50M',
            '--print', '%(title)s\t%(duration)s',
            '-o', path.join(dir, 'media.%(ext)s'),
          ];
          if (client) args.push('--extractor-args', client);
          if (noCert) args.push('--no-check-certificates');
          args.push(target);
          const out = await run('python3', args, env, 150000);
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
          logErr('download', e, `type=${type} fmt=${fmt}${client ? ` client=${client}` : ''}${noCert ? ' noCert' : ''} target=${isUrl ? 'url' : 'search'}`);
          // porer chesta-r age ordhek file muche feli
          for (const f of fs.readdirSync(dir)) { try { fs.rmSync(path.join(dir, f), { force: true }); } catch {} }
          // format-er somossa na hoile onno fmt diye labh nai, porer attempt-e jai
          if (!/format|merge|ffmpeg|postprocess/i.test(String(e.message || ''))) break;
        }
      }
    }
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
    const detail = logErr('endpoint', e, `type=${type}`);
    sendJson(res, 422, { ok: false, error: detail.slice(0, 500) });
  } finally { busy = false; }
}

module.exports = { handleVideoDownload, downloadMedia };
