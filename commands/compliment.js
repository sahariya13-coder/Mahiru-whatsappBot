'use strict';
// Compliment — Bangla + Banglish only, no English (Msk 2026-12-13).
const BANGLA = [
 'তুমি যেমন আছো, ঠিক তেমনই অসাধারণ!','তোমার হাসিটা সবার দিন ভালো করে দেয়।',
 'তুমি খুবই যত্নশীল আর ভালো মনের মানুষ।','তোমার মনটা সোনার মতো খাঁটি।',
 'তুমি আশেপাশের সবাইকে অনুপ্রেরণা দাও।','তোমার সৃজনশীলতার কোনো সীমা নেই।',
 'তুমি সত্যিকারের একজন ভালো বন্ধু।','তোমার ইতিবাচক মনোভাব সবার মাঝে ছড়িয়ে পড়ে।',
 'তুমি ভাবনার চেয়েও অনেক বেশি শক্তিশালী।','তোমার উপস্থিতিতেই জায়গাটা আলোকিত হয়ে ওঠে।',
 'তুমি সব কাজেই খুব প্রতিভাবান।','তোমার দয়ায় পৃথিবীটা আরও সুন্দর হয়।',
 'তোমার আত্মবিশ্বাস সত্যিই প্রশংসনীয়।','তুমি মানুষকে বিশেষ অনুভব করাতে জানো।',
 'তোমার হাসি শুনলে মন ভালো হয়ে যায়।','তুমি বড় কিছু করার যোগ্যতা রাখো।',
 'তোমার মনটা খুবই সুন্দর।','তুমি সবার মাঝে সেরাটা বের করে আনো।',
 'তোমার উদারতার কোনো তুলনা নেই।','তুমি থাকলেই আড্ডাটা জমে ওঠে!'];
const BANGLISH = [
 'Tumi jemon acho, thik temoni osadharon!','Tomar hasita sobar din bhalo kore dey.',
 'Tumi khubi jotnoshil aar bhalo moner manush.','Tomar monta sonar moto khati.',
 'Tumi ashepasher sobaike onuprerona dao.','Tomar srijonshilotar kono sima nei.',
 'Tumi sottikarer ekjon bhalo bondhu.','Tomar itibachok monobhab sobar majhe choriye pore.',
 'Tumi bhabnar cheyeo onek beshi shoktishali.','Tomar uposthititei jaygata alokito hoye othe.',
 'Tumi sob kajei khub protibhabhan.','Tomar doyay prithibita aaro sundor hoy.',
 'Tomar attobishshash sottiei proshongshoniyo.','Tumi manushke bishesh onubhob korate jano.',
 'Tomar hasi shunle mon bhalo hoye jay.','Tumi boro kichu korar joggota rakho.',
 'Tomar monta khubi sundor.','Tumi sobar majhe serata ber kore ano.',
 'Tomar udarotar kono tulona nei.','Tumi thaklei addata jome othe!'];
function normalizeMode(arg){const a=String(arg||'').trim().toLowerCase();
 if(!a||a==='bangla'||a==='bn')return 'bangla'; if(a==='banglish')return 'banglish'; return null;}
function pickCompliment(mode='bangla',rand=Math.random){const l=mode==='banglish'?BANGLISH:BANGLA;
 return l[Math.floor(rand()*l.length)];}
async function complimentCommand(sock,chatId,message,opts={}){
 const mode=normalizeMode(opts.mode ?? (Array.isArray(opts.args)?opts.args[0]:undefined));
 let targetJid=opts.targetJid||null;
 const ctx=message?.message?.extendedTextMessage?.contextInfo;
 if(!targetJid&&ctx?.mentionedJid?.length)targetJid=ctx.mentionedJid[0];
 if(!targetJid&&ctx?.participant)targetJid=ctx.participant;
 const deliver=async(content)=>{
  if(typeof opts.sendFn==='function')return opts.sendFn(sock,chatId,content);
  const res=await sock.sendMessage(chatId,content,message?{quoted:message}:undefined);
  if(!res?.key)throw new Error('WhatsApp confirm pawa jayni'); return res;};
 try{
  if(!mode){await deliver({text:'😍 Compliment — ভাষা বেছে নাও:\n.compliment — বাংলা\n.compliment banglish — Banglish'});return true;}
  if(!targetJid&&!opts.allowNoTarget){
   await deliver({text:mode==='banglish'?'Proshongsha korar jonno kauke mention koro othoba tar message-e reply dao!':'প্রশংসা করার জন্য কাউকে মেনশন করো অথবা তার মেসেজে রিপ্লাই দাও!'});
   return false;}
  const compliment=pickCompliment(mode,opts.rand);
  let text='😍 '+compliment, mentions=[];
  if(targetJid){
   let tag=opts.targetTag||'';
   if(!tag){try{const { formatUserLabel } = require('../lib/displayName'); const t=await formatUserLabel(sock,targetJid,{chatId});tag=t.tag;mentions=t.mentions||[];}
    catch{tag='@'+String(targetJid).split('@')[0].split(':')[0];}}
   if(!mentions.length)mentions=[targetJid];
   text='😍 '+tag+', '+compliment;}
  await deliver({text,...(mentions.length?{mentions}:{})});
  return true;
 }catch(e){console.error('Error in compliment command:',e.message);
  if(typeof opts.sendFn==='function')throw e;
  await sock.sendMessage(chatId,{text:'❌ প্রশংসার মেসেজ পাঠাতে সমস্যা হয়েছে।'}).catch(()=>{});
  return false;}}
module.exports={complimentCommand,pickCompliment,normalizeMode,BANGLA,BANGLISH};
