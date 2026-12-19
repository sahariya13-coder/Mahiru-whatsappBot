'use strict';
const assert = require('assert');
const fs = require('fs');
const src = fs.readFileSync('lib/videoDownload.js', 'utf8');
const srv = fs.readFileSync('lib/videoStickerServer.js', 'utf8');
assert(srv.includes("'/video-download'"), 'route ache');
assert(src.includes('tokenOk'), 'token check ache');
assert(!/VIDEO_STICKER_TOKEN\s*=\s*['"][^'"]+['"]/.test(src), 'secret code-e nei');
assert(src.includes('MAX_BYTES'), 'size cap ache');
// WhatsApp .video/.play-eo nijer poth (MSK): prothom poth,
// fail hoile bahirer API chain thakbe
const videoCmd = fs.readFileSync('commands/video.js', 'utf8');
const songCmd = fs.readFileSync('commands/song.js', 'utf8');
assert(videoCmd.includes("downloadMedia(videoUrl, 'video')"), 'WhatsApp video nijer poth');
assert(songCmd.includes("downloadMedia(video.url, 'audio')"), 'WhatsApp song nijer poth');
assert(videoCmd.includes('snapytVideoCandidates'), 'video bahirer fallback ache');
assert(songCmd.includes('getAudioDownload'), 'song bahirer fallback ache');
console.log('check-video-download PASS');
