// Backup/file card (Msk 2026-12-14): file INSIDE rich card, filename
// once (figure caption / document row), heading + size + Dhaka time,
// no filler. Classic fallback: same caption, filename only in file row.
const { formatDhaka } = require('./timeFormat');
const { cleanNoticeText } = require('./noticeText');
function fmtSize(bytes) {
    const n = Number(bytes) || 0;
    if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
    if (n >= 1024) return (n / 1024).toFixed(1) + ' KB';
    return n + ' B';
}
function backupCaption(title, buffer, extra) {
    const lines = [title || '🛡️ Mahiru Backup', '📏 ' + fmtSize(buffer?.length), '🕒 ' + formatDhaka()];
    if (extra) lines.splice(1, 0, extra);
    // **bold**/space chara tarikh caption-e raw jabe na (Msk 2026-12-20)
    return cleanNoticeText(lines.join('\n'));
}
async function sendBackupCard(fetchImpl, token, chatId, { buffer, fileName, title, extra, mimetype } = {}) {
    const caption = backupCaption(title, buffer, extra);
    try {
        return await require('./telegramControl').sendRichMedia(fetchImpl, token, chatId, {
            buffer, type: 'document', caption, fileName, mimetype: mimetype || 'application/gzip' });
    } catch (e) { console.warn('[BACKUP CARD] rich rejected, classic fallback:', e.message); }
    const form = new FormData();
    form.append('chat_id', chatId);
    form.append('caption', cleanNoticeText(caption).slice(0, 1024));
    form.append('document', new Blob([buffer], { type: mimetype || 'application/gzip' }), fileName);
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendDocument`,
        { method: 'POST', body: form, signal: AbortSignal.timeout(120000) });
    let payload = null; try { payload = await res.json(); } catch {}
    if (!res.ok || (payload && payload.ok !== true)) throw new Error(payload?.description || ('Telegram HTTP ' + res.status));
    return payload;
}
module.exports = { fmtSize, backupCaption, sendBackupCard };
