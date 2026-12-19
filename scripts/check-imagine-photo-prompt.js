// Photo+prompt: caption/quoted chobi diye .imagine (Msk 2026-12-19)
const fs = require('fs'); const assert = require('assert');
const src = fs.readFileSync('commands/imagine.js', 'utf8');
const main = fs.readFileSync('main.js', 'utf8');
assert(main.includes("imageMessage?.caption"), 'caption routing nai');
assert(src.includes('sourceImageMsg') && src.includes('quotedInner.imageMessage'), 'quoted photo nai');
assert(src.includes('viewOnceMessage'), 'viewOnce unwrap nai');
assert(src.includes('ctx.stanzaId'), 'quoted key thik nai');
assert(src.includes('visionPersona: false'), 'vision describe nai');
assert(src.includes('source image could not be read'), 'photo fail-e somporkohin chobi jabe');
assert(src.includes('recreate this image'), 'photo-only prompt nai');
// watermark: socket factory wrap diye sob image (main/sub)
assert(fs.readFileSync('lib/pairingGate.js','utf8').includes('imageWatermark'), 'watermark wrap nai');
console.log('check-imagine-photo-prompt PASS');
