'use strict';
// Fact — Bangla + Banglish only, no English (Msk 2026-12-13).
const BANGLA = [
 'অক্টোপাসের তিনটি হৃদপিণ্ড আছে।',
 'মধু কখনো নষ্ট হয় না; হাজার বছর পুরনো মধুও খাওয়া যায়।',
 'কলার গাছ আসলে ঘাস জাতীয় উদ্ভিদ, গাছ নয়।',
 'মানুষের শরীরের সবচেয়ে শক্তিশালী পেশি হলো চোয়ালের পেশি।',
 'পৃথিবীর সবচেয়ে বড় মরুভূমি হলো অ্যান্টার্কটিকা, সাহারা নয়।',
 'একটি শামুক তিন বছর পর্যন্ত ঘুমাতে পারে।',
 'হাতি লাফ দিতে পারে না।',
 'মানুষের নাক পঞ্চাশ হাজারের বেশি গন্ধ মনে রাখতে পারে।',
 'সমুদ্রের তলদেশে পৃথিবীর বেশিরভাগ আগ্নেয়গিরি রয়েছে।',
 'একটি বজ্রপাতের তাপমাত্রা সূর্যের পৃষ্ঠের চেয়েও বেশি হতে পারে।',
 'পেঙ্গুইন সাঁতার কাটতে পারে, কিন্তু উড়তে পারে না।',
 'মানুষের হাড় কংক্রিটের চেয়েও শক্তিশালী হতে পারে।',
 'পৃথিবীতে গাছের সংখ্যা তারার সংখ্যার চেয়েও বেশি।',
 'একটি মৌমাছি তার সারা জীবনে মাত্র এক চা চামচ মধু তৈরি করে।',
 'চাঁদ প্রতি বছর পৃথিবী থেকে প্রায় চার সেন্টিমিটার দূরে সরে যাচ্ছে।',
 'মানুষের শরীরের প্রায় ষাট শতাংশই পানি।',
 'বাঁশ পৃথিবীর সবচেয়ে দ্রুত বর্ধনশীল উদ্ভিদগুলোর একটি।',
 'একটি প্রজাপতি তার পা দিয়ে স্বাদ বুঝতে পারে।',
 'সূর্যের আলো পৃথিবীতে পৌঁছাতে প্রায় আট মিনিট সময় লাগে।',
 'ক্যাঙ্গারু পেছনের দিকে হাঁটতে পারে না।'];
const BANGLISH = [
 'Octopus-er tinti hridpindo ache.',
 'Modhu kokhono noshto hoy na; hajar bochor purono modhuo khawa jay.',
 'Kolar gach asole ghas jatiyo udbhid, gach noy.',
 'Manusher shorirer sobcheye shoktishali peshi holo choyaler peshi.',
 'Prithibir sobcheye boro morubhumi holo Antarctica, Sahara noy.',
 'Ekti shamuk tin bochor porjonto ghumate pare.',
 'Haati laf dite pare na.',
 'Manusher naak ponchash hajarer beshi gondho mone rakhte pare.',
 'Somudrer toldeshe prithibir beshirbhag agneyogiri royeche.',
 'Ekti bojropater tapmatra surjer pristher cheyeo beshi hote pare.',
 'Penguin santar katte pare, kintu urte pare na.',
 'Manusher haar concrete-er cheyeo shoktishali hote pare.',
 'Prithibite gacher songkhya tarar songkhyar cheyeo beshi.',
 'Ekti moumachi tar sara jibone matro ek cha chamoch modhu toiri kore.',
 'Chand proti bochor prithibi theke pray char centimeter dure sore jachhe.',
 'Manusher shorirer pray shat shotangshoi pani.',
 'Bansh prithibir sobcheye druto bordhonshil udbhidgulor ekti.',
 'Ekti projapoti tar pa diye shad bujhte pare.',
 'Surjer alo prithibite pouchate pray aat minute somoy lage.',
 'Kangaroo pechoner dike hante pare na.'];
function normalizeMode(arg){const a=String(arg||'').trim().toLowerCase();
 if(!a||a==='bangla'||a==='bn')return 'bangla'; if(a==='banglish')return 'banglish'; return null;}
function pickFact(mode='bangla',rand=Math.random){const l=mode==='banglish'?BANGLISH:BANGLA;
 return (mode==='banglish'?'💡 Banglish Fact\n\n':'💡 মজার তথ্য\n\n')+l[Math.floor(rand()*l.length)];}
async function factCommand(sock,chatId,message,opts={}){
 const mode=normalizeMode(opts.mode ?? (Array.isArray(opts.args)?opts.args[0]:undefined));
 let text=mode?pickFact(mode,opts.rand):'💡 Fact — ভাষা বেছে নাও:\n.fact — বাংলা\n.fact banglish — Banglish';
 const mentions=opts.targetJid?[opts.targetJid]:[];
 if(opts.targetJid&&opts.targetTag)text=opts.targetTag+'\n'+text;
 try{
  const content={text,...(mentions.length?{mentions}:{})};
  if(typeof opts.sendFn==='function')await opts.sendFn(sock,chatId,content);
  else{const res=await sock.sendMessage(chatId,content,message?{quoted:message}:undefined);
   if(!res?.key)throw new Error('WhatsApp confirm pawa jayni');}
  return true;
 }catch(e){console.error('Error in fact command:',e.message);
  if(typeof opts.sendFn==='function')throw e;
  await sock.sendMessage(chatId,{text:'❌ তথ্য পাঠানো যায়নি। পরে আবার চেষ্টা করো।'}).catch(()=>{});
  return false;}}
module.exports=factCommand;
module.exports.factCommand=factCommand;
module.exports.pickFact=pickFact;
module.exports.normalizeMode=normalizeMode;
module.exports.BANGLA=BANGLA;
module.exports.BANGLISH=BANGLISH;
