'use strict';
/* .apitest (Msk 2026-12-19): chalu/bondho/key-nei judge, card format,
   main/sub ek-i dispatch, key man card-e na. */
const assert = require('assert');
const fs = require('fs');
const { runApiTests, formatApiTestCard, judge } = require('../lib/apiTest');

(async () => {
  assert.strictEqual(judge({ status: 200 }).icon, '✅');
  assert.strictEqual(judge({ status: 503 }).icon, '❌');
  assert.strictEqual(judge({ status: 0, error: 'TimeoutError' }).icon, '❌');
  assert.strictEqual(judge({ status: 429 }).icon, '⚠️');
  assert.strictEqual(judge({ status: 401 }, [200], true).icon, '❌');

  const fakeFetch = async (url) => ({
    status: String(url).includes('samplecut') ? 503 : 200,
    body: { cancel: async () => {} }
  });
  const results = await runApiTests({
    fetchImpl: fakeFetch,
    getKeys: (f) => (f === 'gemini' ? [{ key: 'SECRETKEYVALUE123456' }] : [])
  });
  assert.ok(results.length >= 90, 'sob API list-e (all-API audit): ' + results.length);
  assert.ok(results.some((r) => r.label.includes('Watchdog Webhook')), 'watchdog webhook list-e');
  assert.ok(results.some((r) => r.label.includes('Supabase')), 'supabase list-e');
  const card = formatApiTestCard(results, '19 Dec 2026, 11:28 PM');
  assert.ok(card.includes('✅ চালু'), 'chalu count');
  assert.ok(card.includes('Download') && card.includes('Legacy API'), 'category card-e');
  assert.ok(card.includes('❌ বন্ধ'), 'bondho count');
  assert.ok(card.includes('key বসানো নেই'), 'key nei dekhay');
  assert.ok(!card.includes('SECRETKEYVALUE'), 'key man card-e na');

  const main = fs.readFileSync('main.js', 'utf8');
  assert.ok(main.includes("userMessage === '.apitest'"), 'main dispatch');
  assert.ok(fs.readFileSync('lib/subBots.js', 'utf8').includes('same handleMessages'), 'sub ek-i handler');
  // Telegram control bot-eo API Test (Msk 2026-12-19)
  const tg = fs.readFileSync('lib/telegramControl.js', 'utf8');
  assert.ok(tg.includes("['🧪 API Test','apitest']"), 'tools menu button');
  assert.ok(tg.includes("'/apitest': 'apitest'"), 'slash command');
  assert.ok(tg.includes("action === 'apitest'"), 'handler');
  assert.ok(tg.includes("callback_data: 'apitest', style: 'success'"), 'in-card rongin button');
  assert.ok(fs.readFileSync('lib/telegramRoles.js', 'utf8').includes("'apitest'"), 'owner-only');
  let prog = [];
  await runApiTests({ fetchImpl: fakeFetch, getKeys: () => [], onProgress: (d, t) => prog.push([d, t]) });
  assert.ok(prog.length >= 90 && prog[prog.length - 1][0] === prog[prog.length - 1][1], 'progress sesh porjonto');
  console.log('check-api-test PASS');
})().catch((e) => { console.error(e); process.exit(1); });
