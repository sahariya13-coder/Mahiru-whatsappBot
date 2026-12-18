'use strict';
/**
 * Ryze (Banglalink) sidecar — runs alongside Mahiru in the same Altare app.
 * DISABLED by default. Enable only with RYZE_ENABLED=1 plus:
 *   RYZE_BOT_TOKEN, RYZE_ADMIN_ID, RYZE_TOKEN_ENCRYPTION_KEY
 * (separate bot/token/process from Mahiru; values never logged).
 * A Ryze crash/absence must never affect Mahiru: every path is guarded,
 * restarts are capped with backoff, and under RAM/CPU pressure Ryze is
 * stopped first.
 */
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const REQUIRED = ['RYZE_BOT_TOKEN', 'RYZE_ADMIN_ID', 'RYZE_TOKEN_ENCRYPTION_KEY'];

function isEnabled(env = process.env) {
  return /^(1|true|yes|on)$/i.test(String(env.RYZE_ENABLED || '').trim());
}
function missingEnv(env = process.env) {
  return REQUIRED.filter((k) => !String(env[k] || '').trim());
}
function redact(text, env = process.env) {
  let out = String(text);
  for (const k of REQUIRED) {
    const v = String(env[k] || '').trim();
    if (v.length >= 6) out = out.split(v).join('[redacted]');
  }
  return out;
}
function buildChildEnv(env = process.env, root = ROOT) {
  const dataDir = env.RYZE_DATA_DIR || path.join(root, 'data', 'ryze');
  return {
    ...env,
    TZ: 'Asia/Dhaka',
    BOT_TOKEN: env.RYZE_BOT_TOKEN,
    ADMIN_ID: env.RYZE_ADMIN_ID,
    TOKEN_ENCRYPTION_KEY: env.RYZE_TOKEN_ENCRYPTION_KEY,
    DATA_DIR: dataDir,
    PORT: String(env.RYZE_PORT || 10001),
    FLASK_HOST: '127.0.0.1',
    BOT_THREADS: String(Math.min(2, Math.max(1, parseInt(env.RYZE_BOT_THREADS || '2', 10) || 2))),
    PYTHONUNBUFFERED: '1',
    PYTHONPATH: [path.join(root, 'data', 'ryze-pylibs'), env.PYTHONPATH || ''].filter(Boolean).join(path.delimiter),
  };
}

let child = null;
let restarts = [];
let guardTimer = null;
let stopped = false;
let lastCpu = null;
let cpuHot = 0;
let childStartedAt = 0;
let overStreak = 0;
let guardStopped = false;
let respawnTimer = null;

// Boot spike (Mahiru session load + Ryze imports) must not kill Ryze:
// ignore memory for a grace period, then require sustained pressure.
const GUARD_GRACE_MS = 120000; // 2 min after each Ryze start
const GUARD_SUSTAINED_CHECKS = 6; // 6 x 10s = 60s continuously over limit
const GUARD_RESPAWN_HYSTERESIS_MB = 15; // respawn below limit-15 (~215MB)
const GUARD_RESPAWN_CHECK_MS = 15000;

function log(msg) { console.log(`[RYZE] ${redact(msg)}`); }

function findPython(env) {
  const candidates = [env.RYZE_PYTHON, 'python3', 'python'].filter(Boolean);
  for (const cmd of candidates) {
    try {
      const r = spawnSync(cmd, ['--version'], { timeout: 5000, encoding: 'utf8' });
      if (r.status === 0) return cmd;
    } catch {}
  }
  return null;
}
function depsOk(python, childEnv) {
  try {
    // cryptography alone can import while its native _cffi_backend (built
    // for another Python, e.g. after a Node image change) is broken;
    // fernet is what ryze_bot actually uses, so check that path.
    const r = spawnSync(python, ['-c', 'import telebot, flask, requests, _cffi_backend; from cryptography.fernet import Fernet'], {
      timeout: 20000, encoding: 'utf8', env: childEnv,
    });
    return r.status === 0;
  } catch { return false; }
}
function installDeps(python, childEnv, done) {
  const target = path.join(ROOT, 'data', 'ryze-pylibs');
  fs.mkdirSync(target, { recursive: true });
  log('python deps missing, installing to data/ryze-pylibs (Mahiru unaffected)...');
  // --upgrade: an old ryze-pylibs built for another Python must be
  // replaced, not kept because pip sees the packages already present.
  const pip = spawn(python, ['-m', 'pip', 'install', '--disable-pip-version-check', '--upgrade',
    '--target', target, '-r', path.join(ROOT, 'ryze', 'requirements.txt')],
    { env: childEnv });
  const killer = setTimeout(() => { try { pip.kill('SIGKILL'); } catch {} }, 240000);
  pip.stdout.on('data', (d) => log(String(d).trim().split('\n').slice(-1)[0]));
  pip.stderr.on('data', (d) => log(String(d).trim().split('\n').slice(-1)[0]));
  pip.on('error', () => { clearTimeout(killer); done(false); });
  pip.on('exit', (code) => { clearTimeout(killer); done(code === 0 && depsOk(python, childEnv)); });
}

function startChild(python, childEnv) {
  if (stopped || child) return;
  fs.mkdirSync(childEnv.DATA_DIR, { recursive: true });
  child = spawn(python, [path.join(ROOT, 'ryze', 'ryze_bot.py')], { env: childEnv, cwd: ROOT });
  childStartedAt = Date.now();
  overStreak = 0;
  cpuHot = 0;
  log(`started pid=${child.pid} data=${childEnv.DATA_DIR} port=${childEnv.PORT}`);
  const pipe = (stream) => stream.on('data', (d) => {
    for (const line of String(d).split(/\r?\n/)) if (line.trim()) log(line.trim());
  });
  pipe(child.stdout); pipe(child.stderr);
  child.on('error', (e) => log(`spawn error: ${e.message}`));
  child.on('exit', (code, signal) => {
    log(`exited code=${code} signal=${signal || ''}`);
    child = null;
    if (stopped) return;
    if (guardStopped) {
      // Guard stop is not a crash: no restart-cap/cooldown. Poll memory
      // and respawn automatically once it drops below the hysteresis line.
      const waitRespawn = () => {
        if (stopped || child) return;
        const memMb = containerMemoryMb();
        const limitMb = guardLimitMb();
        if (shouldRespawn(memMb, limitMb)) {
          guardStopped = false;
          log(`memory recovered (${memMb.toFixed(0)}MB < ${(limitMb - GUARD_RESPAWN_HYSTERESIS_MB).toFixed(0)}MB), respawning Ryze`);
          startChild(python, childEnv);
        } else {
          respawnTimer = setTimeout(waitRespawn, GUARD_RESPAWN_CHECK_MS);
          respawnTimer.unref?.();
        }
      };
      respawnTimer = setTimeout(waitRespawn, GUARD_RESPAWN_CHECK_MS);
      respawnTimer.unref?.();
      return;
    }
    const now = Date.now();
    restarts = restarts.filter((t) => now - t < 3600000);
    if (restarts.length >= 5) { log('restart cap (5/hour) hit, Ryze stays off; Mahiru unaffected'); return; }
    const delay = [5000, 15000, 30000, 60000, 60000][restarts.length] || 60000;
    restarts.push(now);
    setTimeout(() => startChild(python, childEnv), delay).unref?.();
  });
}

function containerMemoryMb() {
  // Whole-container usage (Mahiru + Ryze), not just parent RSS.
  for (const f of ['/sys/fs/cgroup/memory.current', '/sys/fs/cgroup/memory/memory.usage_in_bytes']) {
    try { const n = Number(fs.readFileSync(f, 'utf8').trim()); if (n > 0) return n / 1048576; } catch {}
  }
  return process.memoryUsage().rss / 1048576;
}
function guardLimitMb() {
  const explicit = parseInt(process.env.RYZE_RAM_GUARD_MB || '', 10);
  if (explicit > 0) return explicit;
  try {
    const { getMemoryLimitBytes } = require('./hostingResources');
    const limit = getMemoryLimitBytes();
    if (limit) return Math.round(limit / 1048576 * 0.90); // 256MB host -> ~230MB
  } catch {}
  return 230;
}
function evaluateGuard({ now, startedAt, memMb, limitMb, streak }) {
  if (now - startedAt < GUARD_GRACE_MS) return { action: 'grace', streak: 0 };
  if (memMb <= limitMb) return { action: 'ok', streak: 0 };
  const next = streak + 1;
  return { action: next >= GUARD_SUSTAINED_CHECKS ? 'stop' : 'wait', streak: next };
}
function shouldRespawn(memMb, limitMb) {
  return memMb < limitMb - GUARD_RESPAWN_HYSTERESIS_MB;
}
function resourceGuard() {
  if (!child) return;
  const rssMb = containerMemoryMb();
  const rssLimit = guardLimitMb();
  const cpu = process.cpuUsage();
  let cpuPct = 0;
  if (lastCpu) {
    const elapsedUs = 10000000;
    cpuPct = ((cpu.user - lastCpu.user) + (cpu.system - lastCpu.system)) / elapsedUs * 100;
  }
  lastCpu = cpu;
  const verdict = evaluateGuard({ now: Date.now(), startedAt: childStartedAt, memMb: rssMb, limitMb: rssLimit, streak: overStreak });
  overStreak = verdict.streak;
  cpuHot = verdict.action === 'grace' ? 0 : (cpuPct > 90 ? cpuHot + 1 : 0);
  if (verdict.action === 'stop' || cpuHot >= 3) {
    log(`sustained resource pressure (container=${rssMb.toFixed(0)}MB limit=${rssLimit}MB cpu=${cpuPct.toFixed(0)}%), stopping Ryze first; auto-respawn when memory drops`);
    guardStopped = true;
    overStreak = 0;
    cpuHot = 0;
    try { child.kill('SIGTERM'); } catch {}
  }
}

function startRyzeSidecar(env = process.env) {
  try {
    if (!isEnabled(env)) { log('disabled (RYZE_ENABLED not set)'); return { started: false, reason: 'disabled' }; }
    const missing = missingEnv(env);
    if (missing.length) { log(`enabled but missing env: ${missing.join(', ')} — Ryze stays off`); return { started: false, reason: 'missing-env', missing }; }
    const python = findPython(env);
    if (!python) { log('no python3/python in this image — Ryze stays off, Mahiru unaffected'); return { started: false, reason: 'no-python' }; }
    const childEnv = buildChildEnv(env);
    const boot = () => {
      startChild(python, childEnv);
      guardTimer = setInterval(resourceGuard, 10000);
      guardTimer.unref?.();
      const shutdown = () => { stopped = true; try { child && child.kill('SIGTERM'); } catch {} };
      process.once('SIGTERM', shutdown);
      process.once('SIGINT', shutdown);
      // Self-restart parent exit must not orphan Ryze polling.
      process.once('exit', shutdown);
    };
    if (depsOk(python, childEnv)) boot();
    else installDeps(python, childEnv, (ok) => {
      if (ok) boot();
      else log('python deps unavailable (pip failed/blocked) — Ryze stays off, Mahiru unaffected');
    });
    return { started: true, python };
  } catch (e) {
    log(`sidecar error (Mahiru unaffected): ${e.message}`);
    return { started: false, reason: 'error' };
  }
}

module.exports = { startRyzeSidecar, isEnabled, missingEnv, buildChildEnv, redact, REQUIRED, containerMemoryMb, guardLimitMb, evaluateGuard, shouldRespawn, GUARD_GRACE_MS, GUARD_SUSTAINED_CHECKS };
