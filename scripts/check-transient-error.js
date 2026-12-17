const assert = require('assert');
const { isTransientError, errorFingerprint, withRateBackoff } = require('../lib/transientError');
assert(isTransientError('rate-overlimit'));
assert(isTransientError('Error: rate-overlimit at generic-utils.js:57'));
assert(isTransientError('Media upload failed on all hosts'));
assert(isTransientError('Cannot derive from empty media key'));
assert(!isTransientError('logged out 401'));
assert(!isTransientError('TypeError: x is not a function'));
assert.strictEqual(errorFingerprint('Error','rate-overlimit'), errorFingerprint('Error',' rate-overlimit '));
(async () => {
  let n = 0; const delays = [];
  const ok = await withRateBackoff(async () => { if (++n < 3) throw new Error('rate-overlimit'); return 'ok'; },
    { sleepFn: async (ms) => delays.push(ms) });
  assert.strictEqual(ok, 'ok'); assert.deepStrictEqual(delays, [5000, 15000]);
  let m = 0;
  await assert.rejects(withRateBackoff(async () => { m++; throw new Error('boom'); }, { sleepFn: async () => {} }));
  assert.strictEqual(m, 1);
  console.log('check-transient-error OK');
})();
