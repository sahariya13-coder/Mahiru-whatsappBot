'use strict';
const assert = require('assert');
const fs = require('fs');
const src = fs.readFileSync('lib/videoDownload.js', 'utf8');
const srv = fs.readFileSync('lib/videoStickerServer.js', 'utf8');
assert(srv.includes("'/video-download'"), 'route ache');
assert(src.includes('tokenOk'), 'token check ache');
assert(!/VIDEO_STICKER_TOKEN\s*=\s*['"][^'"]+['"]/.test(src), 'secret code-e nei');
assert(src.includes('MAX_BYTES'), 'size cap ache');
assert(src.includes('[VIDEO-DOWNLOAD]'), 'fail hoile console log ache');
assert(src.includes('detail.slice(0, 500)'), 'response-e error detail ache');
assert(src.includes('--js-runtimes'), 'node JS runtime deoa ache');
assert(src.includes('yt-dlp[default]'), 'pip fallback-e yt-dlp default extra');
assert(src.includes('installWheel'), 'pip chara PyPI wheel poth ache');
assert(src.includes('yt-dlp-ejs'), 'JS challenge script wheel ache');
assert(src.includes('yt-dlp_linux'), 'standalone binary fallback ache');
assert(src.includes('yt-dlp.zipapp'), 'zipapp fallback ache');
assert(src.includes('unzipTo'), 'pip chara wheel kholar unzip ache');
assert(src.includes('player_client='), 'player_client fallback ache');
for (const c of ['tv_embedded', 'android_vr', 'mweb', 'ios', 'android', 'web']) {
  assert(src.includes(`'${c}'`), `bot-check client fallback ache: ${c}`);
}
assert(src.includes('YT_PO_TOKEN'), 'PO token env poth ache');
assert(src.includes('YT_POT_PROVIDER_URL'), 'PO token provider env poth ache');
// WhatsApp .video/.play-eo nijer poth (MSK): prothom poth,
// fail hoile bahirer API chain thakbe
const videoCmd = fs.readFileSync('commands/video.js', 'utf8');
const songCmd = fs.readFileSync('commands/song.js', 'utf8');
assert(videoCmd.includes("downloadMedia(videoUrl, 'video')"), 'WhatsApp video nijer poth');
assert(songCmd.includes("downloadMedia(video.url, 'audio')"), 'WhatsApp song nijer poth');
assert(videoCmd.includes('snapytVideoCandidates'), 'video bahirer fallback ache');
assert(songCmd.includes('getAudioDownload'), 'song bahirer fallback ache');
console.log('check-video-download PASS');
