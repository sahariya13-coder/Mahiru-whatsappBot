const assert = require('assert');
const L = require('../lib/subBotUserLimit');

// Default: 1 per user, second add blocked.
let s = L.normalizeSettings(null);
assert.strictEqual(s.default, 1);
assert.strictEqual(L.evaluateUserLimit({ settings: s, userId: '111111', used: 0 }).canAdd, true);
assert.strictEqual(L.evaluateUserLimit({ settings: s, userId: '111111', used: 1 }).canAdd, false, 'second add blocked');
assert.strictEqual(L.evaluateUserLimit({ settings: s, userId: '111111', used: 1 }).atLimit, true);

// Owner override raises only that specific user.
s = L.setUserLimit(s, '111111', 3);
assert.strictEqual(L.limitForUser(s, '111111'), 3);
assert.strictEqual(L.limitForUser(s, '222222'), 1, 'other user unchanged');
assert.strictEqual(L.evaluateUserLimit({ settings: s, userId: '111111', used: 2 }).canAdd, true);
assert.strictEqual(L.evaluateUserLimit({ settings: s, userId: '222222', used: 1 }).canAdd, false);

// Global default change applies to non-override users only.
s = L.setDefaultLimit(s, 2);
assert.strictEqual(L.limitForUser(s, '222222'), 2, 'global default applies');
assert.strictEqual(L.limitForUser(s, '111111'), 3, 'override kept');
s = L.clearUserLimit(s, '111111');
assert.strictEqual(L.limitForUser(s, '111111'), 2, 'reset falls back to default');

// Decrease below current count blocks new adds, deletes nothing.
s = L.setUserLimit(s, '333333', 0);
const ev = L.evaluateUserLimit({ settings: s, userId: '333333', used: 2 });
assert.strictEqual(ev.canAdd, false);
assert.strictEqual(ev.used, 2, 'existing bots untouched');

// Main/owner role unlimited by per-user limit (RAM only).
assert.strictEqual(L.evaluateUserLimit({ settings: s, userId: '999999', used: 9, isMain: true }).canAdd, true);

// Clamp + junk safety.
assert.strictEqual(L.clampLimit(999), L.MAX_LIMIT);
assert.strictEqual(L.clampLimit(-5), 0);
assert.strictEqual(L.normalizeSettings({ default: 'x', overrides: { bad: 5, '444444': 2 } }).default, 1);
assert.strictEqual(L.limitForUser({ overrides: { '444444': 2 } }, '444444'), 2);

console.log('check-subbot-user-limit OK');

// Guest/sub-owner wording: no Main Bot / Sub-Bot distinction.
for (const raw of ['🤖 Amar Sub-Bots (1ta)', 'Sub-Bot 2 Connected', 'Main Bot Menu', 'main bot ar onno karo Sub-Bot', '➕ Amar Sub-Bot Add Koro']) {
  const out = L.guestSafeText(raw);
  assert(!/main bot|sub-bot/i.test(out), 'guest text clean: ' + out);
}
assert.strictEqual(L.guestSafeText('Amar Sub-Bots'), 'আমার Bot List');
console.log('guest wording OK');
