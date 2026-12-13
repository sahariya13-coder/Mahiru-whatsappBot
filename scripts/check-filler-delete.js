const assert=require('assert'),fs=require('fs');
const {stripFiller,richFromText}=require('../lib/telegramControl');
let t=stripFiller('🤖 Status\nRAM: 100 MB\nButton tap korle oi mode-tai toggle hobe (Public 🟢 ↔ Private 🔴).\nDisk: 200 MB');
assert(t.includes('RAM: 100 MB')&&t.includes('Disk: 200 MB')&&!t.includes('Button tap korle'));
t=stripFiller('❌ Error hoise, context ধরে রাখছি\nAbar try koro');
assert(t.includes('Error hoise')&&!t.includes('context'));
const long='🤖 Status\n'+Array.from({length:20},(_,i)=>`Item ${i}: value ${i}`).join('\n');
const html=richFromText(long);
assert(html.includes('<details><summary>')&&html.includes('Item 19'));
assert(!/Expand|Collapse/.test(html));
const ryze=fs.readFileSync('ryze/flow_card.py','utf8');
assert(ryze.includes('Select an option')&&ryze.includes('Tap Login'));
const bot=fs.readFileSync('ryze/ryze_bot.py','utf8');
assert(!bot.includes('step=1, total=1')&&!bot.includes('_expand_short(text) +'));
for(const f of ['commands/alive.js','commands/help.js','commands/rules.js']){
  const s=fs.readFileSync(f,'utf8');
  assert(!/নিচের বাটনে ট্যাপ|ক্যাটাগরি দেখতে নিচের|RULES button-এ চাপ/.test(s),f);
}
console.log('check-filler-delete PASS');
