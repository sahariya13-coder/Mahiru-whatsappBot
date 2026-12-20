// Details/summary + no filler (Msk 2026-12-13 screenshot): collapsed row
// '⌄ 📜 Group Rules' is button-like, NOT a button; NO Expand/Collapse
// inline button below. Click row expands full previous arranged tables,
// click again collapses. Small text: no details.
const fs=require('fs');const path=require('path');
const tc=fs.readFileSync(path.join(__dirname,'..','lib','telegramControl.js'),'utf8');
const ryze=fs.readFileSync(path.join(__dirname,'..','ryze','ryze_bot.py'),'utf8');
const must=(h,n,l)=>{if(!h.includes(n))throw new Error('missing: '+l)};
const mustNot=(h,n,l)=>{if(h.includes(n))throw new Error('still present: '+l)};
must(tc,'<details','details');must(tc,'<summary>','summary');must(tc,'stripFiller','filler strip');
must(tc,'buildStartStatusText','start status');must(tc,'buildStartSubStatusText','sub start');
mustNot(tc,'<blockquote expandable>','blockquote expandable');
mustNot(tc,"expandRow('statusfull')",'expand button');mustNot(tc,'⬆️ Collapse','collapse button');
mustNot(tc,"chips: { Bot: 'Main Bot', Screen: 'Start / Main Menu' }",'bot/screen chip');
must(ryze,'_rich_details_html','ryze rich details');must(ryze,'<details><summary>','ryze details row');
mustNot(ryze,'⬇️ Expand / Full','ryze expand button');mustNot(ryze,'⬆️ Collapse','ryze collapse button');
console.log('check-expand-short OK');
(async () => {
  const assert=require('assert');const tc=require('../lib/telegramControl');
  const sent=[];
  const fetchImpl=async(url,opts)=>{sent.push({method:String(url).split('/').pop(),body:JSON.parse(opts.body||'{}')});
    return{ok:true,json:async()=>({ok:true,result:{message_id:99}})};};
  const sock={user:{id:'999@s.whatsapp.net',name:'Mahiru'},groupFetchAllParticipating:async()=>({})};
  const deps={config:{token:'t',chatId:'111',adminIds:['111']},fetchImpl,getSock:()=>sock,subBots:{listSubBots:()=>[]}};
  const msg={message:{message_id:1,from:{id:111},chat:{id:111,type:'private'},text:'/start'}};
  const last=()=>[...sent].reverse().find(x=>/sendMessage|editMessageText|sendRichMessage/.test(x.method)).body;
  await tc.handleTelegramUpdate(msg,deps);
  const html=String(last().rich_message?.html||'').replace(/<tg-emoji[^>]*>([^<]*)<\/tg-emoji>/g,'$1');
  // Partial-first: heading + Connection + Mode visible BEFORE details row;
  // System/Bot Info/Backup only inside details, no duplicate.
  const di=html.indexOf('<details><summary>📊 Full Status</summary>');
  assert.ok(di>0,'details row present');
  const before=html.slice(0,di), inside=html.slice(di);
  for(const sec of ['<h2>🤖 Mahiru Shiina — Status</h2>','Connection','Mode','👥 Group Mode','📥 Inbox Mode','🤖 Chatbot (Group)','📥 Inbox Chatbot'])
    assert.ok(before.includes(sec),'partial visible: '+sec);
  for(const sec of ['🖥️ System','⏱️ Uptime','🧠 RAM','💽 Disk','📊 Bot Info','⚙️ Version','👥 Groups','🧩 Command files','💾 Backup &amp; Data','💾 Last backup','🗄️ Data','🕒 Time'])
    assert.ok(inside.includes(sec)&&!before.includes(sec),'only in details: '+sec);
  assert.ok(!inside.includes('Connection')&&!inside.includes('👥 Group Mode'),'no duplicate partial in details');
  // generic long screen: first lines partial, rest in details
  const g=tc.richFromText('📋 Title\n'+Array.from({length:20},(_,i)=>'Line '+(i+1)+': value '+(i+1)).join('\n'));
  const gd=g.indexOf('<details');assert.ok(gd>0&&g.slice(0,gd).includes('Line 1')&&g.slice(0,gd).includes('Line 5'),'generic partial first');
  assert.ok(g.slice(gd).includes('Line 20')&&!g.slice(gd).includes('Line 1:'),'generic rest in details, no dup');
  assert.ok(html.includes('<table'),'arranged tables kept');
  assert.ok(!/sajano ache|Category select koro|Bot: Main Bot|Back = আগের/.test(html),'no filler');
  const kb=JSON.stringify(last().reply_markup||{})+html;
  assert.ok(!/Expand|Collapse|statusfull/.test(kb),'no expand/collapse button');
  assert.ok(kb.includes('Status &amp; Info')&&kb.includes('WhatsApp')&&kb.includes('Control')&&kb.includes('Bots &amp; Backup'),'category buttons kept');
  // small text: no details
  assert.ok(!tc.richFromText('🏓 Pong!\n📡 Ping: 5 ms').includes('<details'),'small no details');
  // filler stripped
  assert.ok(!/sajano|Category select/.test(tc.stripFiller('Title\nMain Bot-er status niche sundor kore sajano ache.\nCategory select koro, Back dile ager screen-e firbe.\n⬅️ Back = আগের screen · 🏠 Main Menu\nBot: Main Bot Screen: Start / Main Menu\nReal')),'filler strip');
  console.log('check-expand-short functional OK');
})().catch(e=>{console.error(e);process.exit(1);});
