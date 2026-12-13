'use strict';
const assert = require('assert');
const nt = require('../lib/noticeThrottle');
nt.reset();
const t0 = 1000000;
assert.strictEqual(nt.shouldSend('session nai notice', t0), true);
assert.strictEqual(nt.shouldSend('session nai notice', t0 + 1000), false);
assert.strictEqual(nt.shouldSend('session nai notice 7:52 PM', t0 + 2000), false);
assert.strictEqual(nt.shouldSend('connected notice', t0 + 3000), true); // state change
assert.strictEqual(nt.shouldSend('session nai notice', t0 + 10 * 60 * 1000 + 1), true);
nt.recordMessage('session nai notice', 123, 456);
assert.deepStrictEqual(nt.existingMessage('session nai notice'), { chatId: 123, messageId: 456 });
console.log('notice-throttle OK');
