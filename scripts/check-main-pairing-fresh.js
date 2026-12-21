'use strict';
const assert=require('assert'); const fs=require('fs');
const {needsFreshMainPairingSession}=require('../lib/mainPairingFresh');
assert.strictEqual(needsFreshMainPairingSession({sessionClass:'registered',creds:{me:{id:'x'}}}).fresh,false);
// 2026-12-21: registered kintu 401 logged-out -> archive + fresh pairing;
// 403 alone (loggedOut401 false) session preserve.
assert.strictEqual(needsFreshMainPairingSession({sessionClass:'registered',creds:{me:{id:'x'}},loggedOut401:true}).fresh,true);
assert.strictEqual(needsFreshMainPairingSession({sessionClass:'registered-incomplete',creds:{me:{id:'x'}},loggedOut401:true}).fresh,true);
assert.strictEqual(needsFreshMainPairingSession({sessionClass:'registered-incomplete',creds:{me:{id:'x'}}}).fresh,false);
assert.strictEqual(needsFreshMainPairingSession({sessionClass:'empty',creds:null}).fresh,false);
assert.strictEqual(needsFreshMainPairingSession({sessionClass:'unregistered',creds:{me:{id:'x'},pairingCode:'ABCD1234'}}).fresh,true);
assert.strictEqual(needsFreshMainPairingSession({sessionClass:'corrupt',creds:null}).fresh,true);
assert.strictEqual(needsFreshMainPairingSession({sessionClass:'unregistered',creds:{}}).fresh,false);
const tc=fs.readFileSync('lib/telegramControl.js','utf8');
assert.ok(tc.includes('needsFreshMainPairingSession')&&tc.includes('setTimeout(r, 2500)'),'fresh+settle wired');
assert.ok(tc.includes("gate.authorizePairing('main', number); // repair clears gate"),'re-authorize after repair');
console.log('check-main-pairing-fresh OK');
