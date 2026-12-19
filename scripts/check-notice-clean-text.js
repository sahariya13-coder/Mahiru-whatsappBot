'use strict';
// Regression (Msk 2026-12-20): control notice-e raw lekha asto —
// **Mahiru Error Report**, <b>Main Bot WhatsApp connected!</b>, ar
// space chara tarikh "20 Dec 2026,12:00AM". Sob notice-e porishkar
// lekha o sohoj tarikh space soho thakbe (central cleanNoticeText).
const assert = require('assert');
const tc = require('../lib/telegramControl');

const err = [
    '🚨 *MAHIRU ERROR REPORT*', '',
    '🔴 Error Name: Error',
    '📍 Source: Console / Command Log',
    '🧾 Error: [song] Command failed: download http 403',
    '⏰ সময়: 20 Dec 2026,12:00AM'
].join('\n');
const errHtml = tc.richFromText(err);
assert.ok(!errHtml.includes('*MAHIRU'), errHtml);
assert.ok(errHtml.includes('MAHIRU ERROR REPORT'), errHtml);
assert.ok(errHtml.includes('20 Dec 2026, 12:00 AM'), errHtml);
assert.ok(!errHtml.includes(',12:00'), errHtml);

const connHtml = tc.richFromText('✅ <b>Main Bot WhatsApp connected!</b>\n🕒 20 Dec 2026,12:00AM\n⚙️ Version: 3.0.11');
assert.ok(!connHtml.includes('&lt;b&gt;') && !connHtml.includes('<b>Main'), connHtml);
assert.ok(connHtml.includes('Main Bot WhatsApp connected!'), connHtml);
assert.ok(connHtml.includes('20 Dec 2026, 12:00 AM'), connHtml);

const mdHtml = tc.richFromText('**Mahiru Error Report**\n• Source: Console');
assert.ok(!mdHtml.includes('**'), mdHtml);
assert.ok(mdHtml.includes('Mahiru Error Report'), mdHtml);

assert.strictEqual(
    tc.cleanNoticeText('**Mahiru Error Report** <b>Main Bot WhatsApp connected!</b> 20 Dec 2026,12:00AM'),
    'Mahiru Error Report Main Bot WhatsApp connected! 20 Dec 2026, 12:00 AM');
// Code/link markup thakbe, gun-chinho * vhangbe na
assert.ok(tc.cleanNoticeText('<code>AB12</code> 2 * 3').includes('<code>AB12</code>'));

// Update-complete frame + backup/apitest notice (Msk 2026-12-20):
// *Mahiru Shiina* asterisk, **bold**, space chara tarikh — sob path-e.
const { loadingText } = require('../lib/loadingCard');
const upd = tc.cleanNoticeText('✅ আপডেট সম্পন্ন। বট রিস্টার্ট হচ্ছে…\n\n' + loadingText('Update', 100, '🔄', 'সম্পন্ন, restart হচ্ছে...'));
assert.ok(!upd.includes('*'), upd);
assert.ok(upd.includes('Mahiru Shiina') && upd.includes('100%'), upd);
const { formatApiTestCard } = require('../lib/apiTest');
const api = tc.cleanNoticeText(formatApiTestCard(
    [{ cat: 'AI', label: 'Gemini', icon: '✅', text: 'চালু', ms: 10 }], '20 Dec 2026,12:00AM'));
assert.ok(!api.includes('*') && api.includes('20 Dec 2026, 12:00 AM'), api);
const { backupCaption } = require('../lib/backupCard');
const cap = backupCaption('🛡️ **Mahiru Backup**', Buffer.alloc(2048), '**20 Dec 2026,12:00AM**');
assert.ok(!cap.includes('*') && cap.includes('20 Dec 2026, 12:00 AM'), cap);
assert.strictEqual(tc.cleanNoticeText('20 Dec 2026, 12:00AM'), '20 Dec 2026, 12:00 AM');
assert.strictEqual(tc.cleanNoticeText('<code>*key*</code> 2 * 3'), '<code>*key*</code> 2 * 3');

console.log('check-notice-clean-text PASS (raw **/<b> nai, tarikh space soho)');
