'use strict';
/**
 * @MSKVideoCompressorBot sidecar — Pyrogram video compressor running
 * alongside Mahiru in the same Altare app (Ryze sidecar pattern).
 * Starts ONLY when all of these env vars are set (Altare startup command):
 *   VC_API_ID, VC_API_HASH, VC_BOT_TOKEN, VC_ADMIN_IDS
 * Env missing = stays silently off. Values are never logged (redacted).
 * A compressor crash/absence must never affect Mahiru: every path is
 * guarded and restarts are capped with backoff.
 */
const fs = require('fs');
const https = require('https');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const REQUIRED = ['VC_API_ID', 'VC_API_HASH', 'VC_BOT_TOKEN', 'VC_ADMIN_IDS'];
const SCRIPT = path.join(ROOT, 'video-compressor', 'main.py');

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
  const dataDir = env.VC_DATA_DIR || path.join(root, 'data', 'video-compressor');
  return {
    ...env,
    TZ: 'Asia/Dhaka',
    API_ID: env.VC_API_ID,
    API_HASH: env.VC_API_HASH,
    BOT_TOKEN: env.VC_BOT_TOKEN,
    ADMIN_IDS: env.VC_ADMIN_IDS,
    VC_DATA_DIR: dataDir,
    PYTHONUNBUFFERED: '1',
    PYTHONPATH: [path.join(root, 'data', 'vc-pylibs'), env.PYTHONPATH || ''].filter(Boolean).join(path.delimiter),
  };
}

let child = null;
let restarts = [];
let stopped = false;

function log(msg) { console.log(`[VCOMPRESS] ${redact(msg)}`); }

// Pidfile in DATA_DIR (survives .update overlay): after a Mahiru
// self-restart an orphaned compressor would poll the same bot token as
// the new one and both go silent/conflict. Kill the stale one first,
// only when its cmdline really is this script (pid-reuse guard).
function pidFile(dataDir) { return path.join(dataDir, '.video-compressor.pid'); }
function pidAlive(pid) {
  try { process.kill(pid, 0); } catch (e) { return !!(e && e.code === 'EPERM'); }
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    if (stat.slice(stat.lastIndexOf(')') + 2).startsWith('Z')) return false;
  } catch {}
  return true;
}
function isCompressorCmdline(pid) {
  try {
    const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8');
    return cmd.includes('video-compressor') && cmd.includes('main.py');
  } catch { return null; }
}
function sleepSync(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch {}
}
function killStale(dataDir) {
  let pid = 0;
  try { pid = parseInt(fs.readFileSync(pidFile(dataDir), 'utf8').trim(), 10) || 0; } catch {}
  if (!pid || pid === process.pid || !pidAlive(pid)) return { killed: false, pid };
  if (isCompressorCmdline(pid) === false) {
    log(`stale pidfile pid=${pid} compressor na (pid reuse), kill hobe na`);
    return { killed: false, pid, reused: true };
  }
  log(`purano compressor pid=${pid} beche ache, notun start-er age bondho kora hocche`);
  try { process.kill(pid, 'SIGTERM'); } catch {}
  for (let waited = 0; waited < 5000 && pidAlive(pid); waited += 100) sleepSync(100);
  if (pidAlive(pid)) {
    try { process.kill(pid, 'SIGKILL'); } catch {}
    for (let waited = 0; waited < 2000 && pidAlive(pid); waited += 100) sleepSync(100);
  }
  return { killed: !pidAlive(pid), pid };
}

function findPython(env) {
  const candidates = [env.VC_PYTHON, 'python3', 'python'].filter(Boolean);
  for (const cmd of candidates) {
    try {
      const r = spawnSync(cmd, ['--version'], { timeout: 5000, encoding: 'utf8' });
      if (r.status === 0) return cmd;
    } catch {}
  }
  return null;
}
function ffmpegOk() {
  try {
    const r = spawnSync('ffmpeg', ['-version'], { timeout: 5000, encoding: 'utf8' });
    return r.status === 0;
  } catch { return false; }
}
function importOk(python, childEnv, code) {
  try {
    const r = spawnSync(python, ['-c', code], {
      timeout: 20000, encoding: 'utf8', env: childEnv,
    });
    return r.status === 0;
  } catch { return false; }
}
function pyrogramOk(python, childEnv) {
  return importOk(python, childEnv, 'import pyrogram; from pyrogram import Client, filters, enums');
}
// TgCrypto thakle Pyrogram-er download/upload onek druto hoy; na thakle
// bot chole, kintu speed kom (2026-12-23 log: "TgCrypto is missing").
function depsOk(python, childEnv) {
  return pyrogramOk(python, childEnv) && importOk(python, childEnv, 'import tgcrypto');
}
// Altare data/-te pip.pyz file-i chilo na (2026-12-23 check), tai na
// thakle bootstrap.pypa.io theke namiye data/pip.pyz-te rakha hoy.
function downloadPipPyz(dest, done, url = 'https://bootstrap.pypa.io/pip/pip.pyz', redirects = 0) {
  let finished = false;
  const finish = (ok, why) => { if (!finished) { finished = true; done(ok, why); } };
  let req;
  try {
    req = https.get(url, { timeout: 60000 }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (redirects >= 5) return finish(false, 'too many redirects');
        return downloadPipPyz(dest, done, new URL(res.headers.location, url).href, redirects + 1);
      }
      if (res.statusCode !== 200) { res.resume(); return finish(false, `HTTP ${res.statusCode}`); }
      const tmp = `${dest}.tmp-${process.pid}`;
      const out = fs.createWriteStream(tmp);
      let bytes = 0;
      res.on('data', (d) => { bytes += d.length; if (bytes > 20 * 1024 * 1024) req.destroy(new Error('pip.pyz too large')); });
      res.pipe(out);
      out.on('error', (e) => { try { fs.unlinkSync(tmp); } catch {} finish(false, e.message); });
      out.on('finish', () => {
        try {
          // Sanity: pip.pyz ekta zipapp, koyek MB hoy; chhoto/HTML hole bad.
          const fd = fs.openSync(tmp, 'r');
          const head = Buffer.alloc(64);
          fs.readSync(fd, head, 0, 64, 0);
          fs.closeSync(fd);
          const headText = head.toString('latin1');
          if (bytes < 512 * 1024 || !(headText.startsWith('PK') || headText.includes('\nPK'))) {
            fs.unlinkSync(tmp);
            return finish(false, `bad pip.pyz download (${bytes} bytes)`);
          }
          fs.renameSync(tmp, dest);
          finish(true, `${bytes} bytes`);
        } catch (e) { try { fs.unlinkSync(tmp); } catch {} finish(false, e.message); }
      });
    });
  } catch (e) { return finish(false, e.message); }
  req.on('timeout', () => req.destroy(new Error('pip.pyz download timeout')));
  req.on('error', (e) => finish(false, e.message));
}
function installDeps(python, childEnv, done) {
  const target = path.join(ROOT, 'data', 'vc-pylibs');
  fs.mkdirSync(target, { recursive: true });
  // Altare image-e pip module nai ("No module named pip", 2026-12-23 log);
  // Ryze startup data/pip.pyz diye install kore, ekhaneo sei poth age.
  const pipPyz = path.join(ROOT, 'data', 'pip.pyz');
  const finishInstall = () => {
    if (depsOk(python, childEnv)) return done(true);
    // TgCrypto install fail holeo compressor bondho hobe na: pyrogram
    // thakle seta diyei cholbe, sudhu speed kom thakbe.
    if (pyrogramOk(python, childEnv)) {
      log('tgcrypto nai (install fail?) — compressor pyrogram diyei cholbe, download/upload speed kom thakbe');
      return done(true);
    }
    return done(false);
  };
  const runInstall = (packages, label, next) => {
    log(`${label} installing to data/vc-pylibs via data/pip.pyz (Mahiru unaffected)...`);
    const pip = spawn(python, [pipPyz, 'install', '--disable-pip-version-check', '--upgrade',
      '--target', target, ...packages],
      { env: childEnv });
    const killer = setTimeout(() => { try { pip.kill('SIGKILL'); } catch {} }, 240000);
    pip.stdout.on('data', (d) => log(String(d).trim().split('\n').slice(-1)[0]));
    pip.stderr.on('data', (d) => log(String(d).trim().split('\n').slice(-1)[0]));
    pip.on('error', () => { clearTimeout(killer); next(false); });
    pip.on('exit', (code) => { clearTimeout(killer); next(code === 0); });
  };
  const installAll = () => runInstall(
    ['-r', path.join(ROOT, 'video-compressor', 'requirements.txt')],
    'pyrogram+tgcrypto missing,',
    (ok) => {
      if (ok || pyrogramOk(python, childEnv)) return finishInstall();
      // tgcrypto build fail-e puro install atke gele pyrogram alada
      // install kore compressor chalu rakha hoy.
      log('pyrogram+tgcrypto install fail, sudhu pyrogram install kore dekhchi...');
      runInstall(['pyrogram>=2.0.106'], 'pyrogram', () => finishInstall());
    },
  );
  if (fs.existsSync(pipPyz)) return installAll();
  log('data/pip.pyz nai, bootstrap.pypa.io theke download hocche (Mahiru unaffected)...');
  downloadPipPyz(pipPyz, (ok, why) => {
    if (!ok) {
      log(`pip.pyz download fail (${why})`);
      return finishInstall();
    }
    log(`pip.pyz download ok (${why})`);
    installAll();
  });
}

function startChild(python, childEnv) {
  if (stopped || child) return;
  fs.mkdirSync(childEnv.VC_DATA_DIR, { recursive: true });
  child = spawn(python, [SCRIPT], { env: childEnv, cwd: ROOT });
  try { fs.writeFileSync(pidFile(childEnv.VC_DATA_DIR), String(child.pid)); } catch {}
  log(`started pid=${child.pid} data=${childEnv.VC_DATA_DIR}`);
  const pipe = (stream) => stream.on('data', (d) => {
    for (const line of String(d).split(/\r?\n/)) if (line.trim()) log(line.trim());
  });
  pipe(child.stdout); pipe(child.stderr);
  child.on('error', (e) => log(`spawn error: ${e.message}`));
  child.on('exit', (code, signal) => {
    log(`exited code=${code} signal=${signal || ''}`);
    try {
      const pf = pidFile(childEnv.VC_DATA_DIR);
      if (parseInt(fs.readFileSync(pf, 'utf8').trim(), 10) === child.pid) fs.unlinkSync(pf);
    } catch {}
    child = null;
    if (stopped) return;
    const now = Date.now();
    restarts = restarts.filter((t) => now - t < 3600000);
    if (restarts.length >= 5) {
      log('restart cap (5/hour) hit, 15 minute pore abar try hobe; Mahiru unaffected');
      setTimeout(() => { restarts = []; if (!stopped && !child) startChild(python, childEnv); }, 15 * 60000).unref?.();
      return;
    }
    const delay = [5000, 15000, 30000, 60000, 60000][restarts.length] || 60000;
    restarts.push(now);
    setTimeout(() => startChild(python, childEnv), delay).unref?.();
  });
}

function startVideoCompressorSidecar(env = process.env) {
  try {
    const missing = missingEnv(env);
    if (missing.length) {
      log(`env nai (${missing.join(', ')}) — compressor bondho thakbe, Mahiru unaffected`);
      return { started: false, reason: 'missing-env', missing };
    }
    if (!fs.existsSync(SCRIPT)) {
      log('video-compressor/main.py nai — compressor bondho, Mahiru unaffected');
      return { started: false, reason: 'no-script' };
    }
    const python = findPython(env);
    if (!python) { log('no python3/python in this image — compressor off, Mahiru unaffected'); return { started: false, reason: 'no-python' }; }
    if (!ffmpegOk()) { log('ffmpeg nai — compressor off, Mahiru unaffected'); return { started: false, reason: 'no-ffmpeg' }; }
    const childEnv = buildChildEnv(env);
    // Update overlay-te main.py bodle geleo Mahiru restart na hole
    // purano compressor code-i cholte thakto (owner 2026-12-24:
    // Customize fix push-er poreo live-e ager moto). File bodlale
    // child restart, exit handler notun code diye abar tulbe.
    try {
      fs.watchFile(SCRIPT, { interval: 5000 }, (curr, prev) => {
        if (curr.mtimeMs !== prev.mtimeMs && child && !stopped) {
          log('video-compressor/main.py bodleche (update overlay), compressor restart hocche notun code-e');
          restarts = [];
          try { child.kill('SIGTERM'); } catch {}
        }
      });
    } catch (e) { log(`watch error (Mahiru unaffected): ${e.message}`); }
    const boot = () => {
      try { killStale(childEnv.VC_DATA_DIR); } catch (e) { log(`stale check error: ${e.message}`); }
      startChild(python, childEnv);
      const shutdown = () => { stopped = true; try { child && child.kill('SIGTERM'); } catch {} };
      process.once('SIGTERM', shutdown);
      process.once('SIGINT', shutdown);
      process.once('exit', shutdown);
    };
    if (depsOk(python, childEnv)) boot();
    else installDeps(python, childEnv, (ok) => {
      if (ok) boot();
      else log('pyrogram unavailable (pip failed/blocked) — compressor off, Mahiru unaffected');
    });
    return { started: true, python };
  } catch (e) {
    log(`sidecar error (Mahiru unaffected): ${e.message}`);
    return { started: false, reason: 'error' };
  }
}

module.exports = { startVideoCompressorSidecar, missingEnv, buildChildEnv, redact, REQUIRED, killStale, pidFile, downloadPipPyz, depsOk, pyrogramOk };
