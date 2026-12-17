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

async function sendBundleToTelegram(bundle, header) {
    const token = String(process.env.BACKUP_TG_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '').trim();
    const chatId = require('../lib/mainTransfer').effectiveOwnerChatId(process.env.BACKUP_TG_CHAT_ID || process.env.TELEGRAM_CHAT_ID);
    if (!token || !chatId) throw new Error('Telegram backup token/chat env set নাই');
    const form = new FormData();
    form.append('chat_id', chatId);
    form.append('caption',
        '🔐 Mahiru encrypted session transfer bundle\n' +
        `Files: ${header.fileCount} | Size: ${(bundle.length / 1024 / 1024).toFixed(2)} MB\n` +
        'Import শেষ হলে এই message auto-delete হবে. Key এখানে নাই.');
    form.append('document', new Blob([bundle], { type: 'application/octet-stream' }),
        `Mahiru-Transfer-${new Date().toISOString().slice(0, 10)}.bin`);
    const res = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, { method: 'POST', body: form });
    const data = await res.json().catch(() => null);
    const doc = data?.result?.document;
    if (!res.ok || !doc?.file_id) throw new Error('Telegram-এ bundle পাঠানো fail: HTTP ' + res.status);
    return { fileId: doc.file_id, messageId: data.result.message_id, chatId };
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
        const sent = await sendBundleToTelegram(bundle, header);
        // Only after the bundle is safely delivered do we stop this host.
        transfer.writeSourceStopMarker(header.bundleId);
        await loading.complete();
        await loading.remove();
        const envBlock =
                `MAHIRU_TRANSFER_KEY=${key.toString('base64')}\n` +
                `MAHIRU_TRANSFER_TG_FILE_ID=${sent.fileId}\n` +
                `MAHIRU_TRANSFER_TG_MESSAGE_ID=${sent.messageId}`;
        await require('../lib/waPairSystem').sendButtons(sock, chatId,
            '✅ *Transfer bundle Telegram-এ পাঠানো হইছে*\n' +
                `Files: ${header.fileCount} | Size: ${(bundle.length / 1024 / 1024).toFixed(2)} MB\n\n` +
                'নতুন host (Altare) env-এ boshao:\n' +
                '```\n' + envBlock + '\n```\n' +
                'তারপর Altare app deploy/start করো. Import হলে Telegram bundle auto-delete হবে, ' +
                'তারপর env থেকে এই 3-ta variable muche dio.\n\n' +
                '⚠️ এই host এখন থেকে WhatsApp connect করবে না. Rollback লাগলে ' +
                'data/.transfer-source-stopped.json delete করে restart dio. ' +
                'Key/file_id কারো সাথে share করো না.',
            [{ text: '📋 Copy Env', copyCode: envBlock }], message);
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
