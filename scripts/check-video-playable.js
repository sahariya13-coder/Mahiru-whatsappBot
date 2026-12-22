'use strict';
/** 🎬 .video playable test (Msk 2026-12-22): quality সর্বোচ্চ
 *  720p, লম্বা video হইলে 480p আগে; size মেপে 64MB-র বড়
 *  candidate download না; সবই বড় হইলে compress কইরা playable
 *  video, document না. Screenshot case: 91MB document হইছিল. */
const assert = require('assert');
const fr = require('../lib/fileRule');
const vf = require('../lib/videoFormat');

const MB = 1024 * 1024;
const fmt = (height, mb, extra = {}) => ({
  url: 'https://x/' + height + '.mp4', kind: 'video', ext: 'mp4',
  qualityLabel: height + 'p', height,
  ...(mb ? { contentLength: String(mb * MB) } : {}), ...extra,
});

// Height cap 720p: 1080p candidate-i na, 720p playable
let formats = [fmt(1080, 71), fmt(720, 40), fmt(480, 20)];
assert.strictEqual(vf.pickVideoFormat(formats).height, 720, '720p cap, limit-e dhoke');
assert.deepStrictEqual(vf.videoCandidates(formats).map(f => f.height), [720, 480],
  '1080p candidate list-e nai');

// 1080p limit-e dhukleo cap 720p-i (Msk 2026-12-22)
formats = [fmt(1080, 40), fmt(720, 25)];
assert.strictEqual(vf.pickVideoFormat(formats).height, 720, 'fit hoileo 720p cap');

// Shob-i 720p-er beshi hoile chhoto height age (compress-e nambe)
formats = [fmt(2160, 300), fmt(1080, 90)];
assert.deepStrictEqual(vf.videoCandidates(formats).map(f => f.height), [1080, 2160],
  'shob tall hoile chhoto height age');

// Lomba video (10 minute+) hoile 480p age
formats = [fmt(720, 0, { approxDurationMs: 900000 }), fmt(480, 0, { approxDurationMs: 900000 })];
assert.strictEqual(vf.videoCandidates(formats)[0].height, 480, 'lomba video-te 480p age');
assert.strictEqual(vf.pickVideoFormat(formats).height, 480, 'lomba video pick 480p');

// Size অজানা হইলে 720p (ভালো quality, সাধারণত limit-এ ঢোকে)
formats = [fmt(2160), fmt(1080), fmt(720), fmt(480)];
assert.strictEqual(vf.pickVideoFormat(formats).height, 720, 'size ojana hoile 720p');

// সবই limit-এর বাইরে হইলে সবচেয়ে ছোট size-এরটা (compress হইবো)
formats = [fmt(720, 200), fmt(480, 90)];
assert.strictEqual(vf.pickVideoFormat(formats).height, 480, 'sob boro hoile chhoto size compress');
assert.ok(fr.waContent({ buffer: Buffer.alloc(1), size: 200 * MB, mime: 'video/mp4', fileName: 'v.mp4' }).document,
  'limit par hoile document file');
assert.ok(fr.waContent({ buffer: Buffer.alloc(1), size: 40 * MB, mime: 'video/mp4', fileName: 'v.mp4' }).video,
  'limit-er bhitore playable video');

// Video-only (sound নাই) 1080-র চেয়ে sound-সহ 720 ভালো
formats = [fmt(1080, 40, { videoOnly: true }), fmt(720, 40)];
assert.strictEqual(vf.pickVideoFormat(formats).height, 720, 'sound-soho age');

// Size string / bitrate হিসাব
assert.strictEqual(vf.formatSizeBytes({ size: '71 MB' }), 71 * MB);
assert.strictEqual(vf.formatSizeBytes({ bitrate: 8000000, approxDurationMs: 60000 }), 60000000);
assert.strictEqual(vf.formatSizeBytes({}), 0);

// একই height-এর অন্য host fallback থাকে, HLS আর 2GB+ বাদ
formats = [
  { url: 'https://www.snapyt.app/dl/360', label: '360p MP4', kind: 'video+audio', size: '' },
  { url: 'https://piped-proxy.ducks.party/dl/360', label: '360p', quality: '360p', mimeType: 'video/mp4', height: 360 },
  { url: 'https://player.odycdn.com/hls.m3u8', label: 'LBRY HLS', mimeType: 'application/x-mpegurl', kind: 'video+audio' },
  { url: 'https://player.odycdn.com/big.mp4', label: 'LBRY', mimeType: 'video/mp4', kind: 'video+audio', contentLength: String(11 * 1024 * MB) },
];
assert.strictEqual(vf.videoCandidates(formats).length, 2, 'same-height fallback, HLS+2GB bad');

// Snapyt parse (Msk-এর দেওয়া file-এর format)
const snapyt = require('../lib/snapyt');
const html = '<title>Test Video</title>' +
  '<option value="18" data-label="360p MP4" data-size="11.3 MB" data-kind="video+audio" data-force="https://www.snapyt.app/dl?a=1&amp;b=2">360p</option>' +
  '<option value="22" data-label="720p MP4" data-size="40 MB" data-kind="video+audio" data-force="https://www.snapyt.app/dl720">720p</option>' +
  '<option value="140" data-label="Audio" data-size="3 MB" data-kind="audio" data-force="https://www.snapyt.app/dla">Audio</option>';
const parsed = snapyt.parseFormats(html);
assert.strictEqual(parsed.length, 3);
assert.strictEqual(parsed[0].label, '360p MP4');
assert.ok(parsed[0].url.includes('/api/download?url='), 'snapyt link proxy diya');
assert.strictEqual(snapyt.parseTitle(html), 'Test Video');
assert.strictEqual(vf.pickVideoFormat(parsed).label, '720p MP4', 'snapyt 720 limit-e playable');


// Black video case (Msk 2026-12-16 live): Mahiru API audio-only
// MP3-রে mimeType video/mp4 বইলা দেয়, আগের candidate list-এ
// MP3-ই প্রথমে আইসা black video + sound যাইতো. এখন audio-only
// বাদ, video-only candidate আগে, size-এ ≈ চিহ্নও parse হয়.
formats = [
  { url: 'https://x/mp3', label: 'MP3 · 320 kbps', kind: 'audio-only', ext: 'mp4', mimeType: 'video/mp4', size: '≈ 6.37 MB' },
  { url: 'https://x/720', label: '720p MP4', kind: 'video-only', ext: 'mp4', mimeType: 'video/mp4', size: '22.23 MB' },
  { url: 'https://x/1080av1', label: '1080p MP4 (AV1)', kind: 'video-only', ext: 'mp4', mimeType: 'video/mp4', size: '30.26 MB' },
];
assert.strictEqual(vf.isAudioOnlyFormat(formats[0]), true, 'MP3 audio-only dhora');
assert.strictEqual(vf.videoCandidates(formats)[0].label, '720p MP4', 'audio-only candidate na, h264 age');
assert.ok(Math.abs(vf.formatSizeBytes(formats[0]) - 6.37 * MB) < MB * 0.01, 'approx size parse');

// Video stream নাই এমন file (audio-only) convert-এ reject —
// black video আর যাইবো না, caller পরের candidate try করবো.
// Video-only + আলাদা audio mux হইলে output-এ দুই stream-ই থাকে.
(async () => {
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const { execFileSync } = require('child_process');
  // CI npm install ছাড়া চলে — axios stub
  const Module = require('module');
  const origLoad = Module._load;
  Module._load = function (req, ...a) {
    if (req === 'axios') return { get: async () => { throw new Error('stub'); },
      create: () => ({ get: async () => { throw new Error('stub'); } }) };
    return origLoad.call(this, req, ...a);
  };
  let wa;
  try { wa = require('../lib/waVideo'); } finally { Module._load = origLoad; }
  // ffmpeg na thakle (CI runner-e age chilo na, spawnSync ENOENT-e
  // puro npm test fail korto) ei ongsho skip — baki assert cholbe.
  let hasFfmpeg = true;
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); }
  catch { hasFfmpeg = false; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wavcheck-'));
  try {
    if (!hasFfmpeg) throw Object.assign(new Error('skip mux'), { skipMux: true });
    const audioOnly = path.join(dir, 'a.m4a');
    execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
      '-c:a', 'aac', audioOnly], { stdio: 'ignore' });
    await assert.rejects(wa.toWhatsAppMp4(audioOnly, path.join(dir, 'out.mp4')),
      /no video stream/, 'audio-only reject');
    const videoOnly = path.join(dir, 'v.mp4');
    execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x240:rate=10',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', videoOnly], { stdio: 'ignore' });
    const muxed = path.join(dir, 'muxed.mp4');
    await wa.toWhatsAppMp4(videoOnly, muxed, audioOnly);
    const info = await new Promise((resolve) => {
      const { spawn } = require('child_process');
      const c = spawn('ffmpeg', ['-hide_banner', '-i', muxed]);
      let err = ''; c.stderr.on('data', d => err += d);
      c.on('close', () => resolve(err));
    });
    assert.ok(/Video: h264/.test(info) && /Audio: aac/.test(info), 'mux-e video+audio dui-i');
    // 1080p file ensurePlayable-e 720p-te neme ashe
    const tall = path.join(dir, 'tall.mp4');
    execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=1920x1080:rate=10',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', tall], { stdio: 'ignore' });
    await wa.ensurePlayableVideo(tall);
    const tallInfo = await wa.inspectMedia(tall);
    assert.strictEqual(tallInfo.height, 720, '1080p theke 720p-te namlo');
    assert.ok(tallInfo.audio, 'scale-er por audio ache');
  } catch (e) { if (!e.skipMux) throw e; }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }

  // 92%-e atke thaka fix (Msk 2026-12-22): ffmpeg/inspect timeout,
  // download timeout 30 minute na, provider chain mot budget-e.
  assert.ok(wa.FFMPEG_TIMEOUT_MS <= 3 * 60 * 1000, 'ffmpeg timeout simito');
  assert.ok(wa.INSPECT_TIMEOUT_MS <= 30 * 1000, 'inspect timeout simito');
  if (hasFfmpeg) await assert.rejects(
    wa.runFfmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc=duration=60:size=320x240:rate=10',
      '-c:v', 'libx264', '-preset', 'veryslow', '-f', 'null', '/dev/null'], 300),
    /timeout/, 'ffmpeg hang hoile timeout-e mere error');
  assert.ok(fr.DOWNLOAD_TIMEOUT_MS <= 10 * 60 * 1000, 'download timeout 30 minute na');
  assert.ok(fr.DOWNLOAD_STALL_MS <= 60 * 1000, 'stall timeout ache');
  const videoSrc = fs.readFileSync('commands/video.js', 'utf8');
  const songSrc = fs.readFileSync('commands/song.js', 'utf8');
  assert.ok(videoSrc.includes('EXTERNAL_BUDGET_MS'), 'video provider mot budget');
  assert.ok(songSrc.includes('deadline'), 'song provider mot budget');
  assert.ok(videoSrc.includes('fillMissingInfo'), 'video duration/views puron');
  // 2026-12-22 document fix: size mepe candidate, compress
  // playable, caption-e Duration/Views
  assert.ok(videoSrc.includes('if (!size) {'), 'size ojana hoile probe badhyotamulok');
  assert.ok(videoSrc.includes('oversizeCandidate'), 'boro candidate download na, shesh-e compress');
  assert.ok(videoSrc.includes('ensurePlayableVideo'), 'compress kore playable path');
  assert.ok(videoSrc.includes("'\\n⏱ Duration: '"), 'final caption-e Duration');
  assert.ok(videoSrc.includes("'\\n👀 Views: '"), 'final caption-e Views');
  assert.strictEqual(typeof wa.compressForWhatsApp, 'function', 'compress export ache');
  assert.strictEqual(typeof wa.ensurePlayableVideo, 'function', 'ensurePlayable export ache');
  const waSrc = fs.readFileSync('lib/waVideo.js', 'utf8');
  assert.ok(waSrc.includes("min(720,ih)"), 'height 720p cap scale');
  assert.ok(!waSrc.includes('min(1080'), '1080p scale ar nai');
  assert.ok(songSrc.includes('fillMissingInfo'), 'song duration/views puron');

  // Duration/Views faka thakle merge (card-e —/Unavailable na)
  let yt;
  Module._load = function (req, ...a) {
    if (req === 'axios') return { create: () => ({ get: async () => { throw new Error('stub'); } }) };
    return origLoad.call(this, req, ...a);
  };
  try { yt = require('../lib/mahiruYoutube'); } finally { Module._load = origLoad; }
  const merged = yt.mergeVideoInfo(
    { id: 'abcdefghijk', title: 'Manike', timestamp: '—', views: null },
    { videoId: 'abcdefghijk', timestamp: '3:45', views: 1234567 });
  assert.strictEqual(merged.timestamp, '3:45', 'duration puron');
  assert.strictEqual(merged.views, 1234567, 'views puron');
  assert.ok(!yt.missingInfo(merged), 'merge-er por faka nai');
  const filled = await yt.fillMissingInfo(
    { id: 'abcdefghijk', title: 'Manike', timestamp: '—', views: null },
    async () => ({ videos: [{ videoId: 'abcdefghijk', timestamp: '3:45', views: 99 }] }));
  assert.strictEqual(filled.timestamp, '3:45', 'yt-search fallback duration');
  assert.strictEqual(filled.views, 99, 'yt-search fallback views');

  console.log('check-video-playable: PASS');
})().catch((e) => { console.error(e); process.exit(1); });

