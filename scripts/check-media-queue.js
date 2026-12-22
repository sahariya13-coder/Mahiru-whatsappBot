'use strict';
/* Bhari command unlimited parallel (Msk 2026-12-22): ek-i chat-e
   sob ekhoni shuru, queue/cap/reject nai, main/sub alada scope,
   error-e onno job atkay na, prottek job-er nijer timeout. */
const assert = require('assert');
const fs = require('fs');
const { enqueueMedia, MAX_PER_CHAT, isHeavyCommand, HEAVY_COMMANDS } = require('../lib/mediaQueue');

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const mainSock = {};
const subSock = { __mahiruBotKind: 'sub', __mahiruSlot: 2 };

(async () => {
  // Ek-i chat: ditiyota prothomtar jonno opekkha kore na
  const order = [];
  const a = enqueueMedia(mainSock, 'g1@g.us', async () => { await sleep(50); order.push('a'); });
  const b = enqueueMedia(mainSock, 'g1@g.us', async () => { order.push('b'); });
  assert.strictEqual(a.position, 0, 'prothomta ekhoni shuru');
  assert.strictEqual(b.position, 0, 'ditiyota-o ekhoni shuru, queue na');
  assert.strictEqual(a.accepted, true);
  assert.strictEqual(b.accepted, true);
  await Promise.all([a.promise, b.promise]);
  assert.deepStrictEqual(order, ['b', 'a'], 'parallel: chhoto kaj age sesh');

  // Unlimited: cap nai, 30ta ek-i chat-e sob accepted+parallel
  assert.strictEqual(MAX_PER_CHAT, Infinity, 'cap nai');
  let started = 0;
  const many = [];
  for (let i = 0; i < 30; i++)
    many.push(enqueueMedia(mainSock, 'g5@g.us', async () => { started++; await sleep(30); }));
  assert.ok(many.every(x => x.accepted && x.position === 0), '30ta-i accepted, queue na');
  await sleep(10);
  assert.strictEqual(started, 30, '30ta-i ekshathe shuru');
  await Promise.all(many.map(x => x.promise));

  // Main/sub ek-i chat-e parallel
  const e = enqueueMedia(mainSock, 'g3@g.us', async () => { await sleep(40); });
  const f = enqueueMedia(subSock, 'g3@g.us', async () => {});
  assert.strictEqual(f.position, 0, 'sub main-er jonno atkay na');
  await Promise.all([e.promise, f.promise]);

  // Error hole onno job chole
  const g = enqueueMedia(mainSock, 'g4@g.us', async () => { throw new Error('boom'); });
  let ran = false;
  const h = enqueueMedia(mainSock, 'g4@g.us', async () => { ran = true; });
  await assert.rejects(g.promise);
  await h.promise;
  assert.ok(ran, 'error-er por-o onno job chole');

  // Bhari command sob parallel pothe, halka na
  for (const c of ['.play saiyara', '.video x', '.imagine cat', '.tiktok u',
    '.instagram u', '.fb u', '.spotify x', '.music x', '.ai hello',
    '.sticker', '.apk whatsapp', '.sora x', '.removebg', '.ss example.com',
    '.metallic MSK', '.tts hello', '.translate hello', '.lyrics saiyara',
    '. play saiyara', '.apitest', '.backup', '.broadcast hi', '.github x'])
    assert.ok(isHeavyCommand(c), 'heavy: ' + c);
  for (const c of ['.ping', '.menu', '.kick @x', '.update', '.pair 123',
    '.sudo add @x', 'hello', 'Back', 'Cancel'])
    assert.ok(!isHeavyCommand(c), 'halka ei pothe na: ' + c);
  assert.ok(HEAVY_COMMANDS.size >= 100, 'heavy list boro: ' + HEAVY_COMMANDS.size);

  // Central parallel dispatch main-e, song/video bhetore double na,
  // queue message kothao nai
  const main = fs.readFileSync('main.js', 'utf8');
  const song = fs.readFileSync('commands/song.js', 'utf8');
  const video = fs.readFileSync('commands/video.js', 'utf8');
  const queue = fs.readFileSync('lib/mediaQueue.js', 'utf8');
  assert.ok(main.includes('isHeavyCommand(text)'), 'main dispatch heavy check');
  assert.ok(main.includes('queuedMedia(sock, chatId, first, run)'), 'main dispatch parallel');
  assert.ok(!song.includes('queuedMedia'), 'song double na');
  assert.ok(!video.includes('queuedMedia'), 'video double na');
  assert.ok(!queue.includes('Queue-তে রাখা'), 'queue message nai');
  assert.ok(!queue.includes('queue ভরে'), 'queue full message nai');
  assert.ok(!song.includes('songBusyChats'), 'purano busy-reject nai');

  // Hang job nijer timeout-e reject, pasher job atkay na
  const hang = enqueueMedia(mainSock, 'g6@g.us', () => sleep(5000), { timeoutMs: 30 });
  let beside = false;
  const next = enqueueMedia(mainSock, 'g6@g.us', async () => { beside = true; });
  await assert.rejects(hang.promise, /timeout/);
  await next.promise;
  assert.ok(beside, 'hang job pasher job atkay ni');

  console.log('check-media-queue PASS');
})().catch((err) => { console.error(err); process.exit(1); });
