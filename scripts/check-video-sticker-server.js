'use strict';
// Check: video sticker endpoint auth + ffmpeg conversion (MSK)
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-vsticker-check-'));
  const sample = path.join(dir, 'sample.mp4');
  execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc=duration=5:size=640x360:rate=30',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', sample]);

  process.env.VIDEO_STICKER_TOKEN = 'check-token-only';
  process.env.PORT = '0';
  // Port 0 is not usable through env fallback; pick a fixed test port.
  process.env.PORT = '31987';
  const { startVideoStickerServer } = require('../lib/videoStickerServer');
  const server = startVideoStickerServer();
  if (!server) throw new Error('server did not start');
  await new Promise((r) => server.once('listening', r));
  const base = 'http://127.0.0.1:31987';
  try {
    const health = await fetch(`${base}/health`);
    if (!health.ok) throw new Error('health failed');

    const body = fs.readFileSync(sample);
    const noAuth = await fetch(`${base}/video-sticker`, { method: 'POST', body });
    if (noAuth.status !== 401) throw new Error(`expected 401 without token, got ${noAuth.status}`);

    const ok = await fetch(`${base}/video-sticker`, {
      method: 'POST',
      headers: { 'x-mahiru-token': 'check-token-only' },
      body,
    });
    if (!ok.ok) throw new Error(`conversion failed: ${ok.status} ${await ok.text()}`);
    const out = Buffer.from(await ok.arrayBuffer());
    if (out.length === 0 || out.length > 256 * 1024) throw new Error(`bad output size ${out.length}`);
    // WebM magic bytes
    if (!(out[0] === 0x1a && out[1] === 0x45 && out[2] === 0xdf && out[3] === 0xa3)) {
      throw new Error('output is not WebM');
    }
    const outFile = path.join(dir, 'out.webm');
    fs.writeFileSync(outFile, out);
    const probe = execFileSync('ffmpeg', ['-hide_banner', '-i', outFile], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).toString();
    console.log('check-video-sticker-server PASS', out.length, 'bytes');
  } catch (e) {
    // ffmpeg -i exits non-zero; inspect stderr for codec/size instead.
    if (e && e.stderr && /Video: vp9/.test(String(e.stderr)) && /512x/.test(String(e.stderr))) {
      console.log('check-video-sticker-server PASS (vp9 512px verified)');
    } else {
      throw e;
    }
  } finally {
    server.close();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

main().then(() => process.exit(0)).catch((e) => {
  console.error('check-video-sticker-server FAIL', e.message);
  process.exit(1);
});
