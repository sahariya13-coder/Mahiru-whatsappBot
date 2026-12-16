const fs=require('fs');const assert=require('assert');
const idx=fs.readFileSync('index.js','utf8'),main=fs.readFileSync('main.js','utf8'),sub=fs.readFileSync('lib/subBots.js','utf8');
assert.ok(idx.includes('[INCOMING] main upsert'),'main upsert log');
assert.ok(sub.includes('[INCOMING] sub:'),'sub upsert log');
for(const st of ['append-store-only','drop-non-notify','drop-unregistered','drop-no-sock-user','drop-no-message','drop-duplicate','reached-handler'])
  assert.ok(main.includes('stage='+st),'stage '+st);
assert.ok(idx.includes('shouldSyncHistoryMessage: () => false'),'main history sync off');
assert.ok(sub.includes('shouldSyncHistoryMessage: () => false'),'sub history sync off');
console.log('check-incoming-diag PASS');
