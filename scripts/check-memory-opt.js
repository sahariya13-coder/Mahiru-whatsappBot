// Memory opt (2026-12-13): Mahiru+Ryze share one 256MB container (95% full).
// Heap cap, optimizer actually started, fallback thresholds, Ryze cgroup
// guard, store caps, lazy heavy libs. Static + light runtime checks only.
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const must = (hay, needle, label) => { if (!hay.includes(needle)) throw new Error('missing: ' + label); };
const mustNot = (hay, needle, label) => { if (hay.includes(needle)) throw new Error('still present: ' + label); };

const pkg = JSON.parse(read('package.json'));
for (const k of ['start', 'start:optimized']) {
  must(pkg.scripts[k], '--max-old-space-size=128', k + ' heap cap 128');
  must(pkg.scripts[k], '--max-semi-space-size=4', k + ' semi-space 4');
}
must(pkg.scripts.test, 'check-memory-opt.js', 'test wired');

must(read('index.js'), "require('./lib/systemOptimizer').startOptimizer()", 'optimizer started at boot');
mustNot(read('index.js'), "require('libphonenumber-js')", 'unused libphonenumber-js dropped');
mustNot(read('index.js'), "const PhoneNumber = require('awesome-phonenumber')", 'awesome-phonenumber lazy');
must(read('index.js'), 'maxKeys: 1000', 'msgRetryCounterCache capped');
must(read('lib/subBots.js'), 'maxKeys: 1000', 'sub-bot retry cache capped');
mustNot(read('lib/myfunc.js'), "const Jimp = require('jimp')", 'jimp lazy');

const opt = read('lib/systemOptimizer.js');
must(opt, 'getResourceSnapshot } = require', 'getResourceSnapshot imported (was ReferenceError)');
must(opt, 'ramSoftLimitMb: Number(optCfg.ramSoftLimitMb || 185)', 'soft fallback 185');
must(opt, 'ramCriticalLimitMb: Number(optCfg.ramCriticalLimitMb || 222)', 'critical fallback 222');
mustNot(opt, 'limitUnknown: true', 'watchdog no longer skips when limit unknown');

const side = read('lib/ryzeSidecar.js');
must(side, 'memory.current', 'guard reads cgroup container total');
must(side, '* 0.90', 'guard at 90% of limit (~230MB/256)');
must(side, 'GUARD_GRACE_MS = 120000', 'guard boot grace 2min');
must(side, 'GUARD_SUSTAINED_CHECKS = 6', 'guard sustained 60s only');
must(side, 'guardStopped', 'guard stop auto-respawn, no cooldown cap');
mustNot(side, 'cooldown via cap', 'old cooldown cap gone');
mustNot(side, "'1500'", 'old 1500MB guard gone');
must(side, 'setInterval(resourceGuard, 10000)', 'guard interval 10s');
must(side, "RYZE_BOT_THREADS || '4'", 'Ryze threads default 4');
must(read('ryze/ryze_bot.py'), 'os.environ.get("BOT_THREADS", "4")', 'Ryze py threads default 4');

const store = read('lib/lightweight_store.js');
must(store, 'MAX_CHATS = 300', 'store chat cap');
must(store, 'MAX_CONTACTS = 500', 'store contact cap');
must(store, 'SAVE_INTERVAL_MS = 15000', 'store write throttle 15s');
mustNot(store, '...chat\n', 'no full chat object spread');
mustNot(store, '...contact\n', 'no full contact object spread');

// Runtime: guard limit sane, store caps enforced, optimizer stats no crash.
delete process.env.RYZE_RAM_GUARD_MB;
const { guardLimitMb, buildChildEnv, evaluateGuard, shouldRespawn } = require(path.join(root, 'lib/ryzeSidecar'));
const gl = guardLimitMb();
if (!(gl >= 128 && gl <= 230)) throw new Error('guardLimitMb out of range: ' + gl);
// Startup spike inside grace never stops Ryze, however high.
let v = evaluateGuard({ now: 60000, startedAt: 0, memMb: 250, limitMb: 230, streak: 5 });
if (v.action !== 'grace' || v.streak !== 0) throw new Error('grace failed');
// Sustained: 5 over-limit checks wait, 6th stops; a dip resets streak.
let streak = 0;
for (let i = 0; i < 5; i++) { v = evaluateGuard({ now: 200000 + i * 10000, startedAt: 0, memMb: 240, limitMb: 230, streak }); streak = v.streak; if (v.action !== 'wait') throw new Error('sustained wait failed at ' + i); }
v = evaluateGuard({ now: 300000, startedAt: 0, memMb: 240, limitMb: 230, streak });
if (v.action !== 'stop') throw new Error('sustained stop failed');
v = evaluateGuard({ now: 300000, startedAt: 0, memMb: 220, limitMb: 230, streak: 5 });
if (v.action !== 'ok' || v.streak !== 0) throw new Error('dip reset failed');
// Auto-respawn only below hysteresis line (230-15=215).
if (shouldRespawn(220, 230) || !shouldRespawn(214, 230)) throw new Error('respawn hysteresis failed');
if (buildChildEnv({}).BOT_THREADS !== '4') throw new Error('BOT_THREADS default not 4');

const st = require(path.join(root, 'lib/lightweight_store'));
const ev = { handlers: {}, on(n, fn) { this.handlers[n] = fn; } };
st.bind(ev);
ev.handlers['chats.upsert'](Array.from({ length: 400 }, (_, i) => ({ id: i + '@g.us', subject: 's' + i, junk: 'x'.repeat(500) })));
ev.handlers['contacts.upsert'](Array.from({ length: 600 }, (_, i) => ({ id: i + '@s.whatsapp.net', notify: 'n' + i, junk: 1 })));
if (Object.keys(st.chats).length > 300) throw new Error('chats not capped');
if (Object.keys(st.contacts).length > 500) throw new Error('contacts not capped');
if (Object.values(st.chats).some((c) => 'junk' in c)) throw new Error('chat not slimmed');
if (Object.values(st.contacts).some((c) => 'junk' in c)) throw new Error('contact not slimmed');

const stats = require(path.join(root, 'lib/systemOptimizer')).getSystemStats();
if (!Number.isFinite(stats.healthScore)) throw new Error('getSystemStats broken');
console.log('check-memory-opt OK');
