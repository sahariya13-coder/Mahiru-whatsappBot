// Short->Expand + no filler (Msk 2026-12-13): /start 1-2 line summary,
// Expand full status edit-in-place, Collapse back; no descriptive filler.
const fs=require('fs');const path=require('path');
const tc=fs.readFileSync(path.join(__dirname,'..','lib','telegramControl.js'),'utf8');
const ryze=fs.readFileSync(path.join(__dirname,'..','ryze','ryze_bot.py'),'utf8');
const flow=fs.readFileSync(path.join(__dirname,'..','ryze','flow_card.py'),'utf8');
const must=(h,n,l)=>{if(!h.includes(n))throw new Error('missing: '+l)};
const mustNot=(h,n,l)=>{if(h.includes(n))throw new Error('filler still present: '+l)};
must(tc,'buildShortStatusText','short status');must(tc,"expandRow('statusfull')",'expand button');
must(tc,"action === 'statusfull'",'statusfull handler');must(tc,"collapseRow('menu')",'collapse');
must(tc,'buildShortSubStatusText','short sub status');must(tc,"'substatusfull:'",'sub expand');
for(const f of ['sajano ache','Category select koro, Back','vitore sob command','button niche ache'])mustNot(tc,f,f);
mustNot(tc,'html += `<footer>${RICH_FOOTER}</footer>`','rich footer filler');
must(ryze,'_EXPAND_STORE','ryze expand store');must(ryze,'"expand:" + _eid','ryze expand btn');
must(ryze,'"collapse:" + _eid','ryze collapse btn');must(ryze,'_expand_short','ryze short');
mustNot(flow,'out += ["", _FOOTER]','ryze footer filler');
console.log('check-expand-short OK');
