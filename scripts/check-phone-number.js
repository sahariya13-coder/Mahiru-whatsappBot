'use strict';
// Pairing number validation (Msk 2026-12-13: typed number called "wrong").
// Every common BD format must normalize to 8801xxxxxxxxx and validate;
// Bangla-digit input must work; junk must be rejected with guidance.
const assert = require('assert');
const { normalizeWhatsAppNumber, isValidWhatsAppNumber, maskWhatsAppNumber } = require('../lib/phoneNumber');

const BD = '8801712345678';
const valid = [
    ['01712345678', BD],
    ['1712345678', BD],
    ['8801712345678', BD],
    ['+8801712345678', BD],
    ['008801712345678', BD],
    ['88001712345678', BD],          // country code + local trunk 0
    ['+880 01712-345678', BD],
    ['01712-345 678', BD],
    ['(017) 12345678', BD],
    ['+880 (1712) 345.678', BD],
    ['০১৭১২৩৪৫৬৭৮', BD],              // Bangla digits
    ['+৮৮০১৭১২৩৪৫৬৭৮', BD],           // Bangla digits, international
    ['০১৭১২-৩৪৫৬৭৮', BD],             // Bangla digits + dash
    ['8801712345678@s.whatsapp.net', BD],
    ['+44 20 7123 4567', '442071234567'], // other country, international
    ['+91 98765 43210', '919876543210'],
];
for (const [input, expected] of valid) {
    assert.strictEqual(normalizeWhatsAppNumber(input), expected, `normalize ${input}`);
    assert.strictEqual(isValidWhatsAppNumber(input), true, `valid ${input}`);
}

const invalid = [
    '', '   ', '0171234567',        // BD local, one digit short
    '017123456789',                  // BD local, one digit long
    '880171234567',                  // BD intl, one digit short
    '8801212345678',                 // BD non-mobile prefix
    '12345',                         // too short
    'abcdefghijk',                   // letters
    '01712abc678',                   // mixed letters
    '1234567890123456',              // 16 digits, too long
    '216123442245856@lid',           // LID is not a pairing number
];
for (const input of invalid) {
    assert.strictEqual(isValidWhatsAppNumber(input), false, `invalid ${JSON.stringify(input)}`);
}

assert.strictEqual(maskWhatsAppNumber('01712345678'), '88017•••678');
assert.strictEqual(maskWhatsAppNumber('123'), '');

console.log('check-phone-number: all assertions passed');
