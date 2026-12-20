'use strict';
// Auto-restart after .update (Msk 2026-12-14): hosts do not restart a
// clean exit, so update must spawn a replacement process, never bare-exit.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const sr = require('../lib/selfRestart');

// Child env carries boot-delay + parent pid + reason, keeps other env.
const env = sr.buildChildEnv({ FOO: 'bar' }, { now: 100000, delayMs: 4000, reason: 'update', parentPid: 42 });
assert.strictEqual(env.FOO, 'bar');
assert.strictEqual(env.MAHIRU_SELF_RESTART_AT, '104000');
assert.strictEqual(env.MAHIRU_SELF_RESTART_PARENT_PID, '42');
assert.strictEqual(env.MAHIRU_SELF_RESTART_REASON, 'update');

// Spawn shape: same node, entry, cwd, detached, inherit stdio; parent
// exits after spawn; second call is a no-op (double-start guard).
let spawned = null, unrefed = false, exited = null, timerMs = null;
const child = sr.selfRestart({
    reason: 'update',
    entry: '/app/index.js', cwd: '/app', execPath: '/usr/bin/node',
    env: { FOO: 'bar' }, now: 100000, log: () => {},
    spawnImpl: (cmd, args, opts) => { spawned = { cmd, args, opts }; return { pid: 99, unref: () => { unrefed = true; } }; },
    exitImpl: (code) => { exited = code; },
    setTimeoutImpl: (fn, ms) => { timerMs = ms; fn(); },
});
assert.strictEqual(child.pid, 99);
assert.strictEqual(spawned.cmd, '/usr/bin/node');
assert.deepStrictEqual(spawned.args, ['/app/index.js']);
assert.strictEqual(spawned.opts.cwd, '/app');
assert.strictEqual(spawned.opts.detached, true);
assert.strictEqual(spawned.opts.stdio, 'inherit');
assert.strictEqual(spawned.opts.env.MAHIRU_SELF_RESTART_AT, '104000');
assert.strictEqual(unrefed, true);
assert.strictEqual(timerMs, sr.PARENT_EXIT_MS);
assert.strictEqual(exited, 0, 'parent exits only after spawn');
assert.strictEqual(sr.selfRestart({ spawnImpl: () => { throw new Error('must not spawn twice'); }, log: () => {} }), false);

// Child-side wait: future timestamp sleeps the remainder (capped), past = 0.
let slept = null;
assert.strictEqual(sr.waitForSelfRestartDelay({ MAHIRU_SELF_RESTART_AT: '104000' }, 100000, (ms) => { slept = ms; }), 4000);
assert.strictEqual(slept, 4000);
assert.strictEqual(sr.waitForSelfRestartDelay({ MAHIRU_SELF_RESTART_AT: '90000' }, 100000, () => { throw new Error('no sleep'); }), 0);
assert.strictEqual(sr.waitForSelfRestartDelay({}, 100000), 0);

// Entry resolution.
assert.strictEqual(sr.resolveEntry('/app', '/app/index.js'), '/app/index.js');
assert.strictEqual(sr.resolveEntry('/app', ''), path.join('/app', 'index.js'));

// Update path calls selfRestart, no bare process.exit left in update.js.
const updateSrc = fs.readFileSync(path.join(__dirname, '..', 'commands', 'update.js'), 'utf8');
assert.ok(updateSrc.includes("selfRestart({ reason: 'update' })"), 'update uses selfRestart');
// Update-complete notice goes out exactly once (Msk 2026-12-14 double
// notice): updateCommand sends it, restartProcess must not send again.
assert.strictEqual((updateSrc.match(/আপডেট সম্পন্ন/g) || []).length, 1,
    'update-complete notice text appears exactly once in update.js');
const restartBody = updateSrc.slice(updateSrc.indexOf('async function restartProcess'),
    updateSrc.indexOf('async function backupBeforeUpdate'));
assert.ok(!restartBody.includes('sendMessage'), 'restartProcess sends no notice');
assert.ok(!/process\.exit\(0\)/.test(updateSrc), 'no bare process.exit(0) in update.js');
// index.js waits before connecting; transfer export still exits (intended).
const indexSrc = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
assert.ok(indexSrc.indexOf('waitForSelfRestartDelay') < indexSrc.indexOf('startRyzeSidecar'), 'child waits before Ryze/connect');
// Telegram restart/restore defaults go through restartExit, not bare exit.
const tgSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');
assert.ok(!/deps\.exitProcess \|\| \(\(c/.test(tgSrc), 'no bare-exit defaults in telegramControl');

// .update ekta message-ei edit (Msk 2026-12-16 screenshot: backup check /
// backup result / complete alada alada message asto): sob stage stage()
// diye, prothomta quoted send, bakigula { text, edit: statusKey }.
const updBody = updateSrc.slice(updateSrc.indexOf('async function updateCommand'));
assert.ok(updBody.includes('edit: statusKey'), 'update stages edit the same message');
assert.strictEqual((updBody.match(/sock\.sendMessage/g) || []).length, 4,
    'only owner-guard + stage send/edit/delete-old in updateCommand, no separate stage messages');
for (const marker of ['backup check হচ্ছে', 'বট আপডেট হচ্ছে', 'আপডেট সম্পন্ন', 'আপডেট ব্যর্থ'])
    assert.ok(new RegExp('stage\\([^)]*' + marker).test(updBody) || updBody.includes(marker),
        'stage covers: ' + marker);
assert.ok(tgSrc.includes("id: String(sent?.message_id || editMessageId || 'update')"),
    'telegram fakeSock returns a key so stages stay edit-in-place');

console.log('check-auto-restart OK');
