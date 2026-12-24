'use strict';
/* Anticall off mane sotti-i off (Msk 2026-12-24):
 * Anticall ar Call Blocker alada system chilo — Anticall off
 * korleo Call Blocker on thakle call ketey jeto, card-e off
 * dekhato. Sub-e duplicate handler main-er setting porto.
 * Ekhon: off korle duitai off (main/sub), card/status asol
 * obostha, sub shudhu nijer toggle+file, Call Blocker per-bot file. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const FILES = [
    'data/anticall.json', 'data/callblocker.json',
    'data/sub-3/callblocker.json', 'data/sub-3/subbot-settings.json',
    'data/subbot-settings.json'
].map(f => path.join(ROOT, f));
const backup = FILES.map(f => fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);
function restore() {
    FILES.forEach((f, i) => {
        if (backup[i] === null) { try { fs.unlinkSync(f); } catch {} }
        else { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, backup[i]); }
    });
}
(async () => {
    try {
        const scope = require('../lib/botScope');
        const cb = require('../lib/callBlocker');
        const ac = require('../commands/anticall');
        const subSettings = require('../lib/subBotSettings');
        const mainSock = { __mahiruBotKind: 'main' };
        const subSock = { __mahiruBotKind: 'sub', __mahiruSlot: 3 };
        const buyer = [{ id: 'c1', from: '8801000000009@s.whatsapp.net', status: 'offer' }];

        // Main: Anticall off + Call Blocker on = asol obostha ON
        ac.writeState(false);
        scope.runWithScope('main', () => cb.setCallBlocker(true));
        assert.strictEqual(ac.effectiveEnabled(mainSock), true, 'callblock on thakle status off dekhay');
        // .anticall off -> duitai off, call reject na
        ac.setAnticall(mainSock, false);
        assert.strictEqual(scope.runWithScope('main', () => cb.getCallBlockState().enabled), false, 'anticall off-e callblock off hoy nai');
        assert.strictEqual(ac.effectiveEnabled(mainSock), false, 'off-er poro effective on');
        let rejected = 0;
        const offSock = { ...mainSock, rejectCall: async () => { rejected++; }, sendMessage: async () => ({}), contacts: {} };
        assert.strictEqual(await cb.handleIncomingCall(offSock, buyer), false, 'off obosthay call handle holo');
        assert.strictEqual(rejected, 0, 'off obosthay call reject holo');
        // On ager motoi
        ac.setAnticall(mainSock, true);
        assert.strictEqual(ac.effectiveEnabled(mainSock), true, 'anticall on hoy nai');

        // Sub: main duitai on thakleo sub nijer toggle off = off
        scope.runWithScope('main', () => cb.setCallBlocker(true));
        subSettings.setToggle(3, 'anticall', false);
        assert.strictEqual(ac.effectiveEnabled(subSock), false, 'main on thakay sub-o on dekhay');
        let subRejected = 0;
        const subOffSock = { ...subSock, rejectCall: async () => { subRejected++; }, sendMessage: async () => ({}), contacts: {} };
        assert.strictEqual(await cb.handleIncomingCall(subOffSock, buyer), false, 'sub off thakleo call handle holo');
        assert.strictEqual(subRejected, 0, 'sub off thakleo call reject holo');
        // Sub callblock alada file-e, main-er ta bodlay na
        scope.runWithScope('sub:3', () => cb.setCallBlocker(true));
        assert(fs.existsSync(path.join(ROOT, 'data/sub-3/callblocker.json')), 'sub callblocker alada file nai');
        assert.strictEqual(ac.effectiveEnabled(subSock), true, 'sub callblock on status-e nai');
        // Sub anticall off -> sub callblock off, main on-i thake
        ac.setAnticall(subSock, false);
        assert.strictEqual(scope.runWithScope('sub:3', () => cb.getCallBlockState().enabled), false, 'sub anticall off-e sub callblock off hoy nai');
        assert.strictEqual(scope.runWithScope('main', () => cb.getCallBlockState().enabled), true, 'sub off-e main callblock bodle gelo');
        assert.strictEqual(ac.effectiveEnabled(subSock), false, 'sub off-er poro effective on');
        // Sub anticall on nijer toggle-ei, main file bodlay na
        const mainBefore = fs.readFileSync(path.join(ROOT, 'data/anticall.json'), 'utf8');
        ac.setAnticall(subSock, true);
        assert.strictEqual(subSettings.toggleState(3, 'anticall'), true, 'sub toggle on hoy nai');
        assert.strictEqual(fs.readFileSync(path.join(ROOT, 'data/anticall.json'), 'utf8'), mainBefore, 'sub on-e main anticall file bodle gelo');

        // Wiring: sub-e ektai call handler, main anticall file pore na
        const subSrc = fs.readFileSync(path.join(ROOT, 'lib/subBots.js'), 'utf8');
        assert.strictEqual((subSrc.match(/sock\.ev\.on\('call'/g) || []).length, 1, 'sub-e duplicate call handler ache');
        assert(!subSrc.includes("require('../commands/anticall')"), 'sub handler main anticall file pore');
        const tgSrc = fs.readFileSync(path.join(ROOT, 'lib/telegramControl.js'), 'utf8');
        assert(tgSrc.includes("key === 'anticall' && !enabled"), 'telegram anticall off-e callblock off wiring nai');
        const setSrc = fs.readFileSync(path.join(ROOT, 'commands/settings.js'), 'utf8');
        assert(setSrc.includes("require('./anticall').effectiveEnabled(sock)"), 'settings card asol obostha dekhay na');
        console.log('check-anticall-off OK');
    } finally {
        restore();
    }
})().catch(e => { console.error(e); process.exit(1); });
