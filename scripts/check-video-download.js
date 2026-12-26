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
assert(!src.includes('detail.slice(0, 500)'), 'response-e raw error detail nei, shudhu log-e');
assert(src.includes('--js-runtimes'), 'node JS runtime deoa ache');
assert(src.includes('yt-dlp[default]'), 'pip fallback-e yt-dlp default extra');
assert(src.includes('installWheel'), 'pip chara PyPI wheel poth ache');
assert(src.includes('yt-dlp-ejs'), 'JS challenge script wheel ache');
assert(src.includes('yt-dlp_linux'), 'standalone binary fallback ache');
assert(src.includes('yt-dlp.zipapp'), 'zipapp fallback ache');
assert(src.includes('unzipTo'), 'pip chara wheel kholar unzip ache');
assert(src.includes('player_client='), 'player_client fallback ache');
for (const c of ['tv_embedded', 'android_vr', 'mweb', 'ios', 'web', 'web_safari', 'tv', 'web_embedded']) {
  assert(src.includes(`'${c}'`), `bot-check client fallback ache: ${c}`);
}
assert(src.includes('YT_PO_TOKEN'), 'PO token env poth ache');
assert(src.includes('YT_POT_PROVIDER_URL'), 'PO token provider env poth ache');
// WhatsApp .video/.play-eo nijer poth (MSK): prothom poth,
// fail hoile bahirer API chain thakbe
const videoCmd = fs.readFileSync('commands/video.js', 'utf8');
const songCmd = fs.readFileSync('commands/song.js', 'utf8');
assert(videoCmd.includes("downloadMedia(videoUrl, 'video', { owner:"), 'WhatsApp video nijer poth');
assert(songCmd.includes("downloadMedia(video.url, 'audio', {"), 'WhatsApp song nijer poth');
assert(videoCmd.includes('snapytVideoCandidates'), 'video bahirer fallback ache');
assert(songCmd.includes('tryAudioProviders'), 'song bahirer fallback ache (URL 403 hoile porer provider)');
// Owner-er personal cookies: sudhu owner request-e (MSK shorto)
assert(src.includes('YT_COOKIES_B64'), 'cookies env poth ache');
assert(src.includes("'--cookies'"), 'yt-dlp --cookies deoa hoy');
assert(src.includes('opts.owner === true'), 'cookies sudhu owner opts-e');
assert(src.includes('x-mahiru-owner-token'), 'endpoint-e owner token header');
assert(src.includes('YT_COOKIES_OWNER_TOKEN'), 'owner token env theke');
assert(src.includes('timingSafeEqual'), 'owner token safe compare');
assert(src.includes('0o600'), 'cookies file 0600 mode');
assert(src.includes('delete baseEnv.YT_COOKIES_B64'), 'cookies man child env-e jay na');
assert(!src.includes('client=${client}'), 'log-e PO token shoho client jay na');
assert(src.includes('YT_INVIDIOUS_BASE'), 'Invidious fallback env poth ache');
const ckOwner = fs.readFileSync('lib/cookiesOwner.js', 'utf8');
assert(ckOwner.includes('isBotOwner'), 'cookies sudhu asol BotOwner');
assert(!ckOwner.includes('isOwnerOrSudo('), 'sudo cookies pabe na');
assert(videoCmd.includes('isCookiesOwner'), 'video owner check ache');
assert(songCmd.includes('isCookiesOwner'), 'song owner check ache');
assert(fs.existsSync('cookies/.gitkeep'), 'public-e khali cookies folder ache');
const gi = fs.readFileSync('.gitignore', 'utf8');
assert(gi.includes('cookies/*'), 'asol cookies commit bondho gitignore-e');
assert(src.includes("cookies', 'yt-cookies.txt'"), 'private theke asa cookies file poth ache');
console.log('check-video-download PASS');

assert(src.includes('formats=missing_pot'), 'PO token chara format ashar poth ache');
assert(src.includes('--concurrent-fragments'), 'concurrent fragments ache');
assert(src.includes('height<=${maxHeight}'), 'chawa quality selector, jekono available fallback');
assert(src.includes('best/worst'), 'jekono available format fallback ache');
assert(src.includes('300000'), 'mot 300s deadline ache (owner: sob jaygay timeout barano)');
assert(src.includes('210000'), 'samplecut timeout 210s');
assert(src.includes('probeStreams') && src.includes('samplecut audio-only'), 'audio-only jachai, onno provider hobe');
assert(!src.includes('quality: external skip'), 'quality path-eo samplecut age, skip noy');
assert(src.includes('innertubeDownload'), 'Innertube direct poth ache');
assert(src.includes('SAPISIDHASH'), 'cookies header auth ache');
assert(src.includes('310000'), 'loading watchdog deadline ache');
assert(src.includes('90000'), 'attempt timeout barano ache');
console.log('check-video-download timeout/format PASS');

// 2026-12-19 4:26 PM owner error: owner hoile cookies sob client-e age,
// bot-check cookies chara attempt theke report hobe na
assert(src.includes("label: 'cookies=owner'"), 'innertube owner cookies pass ache');
const playerPart = src.slice(src.indexOf('async function innertubeDownload'));
assert(playerPart.indexOf("label: 'cookies=owner'") < playerPart.indexOf("label: 'cookies=none'"), 'player-e owner cookies pass age');
for (const c of ['web_safari', 'web', 'mweb', 'tv', 'web_embedded', 'tv_embedded']) {
  assert(src.includes(`mkAttempt('${c}', ck`), `yt-dlp cookies sob client-e: ${c}`);
}
assert(src.includes('cookies load FAIL'), 'cookies load fail sposhto log ache');
assert(src.includes('cookies load hoyeche'), 'cookies load success log ache');
assert(src.includes('bot-check esheche'), 'bot-check retry log ache');
assert(src.includes('vcands'), 'innertube jekono video format candidate loop ache');
assert(src.includes('innertube player client='), 'player stage log ache');
assert(src.includes('signatureCipher'), 'cipher count log ache');
console.log('check-video-download cookies-order PASS');

// 2026-12-19 4:29-4:30 PM owner error: search cookies chara alada,
// cookies health (nam/meyad), majher attempt error owner report-e na
assert(!/console\.error\(/.test(src), 'videoDownload-e console.error nei, majher fail shudhu log');
assert(src.includes('resolveSearchIds'), 'search alada function ache');
const searchPart = src.slice(src.indexOf('async function resolveSearchIds'), src.indexOf('async function innertubeDownload'));
assert(searchPart.indexOf("label: 'cookies=none'") < searchPart.indexOf("label: 'cookies=owner'"), 'search cookies chara age');
assert(src.includes('extractVideoIds'), 'search structure theke videoId parse ache');
assert(src.includes('ytsearch fallback'), 'yt-dlp ytsearch fallback ache');
assert(src.includes('inspectCookies'), 'cookies health inspect ache');
assert(src.includes('LOGIN_INFO'), 'LOGIN_INFO check ache');
assert(src.includes('truncated='), 'truncated row log ache');
assert(src.includes('duplicate=['), 'duplicate cookie nam log ache');
assert(src.includes('youtube\\.com$/i'), 'cookie header shudhu youtube domain');
const idx = fs.readFileSync('index.js', 'utf8');
assert(idx.includes('VIDEO-DOWNLOAD'), 'index-e video-download majher error report guard ache');
console.log('check-video-download search/cookies/report PASS');

// 2026-12-19 PO token: BotGuard diye token banano, sts, GVS per video
assert(src.includes('mintPoToken'), 'PO token mint ache');
assert(src.includes('bgutils-js'), 'bgutils-js diye BotGuard');
assert(src.includes('serviceIntegrityDimensions'), 'innertube player-e poToken ache');
assert(src.includes('signatureTimestamp'), 'sts player payload-e ache');
assert(src.includes('getSignatureTimestamp'), 'sts player JS theke ana hoy');
assert(src.includes('.gvs+'), 'yt-dlp GVS PO token ache');
assert(src.includes("['mweb', 'web']"), 'mweb+pot age (local proman)');
assert(src.includes('EgIYAQ=='), 'short search filter ache');
assert(src.includes('vd.isLiveContent'), 'live stream bad deoa hoy');
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
assert(pkg.dependencies['bgutils-js'], 'package-e bgutils-js ache');
assert(pkg.dependencies.jsdom, 'package-e jsdom ache');
console.log('check-video-download PO-token PASS');

// 2026-12-19 PO live fail: Altare-te cookies+PO eksathe format nei,
// local cookies chara hoyeche — PO poth age cookies chara
const poPart = src.slice(src.indexOf('poAttempts.push'));
assert(poPart.indexOf('cookies: null') < poPart.indexOf('cookies: ck'), 'mweb+pot age cookies chara, tarpor cookies');
assert(src.includes('logListFormats'), 'format fail-e list-formats sarangsho log ache');
assert(src.includes('list-formats sarangsho'), 'list-formats log line ache');
console.log('check-video-download PO cookies-order PASS');

assert(src.includes('pot='), 'stream URL-e pot param ache');
assert(src.includes('samplecutDownload'), 'samplecut fallback ache');
assert(src.includes('snapytDownload'), 'snapyt fallback ache');
assert(src.includes('SAMPLECUT_API_KEY') && src.includes("Authorization: 'Bearer ' + apiKey"), 'samplecut key Bearer header-e jay');
assert(src.includes('samplecut skip'), 'key na thakle samplecut skip, 401-e somoy nosto noy');
assert(src.includes('external shesh fallback'), 'quality button-eo external shesh fallback ache');
const proxySrc = require('fs').readFileSync('lib/downloadProxy.js', 'utf8');
assert(!proxySrc.includes("'snapyt.app'"), 'snapyt link proxy diye ghore na, proxy 400 dey');
const { proxify } = require('../lib/downloadProxy');
assert(proxify('https://www.snapyt.app/x.mp4') === 'https://www.snapyt.app/x.mp4', 'snapyt direct jabe');
assert(proxify('https://rr1.googlevideo.com/videoplayback').includes('/api/download?url='), 'googlevideo proxy diye jabe');
assert(src.indexOf('externalFallback(text') < src.indexOf('const yt = await ensureYtDlp()'), 'samplecut/snapyt yt-dlp-r age');
assert(src.includes("pick(['WEB', 'MWEB'])"), 'innertube WEB/MWEB primary');
console.log('check-video-download direct-stream PASS');

// 2026-12-19 live fail: itag=18 stream HTTP error karon log-e chilo na,
// samplecut live stream 422/timeout
assert(src.includes('stream HTTP ${res.statusCode} ${res.statusMessage'), 'stream puro HTTP status log ache');
assert(src.includes('sanitizeStreamText'), 'stream error body sanitize kore log');
assert(src.includes("h.Origin = 'https://www.youtube.com'"), 'WEB/MWEB stream-e Origin header');
assert(src.includes("h.Referer = 'https://www.youtube.com/'"), 'WEB/MWEB stream-e Referer header');
assert(src.includes('pot chara retry'), '403 hoile pot chara retry ache');
assert(src.includes('potLen='), 'pot length/charset log ache, man na');
assert(src.includes('rankSearchResults'), 'search duration diye sajano ache');
assert(src.includes('durations=['), 'search durations log ache');
const vd = require('../lib/videoDownload')._test;
const ranked = vd.rankSearchResults([
  { id: 'live1234567', len: 0, live: true },
  { id: 'long1234567', len: 3600, live: false },
  { id: 'short123456', len: 30, live: false },
  { id: 'normal12345', len: 225, live: false },
  { id: 'mid12345678', len: 900, live: false },
]);
assert.deepStrictEqual(ranked.map((r) => r.id), ['normal12345', 'short123456', 'mid12345678'], '1-10min normal age, live/lomba bad');
assert(!vd.sanitizeStreamText('x pot=SECRET123 y').includes('SECRET123'), 'pot man log-e jay na');
console.log('check-video-download stream-error/search-rank PASS');

// 2026-12-19: endpoint duration header 0 jeto (samplecut/snapyt
// pothe duration 0), ffprobe diye asol duration mapa hobe
assert(src.includes('probeDuration'), 'ffprobe duration probe ache');
assert(src.includes("'X-Mahiru-Duration': String(duration)"), 'header-e probed duration jay');
assert(!src.includes("'X-Mahiru-Duration': String(out.duration)"), 'header-e sorasori out.duration na');
console.log('check-video-download ffprobe-duration PASS');
assert(src.includes('SABR-only'), 'SABR client-e atke na theke porer client');

// 2026-12-26 22:27 live: yt-dlp android_vr shudhu cookies=none
// choleche, bot-check retry owner cookies diye asheni; innertube
// ANDROID_VR owner full-auth-e status=unknown
assert(src.includes("mkAttempt('android_vr', ck"), 'yt-dlp android_vr owner cookies diye ache');
const basePart = src.slice(src.indexOf('const baseAttempts'));
assert(basePart.indexOf("mkAttempt('android_vr', ck") < basePart.indexOf("mkAttempt('web_embedded', ck"), 'android_vr owner cookies sobar age');
assert(src.includes('attemptQueue.splice(ai + 1, 0, mkAttempt(baseClient, ck'), 'bot-check-e eki client cookies diye sathe sathe retry');
assert(src.includes('cookies=owner-cookie-only'), 'innertube ANDROID_VR cookie-only pass ache');
assert(src.includes('apiError='), 'innertube api error log ache, status unknown-er karon dekhabe');
console.log('check-video-download android-vr-owner PASS');

const mt = fs.readFileSync('lib/mtprotoSender.js', 'utf8');
assert(!mt.includes("lines.push('কারণ: '"), 'fail card-e raw karon nei, owner card-eo noy');
assert(mt.includes('fail detail (log only)'), 'fail detail shudhu log-e');
console.log('check-video-download fail-card-simple PASS');
