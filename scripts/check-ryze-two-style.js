const fs=require('fs'),assert=require('assert');
const bot=fs.readFileSync('ryze/ryze_bot.py','utf8'),fc=fs.readFileSync('ryze/flow_card.py','utf8');
assert(fc.includes('def rich_card')&&fc.includes('Step {step} of {total}')&&fc.includes('chips_line'));
assert(bot.includes('_gridify')&&bot.includes('rich_card(text)')&&bot.includes('nav_back'));
assert((bot.match(/rich_card\(/g)||[]).length>=4);
console.log('ryze two-style ok');
