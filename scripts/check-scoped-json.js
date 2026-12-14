// Regression (Msk 2026-12-14 22:05): Sub-Bot 1 ENOENT
// data/sub-1/banned.json error report. Scoped JSON missing hole
// default + file auto-create, console.error/error report na.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const botScope = require('../lib/botScope');
const { isBanned } = require('../lib/isBanned');

let errors = 0;
const origError = console.error;
console.error = () => { errors++; };
try {
    botScope.runWithScope('sub:99', () => {
        const file = botScope.scopedDataPath('banned.json');
        try { fs.rmSync(path.dirname(file), { recursive: true, force: true }); } catch {}
        assert.strictEqual(isBanned('123@lid'), false, 'missing banned.json -> not banned');
        assert.ok(fs.existsSync(file), 'banned.json auto-create');
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), [], 'default []');
        botScope.writeScopedJson('banned.json', ['123@lid']);
        assert.strictEqual(isBanned('123@lid'), true, 'written ban pora jay');
        // Corrupt file -> fallback, throw na
        fs.writeFileSync(file, '{broken');
        assert.strictEqual(isBanned('123@lid'), false, 'corrupt -> fallback');
        assert.deepStrictEqual(botScope.readScopedJson('warnings.json', {}), {}, 'missing object default');
        assert.ok(fs.existsSync(botScope.scopedDataPath('warnings.json')), 'warnings auto-create');
        try { fs.rmSync(path.dirname(file), { recursive: true, force: true }); } catch {}
    });
} finally { console.error = origError; }
assert.strictEqual(errors, 0, 'scoped JSON read-e console.error/error report na');

// formatDhakaTime mixed-overlay: timeFormat load holei global-e
// thakbe, stale index bare name use korleo throw korbe na.
delete global.formatDhakaTime; delete global.formatDhaka;
require('../lib/timeFormat');
assert.strictEqual(typeof global['formatDhakaTime'], 'function', 'global formatDhakaTime');
assert.ok(/^\d{1,2}:\d{2} (AM|PM)$/.test(global['formatDhakaTime']()), 'global time format');

// Update: entry root alada hole duita tree, verify sob file.
const upd = require('../commands/update');
const updSrc = fs.readFileSync(path.join(__dirname, '..', 'commands', 'update.js'), 'utf8');
assert.ok(updSrc.includes('updateRoots()'), 'duita tree update');
assert.ok(updSrc.includes('rootCopied'), 'sob copied file verify');
assert.ok(updSrc.includes('mahiru_t='), 'zip cache-bust');
assert.strictEqual(upd.entryRoot(path.join(__dirname, '..', 'index.js')), path.resolve(__dirname, '..'), 'entry root');
console.log('check-scoped-json OK');
