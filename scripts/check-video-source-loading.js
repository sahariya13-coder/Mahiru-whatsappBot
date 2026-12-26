// .video source chain + asol loading hisab (Msk 2026-12-26):
// API format na paile diagnostics, legacy seshe (180s encode
// timeout-e Snapyt budget sesh hoto), Size/Speed/ETA shuru thekei
// asol byte-e, andaje shotangsho na, member raw error pabe na.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { startLoading, loadingStatsLine } = require('../lib/loadingCard');

assert.strictEqual(
  loadingStatsLine({ bytes: 0, pending: true }),
  'Size: 0 B • Speed: মাপা হচ্ছে • ETA: মাপা হচ্ছে');
assert.ok(loadingStatsLine({ bytes: 1048576, totalBytes: 10485760, speedBps: 1048576, etaSec: 9 })
  .includes('Size: 1 MB / 10 MB • Speed: 1 MB/s • ETA: 9s'));

const video = fs.readFileSync(path.join(__dirname, '..', 'commands', 'video.js'), 'utf8');
assert.ok(video.indexOf("'Snapyt'") < video.indexOf("'Mahiru legacy'"), 'legacy Snapyt-er age');
assert.ok(!video.includes('time budget sesh'), 'Banglish budget lekha roye geche');
assert.ok(video.includes('সময় শেষ'), 'Bangla budget lekha nai');
assert.ok(video.includes('onProgress: (b, total) => onProgress?.(b, total'), 'nijer download byte loading-e jay na');
assert.ok(video.includes('manual: true, showStats: true'), 'video loading asol-hisab mode na');
assert.ok(!video.includes("stage:50") && !video.includes("stage:92"), 'andaje stage shotangsho roye geche');
assert.ok(video.includes('ভিডিওটা এই মুহূর্তে ডাউনলোড করা যাচ্ছে না'), 'member sohoj error nai');
assert.ok(!video.includes("'ডাউনলোড ব্যর্থ হয়েছে: ' +"), 'member raw error jabe');
assert.ok(video.includes('reserveMs'), 'provider budget reserve nai');

const song = fs.readFileSync(path.join(__dirname, '..', 'commands', 'song.js'), 'utf8');
assert.ok(song.includes('manual: true, showStats: true'), 'song loading asol-hisab mode na');
assert.ok(song.includes('onProgress: (b, total) => loading.setBytes'), 'song byte loading-e jay na');
assert.ok(!song.includes('loading.set(50)') && !song.includes('loading.set(92)'), 'song andaje shotangsho');

for (const f of ['tiktok.js', 'facebook.js', 'instagram.js', 'apk.js']) {
  const s = fs.readFileSync(path.join(__dirname, '..', 'commands', f), 'utf8');
  assert.ok(s.includes('manual: true, showStats: true'), f + ' asol-hisab mode na');
}

const yt = fs.readFileSync(path.join(__dirname, '..', 'lib', 'mahiruYoutube.js'), 'utf8');
assert.ok(yt.includes('diagnostics='), 'API diagnostics owner log-e nai');

(async () => {
  const sent = [], edits = [];
  const sock = {
    sendMessage: async (chatId, content) => {
      sent.push(content);
      if (content.delete) return {};
      return { key: { remoteJid: chatId, id: 'L1', fromMe: true },
        message: { imageMessage: { caption: content.caption } } };
    },
    relayMessage: async (chatId, msg) => { edits.push(msg); },
  };
  const loading = await startLoading(sock, '1@g.us', {
    info: '🎬 *T*', kind: 'Video', manual: true, showStats: true, intervalMs: 5,
  });
  assert.ok(sent[0].caption.includes('Size: 0 B'), 'shurutei Size nai: ' + sent[0].caption);
  assert.ok(sent[0].caption.includes('Speed: মাপা হচ্ছে'), 'shurutei Speed line nai');
  const before = loading.pct;
  await loading.setBytes(2 * 1048576, 0, 5, 90); // total jana nai
  assert.strictEqual(loading.pct, before, 'total na janle andaje shotangsho bereche');
  await loading.setBytes(5 * 1048576, 10 * 1048576, 5, 90);
  assert.ok(loading.pct >= 46 && loading.pct <= 49, 'asol byte shotangsho bhul: ' + loading.pct);
  await loading.remove();
  console.log('check-video-source-loading: OK');
})().catch((e) => { console.error(e); process.exit(1); });
