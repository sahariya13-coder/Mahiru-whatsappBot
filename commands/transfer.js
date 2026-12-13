/**
 * Owner-only encrypted session export for host migration (e.g. Altare).
 * Usage (owner private inbox only): .transfer export confirm
 * Bundle -> Telegram owner chat. Key + file_id -> owner WhatsApp reply only.
 * After export this host stops connecting WhatsApp (source-stop marker).
 */
const settings = require('../settings');
const transfer = require('../lib/sessionTransfer');

async function isOwnerMessage(senderId, message, sock, chatId) {
    if (message?.key?.fromMe) return true;
    try {
        return await require('../lib/isOwner').isConfiguredOwner(senderId, sock, chatId, message);
    } catch { return false; }
}

async function sendBundleToTelegram(bundle, header) {
    const token = String(process.env.BACKUP_TG_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '').trim();
    const chatId = String(process.env.BACKUP_TG_CHAT_ID || process.env.TELEGRAM_CHAT_ID || '').trim();
    if (!token || !chatId) throw new Error('Telegram backup token/chat env set nai');
    const form = new FormData();
    form.append('chat_id', chatId);
    form.append('caption',
        '🔐 Mahiru encrypted session transfer bundle\n' +
        `Files: ${header.fileCount} | Size: ${(bundle.length / 1024 / 1024).toFixed(2)} MB\n` +
        'Import sesh hole ei message auto-delete hobe. Key ekhane nai.');
    form.append('document', new Blob([bundle], { type: 'application/octet-stream' }),
        `Mahiru-Transfer-${new Date().toISOString().slice(0, 10)}.bin`);
    const res = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, { method: 'POST', body: form });
    const data = await res.json().catch(() => null);
    const doc = data?.result?.document;
    if (!res.ok || !doc?.file_id) throw new Error('Telegram-e bundle pathano fail: HTTP ' + res.status);
    return { fileId: doc.file_id, messageId: data.result.message_id, chatId };
}

async function handleTransferMessage(sock, message, chatId, senderId, rawText) {
    const text = String(rawText || '').trim();
    if (!/^\.transfer(?:\s|$)/i.test(text)) return false;
    if (String(chatId || '').endsWith('@g.us')) {
        await sock.sendMessage(chatId, { text: '🔒 Transfer shudhu Bot Owner-er private inbox-e.' }, { quoted: message });
        return true;
    }
    if (!(await isOwnerMessage(senderId, message, sock, chatId))) {
        await sock.sendMessage(chatId, { text: 'Ei command shudhu Bot Owner use korte parbe.' }, { quoted: message });
        return true;
    }
    const parts = text.split(/\s+/).map((p) => p.toLowerCase());
    if (parts[1] !== 'export' || parts[2] !== 'confirm') {
        await sock.sendMessage(chatId, {
            text: '⚠️ *Session Transfer Export*\n\n' +
                'Encrypted session+data bundle Telegram-e jabe, key ekhane (WhatsApp) asbe.\n' +
                'Export-er por EI host WhatsApp connect bondho kore dibe (dual-host conflict rokha).\n' +
                'Notun host-e env bosiye start dilei session import hoye connect hobe.\n\n' +
                'Confirm korte likho: `.transfer export confirm`',
        }, { quoted: message });
        return true;
    }
    try {
        await sock.sendMessage(chatId, { text: '🔐 Encrypted transfer bundle toiri hocche...' }, { quoted: message });
        const { bundle, key, header } = transfer.createBundle();
        const sent = await sendBundleToTelegram(bundle, header);
        // Only after the bundle is safely delivered do we stop this host.
        transfer.writeSourceStopMarker(header.bundleId);
        await sock.sendMessage(chatId, {
            text: '✅ *Transfer bundle Telegram-e pathano hoise*\n' +
                `Files: ${header.fileCount} | Size: ${(bundle.length / 1024 / 1024).toFixed(2)} MB\n\n` +
                'Notun host (Altare) env-e boshao:\n' +
                '```\n' +
                `MAHIRU_TRANSFER_KEY=${key.toString('base64')}\n` +
                `MAHIRU_TRANSFER_TG_FILE_ID=${sent.fileId}\n` +
                `MAHIRU_TRANSFER_TG_MESSAGE_ID=${sent.messageId}\n` +
                '```\n' +
                'Tarpor Altare app deploy/start koro. Import hole Telegram bundle auto-delete hobe, ' +
                'tarpor env theke ei 3-ta variable muche dio.\n\n' +
                '⚠️ Ei host ekhon theke WhatsApp connect korbe na. Rollback lagle ' +
                'data/.transfer-source-stopped.json delete kore restart dio. ' +
                'Key/file_id karo sathe share koro na.',
        }, { quoted: message });
        console.log(`[TRANSFER] Export done: ${header.fileCount} files, ${(bundle.length / 1024).toFixed(0)} KB, source-stop marker written.`);
        // Stop using the session on this host right away.
        setTimeout(() => process.exit(0), 1500);
    } catch (error) {
        console.error('[TRANSFER] Export failed:', error?.message || error);
        await sock.sendMessage(chatId, {
            text: '❌ Transfer export fail: ' + String(error?.message || error) + '\nSession untouched ache, bot cholche.',
        }, { quoted: message });
    }
    return true;
}

module.exports = { handleTransferMessage };
