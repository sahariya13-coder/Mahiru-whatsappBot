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
    // Display naam (Msk 2026-12-17): bind thakle sob jaygay Sub-Bot
    // N-er bodle Telegram naam; bind na thakle ager Sub-Bot N.
    subBind.clearBind(slot);
    assert.strictEqual(tc.subLabel(slot), 'Sub-Bot ' + slot, 'bind nai -> Sub-Bot N');
    assert.strictEqual(subBind.displayNameFor(null, null), null);
    assert.strictEqual(subBind.displayNameFor({ telegramId: '123456789' }, null), '12•••89', 'naam nai -> masked ID');
    assert.strictEqual(subBind.displayNameFor({ telegramId: '123456789', username: 'rahim_99' }, null), '@rahim_99');
    assert.strictEqual(subBind.displayNameFor({ telegramId: '123456789', username: 'rahim_99' }, { name: 'Rahim Uddin' }), 'Rahim Uddin', 'naam username-er age');
    subBind.setBind(slot, '123456789', 'bind', '999', { name: 'Rahim Uddin', username: 'rahim_99' });
    assert.strictEqual(subBind.readBind(slot).name, 'Rahim Uddin', 'bind record-e naam save');
    assert.strictEqual(tc.subLabel(slot), 'Rahim Uddin', 'label-e bind naam');
    assert.ok(tc.subBotNumberLine({ slot, connected: true }).includes('Rahim Uddin'), 'status line-e naam');
    assert.ok(!tc.subBotNumberLine({ slot, connected: true }).includes('Sub-Bot ' + slot), 'status line-e Sub-Bot N nai');
    assert.ok(tc.buildSubStatusText({ slot }, '').includes('Rahim Uddin'), 'status header-e naam');
    // Pore naam jana gele purano bind record-eo boshe
    subBind.setBind(slot, '123456789', 'bind', '999');
    assert.strictEqual(tc.subLabel(slot), '12•••89', 'purano bind naam nai -> masked');
    assert.ok(subBind.updateBindName(slot, '123456789', { name: 'Rahim Uddin' }));
    assert.strictEqual(tc.subLabel(slot), 'Rahim Uddin');
    assert.ok(!subBind.updateBindName(slot, '123456789', { name: 'Rahim Uddin' }), 'ek-i naam abar write na');
    subBind.clearBind(slot);
    assert.strictEqual(tc.subLabel(slot), 'Sub-Bot ' + slot, 'unbind -> ager lekha');
    console.log('check-sub-bind-transfer: OK');
} finally {
    subBind.clearBind(slot);
    try { fs.rmdirSync(path.dirname(subBind.bindFile(slot))); } catch {}
}
