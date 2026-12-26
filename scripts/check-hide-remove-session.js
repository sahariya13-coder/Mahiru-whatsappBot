'use strict';
// Remove local-only + তালিকা থেকে সরাও (session থাকবে) — Msk 2026-12-26.
// একই session main-এ restore থাকলে sub Remove-এর WhatsApp logout
// main-এর sessionও নষ্ট করত; Remove এখন logout পাঠায় না।
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const sub = fs.readFileSync(path.join(ROOT, 'lib/subBots.js'), 'utf8');
const tcSrc = fs.readFileSync(path.join(ROOT, 'lib/telegramControl.js'), 'utf8');
const idx = fs.readFileSync(path.join(ROOT, 'index.js'), 'utf8');

assert.ok(sub.includes("if (opts.logout) { try { await entry.sock.logout(); }"),
    'sock.logout শুধু opts.logout হলে');
assert.ok(sub.includes('async function logoutSubBot'), 'আলাদা logoutSubBot');
assert.ok(sub.includes('async function hideSubBot') && sub.includes('async function unhideSubBot'), 'hide/unhide আছে');
assert.ok(!sub.includes('fs.rmSync(slotDir(slot)') || sub.indexOf('hideSubBot') > sub.indexOf('removeSubBot'),
    'hide session dir মোছে না (remove-এর rm আলাদা)');
const hideBody = sub.slice(sub.indexOf('async function hideSubBot'), sub.indexOf('async function unhideSubBot'));
assert.ok(!hideBody.includes('rmSync') && !hideBody.includes('logout'), 'hide-এ delete/logout নেই');
assert.ok(hideBody.includes("hidden: true"), 'hide registry-তে hidden');
assert.ok(tcSrc.includes('শুধু এই bot-এর local session copy মুছে যাবে'), 'remove confirm Bangla local-only');
assert.ok(!tcSrc.includes('logout + remove করবা'), 'পুরোনো ভুল দাবি নেই');
assert.ok(tcSrc.includes('একই session অন্য bot-এ (main/sub) restore করা থাকলে সেটাও নষ্ট হবে'), 'logout সতর্কতা');
assert.ok(tcSrc.includes('তালিকা থেকে সরাও (session থাকবে)'), 'hide button লেখা');
assert.ok(tcSrc.includes('সংরক্ষিত Bot'), 'সংরক্ষিত তালিকা');
assert.ok(!tcSrc.includes('full transfer hoye'), 'transfer Banglish নেই');
assert.ok(!idx.includes('session preserve আছে'), 'Full OFF লেখা প্রমিত বাংলা');
assert.ok(idx.includes('session সংরক্ষিত আছে'), 'সংরক্ষিত লেখা আছে');

// mainBotPower hidden flag mode বদলালেও থাকে
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-power-'));
process.env.MAHIRU_MAIN_POWER_FILE = path.join(tmp, 'power.json');
delete require.cache[require.resolve('../lib/mainBotPower')];
const power = require('../lib/mainBotPower');
power.setMode('off'); power.setHidden(true);
assert.strictEqual(power.isHidden(), true);
power.setMode('on');
assert.strictEqual(power.isHidden(), true, 'mode বদলালে hidden থাকে');
power.setHidden(false);
assert.strictEqual(power.isHidden(), false);
assert.strictEqual(power.getMode(), 'on', 'unhide mode নষ্ট করে না');
fs.rmSync(tmp, { recursive: true, force: true });
console.log('check-hide-remove-session PASS');
