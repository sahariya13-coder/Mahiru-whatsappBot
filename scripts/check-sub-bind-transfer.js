'use strict';
// Bind / Full Transfer regression (Msk 2026-12-17)
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const subBind = require('../lib/subBind');
const { isOwnerOnlyAction } = require('../lib/telegramRoles');
const tc = require('../lib/telegramControl');
const slot = 987654;
try {
    subBind.clearBind(slot);
    assert.strictEqual(subBind.readBind(slot), null);
    assert.ok(subBind.bindFile(slot).includes(path.join('data', 'sub-' + slot, 'bind.json')), 'per-sub alada file');
    // Bind: change/unbind allowed
    subBind.setBind(slot, '111111111', 'bind', '999');
    assert.strictEqual(subBind.readBind(slot).mode, 'bind');
    assert.ok(subBind.canChangeBind(slot) && !subBind.isTransferred(slot));
    subBind.setBind(slot, '222222222', 'bind', '999'); // change bind
    assert.strictEqual(subBind.readBind(slot).telegramId, '222222222');
    // Full transfer: permanent, binder locked
    subBind.setBind(slot, '333333333', 'transfer', '999');
    assert.ok(subBind.isTransferred(slot) && !subBind.canChangeBind(slot));
    // Permission: bind/transfer owner-only, sub-owner nijer slot-eo na
    for (const a of ['subadmin:' + slot, 'subadminset:' + slot, 'subadmindel:' + slot,
        'subbind:yes:' + slot + ':111111111', 'subtransfer:set:' + slot,
        'subtransfer:yes:' + slot + ':111111111'])
        assert.ok(isOwnerOnlyAction(a), a + ' owner-only');
    assert.ok(!tc.isSubAdminActionAllowed('subtransfer:set:' + slot, [slot]), 'sub-owner transfer na');
    assert.ok(!tc.isSubAdminActionAllowed('subbind:yes:' + slot + ':1', [slot]), 'sub-owner bind na');
    // UI buttons ache
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');
    for (const t of ['Bind / Full Transfer', 'Change Bind', 'Unbind', 'Full Transfer', 'subtransfer:set:', 'subbind:yes:'])
        assert.ok(src.includes(t), 'UI: ' + t);
    console.log('check-sub-bind-transfer: OK');
} finally {
    subBind.clearBind(slot);
    try { fs.rmdirSync(path.dirname(subBind.bindFile(slot))); } catch {}
}
