// Static checks: authenticated connect always notifies Telegram once.
const fs = require('fs');
const assert = require('assert');
const tg = fs.readFileSync('lib/telegramControl.js', 'utf8');
const idx = fs.readFileSync('index.js', 'utf8');
assert(idx.includes("notifyConnectionEvent({ type: 'open', number:"), 'main open passes connected number');
assert(tg.includes('!st.notifiedConnected'), 'main first connect not suppressed by prior state');
assert(tg.includes('force: true'), 'main connect bypasses notice throttle');
assert(tg.includes('Main Bot Number:'), 'main notice shows connected number (owner chat)');
assert(tg.includes('!_st.notifiedConnected'), 'sub first connect not suppressed');
assert(tg.includes('${label} Number:'), 'sub notice named with number (label = Sub-Bot slot / tomar Bot)');
console.log('check-connect-notice ok');
