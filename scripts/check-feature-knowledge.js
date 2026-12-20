// Owner rule (Msk 2026-12-21): AI bot-er sob feature nije nije
// janbe — menu/help data theke toiri talika sob AI pothe jabe.
const fs = require('fs');
const assert = require('assert');
const { buildFeatureKnowledge, withFeatureKnowledge } = require('../lib/featureKnowledge');
const { MENU_CATEGORIES } = require('../commands/help');

const block = buildFeatureKnowledge();
assert(block.includes('[আমার কাজের তালিকা]'));
assert(block.includes('তালিকায় নেই এমন কিছু চাইলে'));
assert(block.length < 3000, 'feature block too big: ' + block.length);
// Menu-r asol command talikay ache (haate lekha noy).
for (const name of ['menu', 'imagine', 'play', 'video', 'sticker', 'antilink', 'welcome']) {
    assert(block.includes(name), 'feature block missing ' + name);
}
// Menu-te notun command jog hole talika nijei halnagad: source check.
assert(fs.readFileSync('lib/featureKnowledge.js', 'utf8').includes("require('../commands/help')"));
assert(Object.keys(MENU_CATEGORIES).length >= 8);
// Idempotent + appends.
assert.strictEqual(withFeatureKnowledge(block), block);
assert(withFeatureKnowledge('x').includes('[আমার কাজের তালিকা]'));
// Sob AI poth: kendriya withHumanIdentity diye mahiruAI/backupAI/
// mahiruCore/dynamicCommands, ar alada kore chatbot/orchestrator/fallback.
const { withHumanIdentity } = require('../lib/humanIdentity');
assert(withHumanIdentity('x').includes('[আমার কাজের তালিকা]'));
assert(withHumanIdentity('x').includes('[মানুষ পরিচয়]'));
for (const f of ['commands/chatbot.js', 'lib/aiOrchestrator.js', 'lib/freeAiFallback.js', 'lib/humanIdentity.js']) {
    assert(fs.readFileSync(f, 'utf8').includes('featureKnowledge'), f + ' missing feature knowledge');
}
console.log('check-feature-knowledge OK');
