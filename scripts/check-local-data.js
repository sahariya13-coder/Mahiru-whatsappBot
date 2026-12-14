const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { resolveLocalDataFile } = require('../lib/localData');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-local-'));
const tracked = path.join(dir, 'userGroupData.json');
fs.writeFileSync(tracked, JSON.stringify({ antilink: { '1@g.us': { enabled: false } } }));
const local = resolveLocalDataFile(tracked);
assert(local.endsWith('userGroupData.local.json'));
assert.strictEqual(JSON.parse(fs.readFileSync(local, 'utf8')).antilink['1@g.us'].enabled, false);
// Deploy pull overwrites tracked copy; local copy must survive untouched.
fs.writeFileSync(tracked, JSON.stringify({ antilink: {} }));
assert.strictEqual(resolveLocalDataFile(tracked), local);
assert.strictEqual(JSON.parse(fs.readFileSync(local, 'utf8')).antilink['1@g.us'].enabled, false);
console.log('check-local-data OK');
