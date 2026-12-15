'use strict';
/** 🎬 .video playable test (Msk 2026-12-15): limit-এর ভিতরে
 *  সবচেয়ে ভালো quality playable video, limit পার হইলে আগের
 *  মতোই file/document. Screenshot case: 1080p 71MB file হইছিল,
 *  720p limit-এ ঢুকলে ওইটাই playable যাইবো. */
const assert = require('assert');
const fr = require('../lib/fileRule');
const vf = require('../lib/videoFormat');

const MB = 1024 * 1024;
const fmt = (height, mb, extra = {}) => ({
  url: 'https://x/' + height + '.mp4', kind: 'video', ext: 'mp4',
  qualityLabel: height + 'p', height,
  ...(mb ? { contentLength: String(mb * MB) } : {}), ...extra,
});

// 1080p 71MB limit-এর বাইরে, 720p 40MB ভিতরে -> 720p playable
let formats = [fmt(1080, 71), fmt(720, 40), fmt(480, 20)];
assert.strictEqual(vf.pickVideoFormat(formats).height, 720, 'limit-e dhoke emon best quality');
assert.deepStrictEqual(vf.videoCandidates(formats).map(f => f.height), [1080, 720, 480],
  'trial order quality desc, fallback file best quality');

// 1080p নিজেই limit-এ ঢুকলে quality কমানো না
formats = [fmt(1080, 40), fmt(720, 25)];
assert.strictEqual(vf.pickVideoFormat(formats).height, 1080, 'fit hoile best quality-i');

// Size অজানা হইলে 720p (ভালো quality, সাধারণত limit-এ ঢোকে)
formats = [fmt(2160), fmt(1080), fmt(720), fmt(480)];
assert.strictEqual(vf.pickVideoFormat(formats).height, 720, 'size ojana hoile 720p');

// সবই limit-এর বাইরে হইলে সবচেয়ে ভালোটাই file/document (আগের মতো)
formats = [fmt(1080, 200), fmt(720, 90)];
assert.strictEqual(vf.pickVideoFormat(formats).height, 1080, 'sob boro hoile best file');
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

console.log('check-video-playable: PASS');
