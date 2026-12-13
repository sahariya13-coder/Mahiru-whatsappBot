'use strict';
const assert = require('assert');
const { isWaAuthenticated } = require('../lib/waAuth');
const health = require('../lib/healthAlert');
const base = { user: { id: '1@s.whatsapp.net' }, ws: { readyState: 1 }, __mahiruConnectionState: 'open',
  authState: { creds: { registered: true, me: { id: '1@s.whatsapp.net' } } } };
assert.equal(isWaAuthenticated(base), true, 'registered+me+user+open = connected');
// Screenshot bug: stale sock.user, dead/unregistered session
assert.equal(isWaAuthenticated({ ...base, authState: { creds: { registered: false, me: { id: '1@s.whatsapp.net' } } } }), false);
assert.equal(isWaAuthenticated({ ...base, authState: { creds: { registered: true } } }), false, 'no me');
assert.equal(isWaAuthenticated({ ...base, ws: { readyState: 3 } }), false, 'ws closed');
assert.equal(isWaAuthenticated({ ...base, __mahiruConnectionState: 'close' }), false, 'connection close');
assert.equal(isWaAuthenticated(null), false);
// Health: expected pairing/hold/logout errors never counted/alerted
health._resetErrorsForTests();
for (const m of ['logged out 401','pairing code bad-request','Pairing hold ON','connection closed 428','Groups list timeout'])
  assert.equal(health.noteError(Date.now(), m), false, m);
assert.equal(health.errorCount(), 0);
assert.equal(health.evaluate({ connected:false, suppressExpected:true, uptimeSec:999, offlineSince:Date.now()-999999, errors:99, errorThreshold:5 }).length, 0);
assert.ok(health.evaluate({ connected:true, errors:99, errorThreshold:5 }).some(a=>a.type==='errors'));
// Duplicate update dedupe (pure helper via telegramControl export; no network)
process.env.BACKUP_TG_BOT_TOKEN='x'; process.env.BACKUP_TG_CHAT_ID='1';
const tg = require('../lib/telegramControl');
const upd = { update_id: 424242, message: { message_id: 7, chat: { id: 1 }, text: 'hi' } };
assert.equal(tg.tgUpdateSeen(upd), false);
assert.equal(tg.tgUpdateSeen(upd), true, 'same update twice = duplicate');
console.log('check-wa-auth OK');
