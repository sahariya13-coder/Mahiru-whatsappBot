const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const axios = require('axios');

function looksLikeMedia(buf) {
  if (!buf || buf.length < 16) return false;
  if (buf.slice(4, 8).toString('ascii') === 'ftyp') return true;
  return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
}

// Prottek ffmpeg job-er nijer timeout (Msk 2026-12-22): age
// timeout chilo na, re-encode atke card 92%-e jome thakto.
// Somoy par hoile process mere error — loading card-e error asbe,
// parallel onno job atkabe na.
const FFMPEG_TIMEOUT_MS = 6 * 60 * 1000;
const INSPECT_TIMEOUT_MS = 60 * 1000;
function runFfmpeg(args, timeoutMs = FFMPEG_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, { windowsHide: true });
    let err = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill('SIGKILL'); } catch {}
      reject(new Error('Video processing timeout (' + Math.round(timeoutMs / 1000) + 's)'));
    }, timeoutMs);
    timer.unref?.();
    child.stderr.on('data', (chunk) => {
      err = (err + chunk.toString()).slice(-4000);
    });
    child.on('error', (e) => {
      if (settled) return;
      settled = true; clearTimeout(timer); reject(e);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(err.trim().split('\n').slice(-2).join(' ') || `ffmpeg exited ${code}`));
    });
  });
}

function inspectMedia(file) {
  return new Promise((resolve) => {
    const child = spawn('ffmpeg', ['-hide_banner', '-i', file], { windowsHide: true });
    let err = '';
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; clearTimeout(timer); resolve(v); } };
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      done({ video: '', audio: '', height: 0, duration: 0 });
    }, INSPECT_TIMEOUT_MS);
    timer.unref?.();
    child.stderr.on('data', (chunk) => {
      err = (err + chunk.toString()).slice(-8000);
    });
    child.on('error', () => done({ video: '', audio: '', height: 0, duration: 0 }));
    child.on('close', () => {
      const video = /Stream #\d+:\d+.*Video:\s*([a-z0-9]+)/i.exec(err)?.[1]?.toLowerCase() || '';
      const audio = /Stream #\d+:\d+.*Audio:\s*([a-z0-9]+)/i.exec(err)?.[1]?.toLowerCase() || '';
      const size = /Video:.*?(\d{2,5})x(\d{2,5})/i.exec(err);
      const dur = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(err);
      done({ video, audio, height: size ? Number(size[2]) : 0,
        duration: dur ? Number(dur[1]) * 3600 + Number(dur[2]) * 60 + Number(dur[3]) : 0 });
    });
  });
}

async function toWhatsAppMp4(input, output, audioInput = null) {
  const info = await inspectMedia(input);
  // Video stream-ই নাই (audio-only MP3/M4A) হইলে black video যাইবো —
  // reject, caller পরের candidate/provider try করবো (Msk 2026-12-16)
  if (!info.video) throw new Error('Download has no video stream (audio-only)');
  const h264 = info.video === 'h264';
  const muxAudio = Boolean(audioInput && !info.audio);
  const aac = !info.audio || info.audio === 'aac';
  // Height cap 720p (Msk 2026-12-22): 1080p+ ashle namiye ano,
  // naile file boro hoye document hoye jay.
  const needScale = info.height > 720;

  if (h264 && aac && !muxAudio && !needScale) {
    await runFfmpeg(['-y', '-i', input, '-c', 'copy', '-movflags', '+faststart', output]);
    return;
  }

  const args = ['-y', '-i', input];
  if (muxAudio) args.push('-i', audioInput, '-map', '0:v:0', '-map', '1:a:0');
  if (!h264 || needScale) {
    args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-pix_fmt', 'yuv420p');
    if (needScale) args.push('-vf', "scale=-2:'min(720,ih)'");
  } else {
    args.push('-c:v', 'copy');
  }
  if (muxAudio) args.push('-c:a', 'aac', '-b:a', '192k', '-shortest');
  else if (info.audio && !aac) args.push('-c:a', 'aac', '-b:a', '192k');
  else if (info.audio) args.push('-c:a', 'copy');
  else args.push('-an');
  args.push('-movflags', '+faststart', output);
  await runFfmpeg(args);
}


function probeDuration(file) {
  return new Promise((resolve) => {
    const child = spawn('ffmpeg', ['-hide_banner', '-i', file], { windowsHide: true });
    let err = '';
    child.stderr.on('data', (c) => { err += c.toString(); });
    child.on('close', () => {
      const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(err);
      resolve(m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0);
    });
    child.on('error', () => resolve(0));
  });
}

// Boro video compress kore playable (Msk 2026-12-22): 64MB-er
// beshi hoile document na pathiye ei compress-e 720p (lomba
// video hoile 480p) kore limit-er bhitore ana hoy. File-ta
// `output` path-ei in-place chhoto hoy, final size return kore.
async function compressForWhatsApp(input, output) {
  const LIMIT = 64 * 1024 * 1024;
  if (fs.statSync(output).size <= LIMIT) return fs.statSync(output).size;
  const duration = await probeDuration(output);
  const maxHeight = duration >= 600 ? 480 : 720;
  const vf = "scale=-2:'min(" + maxHeight + ",ih)'";
  for (const targetMB of [55, 40]) {
    const targetBytes = targetMB * 1024 * 1024;
    const totalKbps = duration > 0 ? Math.max(200, Math.floor((targetBytes * 8) / duration / 1000)) : 800;
    const audioKbps = totalKbps > 600 ? 160 : totalKbps > 400 ? 128 : 96;
    const videoKbps = Math.max(120, totalKbps - audioKbps);
    const tmp = output + '.small.mp4';
    const passlog = output + '.passlog';
    try {
      await runFfmpeg(['-y', '-i', output, '-map', '0:v:0', '-vf', vf, '-c:v', 'libx264',
        '-preset', 'ultrafast', '-b:v', videoKbps + 'k',
        '-maxrate', Math.floor(videoKbps * 1.5) + 'k', '-bufsize', (videoKbps * 3) + 'k',
        '-pix_fmt', 'yuv420p', '-pass', '1', '-passlogfile', passlog, '-an', '-f', 'null', '/dev/null']);
      await runFfmpeg(['-y', '-i', output, '-map', '0:v:0', '-map', '0:a?',
        '-vf', vf, '-c:v', 'libx264', '-preset', 'ultrafast',
        '-b:v', videoKbps + 'k', '-maxrate', Math.floor(videoKbps * 1.5) + 'k',
        '-bufsize', (videoKbps * 3) + 'k', '-pix_fmt', 'yuv420p',
        '-pass', '2', '-passlogfile', passlog,
        '-c:a', 'aac', '-b:a', audioKbps + 'k', '-movflags', '+faststart', tmp]);
    } finally {
      for (const f of [passlog + '-0.log', passlog + '-0.log.mbtree']) { try { fs.unlinkSync(f); } catch {} }
    }
    if (fs.existsSync(tmp) && fs.statSync(tmp).size) fs.renameSync(tmp, output);
    if (fs.statSync(output).size <= LIMIT) break;
  }
  return fs.statSync(output).size;
}

/** File-ta playable kina nishchit koro: height 720p-er beshi
 *  hoile namiye ano, 64MB-er beshi hoile compress — document
 *  pathano hobe na (Msk 2026-12-22). Final size return kore;
 *  limit-e na dhukle error, caller error card dekhabe. */
async function ensurePlayableVideo(filePath) {
  const LIMIT = 64 * 1024 * 1024;
  let size = fs.statSync(filePath).size;
  const info = await inspectMedia(filePath);
  if (!info.video) throw new Error('Download has no video stream (audio-only)');
  if (size > LIMIT) {
    size = await compressForWhatsApp(filePath, filePath);
  } else if (info.height > 720) {
    const tmp = filePath + '.720.mp4';
    await runFfmpeg(['-y', '-i', filePath, '-map', '0:v:0', '-map', '0:a?',
      '-vf', "scale=-2:'min(720,ih)'", '-c:v', 'libx264', '-preset', 'ultrafast',
      '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k',
      '-movflags', '+faststart', tmp]);
    fs.renameSync(tmp, filePath);
    size = fs.statSync(filePath).size;
    if (size > LIMIT) size = await compressForWhatsApp(filePath, filePath);
  }
  if (size > LIMIT) throw new Error('Video compress koreo 64MB limit-e dhuklo na');
  return size;
}

/**
 * Download a video URL (stream), remux/convert for WhatsApp,
 * return {path,size,cleanup}. Height 720p cap, 64MB-er beshi
 * hoile compress kore playable — document na (Msk 2026-12-22).
 */
async function fetchWhatsAppVideoFile(videoUrl, headers = {}, options = {}) {
  const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const input = path.join(os.tmpdir(), `wa-${stamp}.mp4`);
  const output = path.join(os.tmpdir(), `wa-${stamp}-out.mp4`);
  const audioInput = path.join(os.tmpdir(), `wa-${stamp}-audio`);
  const cleanup = () => { for (const f of [input, output, audioInput]) { try { fs.unlinkSync(f); } catch {} } };
  try {
    const fileRule = require('./fileRule');
    const dl = await fileRule.downloadToTemp(videoUrl, {
      timeout: options.timeoutMs || 6 * 60 * 1000,
      onProgress: (b, total) => options.onProgress?.(b, total, 'video'),
      fileName: 'video.mp4',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Accept: 'video/mp4,video/*,*/*;q=0.9,*/*;q=0.8',
        'Accept-Encoding': 'identity', ...headers,
      },
    });
    try { fs.renameSync(dl.path, input); } catch { fs.copyFileSync(dl.path, input); }
    dl.cleanup();
    const head = Buffer.alloc(16);
    const fd = fs.openSync(input, 'r'); fs.readSync(fd, head, 0, 16, 0); fs.closeSync(fd);
    if (!looksLikeMedia(head)) throw new Error('Download was not a video file');
    // Video-only format হইলে আলাদা audio track mux — নাইলে sound
    // ছাড়া video যাইবো (YouTube adaptive format এমনই)
    let audioPath = null;
    if (options.audioUrl) {
      const adl = await fileRule.downloadToTemp(options.audioUrl, {
        timeout: options.timeoutMs || 6 * 60 * 1000,
        onProgress: (b, total) => options.onProgress?.(b, total, 'audio'),
        fileName: 'audio.m4a',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Accept-Encoding': 'identity', ...headers,
        },
      });
      try { fs.renameSync(adl.path, audioInput); } catch { fs.copyFileSync(adl.path, audioInput); }
      adl.cleanup();
      audioPath = audioInput;
    }
    try { options.onStage?.(92); } catch {}
    await toWhatsAppMp4(input, output, audioPath);
    const outInfo = await inspectMedia(output);
    if (!outInfo.video) throw new Error('Converted file has no video stream');
    if (fs.statSync(output).size > fileRule.WA_MAX_BYTES)
      throw new Error('file-too-big:' + fileRule.fmtSize(fs.statSync(output).size));
    // 64MB-er beshi hoile compress kore playable, document na
    const size = await ensurePlayableVideo(output);
    return { path: output, size, cleanup };
  } catch (e) { cleanup(); throw e; }
}

/** Purano buffer API (chhoto video-r jonno rakha). */
async function fetchWhatsAppVideo(videoUrl, headers = {}) {
  const f = await fetchWhatsAppVideoFile(videoUrl, headers);
  try { return fs.readFileSync(f.path); } finally { f.cleanup(); }
}

async function downloadBuffer(url, headers = {}) {
  const { data } = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 180000,
    maxRedirects: 5,
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept-Encoding': 'identity',
      ...headers,
    },
  });
  return Buffer.from(data);
}

/**
 * Build a WhatsApp MP4 from TikTok photo-mode images (+ optional audio).
 * TikTok plays these as video; CDN only gives stills + mp3.
 */
async function slideshowToWhatsAppVideo(imageUrls, audioUrl = null, headers = {}) {
  if (!imageUrls?.length) throw new Error('No images for slideshow');

  const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const dir = path.join(os.tmpdir(), `ttslide-${stamp}`);
  const output = path.join(os.tmpdir(), `ttslide-${stamp}.mp4`);
  const files = [];

  try {
    fs.mkdirSync(dir, { recursive: true });

    for (let i = 0; i < imageUrls.length; i++) {
      const buf = await downloadBuffer(imageUrls[i], headers);
      const imgPath = path.join(dir, `img-${i}.jpg`);
      fs.writeFileSync(imgPath, buf);
      files.push(imgPath);
    }

    let audioPath = null;
    if (audioUrl) {
      try {
        const abuf = await downloadBuffer(audioUrl, headers);
        audioPath = path.join(dir, 'audio.mp3');
        fs.writeFileSync(audioPath, abuf);
      } catch {
        audioPath = null;
      }
    }

    const perImage = audioPath ? Math.max(2, 3) : 3;
    // Single image: loop still + audio (TikTok photo post)
    if (files.length === 1) {
      const args = ['-y', '-loop', '1', '-i', files[0]];
      if (audioPath) args.push('-i', audioPath);
      args.push(
        '-c:v', 'libx264',
        '-tune', 'stillimage',
        '-pix_fmt', 'yuv420p',
        '-vf', 'scale=720:-2:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2',
        '-r', '30'
      );
      if (audioPath) {
        args.push('-c:a', 'aac', '-b:a', '192k', '-shortest');
      } else {
        args.push('-t', String(perImage), '-an');
      }
      args.push('-movflags', '+faststart', output);
      await runFfmpeg(args);
    } else {
      // Multi-image slideshow
      const listPath = path.join(dir, 'list.txt');
      const listBody = files
        .map((f) => `file '${f.replace(/\\/g, '/')}'\nduration ${perImage}`)
        .concat(`file '${files[files.length - 1].replace(/\\/g, '/')}'`)
        .join('\n');
      fs.writeFileSync(listPath, listBody);

      const slideOut = path.join(dir, 'slides.mp4');
      await runFfmpeg([
        '-y',
        '-f', 'concat',
        '-safe', '0',
        '-i', listPath,
        '-vf', 'scale=720:-2:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2,format=yuv420p',
        '-r', '30',
        '-c:v', 'libx264',
        '-preset', 'ultrafast',
        '-movflags', '+faststart',
        slideOut,
      ]);

      if (audioPath) {
        await runFfmpeg([
          '-y',
          '-i', slideOut,
          '-i', audioPath,
          '-c:v', 'copy',
          '-c:a', 'aac',
          '-b:a', '128k',
          '-shortest',
          '-movflags', '+faststart',
          output,
        ]);
      } else {
        fs.copyFileSync(slideOut, output);
      }
    }

    const video = fs.readFileSync(output);
    if (!looksLikeMedia(video)) throw new Error('Slideshow render failed');
    return video;
  } finally {
    try {
      if (fs.existsSync(output)) fs.unlinkSync(output);
    } catch {}
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
}

module.exports = { fetchWhatsAppVideoFile, runFfmpeg, inspectMedia,
  compressForWhatsApp, ensurePlayableVideo,
  FFMPEG_TIMEOUT_MS, INSPECT_TIMEOUT_MS,
  looksLikeMedia,
  toWhatsAppMp4,
  fetchWhatsAppVideo,
  slideshowToWhatsAppVideo,
};
