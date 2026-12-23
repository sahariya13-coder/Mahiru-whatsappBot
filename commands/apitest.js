'use strict';
/* .apitest (Msk 2026-12-19): sob API ekbare test kore card-e dekhay
   konta chalu konta bondho. Owner/sudo only (onek request jay).
   Main/sub ek-i main.js dispatch diye ashe. */
const { runApiTests, formatApiTestCard } = require('../lib/apiTest');
const { startLoading } = require('../lib/loadingCard');

function dhakaDateText() {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', year: 'numeric',
      hour: 'numeric', minute: '2-digit', hour12: true
    }).format(new Date()).replace(',', ',');
  } catch { return new Date().toISOString(); }
}

async function apitestCommand(sock, chatId, message, isOwnerOrSudo) {
  if (!isOwnerOrSudo) {
    await sock.sendMessage(chatId, { text: '⛔ এই command শুধু Owner/Sudo-র জন্য।' }, { quoted: message });
    return;
  }
  const loading = await startLoading(sock, chatId, {
    kind: 'API Test', icon: '🧪', info: '🧪 *সব API test হচ্ছে...*', quoted: message,
    manual: true,
  }).catch(() => null);
  const t0 = Date.now();
  try {
    const results = await runApiTests({ onProgress: (done, total) => {
      const elapsed = (Date.now() - t0) / 1000;
      loading?.set(Math.min(97, Math.max(1, done / total * 100)), {
        done, total,
        etaSec: done > 0 && done < total ? elapsed / done * (total - done) : undefined,
      }).catch(() => {});
    } });
    const card = formatApiTestCard(results, dhakaDateText());
    await sock.sendMessage(chatId, { text: card }, { quoted: message });
    if (loading) { await loading.complete().catch(() => {}); await loading.remove().catch(() => {}); }
  } catch (e) {
    if (loading && await loading.fail('API test করা যায়নি, আবার চেষ্টা করো।').catch(() => false)) return;
    else await sock.sendMessage(chatId, { text: '❌ API test করা যায়নি, আবার চেষ্টা করো।' }, { quoted: message });
  }
}

module.exports = { apitestCommand };
