// Msk: AI reply bondho na, kintu reply-r sathe card/link/chobi na — shudhu lekha
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const chatbot = fs.readFileSync(path.join(root, 'commands/chatbot.js'), 'utf8');
assert(!chatbot.includes('buildPremiumRichCard'), 'AI reply path-e rich card builder na');
assert(!chatbot.includes('cardMode'), 'AI reply-te cardMode na');
assert(!chatbot.includes('externalAdReply'), 'AI reply-te externalAdReply na');
assert(chatbot.includes('const payload = { text: cleanReply };'), 'AI reply shudhu lekha payload');
const pro = fs.readFileSync(path.join(root, 'lib/proAssistant.js'), 'utf8');
assert(!pro.includes('externalAdReply'), 'proAssistant AI reply-te externalAdReply na');
// Welcome/menu/callblock rich card bhanga na: builder ekhono ache, callBlocker use kore
const core = fs.readFileSync(path.join(root, 'lib/mahiruCore.js'), 'utf8');
assert(core.includes('function buildPremiumRichCard'), 'rich card builder thakbe');
const cb = fs.readFileSync(path.join(root, 'lib/callBlocker.js'), 'utf8');
assert(cb.includes("buildPremiumRichCard('callblock'"), 'callblock card thakbe');
console.log('check-ai-reply-no-card ok');
