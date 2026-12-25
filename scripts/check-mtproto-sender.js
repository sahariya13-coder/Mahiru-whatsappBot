'use strict';
/* check-mtproto-sender: /video + /play MTProto path guard (MSK 2026-12-25) */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const m = require('../lib/mtprotoSender');

// env missing -> names only, never values
assert.deepStrictEqual(m.missingEnv({}), ['MAHIRU_TG_BOT_TOKEN', 'VC_API_ID', 'VC_API_HASH']);
assert.deepStrictEqual(
  m.missingEnv({ MAHIRU_TG_BOT_TOKEN: 'x', VC_API_ID: '1', VC_API_HASH: 'y' }), []);

// caption: no link of any kind survives
const cap = m.scrubCaption('Song https://youtube.com/watch?v=abc www.example.com/x end');
assert.ok(!/https?:|youtube|example/.test(cap), cap);
assert.ok(cap.includes('Song') && cap.includes('end'));

// job validation
assert.strictEqual(m.validateJob({ chat_id: 123, kind: 'video', url: 'https://a.b/c.mp4' }), null);
assert.strictEqual(m.validateJob({ chat_id: -100123, kind: 'audio', url: 'https://a.b/c.mp3' }), null);
assert.ok(m.validateJob({ chat_id: 0, kind: 'video', url: 'https://a.b/c.mp4' }));
assert.ok(m.validateJob({ chat_id: 1, kind: 'photo', url: 'https://a.b/c.jpg' }));
assert.ok(m.validateJob({ chat_id: 1, kind: 'video', url: 'file:///etc/passwd' }));

// route wired in the shared Altare server, same token auth
const vss = fs.readFileSync(path.join(__dirname, '..', 'lib', 'videoStickerServer.js'), 'utf8');
assert.ok(vss.includes("url === '/mtproto-send'"));
assert.ok(vss.includes("require('./mtprotoSender')"));

// python sender: no polling, same-bot token from env, syntax valid
const py = fs.readFileSync(path.join(__dirname, '..', 'mtproto-send', 'send.py'), 'utf8');
assert.ok(py.includes('no_updates=True'));
assert.ok(py.includes('os.environ["BOT_TOKEN"]'));
assert.ok(!py.includes('app.run('));
execFileSync('python3', ['-m', 'py_compile', path.join(__dirname, '..', 'mtproto-send', 'send.py')]);

console.log('check-mtproto-sender PASS');
