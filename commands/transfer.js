/**
 * Owner-only encrypted session export for host migration (e.g. Altare).
 * Usage (owner private inbox only): .transfer export confirm
 * Bundle -> Telegram owner chat. Key + file_id -> owner WhatsApp reply only.
 * After export this host stops connecting WhatsApp (source-stop marker).
 */
const settings = require('../settings');
const transfer = require('../lib/sessionTransfer');
const { startLoading } = require('../lib/loadingCard');

async function isOwnerMessage(senderId, message, sock, chatId) {
    if (message?.key?.fromMe) return true;
    try {
        return await require('../lib/isOwner').isConfiguredOwner(senderId, sock, chatId, message);
    } catch { return false; }
}

async function handleTransferMessage(sock, message, chatId, senderId, rawText) {
    if (sock?.__mahiruBotKind === 'sub') return false;
    const text = String(rawText || '').trim();
    if (!/^\.transfer(?:\s|$)/i.test(text)) return false;
    if (String(chatId || '').endsWith('@g.us')) {
        await sock.sendMessage(chatId, { text: '🔒 Transfer শুধু Bot Owner-এর private inbox-এ.' }, { quoted: message });
        return true;
    }
    if (!(await isOwnerMessage(senderId, message, sock, chatId))) {
        await sock.sendMessage(chatId, { text: 'এই command শুধু Bot Owner use করতে পারবে.' }, { quoted: message });
        return true;
    }
    const parts = text.split(/\s+/).map((p) => p.toLowerCase());
    if (parts[1] !== 'export' || parts[2] !== 'confirm') {
        await sock.sendMessage(chatId, {
            text: '⚠️ *Session Transfer Export*\n\n' +
                'Encrypted session+data bundle Telegram-এ যাবে, key এখানে (WhatsApp) আসবে.\n' +
                'Export-এর por এই host WhatsApp connect বন্ধ করে দিবে (dual-host conflict rokha).\n' +
                'নতুন host-এ env bosiye start দিলেই session import হয়ে connect হবে.\n\n' +
                'Confirm করতে লিখো: `.transfer export confirm`',
        }, { quoted: message });
        return true;
    }
    let loading = null;
    try {
        loading = await startLoading(sock, chatId, { kind: 'Transfer Bundle', icon: '🔐', quoted: message });
        await loading.set(20);
        const { bundle, key, header } = transfer.createBundle();
        const sent = await transfer.uploadBundleToTelegram(bundle, header);
        // Only after the bundle is safely delivered do we stop this host.
        transfer.writeSourceStopMarker(header.bundleId);
        const envBlock =
                `MAHIRU_TRANSFER_KEY=${key.toString('base64')}\n` +
                `MAHIRU_TRANSFER_TG_FILE_ID=${sent.fileId}\n` +
                `MAHIRU_TRANSFER_TG_MESSAGE_ID=${sent.messageId}`;
        await require('../lib/waPairSystem').sendButtons(sock, chatId,
            '✅ *Transfer bundle Telegram-এ পাঠানো হয়েছে*\n' +
                `ফাইল: ${require('../lib/backupCard').fmtCount(header.fileCount)}টি | Size: ${(bundle.length / 1024 / 1024).toFixed(2)} MB` +
                (sent.partCount > 1 ? ` (${sent.partCount} part-এ গেছে)` : '') + '\n\n' +
                'নিচের Copy Env button চেপে নতুন host (Altare)-এর env-এ বসাও।\n' +
                'তারপর Altare app deploy/start করো। Import হলে Telegram bundle auto-delete হবে, ' +
                'তারপর env থেকে এই ৩টা variable মুছে দিও।\n\n' +
                '⚠️ এই host এখন থেকে WhatsApp connect করবে না। Rollback লাগলে ' +
                'data/.transfer-source-stopped.json delete করে restart দিও। ' +
                'Key/file_id কারো সাথে share করো না.',
            [{ text: '📋 Copy Env', copyCode: envBlock }], message);
        await loading.complete();
        await loading.remove();
        console.log(`[TRANSFER] Export done: ${header.fileCount} files, ${(bundle.length / 1024).toFixed(0)} KB, source-stop marker written.`);
        // Stop using the session on this host right away.
        setTimeout(() => process.exit(0), 1500);
    } catch (error) {
        console.error('[TRANSFER] Export failed:', error?.message || error);
        if (loading && await loading.fail('Transfer export fail: ' + String(error?.message || error))) return true;
        await sock.sendMessage(chatId, {
            text: '❌ Transfer export fail: ' + String(error?.message || error) + '\nSession untouched আছে, bot চলছে.',
        }, { quoted: message });
    }
    return true;
}

module.exports = { handleTransferMessage };
