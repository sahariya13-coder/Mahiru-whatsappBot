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
  assert.ok(results.length >= 20, 'sob API list-e: ' + results.length);
  const card = formatApiTestCard(results, '19 Dec 2026, 11:28 PM');
  assert.ok(card.includes('✅ চালু'), 'chalu count');
  assert.ok(card.includes('❌ বন্ধ'), 'bondho count');
  assert.ok(card.includes('key বসানো নেই'), 'key nei dekhay');
  assert.ok(!card.includes('SECRETKEYVALUE'), 'key man card-e na');

  const main = fs.readFileSync('main.js', 'utf8');
  assert.ok(main.includes("userMessage === '.apitest'"), 'main dispatch');
  assert.ok(fs.readFileSync('lib/subBots.js', 'utf8').includes('same handleMessages'), 'sub ek-i handler');
  console.log('check-api-test PASS');
})().catch((e) => { console.error(e); process.exit(1); });
