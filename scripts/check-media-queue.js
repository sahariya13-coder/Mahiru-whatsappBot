'use strict';
/* .play/.video per-chat queue (Msk 2026-12-19): ek-i chat-e serial
   (reject na), alada chat parallel, main/sub alada, error-e chain
   bhenge na, queue full cap. */
const assert = require('assert');
const fs = require('fs');
const { enqueueMedia, MAX_PER_CHAT, isHeavyCommand, HEAVY_COMMANDS } = require('../lib/mediaQueue');

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const mainSock = {};
const subSock = { __mahiruBotKind: 'sub', __mahiruSlot: 2 };

(async () => {
  // Ek-i chat: serial order, position barbe
  const order = [];
  const a = enqueueMedia(mainSock, 'g1@g.us', async () => { await sleep(40); order.push('a'); });
  const b = enqueueMedia(mainSock, 'g1@g.us', async () => { order.push('b'); });
  assert.strictEqual(a.position, 0, 'prothomta ekhoni shuru');
  assert.strictEqual(b.position, 1, 'ditiyota queue-te 1 number');
  await Promise.all([a.promise, b.promise]);
  assert.deepStrictEqual(order, ['a', 'b'], 'ek-i chat serial order');

  // Alada chat parallel: g2 g1-er jonno opekkha kore na
  const done = [];
  const c = enqueueMedia(mainSock, 'g1@g.us', async () => { await sleep(60); done.push('c'); });
  const d = enqueueMedia(mainSock, 'g2@g.us', async () => { done.push('d'); });
  assert.strictEqual(d.position, 0, 'alada chat queue-te na');
  await Promise.all([c.promise, d.promise]);
  assert.deepStrictEqual(done, ['d', 'c'], 'alada chat parallel');

  // Main/sub ek-i chat-eo alada queue
  const e = enqueueMedia(mainSock, 'g3@g.us', async () => { await sleep(50); });
  const f = enqueueMedia(subSock, 'g3@g.us', async () => {});
  assert.strictEqual(f.position, 0, 'sub main-er queue-te atkay na');
  await Promise.all([e.promise, f.promise]);

  // Error hole porerta chole
  const g = enqueueMedia(mainSock, 'g4@g.us', async () => { throw new Error('boom'); });
  let ran = false;
  const h = enqueueMedia(mainSock, 'g4@g.us', async () => { ran = true; });
  await assert.rejects(g.promise);
  await h.promise;
  assert.ok(ran, 'error-er por queue chole');

  // Cap: full hole accepted false
  const blockers = [];
  for (let i = 0; i < MAX_PER_CHAT; i++)
    blockers.push(enqueueMedia(mainSock, 'g5@g.us', () => sleep(30)));
  const over = enqueueMedia(mainSock, 'g5@g.us', async () => {});
  assert.strictEqual(over.accepted, false, 'queue full hole na');
  await Promise.all(blockers.map(x => x.promise));

  // Bhari command sob queue-te, halka na (Msk: shudhu play/video noy)
  for (const c of ['.play saiyara', '.video x', '.imagine cat', '.tiktok u',
    '.instagram u', '.fb u', '.spotify x', '.music x', '.ai hello',
    '.sticker', '.apk whatsapp', '.sora x', '.removebg', '.ss example.com',
    '.metallic MSK', '.tts hello', '.translate hello', '.lyrics saiyara',
    '. play saiyara', '.apitest', '.backup', '.broadcast hi', '.github x'])
    assert.ok(isHeavyCommand(c), 'heavy: ' + c);
  for (const c of ['.ping', '.menu', '.kick @x', '.update', '.pair 123',
    '.sudo add @x', 'hello', 'Back', 'Cancel'])
    assert.ok(!isHeavyCommand(c), 'halka queue-te na: ' + c);
  assert.ok(HEAVY_COMMANDS.size >= 100, 'heavy list boro: ' + HEAVY_COMMANDS.size);

  // Central queue main dispatch-e, song/video bhetore double queue na
  const main = fs.readFileSync('main.js', 'utf8');
  const song = fs.readFileSync('commands/song.js', 'utf8');
  const video = fs.readFileSync('commands/video.js', 'utf8');
  assert.ok(main.includes('isHeavyCommand(text)'), 'main dispatch queue check');
  assert.ok(main.includes('queuedMedia(sock, chatId, first, run'), 'main dispatch queue');
  assert.ok(!song.includes('queuedMedia'), 'song double queue na (deadlock)');
  assert.ok(!video.includes('queuedMedia'), 'video double queue na (deadlock)');
  assert.ok(!song.includes('songBusyChats'), 'purano busy-reject nai');
  assert.ok(!song.includes('অন্য একটি গান প্রসেস হচ্ছে'), 'reject text nai');

  // Hang task timeout-e slot chhare, porerta chole
  const hang = enqueueMedia(mainSock, 'g6@g.us', () => sleep(5000), { timeoutMs: 30 });
  let afterHang = false;
  const next = enqueueMedia(mainSock, 'g6@g.us', async () => { afterHang = true; });
  await assert.rejects(hang.promise, /timeout/);
  await next.promise;
  assert.ok(afterHang, 'timeout-er por queue chole ni');

  console.log('check-media-queue PASS');
})().catch((err) => { console.error(err); process.exit(1); });
