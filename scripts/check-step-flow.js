'use strict';
/** Step-by-step command format assert (Msk 2026-12-15). */
const assert = require('assert');
const sf = require('../lib/stepFlow');
const botScope = require('../lib/botScope');

// Audit: multi-input command list
const ids = sf.FLOWS.map(f => f.id);
console.log('Step flow audit (' + ids.length + '): ' + ids.join(', '));
assert(ids.length >= 20, 'kompokkhe 20ta multi-input command step hobe');
for (const id of ['poll', 'giveaway', 'catalog-add', 'order-status', 'schedule',
    'rule-add', 'dcmd-add', 'trigger-add', 'antispam-set', 'translate', 'fban'])
    assert(ids.includes(id), id + ' flow nai');

// Purano ek-line format flow trigger kore na (bhangbe na)
assert(!sf.findFlow('.poll create প্রশ্ন | হ্যাঁ | না'));
assert(!sf.findFlow('.giveaway start 100MB 10 w3'));
assert(!sf.findFlow('.catalog add Paid File | 100'));
assert(!sf.findFlow('.sch here | ১০ মিনিট পর | হ্যালো'));
assert(!sf.findFlow('.ping')); // shohoj command-e dhap na
assert(!sf.findFlow('.watermark on'));

// Poll: Question -> Option ekta ekta -> Done
let f = sf.findFlow('.poll create');
assert(f && f.flow.id === 'poll');
let q = sf.start('g1@g.us', 'u1@lid', f.flow, f.match, null);
assert(q.includes('Question'), q);
let r = sf.answer('g1@g.us', 'u1@lid', 'কালকে class আছে?');
assert(r.reply.includes('Option'), r.reply);
r = sf.answer('g1@g.us', 'u1@lid', 'Done'); // 0 option -> error, flow thakbe
assert(r.reply.includes('কমপক্ষে 2টা'), r.reply);
sf.answer('g1@g.us', 'u1@lid', 'হ্যাঁ');
r = sf.answer('g1@g.us', 'u1@lid', 'না');
assert(r.reply.includes('Done'), r.reply);
r = sf.answer('g1@g.us', 'u1@lid', 'Done');
assert.strictEqual(r.done, '.poll create কালকে class আছে? | হ্যাঁ | না');
assert(!sf.hasPending('g1@g.us', 'u1@lid'));

// Onner answer onner flow-te dhukbe na
f = sf.findFlow('.giveaway start');
sf.start('g1@g.us', 'u1@lid', f.flow, f.match, null);
assert.strictEqual(sf.answer('g1@g.us', 'u2@lid', '100MB'), null);
r = sf.answer('g1@g.us', 'u1@lid', '100MB');
assert(r.reply.includes('minute'), r.reply);
r = sf.answer('g1@g.us', 'u1@lid', 'abc'); // bhul number -> abar jiggesh
assert(r.reply.includes('⚠️'), r.reply);
sf.answer('g1@g.us', 'u1@lid', '10');
r = sf.answer('g1@g.us', 'u1@lid', '3');
assert.strictEqual(r.done, '.giveaway start 100MB 10 w3');

// Cancel + Back + Skip
f = sf.findFlow('.catalog add');
sf.start('c1', 'u1@lid', f.flow, f.match, null);
sf.answer('c1', 'u1@lid', 'Paid File');
r = sf.answer('c1', 'u1@lid', 'Back');
assert(r.reply.includes('নাম'), r.reply);
sf.answer('c1', 'u1@lid', 'Paid File');
sf.answer('c1', 'u1@lid', '100');
r = sf.answer('c1', 'u1@lid', 'Skip');
assert.strictEqual(r.done, '.catalog add Paid File | 100');
f = sf.findFlow('.rule add');
sf.start('c1', 'u1@lid', f.flow, f.match, null);
r = sf.answer('c1', 'u1@lid', 'Cancel');
assert(r.reply.includes('বাতিল'), r.reply);
assert(!sf.hasPending('c1', 'u1@lid'));

// Schedule + order + translate synthetic
f = sf.findFlow('.sch new');
sf.start('c1', 'u1@lid', f.flow, f.match, null);
sf.answer('c1', 'u1@lid', 'here'); sf.answer('c1', 'u1@lid', '১০ মিনিট পর');
sf.answer('c1', 'u1@lid', 'হ্যালো');
r = sf.answer('c1', 'u1@lid', 'Skip');
assert.strictEqual(r.done, '.sch here | ১০ মিনিট পর | হ্যালো');
f = sf.findFlow('.order paid');
sf.start('c1', 'u1@lid', f.flow, f.match, null);
r = sf.answer('c1', 'u1@lid', 'MSK-1024');
assert.strictEqual(r.done, '.order paid MSK-1024');

// Main/sub isolation: sub scope-e pending main-e dekha jabe na
f = sf.findFlow('.poll create');
botScope.runWithScope('sub:1', () => sf.start('g1@g.us', 'u1@lid', f.flow, f.match, null));
assert(!sf.hasPending('g1@g.us', 'u1@lid'), 'main-e sub-er flow leak');
botScope.runWithScope('sub:1', () => {
    assert(sf.hasPending('g1@g.us', 'u1@lid'));
    sf.cancelPending('g1@g.us', 'u1@lid');
});

// Main hook + Silent answer gate ache
const fs = require('fs');
const main = fs.readFileSync(__dirname + '/../main.js', 'utf8');
assert(main.includes("require('./lib/stepFlow')"), 'main hook nai');
assert(main.includes('stepFlow.answer'), 'answer hook nai');
const silent = fs.readFileSync(__dirname + '/../lib/silentOwner.js', 'utf8');
assert(silent.includes('hasPendingForMessage'), 'Silent step answer gate nai');
const help = fs.readFileSync(__dirname + '/../commands/help.js', 'utf8');
assert(help.includes('ধাপে ধাপে Question'), 'Help-e shohoj format nai');

console.log('check-step-flow OK — ' + ids.length + 'ta command step-by-step');
