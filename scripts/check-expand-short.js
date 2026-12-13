// Short->Expand + no filler (Msk 2026-12-13): /start 1-2 line summary,
// Expand full status edit-in-place, Collapse back; no descriptive filler.
const fs=require('fs');const path=require('path');
const tc=fs.readFileSync(path.join(__dirname,'..','lib','telegramControl.js'),'utf8');
const ryze=fs.readFileSync(path.join(__dirname,'..','ryze','ryze_bot.py'),'utf8');
const flow=fs.readFileSync(path.join(__dirname,'..','ryze','flow_card.py'),'utf8');
const must=(h,n,l)=>{if(!h.includes(n))throw new Error('missing: '+l)};
const mustNot=(h,n,l)=>{if(h.includes(n))throw new Error('filler still present: '+l)};
must(tc,'buildShortStatusText','short status');must(tc,"expandRow('statusfull')",'expand button');
must(tc,"action === 'statusfull'",'statusfull handler');must(tc,"collapseRow('statuscollapse')",'collapse');must(tc,'<blockquote expandable>','expandable quote');must(tc,'buildStartStatusText','start expandable');
must(tc,'buildShortSubStatusText','short sub status');must(tc,"'substatusfull:'",'sub expand');
for(const f of ['sajano ache','Category select koro, Back','vitore sob command','button niche ache'])mustNot(tc,f,f);
mustNot(tc,'html += `<footer>${RICH_FOOTER}</footer>`','rich footer filler');
must(ryze,'_EXPAND_STORE','ryze expand store');must(ryze,'"expand:" + _eid','ryze expand btn');
must(ryze,'"collapse:" + _eid','ryze collapse btn');must(ryze,'_expand_short','ryze short');
mustNot(flow,'out += ["", _FOOTER]','ryze footer filler');
console.log('check-expand-short OK');

// Functional: /start text itself collapsed (expandable blockquote with
// FULL previous arranged status), Expand button -> full, Collapse -> short.
(async () => {
  const assert = require('assert');
  const tc = require('../lib/telegramControl');
  const sent = [];
  const fetchImpl = async (url, opts) => { sent.push({ method: String(url).split('/').pop(), body: JSON.parse(opts.body || '{}') });
    return { ok: true, json: async () => ({ ok: true, result: { message_id: 99 } }) }; };
  const sock = { user: { id: '999@s.whatsapp.net', name: 'Mahiru' }, groupFetchAllParticipating: async () => ({}) };
  const deps = { config: { token: 't', chatId: '111', adminIds: ['111'] }, fetchImpl, getSock: () => sock,
    subBots: { listSubBots: () => [] } };
  const msg = { message: { message_id: 1, from: { id: 111 }, chat: { id: 111, type: 'private' }, text: '/start' } };
  const cb = (data) => ({ callback_query: { id: 'c', from: { id: 111 }, data, message: { message_id: 5, chat: { id: 111, type: 'private' } } } });
  const SECTIONS = ['🔌 Connection','🔐 Mode','👥 Group Mode','📥 Inbox Mode','🖥️ System','⏱️ Uptime','🧠 RAM','💽 Disk','📊 Bot Info','⚙️ Version','👥 Groups','🧩 Command files','💾 Backup &amp; Data','💾 Last backup','🗄️ Data','🕒 Time'];
  const last = () => [...sent].reverse().find(x => /sendMessage|editMessageText|sendRichMessage/.test(x.method)).body;
  const kbText = () => JSON.stringify(last().reply_markup || {});
  let r = await tc.handleTelegramUpdate(msg, deps);
  let text = String(last().text || '');
  assert.ok(text.includes('<blockquote expandable>'), '/start expandable blockquote present');
  assert.strictEqual(last().parse_mode, 'HTML', '/start HTML parse_mode');
  const visible = text.split('<blockquote')[0];
  assert.ok(visible.trim().split('\n').filter(Boolean).length <= 4, 'visible short lines: ' + visible);
  for (const sec of SECTIONS) assert.ok(text.includes(sec), 'full section inside quote: ' + sec);
  assert.ok(!/sajano ache|Category select koro/.test(text), 'no filler');
  assert.ok(kbText().includes('statusfull') && kbText().includes('Expand'), 'Expand button fallback');
  r = await tc.handleTelegramUpdate(cb('statusfull'), deps);
  text = String(last().text || JSON.stringify(last().rich_message || ''));
  for (const sec of SECTIONS) assert.ok(text.includes(sec), 'expanded full section: ' + sec);
  assert.ok(kbText().includes('Collapse'), 'Collapse button');
  r = await tc.handleTelegramUpdate(cb('statuscollapse'), deps);
  text = String(last().text || '');
  assert.ok(text.includes('<blockquote expandable>') && kbText().includes('statusfull'), 'collapse back to short+expandable');
  console.log('check-expand-short functional OK');
})().catch(e => { console.error(e); process.exit(1); });
