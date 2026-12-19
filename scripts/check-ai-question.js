// .ai <question> provider chara, .ai <provider> <question>-o (Msk 2026-12-19)
const fs=require('fs');const assert=require('assert');
const ai=fs.readFileSync('commands/ai.js','utf8');
const main=fs.readFileSync('main.js','utf8');
const oa=fs.readFileSync('lib/ownerAgent.js','utf8');
assert(main.includes("userMessage === '.ai'"),'.ai route nai');
assert(ai.includes('PROVIDERS.has(firstWord)'),'provider strip nai');
assert(oa.includes('KNOWN_PROVIDERS.includes(prov)'),'ownerAgent provider guard nai');
assert(oa.includes("cmd === 'ai' && args.length > 1"),'provider+question guard nai');
// parse logic mirror
const P=new Set(['auto','gemini','groq','openrouter','backup','deepseek','gpt','gpts5','gpt5','cerebras','sambanova','mistral']);
const q=r=>{let x=r.replace(/^\.(?:ai|gpt|gemini)\s*/i,'').trim();const f=(x.split(/\s+/)[0]||'').toLowerCase();if(P.has(f)&&x.length>f.length)x=x.slice(f.length).trim();return x;};
assert.strictEqual(q('.ai hello'),'hello');
assert.strictEqual(q('.ai gemini hello'),'hello');
assert.strictEqual(q('.ai তুমি কে'),'তুমি কে');
assert.strictEqual(q('.ai deepseek what is 2+2'),'what is 2+2');
console.log('check-ai-question PASS');
