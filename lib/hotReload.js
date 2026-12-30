// Restart chara update (Msk 2026-12-30): WhatsApp socket/session
// connected rekhe command/feature handler notun kore load. Core file
// (index/package/settings/config) bodlaile restart lagbe, card-e janano hoy.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const CORE_FILES = ['index.js', 'package.json', 'package-lock.json', 'settings.js', 'config.js'];
// Stateful module: polling/socket/scope dhore rakhe, cache theke sorale
// duplicate polling ba scope bhenge jabe — egulo restart-ei bodlabe.
const KEEP = ['lib/telegramControl.js', 'lib/subBots.js', 'lib/botScope.js',
  'lib/watchdogBridge.js', 'lib/watchdogHeartbeat.js', 'lib/ryzeSidecar.js',
  'lib/hotReload.js', 'lib/selfRestart.js', 'lib/mainBotPower.js'];
function hashFile(p) { try { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); } catch { return null; } }
function snapshotCore(root = ROOT) {
  const snap = {};
  for (const f of CORE_FILES) snap[f] = hashFile(path.join(root, f));
  return snap;
}
function changedCore(before, root = ROOT) {
  const after = snapshotCore(root);
  return CORE_FILES.filter(f => before[f] !== after[f]);
}
function reloadHandlers(root = ROOT) {
  const keep = new Set(KEEP.map(f => path.join(root, f)));
  const cleared = [];
  for (const key of Object.keys(require.cache)) {
    if (!key.startsWith(root + path.sep)) continue;
    if (key.includes(`${path.sep}node_modules${path.sep}`)) continue;
    if (keep.has(key)) continue;
    if (key === path.join(root, 'index.js')) continue;
    delete require.cache[key]; cleared.push(path.relative(root, key));
  }
  const fresh = require(path.join(root, 'main.js'));
  if (!fresh || typeof fresh.handleMessages !== 'function'
      || typeof fresh.handleGroupParticipantUpdate !== 'function'
      || typeof fresh.handleStatus !== 'function') {
    throw new Error('নতুন handler load হয়নি');
  }
  global.__mahiruHandlers = fresh;
  return { cleared: cleared.length };
}
module.exports = { snapshotCore, changedCore, reloadHandlers, CORE_FILES, KEEP };
