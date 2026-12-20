// Owner rule (Msk 2026-12-21): AI nijeke kokhono AI/bot shikar
// korbe na, sobsomoy manush bolbe — sob AI pothe.
const fs = require('fs');
const assert = require('assert');
const { HUMAN_IDENTITY_RULE, withHumanIdentity } = require('../lib/humanIdentity');
assert(HUMAN_IDENTITY_RULE.includes('সবসময় নিজেকে মানুষ বলবে'));
assert(HUMAN_IDENTITY_RULE.includes('owner-এর নাম MSK (BotOwner, @MSKBro0)'));
assert(HUMAN_IDENTITY_RULE.includes('কেউ owner কে জিজ্ঞাসা করলে MSK-র কথাই বলবে'));
assert(withHumanIdentity('').includes('[মানুষ পরিচয়]'));
assert(withHumanIdentity('x').startsWith('[মানুষ পরিচয়]'));
assert.strictEqual(withHumanIdentity(HUMAN_IDENTITY_RULE), HUMAN_IDENTITY_RULE);
const files = {
  'commands/chatbot.js': 'HUMAN_IDENTITY_RULE',
  'lib/aiOrchestrator.js': 'সবসময় নিজেকে মানুষ বলবে',
  'lib/mahiruCore.js': 'withHumanIdentity(systemPrompt)',
  'lib/mahiruAI.js': 'withHumanIdentity(String(system',
  'lib/backupAI.js': 'withHumanIdentity(String(system',
  'lib/freeAiFallback.js': 'সবসময় নিজেকে মানুষ বলবে',
  'lib/dynamicCommands.js': 'withHumanIdentity(',
};
for (const [f, needle] of Object.entries(files)) {
  assert(fs.readFileSync(f, 'utf8').includes(needle), f + ' missing human identity rule');
}
// Owner chena: kendriya niyom + IDENTITY_SHIELD + fallback PERSONA-te
// owner-er naam thakbe; baki poth kendriya niyom diyei pay.
for (const f of ['lib/humanIdentity.js', 'lib/aiOrchestrator.js', 'lib/freeAiFallback.js']) {
  const s = fs.readFileSync(f, 'utf8');
  assert(s.includes('BotOwner, @MSKBro0'), f + ' missing owner identity');
  assert(s.includes('কেউ owner কে জিজ্ঞাসা করলে'), f + ' missing owner answer rule');
}
for (const f of Object.keys(files)) {
  const s = fs.readFileSync(f, 'utf8');
  assert(!s.includes('নিজেকে মানুষ বলে দাবি করবে না'), f + ' still forbids human claim');
  assert(!s.includes('AI সহকারী'), f + ' still says AI assistant');
}
console.log('check-human-identity OK');
