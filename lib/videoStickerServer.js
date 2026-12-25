'use strict';
/**
 * Mahiru Shiina — video sticker conversion endpoint (MSK)
 *
 * POST /video-sticker  (raw video/GIF bytes in the body)
 *   Header: x-mahiru-token: <VIDEO_STICKER_TOKEN>
 *   Returns: Telegram-ready video sticker (WebM/VP9, <=3s, 512px, <=256KB)
 *
 * Listens on the host primary port (PORT env, Altare primary 30420).
 * Without VIDEO_STICKER_TOKEN in the environment the server does not start,
 * so the endpoint can never be open to everyone by accident.
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const MAX_INPUT_BYTES = 50 * 1024 * 1024; // 50 MB upload cap
const MAX_OUTPUT_BYTES = 256 * 1024; // Telegram video sticker size cap
const CONVERT_TIMEOUT_MS = 60000;

let converting = false;
let server = null;

function tokenOk(req) {
  const expected = process.env.VIDEO_STICKER_TOKEN || '';
  if (!expected) return false;
  const given = String(req.headers['x-mahiru-token'] || '')
    || String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!given || given.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  } catch {
    return false;
  }
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, { windowsHide: true });
    let err = '';
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      reject(new Error('ffmpeg timeout'));
    }, CONVERT_TIMEOUT_MS);
    child.stderr.on('data', (chunk) => { err += chunk.toString(); });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(err.trim().split('\n').slice(-2).join(' ') || `ffmpeg exited ${code}`));
    });
  });
}

async function convertToVideoSticker(inputFile, outFile) {
  // Telegram video sticker: WebM/VP9, one side exactly 512px, other <=512,
  // <=30fps, <=3 seconds, no audio, <=256KB. Retry softer until size fits.
  const attempts = [
    { crf: 38, fps: 30 },
    { crf: 46, fps: 24 },
    { crf: 54, fps: 20 },
    { crf: 62, fps: 15 },
  ];
  let lastErr = null;
  for (const a of attempts) {
    const scale = "scale='if(gt(iw,ih),512,-2)':'if(gt(iw,ih),-2,512)':flags=lanczos";
    try {
      await runFfmpeg([
        '-y', '-hide_banner', '-loglevel', 'error',
        '-i', inputFile,
        '-t', '3',
        '-vf', `${scale},fps=${a.fps}`,
        '-an',
        '-c:v', 'libvpx-vp9',
        '-b:v', '0', '-crf', String(a.crf),
        '-deadline', 'realtime', '-cpu-used', '5',
        '-row-mt', '1',
        outFile,
      ]);
      const size = fs.statSync(outFile).size;
      if (size > 0 && size <= MAX_OUTPUT_BYTES) return size;
      lastErr = new Error(`output too large: ${size}`);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('conversion failed');
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

async function handleConvert(req, res) {
  if (!tokenOk(req)) return sendJson(res, 401, { ok: false, error: 'unauthorized' });
  if (converting) return sendJson(res, 429, { ok: false, error: 'busy, try again' });

  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_INPUT_BYTES) {
      req.destroy();
      return sendJson(res, 413, { ok: false, error: 'file too large (max 50MB)' });
    }
    chunks.push(chunk);
  }
  if (!total) return sendJson(res, 400, { ok: false, error: 'empty body' });

  converting = true;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-vsticker-'));
  const inputFile = path.join(dir, 'input.bin');
  const outFile = path.join(dir, 'sticker.webm');
  try {
    fs.writeFileSync(inputFile, Buffer.concat(chunks));
    await convertToVideoSticker(inputFile, outFile);
    const data = fs.readFileSync(outFile);
    res.writeHead(200, {
      'Content-Type': 'video/webm',
      'Content-Length': data.length,
      'Content-Disposition': 'attachment; filename="mahiru-video-sticker.webm"',
    });
    res.end(data);
  } catch (e) {
    sendJson(res, 422, { ok: false, error: 'conversion failed' });
  } finally {
    converting = false;
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

function startVideoStickerServer() {
  if (server) return server;
  // Primary port ektai: video sticker + watchdog callback eki
  // server-e (Msk 2026-12-18). Jekono ekta chalu thaklei server uthbe.
  if (!process.env.VIDEO_STICKER_TOKEN && !process.env.WATCHDOG_WEBHOOK_URL) {
    console.log('[VSTICKER] VIDEO_STICKER_TOKEN set nei, endpoint bondho thaklo');
    return null;
  }
  const port = Number(process.env.SERVER_PORT || process.env.PORT || 30420);
  server = http.createServer((req, res) => {
    const url = String(req.url || '').split('?')[0];
    if (req.method === 'GET' && url === '/health') return sendJson(res, 200, { ok: true });
    if (url.startsWith('/watchdog-callback/') || url.startsWith('/watchdog-file/')) {
      // watchdogBridge file na thakle require sync throw kore puro
      // process-e uncaught exception hoto; ekhane dhore 404 dao.
      let bridge = null;
      try { bridge = require('./watchdogBridge'); } catch (e) {
        console.log('[VSTICKER] watchdogBridge pawa jayni:', e.message);
        return sendJson(res, 404, { ok: false, error: 'not found' });
      }
      bridge.handleHttp(req, res, url)
        .then((handled) => { if (!handled) sendJson(res, 404, { ok: false, error: 'not found' }); })
        .catch(() => { try { sendJson(res, 500, { ok: false, error: 'server error' }); } catch {} });
      return;
    }
    if (req.method === 'GET' && url === '/video-stream') {
      require('./videoDownload').handleVideoStream(req, res, sendJson, tokenOk)
        .catch(() => { try { sendJson(res, 500, { ok: false, error: 'server error' }); } catch {} });
      return;
    }
    if (req.method === 'POST' && url === '/video-download') {
      require('./videoDownload').handleVideoDownload(req, res, sendJson, tokenOk)
        .catch(() => { try { sendJson(res, 500, { ok: false, error: 'server error' }); } catch {} });
      return;
    }
    if (req.method === 'POST' && url === '/mtproto-send') {
      // @Mahiru_shiina1Bot /video + /play boro file MTProto pothe
      // (MSK 2026-12-25); auth eki VIDEO_STICKER_TOKEN.
      require('./mtprotoSender').handleMtprotoSend(req, res, sendJson, tokenOk)
        .catch(() => { try { sendJson(res, 500, { ok: false, error: 'server error' }); } catch {} });
      return;
    }
    if (req.method === 'POST' && url === '/video-sticker') {
      handleConvert(req, res).catch(() => {
        try { sendJson(res, 500, { ok: false, error: 'server error' }); } catch {}
      });
      return;
    }
    sendJson(res, 404, { ok: false, error: 'not found' });
  });
  server.on('error', (e) => console.log('[VSTICKER] server error (Mahiru unaffected):', e.message));
  server.listen(port, () => console.log(`[VSTICKER] video sticker endpoint port ${port}-e cholche`));
  return server;
}

module.exports = { startVideoStickerServer, convertToVideoSticker };
