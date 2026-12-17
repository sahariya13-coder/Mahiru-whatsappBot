'use strict';
// Message Notice ON/OFF (Msk 2026-12-17): Telegram-e WhatsApp inbox
// ar group message notice alada alada toggle. Ager Media Forward
// {enabled,scope} thekei sajano (duplicate na), default ON, sub-er
// setting data/sub-<slot>/telegramExtra.json-e alada, sub-owner
// nijer ta bodlate pare onner ta na.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const botScope = require('../lib/botScope');
const extra = require('../lib/telegramExtra');
const tg = require('../lib/telegramControl');

// Backup main + test slot file, seshe restore.
const files = [path.join(ROOT, 'data', 'telegramExtra.json'),
    path.join(ROOT, 'data', 'sub-97', 'telegramExtra.json'),
    path.join(ROOT, 'data', 'sub-98', 'telegramExtra.json')];
const backups = files.map(f => fs.existsSync(f) ? fs.readFileSync(f) : null);
const restore = () => files.forEach((f, i) => backups[i]
    ? (fs.mkdirSync(path.dirname(f), { recursive: true }), fs.writeFileSync(f, backups[i]))
    : fs.rmSync(f, { force: true }));
const inScope = (scope, fn) => botScope.runWithScope(scope, fn);

try {
    // Default: file nai = duitai ON (ager acharon).
    restore();
    assert.strictEqual(inScope('main', () => extra.messageNoticeAllowed(false)), true, 'default inbox ON');
    assert.strictEqual(inScope('main', () => extra.messageNoticeAllowed(true)), true, 'default group ON');

    // Inbox OFF: inbox notice jay na, group jay.
    inScope('main', () => extra.setMediaForward({ inbox: false }));
    assert.strictEqual(inScope('main', () => extra.messageNoticeAllowed(false)), false, 'inbox OFF');
    assert.strictEqual(inScope('main', () => extra.messageNoticeAllowed(true)), true, 'inbox OFF-eo group ON');

    // Ulto: group OFF, inbox ON.
    inScope('main', () => extra.setMediaForward({ inbox: true, group: false }));
    assert.strictEqual(inScope('main', () => extra.messageNoticeAllowed(false)), true, 'group OFF-eo inbox ON');
    assert.strictEqual(inScope('main', () => extra.messageNoticeAllowed(true)), false, 'group OFF');

    // Dutoi OFF.
    inScope('main', () => extra.setMediaForward({ inbox: false, group: false }));
    assert.strictEqual(inScope('main', () => extra.messageNoticeAllowed(false)), false, 'dutoi OFF inbox');
    assert.strictEqual(inScope('main', () => extra.messageNoticeAllowed(true)), false, 'dutoi OFF group');
    assert.strictEqual(inScope('main', () => extra.getMediaForward().enabled), false, 'enabled sync OFF');

    // Legacy migration: enabled:false = dutoi OFF, scope group/inbox.
    assert.deepStrictEqual(
        (({ inbox, group }) => ({ inbox, group }))(extra.normalizeMediaForward({ enabled: false })),
        { inbox: false, group: false }, 'legacy enabled OFF');
    assert.deepStrictEqual(
        (({ inbox, group }) => ({ inbox, group }))(extra.normalizeMediaForward({ enabled: true, scope: 'group' })),
        { inbox: false, group: true }, 'legacy scope group');
    assert.deepStrictEqual(
        (({ inbox, group }) => ({ inbox, group }))(extra.normalizeMediaForward({ enabled: true, scope: 'inbox' })),
        { inbox: true, group: false }, 'legacy scope inbox');
    assert.deepStrictEqual(
        (({ inbox, group }) => ({ inbox, group }))(extra.normalizeMediaForward({ enabled: true, scope: 'all' })),
        { inbox: true, group: true }, 'legacy scope all');

    // Sub alada: sub-97 inbox OFF korle main/sub-98 bodlay na,
    // file data/sub-97/-tei.
    inScope('main', () => extra.setMediaForward({ inbox: true, group: true }));
    inScope('sub:97', () => extra.setMediaForward({ inbox: false }));
    assert.strictEqual(inScope('sub:97', () => extra.messageNoticeAllowed(false)), false, 'sub-97 inbox OFF');
    assert.strictEqual(inScope('sub:97', () => extra.messageNoticeAllowed(true)), true, 'sub-97 group ON');
    assert.strictEqual(inScope('main', () => extra.messageNoticeAllowed(false)), true, 'main alada');
    assert.strictEqual(inScope('sub:98', () => extra.messageNoticeAllowed(false)), true, 'sub-98 alada default ON');
    assert.ok(fs.existsSync(files[1]), 'sub setting data/sub-97/telegramExtra.json-e');

    // Sub-owner nijer toggle pare (x:msgnotice), onno slot-er context
    // tar na — allowlist action-level, scope active slot thekei.
    assert.strictEqual(tg.isSubAdminActionAllowed('x:mediafwd', [97]), true, 'sub nijer Message Notice screen');
    assert.strictEqual(tg.isSubAdminActionAllowed('x:msgnotice:inbox', [97]), true, 'sub inbox toggle');
    assert.strictEqual(tg.isSubAdminActionAllowed('x:msgnotice:group', [97]), true, 'sub group toggle');

    // Wiring: main.js gate, UI label/callback, full-width send path.
    const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
    assert.ok(main.includes('tgExtra.messageNoticeAllowed(isGroup)'), 'main.js message notice gate');
    const tc = fs.readFileSync(path.join(ROOT, 'lib', 'telegramControl.js'), 'utf8');
    assert.ok(tc.includes('📥 Inbox Message Notice') && tc.includes('👥 Group Message Notice'), 'dui toggle label');
    assert.ok(tc.includes("'x:msgnotice:inbox'") && tc.includes("'x:msgnotice:group'"), 'dui toggle callback');
    assert.ok(!/'x:mediafwd'/.test(tc.split('SUB_OWNER_X_DENIED')[1].split('];')[0]), 'sub denied list-e mediafwd nai');

    console.log('check-message-notice-toggle: OK');
} finally { restore(); }
