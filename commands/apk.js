'use strict';
/** 📱 .apk <নাম> — APK খুঁইজা WhatsApp-এ file পাঠায় (Msk 2026-12-15).
 * Group/inbox দুইটাতেই চলবে, main/sub দুইটাতেই (system command না).
 * Message-এ source নাম/link নাই — শুধু নাম/version/size + file. */
const apk = require('../lib/apkDownloader');

async function apkCommand(sock, chatId, message, query) {
    const q = String(query || '').trim();
    const send = (text) => sock.sendMessage(chatId, { text }, message ? { quoted: message } : undefined);
    if (!q) return send('📱 APK-র নাম লিখো, যেমন:\n.apk WhatsApp\n.apk VLC');
    await send(`📱 *${q}* খুঁজতাছি...`);
    let r = null;
    try { r = await apk.searchApk(q); } catch { r = null; }
    if (!r) return send(`❌ *${q}* নামে কোনো APK পাওয়া যায় নাই।\nনামটা ঠিক কইরা আবার try করো, যেমন .apk WhatsApp`);
    try {
        return await apk.sendApk(sock, chatId, r, { message });
    } catch (e) {
        // Link কখনোই না (Msk) — বড় হইলেও file, fail হইলে error জানাও
        if (/apk-too-big/.test(e?.message || ''))
            return send(apk.apkCaption(r) + '\n\n❌ File 2GB-এর বেশি — WhatsApp-এ এত বড় file পাঠানো যায় না।');
        if (/apk-disk-full/.test(e?.message || ''))
            return send(apk.apkCaption(r) + '\n\n❌ Server-এ জায়গা কম, বড় file-টা নামানো যায় নাই — একটু পরে আবার try করো।');
        return send(apk.apkCaption(r) + '\n\n❌ APK file-টা পাঠানো যায় নাই — আবার try করো।');
    }
}
module.exports = { apkCommand };
