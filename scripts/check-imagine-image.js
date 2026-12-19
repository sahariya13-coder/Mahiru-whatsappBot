// .imagine: Mahiru-ai endpoint primary, pollinations/shizo fallback (Msk 2026-12-20); image gen-e kono watermark na
const fs = require('fs'); const assert = require('assert');
const src = fs.readFileSync('commands/imagine.js', 'utf8');
assert(src.includes('mahiru-shiina-ai.vercel.app/api/imagine?text='), 'Mahiru-ai endpoint primary nai');
assert(src.indexOf('mahiru-shiina-ai.vercel.app/api/imagine') < src.indexOf('https://image.pollinations.ai'), 'Mahiru-ai primary na');
assert(src.indexOf('https://image.pollinations.ai') < src.indexOf('https://shizoapi'), 'shizo fallback order bhul');
assert(src.includes('stripProviderWatermark'), 'image gen watermark strip nai');
assert(src.includes('isImageBuffer'), 'image magic-byte jachai nai');
assert(src.includes('fetchImagineImage(enhancedPrompt)'), 'fetch helper call nai');
// magic byte mirror
const isImg = b => b && b.length >= 1024 && ((b[0] === 0xff && b[1] === 0xd8) || (b[0] === 0x89 && b[1] === 0x50));
assert(isImg(Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(2000)])));
assert(!isImg(Buffer.from('{"status":false,"msg":"Payment Required"}'.padEnd(2000, ' '))));
console.log('check-imagine-image PASS');
