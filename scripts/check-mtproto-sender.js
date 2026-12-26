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


// loading: owner format-e bar, shotangsho, Size, Speed, ETA
const lt = m.formatLoading('Downloading', 'Manike', 15*1048576, 30*1048576, 2*1048576);
assert.ok(lt.includes('📥 Downloading: Manike'), lt);
assert.ok(lt.includes('[▰▰▰▰▰▱▱▱▱▱]  50.00%'), lt);
assert.ok(/📦 Size:\s+15\.0 MB \/\s+30\.0 MB/.test(lt), lt);
assert.ok(/⚡ Speed:\s+2\.0 MB\/s/.test(lt), lt);
assert.ok(/⏳ ETA:\s+8s/.test(lt), lt);
// card lore na: line songkhya o protita line-er doirgho sob stage-e ek
const stages = [['Preparing',0,0,0,0],['Downloading',9*1048576,18*1048576,1048576,7],['Uploading',18*1048576,18*1048576,3*1048576,42]]
  .map(([st,d,t,sp,el]) => m.formatLoading(st,'Manike (Full Video): Thank God | Nora,Sidharth',d,t,sp,el));
for (const x of stages) assert.strictEqual(x.split('\n').length, 6, x);
assert.deepStrictEqual(stages[0].split('\n').map(l=>l.length), stages[1].split('\n').map(l=>l.length));
assert.deepStrictEqual(stages[1].split('\n').map(l=>l.length), stages[2].split('\n').map(l=>l.length));
assert.ok(py.includes('progress=progress'));
assert.ok(py.includes('⚡ Speed:'));

// loading thumbnail chobi + caption: caption edit asol poth, text edit
// chobir message-e fail kore; fail log-e, thumbnail-soho fallback loading
const js = fs.readFileSync(path.join(__dirname, '..', 'lib', 'mtprotoSender.js'), 'utf8');
assert.ok(js.includes("botApi('editMessageCaption'"), 'caption edit nai');
assert.ok(js.includes("botApi('sendPhoto'"), 'thumbnail fallback nai');
assert.ok(js.includes('loading edit fail'), 'edit fail log nai');
assert.ok(py.includes('edit_message_caption'), 'py caption edit nai');
assert.ok(!lt.includes('▬') && !lt.includes('--:--'), lt);

// sending status eshe off: owner cookies flag, 720p fallback, heartbeat,
// fail-e nirob noy (notifyFailure) — 2026-12-26 owner live test
assert.ok(js.includes('owner: body.owner === true'), 'owner cookies flag nai');
assert.ok(js.includes('qualityLadder(wantQuality)'), 'quality fallback ladder nai');
assert.ok(js.includes('notifyFailure'), 'fail notify nai');
assert.ok(js.includes('report.heartbeat'), 'heartbeat nai');

// video ashe kintu loading/thumbnail nai (2026-12-26 owner live test):
// download shurur agei loading jachai/bosano, heartbeat mora id-te
// atke na theke nijer thumbnail loading, video theke frame thumbnail
assert.ok(js.includes('await report.start()'), 'loading start jachai nai');
assert.ok(js.includes('ensureLoading'), 'ensureLoading nai');
assert.ok(js.includes('thumbnail loading send fail'), 'chobi fail-e text fallback nai');
assert.ok(js.includes("'-frames:v'"), 'video frame thumbnail nai');
assert.ok(py.includes('loading replace fail'), 'py loading replace nai');

// quality button (2026-12-26): 360/480 click-e sei quality-i,
// chawa na paile niche sera, caption-e asol quality, total na
// janle bhua shotangsho/ETA noy
assert.strictEqual(m.parseQuality({ kind: 'video', quality: 360 }), 360);
assert.strictEqual(m.parseQuality({ kind: 'video', quality: 480 }), 480);
assert.strictEqual(m.parseQuality({ kind: 'video', quality: 720 }), 720);
assert.strictEqual(m.parseQuality({ kind: 'video', quality: 1080 }), 1080);
assert.strictEqual(m.parseQuality({ kind: 'video' }), 1080);
assert.strictEqual(m.parseQuality({ kind: 'audio', quality: 360 }), 0);
assert.deepStrictEqual(m.qualityLadder(1080), [1080, 720, 480, 360]);
assert.deepStrictEqual(m.qualityLadder(720), [720, 480, 360]);
assert.deepStrictEqual(m.qualityLadder(360), [360]);
assert.ok(m.fillCaptionQuality('Manike', 720).includes('Quality: 720p'));
assert.ok(m.fillCaptionQuality('Manike\n🎬 Quality: 1080p', 720).includes('Quality: 720p'));
const lt2 = m.formatLoading('Downloading', 'Manike', 5*1048576, 0, 1048576);
assert.ok(/📦 Size:\s+5\.0 MB/.test(lt2), lt2);
assert.ok(/⚡ Speed:\s+1\.0 MB\/s/.test(lt2), lt2);
assert.ok(lt2.includes('[▱▱▱▱▱▱▱▱▱▱]   0.00%'), lt2);
assert.ok(/⏳ ETA:\s+--/.test(lt2), lt2);
const lt3 = m.formatLoading('Downloading', 'Manike', 0, 0, 0);
assert.ok(lt3.includes('[▱▱▱▱▱▱▱▱▱▱]   0.00%'), lt3);
assert.ok(/📦 Size:\s+0 B/.test(lt3), lt3);
assert.ok(/⚡ Speed:\s+0 B\/s/.test(lt3), lt3);
const vd = fs.readFileSync(path.join(__dirname, '..', 'lib', 'videoDownload.js'), 'utf8');
assert.ok(vd.includes('bv*[height<=${maxHeight}]'), 'yt-dlp quality selector nai');
assert.ok(!vd.includes('best[height<=480]'), 'purono 480-first selector roye geche');
assert.ok(!vd.includes('quality: external skip'), 'quality-teo samplecut age');

console.log('check-mtproto-sender PASS');
