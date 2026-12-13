'use strict';
/**
 * Normalize a WhatsApp number for pairing / identity matching.
 *
 * Accepted input (Msk 2026-12-13: typed number kept being called "wrong"):
 *   - BD local:        01xxxxxxxxx, 1xxxxxxxxx
 *   - BD international: 8801xxxxxxxxx, +8801xxxxxxxxx, 008801xxxxxxxxx
 *   - BD mixed trunk:  88001xxxxxxxxx / +880 01xxxxxxxxx (country + local 0)
 *   - Other countries: international digits, 7-15 digits, optional leading +
 *   - Separators anywhere: spaces, dashes, parentheses, dots
 *   - Bangla / Arabic-Indic / Devanagari / fullwidth digits (০১৭… etc.)
 *     typed from a Bangla keyboard — these used to strip to '' and the
 *     bot replied "number format thik nai" for a perfectly good number.
 * Returns digits-only international form (BD -> 8801xxxxxxxxx), '' if the
 * shape cannot be a phone number at all.
 */
const DIGIT_RANGES = [
    [0x09e6, 0x09ef], // Bangla ০-৯
    [0x0660, 0x0669], // Arabic-Indic ٠-٩
    [0x06f0, 0x06f9], // Extended Arabic-Indic ۰-۹
    [0x0966, 0x096f], // Devanagari ०-९
    [0xff10, 0xff19], // Fullwidth ０-９
];
function toAsciiDigits(str) {
    return String(str || '').replace(/[^\x00-\x7f]/g, (ch) => {
        const cp = ch.codePointAt(0);
        for (const [lo, hi] of DIGIT_RANGES) {
            if (cp >= lo && cp <= hi) return String(cp - lo);
        }
        return ch;
    });
}
function normalizeWhatsAppNumber(raw = '') {
    const str = toAsciiDigits(String(raw || '')).trim();
    if (!str || /@lid/i.test(str)) return '';
    // Letters (other than a JID suffix handled by split) mean it is not a
    // plain number — reject instead of silently keeping stray digits.
    const head = str.split('@')[0].split(':')[0];
    if (/[a-z]/i.test(head)) return '';
    let d = head.replace(/\D/g, '');
    if (!d) return '';
    if (d.startsWith('00')) d = d.slice(2); // international call prefix
    // BD country code followed by local trunk 0: 88001xxxxxxxxx -> 8801xxxxxxxxx
    if (/^88001[3-9]\d{8}$/.test(d)) d = '880' + d.slice(4);
    else if (/^01[3-9]\d{8}$/.test(d)) d = '88' + d; // BD local 01...
    else if (/^1[3-9]\d{8}$/.test(d)) d = '880' + d; // BD without trunk 0
    else if (d.startsWith('0')) return ''; // trunk 0 without country code, wrong length
    return (d.length >= 7 && d.length <= 15) ? d : '';
}
function isValidWhatsAppNumber(raw = '') {
    const d = normalizeWhatsAppNumber(raw);
    if (!d) return false;
    // BD mobile shape is authoritative — awesome-phonenumber lagging a new
    // BD prefix must never block pairing; WhatsApp validates for real.
    if (/^8801[3-9]\d{8}$/.test(d)) return true;
    if (d.startsWith('880')) return false; // BD but not a mobile shape
    try {
        const pn = require('awesome-phonenumber')('+' + d);
        return pn.isValid() || pn.isPossible();
    } catch { return /^\d{7,15}$/.test(d); }
}
/** Masked echo for error messages: 88016•••915 — never the full number. */
function maskWhatsAppNumber(raw = '') {
    const d = normalizeWhatsAppNumber(raw) || toAsciiDigits(String(raw || '')).replace(/\D/g, '');
    if (d.length < 7) return '';
    return d.slice(0, 5) + '•••' + d.slice(-3);
}
module.exports = { normalizeWhatsAppNumber, isValidWhatsAppNumber, maskWhatsAppNumber, toAsciiDigits };
