// Owner rules 4-8 (Msk 2026-12-21): tone/memory/abuse/time/catalog.
const fs = require('fs');
const assert = require('assert');
const { buildPersonaRules, withPersonaRules } = require('../lib/aiPersonaRules');
const block = buildPersonaRules();
for (const needle of [
  'Owner MSK-র সঙ্গে সম্মান করে',
  'বন্ধুর মতো স্বাভাবিকভাবে',
  'আগের কথা, ব্যবহারকারীর নাম আর পছন্দ মনে রেখে',
  'গালি ফিরিয়ে দেবে না',
  'Owner-এর ব্যক্তিগত তথ্য (নম্বর ইত্যাদি) কখনো বলবে না',
  'Asia/Dhaka',
  'catalog-এর ওই item-এর দামটাই বলবে',
  'নিজে দাম বানাবে না',
  'নিজে number বানাবে না',
  'owner-কে জিজ্ঞাসা করতে বলবে',
]) assert(block.includes(needle), 'persona block missing: ' + needle);
assert(withPersonaRules('x').includes('[কথার ধরন]'));
assert(withPersonaRules(block) === block);
const { withHumanIdentity } = require('../lib/humanIdentity');
const full = withHumanIdentity('x');
for (const needle of ['[মানুষ পরিচয়]', '[আমার কাজের তালিকা]', '[কথার ধরন]', '[দাম ও payment]']) {
  assert(full.includes(needle), 'withHumanIdentity missing ' + needle);
}
for (const [f, needle] of Object.entries({
  'lib/humanIdentity.js': 'aiPersonaRules',
  'commands/chatbot.js': 'aiPersonaRules',
  'lib/aiOrchestrator.js': 'aiPersonaRules',
  'lib/freeAiFallback.js': 'aiPersonaRules',
  'lib/aiPersonaRules.js': "require('./shop')",
})) assert(fs.readFileSync(f, 'utf8').includes(needle), f + ' missing persona rules wiring');
console.log('check-ai-persona-rules OK');
