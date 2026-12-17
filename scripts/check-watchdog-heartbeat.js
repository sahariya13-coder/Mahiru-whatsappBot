'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const lib = fs.readFileSync(path.join(__dirname, '..', 'lib', 'watchdogHeartbeat.js'), 'utf8');
const index = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');

// Secret link repo-te na, env-e thakbe.
assert(lib.includes('WATCHDOG_WEBHOOK_URL'), 'env name nai');
assert(!/https?:\/\//.test(lib), 'hardcoded URL thaka jabe na');
// Proti 2 minute, shudhu WhatsApp open thakle.
assert(lib.includes('120000'), '2 minute interval nai');
assert(lib.includes("__mahiruConnectionState !== 'open'"), 'connected check nai');
// Ping/uptime/RAM payload.
for (const k of ['bots', 'ping_ms', 'uptime', 'ram', 'ram_pct', 'ram_limit_mb', 'cpu_pct', 'disk_pct', 'disk_free_gb', 'noteWatchdogResult', 'sendWatchdogError']) assert(lib.includes(k), k + ' nai');
assert(index.includes('sendWatchdogError'), 'error hook nai');
assert(lib.includes('sendWatchdogLogout') && index.includes('sendWatchdogLogout'), 'logout hook nai');
assert(fs.readFileSync(path.join(__dirname, '..', 'lib', 'subBots.js'), 'utf8').includes('sendWatchdogLogout'), 'sub logout hook nai');
// index.js theke start hoy.
assert(index.includes('startWatchdogHeartbeat'), 'index.js hook nai');

const { fmtUptime, ramInfo, cpuInfo, diskInfo } = require('../lib/watchdogHeartbeat');
const ri = ramInfo();
assert(ri.ram.endsWith(' MB') && ri.ram_pct >= 0 && ri.ram_pct <= 100, 'ramInfo vul');
assert(cpuInfo().cpu_pct === null, 'prothom cpu sample null hobe');
const di = diskInfo();
assert(di.disk_pct === null || (di.disk_pct >= 0 && di.disk_pct <= 100), 'diskInfo vul');
assert.strictEqual(fmtUptime(90), '1m');
assert.strictEqual(fmtUptime(3660), '1h 1m');
assert.strictEqual(fmtUptime(90060), '1d 1h 1m');

console.log('check-watchdog-heartbeat PASS');
