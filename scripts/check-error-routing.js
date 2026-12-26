const assert = require('assert');
const { isTelegramError, errorRoute, isUserBackupError } = require('../lib/errorRouting');
// Telegram bot error -> Telegram ONLY, never WhatsApp
assert.deepStrictEqual(errorRoute('[TG CONTROL] Callback failed: chanwa:toggle:x Bad Request: inline keyboard button text must be encoded in UTF-8', 'Console / Command Log'),
    { telegram: true, whatsapp: false });
assert.strictEqual(isTelegramError('Bad Request: chat not found'), true);
assert.strictEqual(isTelegramError('fetch https://api.telegram.org failed'), true);
// WhatsApp error -> Telegram AND WhatsApp
assert.deepStrictEqual(errorRoute('WhatsApp connection closed 428', 'Console / Command Log'),
    { telegram: true, whatsapp: true });
assert.deepStrictEqual(errorRoute('TypeError in .video command', 'Message Handler Error'),
    { telegram: true, whatsapp: true });
// Bhul backup file/key/kind sadharon user bhul — error report na
assert.strictEqual(isUserBackupError('[TG CONTROL] Full restore failed: এই file full backup না (kind: user-bot-backup)'), true);
assert.strictEqual(isUserBackupError('Decrypt fail — key bhul'), true);
assert.strictEqual(isUserBackupError('TypeError in .video command'), false);
// notifyOwner guard: TG error never touches WhatsApp socket
(async () => {
    let waSent = 0;
    const sock = { user: { id: '1@s.whatsapp.net' }, sendMessage: async () => { waSent++; } };
    const { notifyOwner } = require('../lib/ownerNotify');
    await notifyOwner(sock, '🚨 MAHIRU ERROR REPORT [TG CONTROL] Callback failed');
    assert.strictEqual(waSent, 0, 'Telegram error leaked to WhatsApp');
    console.log('check-error-routing OK');
})().catch(e => { console.error(e); process.exit(1); });
