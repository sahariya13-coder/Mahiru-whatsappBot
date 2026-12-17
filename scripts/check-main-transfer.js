'use strict';
// Main Bot Full Transfer regression (Msk 2026-12-17):
// transfer hole notun ID main owner, purono ID normal user.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.MAHIRU_MAIN_TRANSFER_FILE = path.join(os.tmpdir(), 'mahiru-main-transfer-test-' + process.pid + '.json');
const mainTransfer = require('../lib/mainTransfer');
const { isOwnerOnlyAction, isOwnerOnlyPendingKind } = require('../lib/telegramRoles');
const tc = require('../lib/telegramControl');
const OLD = '111111111', NEW = '222222222';
const config = { token: 'x', chatId: OLD, adminIds: [OLD] };
const upd = (id) => ({ message: { from: { id: Number(id) }, chat: { id: Number(id), type: 'private' }, text: '/start' } });
try {
    mainTransfer.clearTransfer();
    // Transfer-er age: purono owner, notun guest
    let a = tc.isAuthorizedTelegramUpdate(upd(OLD), config, {}, [], []);
    assert.ok(a.role === 'main' && a.isOwner, 'age purono owner');
    a = tc.isAuthorizedTelegramUpdate(upd(NEW), config, {}, [], []);
    assert.ok(a.role === 'guest' && !a.isOwner, 'age notun guest');
    // Transfer
    const rec = mainTransfer.setTransfer(NEW, OLD);
    assert.strictEqual(rec.telegramId, NEW);
    assert.strictEqual(rec.audit.length, 1);
    assert.strictEqual(mainTransfer.effectiveOwnerChatId(OLD), NEW, 'notice notun owner-ke');
    // Pore: notun main owner, purono normal user (guest, owner na)
    a = tc.isAuthorizedTelegramUpdate(upd(NEW), config, {}, [], []);
    assert.ok(a.role === 'main' && a.isOwner, 'pore notun owner');
    a = tc.isAuthorizedTelegramUpdate(upd(OLD), config, {}, [], []);
    assert.ok(a.role === 'guest' && !a.isOwner, 'pore purono normal user');
    // Notice/report recipient notun owner, purono na
    assert.ok(tc.ownerOnlyChatIds(config).includes(NEW));
    assert.ok(!tc.ownerOnlyChatIds(config).includes(OLD), 'report purono-ke na');
    assert.ok(tc.mainNoticeChatIds(config).includes(NEW));
    // Permission: transfer action/pending owner-only
    for (const act of ['maintransfer', 'maintransfer:set', 'maintransfer:yes1:' + NEW, 'maintransfer:yes2:' + NEW])
        assert.ok(isOwnerOnlyAction(act), act + ' owner-only');
    assert.ok(isOwnerOnlyPendingKind('main-transfer-id'));
    assert.ok(!tc.isSubAdminActionAllowed('maintransfer', [1]), 'sub-owner main transfer na');
    // UI ache
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');
    for (const t of ['Main Bot Full Transfer', 'maintransfer:set', 'maintransfer:yes1:', 'maintransfer:yes2:'])
        assert.ok(src.includes(t), 'UI: ' + t);
    // Recovery: file delete -> purono owner fire
    mainTransfer.clearTransfer();
    a = tc.isAuthorizedTelegramUpdate(upd(OLD), config, {}, [], []);
    assert.ok(a.role === 'main' && a.isOwner, 'recovery purono owner');
    console.log('check-main-transfer: OK');
} finally {
    mainTransfer.clearTransfer();
}
