'use strict';
const assert=require('assert'); const fs=require('fs');
const guard=require('../lib/sessionGuard');
for(const c of ['unregistered','registered-incomplete','corrupt','empty','missing']){
  const p=guard.planStartupSocket(c,{}); assert.strictEqual(p.action,'idle',c);
}
assert.strictEqual(guard.planStartupSocket('registered-incomplete',{}).archive,true);
assert.strictEqual(guard.planStartupSocket('empty',{}).archive,false);
assert.strictEqual(guard.planStartupSocket('registered',{}).action,'connect');
assert.strictEqual(guard.planStartupSocket('empty',{pairingAuthorized:true}).action,'connect');
const tg=require('../lib/telegramControl');
assert.ok(tg.pairingNumberLine('8801700000000').includes('•••00') && !tg.pairingNumberLine('8801700000000').includes('8801700000000'));
assert.strictEqual(tg.pairingCodeText('ABCD-EFGH'),'<code>ABCDEFGH</code>');
assert.ok(/restriction/.test(tg.pairingFailureText(new Error('bad-request 403'),'8801700000000')));
assert.ok(/expire/.test(tg.pairingFailureText(new Error('timeout'),'8801700000000')));
const idx=fs.readFileSync('index.js','utf8'), tc=fs.readFileSync('lib/telegramControl.js','utf8'), sb=fs.readFileSync('lib/subBots.js','utf8');
assert.ok(idx.includes('planStartupSocket') && idx.includes('no auto-recreate'));
assert.ok((tc.match(/pairingNumberLine\(/g)||[]).length>=6,'number line all code msgs');
assert.ok(!tc.includes("join('-')") && !sb.includes("join('-')"),'raw code no hyphen');
console.log('check-pairing-validity OK');
