'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { isEnabled, missingEnv, buildChildEnv, redact, startRyzeSidecar, killStaleRyze, ryzePidFile } = require('../lib/ryzeSidecar');

assert.strictEqual(isEnabled({}), false, 'disabled by default');
assert.strictEqual(isEnabled({ RYZE_ENABLED: '1' }), true);
assert.deepStrictEqual(missingEnv({}), ['RYZE_BOT_TOKEN', 'RYZE_ADMIN_ID', 'RYZE_TOKEN_ENCRYPTION_KEY']);
assert.strictEqual(startRyzeSidecar({}).started, false, 'no env = no start');
assert.strictEqual(startRyzeSidecar({ RYZE_ENABLED: '1' }).reason, 'missing-env');

const env = { RYZE_ENABLED: '1', RYZE_BOT_TOKEN: 'secret-token-value', RYZE_ADMIN_ID: '42', RYZE_TOKEN_ENCRYPTION_KEY: 'secret-key-value', PORT: '3000', TELEGRAM_BOT_TOKEN: 'mahiru-token' };
const child = buildChildEnv(env, '/app');
assert.strictEqual(child.BOT_TOKEN, 'secret-token-value');
assert.strictEqual(child.ADMIN_ID, '42');
assert.strictEqual(child.PORT, '10001', 'Ryze port must not collide with Mahiru PORT');
assert.strictEqual(child.FLASK_HOST, '127.0.0.1');
assert.ok(child.DATA_DIR.endsWith(path.join('data', 'ryze')));
assert.ok(!redact('token secret-token-value key secret-key-value', env).includes('secret-'), 'logs redact secrets');

const py = fs.readFileSync(path.join(__dirname, '..', 'ryze', 'ryze_bot.py'), 'utf8');
assert.ok(py.includes('https://t.me/MSKnet0') && py.includes('https://t.me/M_S_K_Internet'), 'only allowed channels');
const channels = [...py.matchAll(/https:\/\/t\.me\/([A-Za-z0-9_]+)/g)].map((m) => m[1]).filter((c) => c !== 'share');
assert.deepStrictEqual([...new Set(channels)].sort(), ['MSKnet0', 'M_S_K_Internet']);
assert.ok(!/[0-9]{8,}:[A-Za-z0-9_-]{30,}/.test(py), 'no hardcoded bot token');
const index = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
assert.ok(index.includes('ryzeSidecar'), 'index hooks sidecar');
// Stale purano Ryze process (Msk 2026-12-20): .update-er por purano
// python beche thakle notun start-er age bondho hotei hobe, naile ek-i
// token-e dui polling conflict-e /start nirob.
{
  const os = require('os');
  const { spawn } = require('child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ryze-stale-'));
  const fake = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)', 'ryze_bot.py'], { stdio: 'ignore' });
  fs.writeFileSync(ryzePidFile(dir), String(fake.pid));
  const res = killStaleRyze(dir);
  assert.strictEqual(res.killed, true, 'stale Ryze process bondho hoyni');
  let alive = true;
  try { process.kill(fake.pid, 0); } catch { alive = false; }
  try {
    const stat = fs.readFileSync(`/proc/${fake.pid}/stat`, 'utf8');
    if (stat.slice(stat.lastIndexOf(')') + 2).startsWith('Z')) alive = false;
  } catch { alive = false; }
  assert.strictEqual(alive, false, 'stale Ryze pid ekhono beche ache');
  // Pid reuse: ryze_bot.py na hole kill hobe na.
  const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore' });
  fs.writeFileSync(ryzePidFile(dir), String(other.pid));
  const res2 = killStaleRyze(dir);
  if (fs.existsSync('/proc/self/cmdline')) {
    assert.strictEqual(res2.killed, false, 'pid reuse hole onno process kill hoyeche');
    other.kill('SIGKILL');
  }
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('check-ryze-sidecar OK');
