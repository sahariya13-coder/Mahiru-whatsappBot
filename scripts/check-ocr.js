'use strict';
/* .ocr check: routing, caption/reply chobi, Copy card, main/sub
   alada data, key man code-e nai. Live API call na. */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

const main = read('main.js');
assert(main.includes("require('./commands/ocr')"), 'ocr import nai');
assert(main.includes("userMessage === '.ocr'"), '.ocr route nai');
assert(main.includes("userMessage === '.or'"), '.or alias route nai');
assert(main.includes("userMessage === '.qr'"), '.qr route nai');
assert(read('commands/help.js').includes("cmd: 'ocr"), 'help-e .ocr nai');
assert(read('lib/mediaQueue.js').includes('ocr'), 'queue-te ocr nai');
assert(read('lib/apiTest.js').includes('OCR.space'), 'apitest-e OCR nai');

const cmd = read('commands/ocr.js');
assert(cmd.includes('scopedDataPath'), 'per-bot data scope nai');
assert(cmd.includes('copyCode'), 'Copy card nai');
assert(cmd.includes('decodeQr'), 'QR decode nai');
const lib = read('lib/ocrSpace.js');
assert(lib.includes('process.env.OCR_SPACE_API_KEY'), 'env key path nai');
assert(!/apikey\s*[:=]\s*['"][A-Za-z0-9]/.test(lib + cmd), 'key man code-e bosano!');

const { parseOcrResponse } = require('../lib/ocrSpace');
assert.strictEqual(
  parseOcrResponse({ ParsedResults: [{ ParsedText: 'Hello\r\nWorld' }] }),
  'Hello\r\nWorld');
assert.throws(() => parseOcrResponse({ ParsedResults: [{ ParsedText: '' }] }),
  e => e.code === 'OCR_EMPTY');

const { sourceImage } = require('../commands/ocr');
const cap = sourceImage(
  { key: { id: '1' }, message: { imageMessage: { caption: '.ocr', mimetype: 'image/jpeg' } } },
  '123@s.whatsapp.net');
assert(cap && cap.mime === 'image/jpeg', 'caption chobi dhora poreni');
const rep = sourceImage(
  { key: { id: '2' }, message: { extendedTextMessage: { text: '.ocr', contextInfo: {
    stanzaId: '9', participant: '5@s.whatsapp.net',
    quotedMessage: { imageMessage: { mimetype: 'image/png' } } } } } },
  '123@s.whatsapp.net');
assert(rep && rep.mime === 'image/png' && rep.msg.key.id === '9', 'reply chobi dhora poreni');
assert.strictEqual(sourceImage(
  { key: {}, message: { conversation: '.ocr' } }, 'x'), null);

console.log('check-ocr PASS');
