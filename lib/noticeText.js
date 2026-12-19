'use strict';
// Notice-er raw lekha kokhono owner-ke dekhabe na (Msk 2026-12-20):
// WhatsApp markdown **bold**/*bold*, HTML <b>..</b> tag, ar space
// chara tarikh "20 Dec 2026,12:00AM" control notice-e raw asto.
// CENTRAL shared: telegramControl (rich + plain fallback + classic
// caption) + backupCard (backup/apitest/update notice sob path).
// <code>/``` block-er bhitore haat na, gun-chinho "2 * 3" thake.
function cleanNoticeText(text) {
    const protectedParts = [];
    let t = String(text || '').replace(/```[\s\S]*?```|<code>[\s\S]*?<\/code>/gi, (m) => {
        protectedParts.push(m);
        return '\u0000' + (protectedParts.length - 1) + '\u0000';
    });
    t = t
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/?(?:b|strong|i|em|u|s|strike|del|tg-spoiler)\b[^>]*>/gi, '')
        .replace(/\*\*([^\n]+?)\*\*/g, '$1')
        // *bold* jekhanei thakuk (frame "「 ✦ *Mahiru Shiina* ✦ 」",
        // "│ *API Test*", "*100%*") — ager regex shudhu space/>/•/:
        // er pore dhorto, tai onek jaygay asterisk roye jeto.
        .replace(/(^|[^\w*])\*([^\s*](?:[^*\n]*?[^\s*])?)\*(?=$|[^\w*])/gm, '$1$2')
        .replace(/(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{4}),\s*(\d)/g, '$1, $2')
        .replace(/\b(\d{1,2}:\d{2})\s*(AM|PM)\b/gi, (m, time, ap) => time + ' ' + ap.toUpperCase());
    return t.replace(/\u0000(\d+)\u0000/g, (m, i) => protectedParts[Number(i)] ?? m);
}
module.exports = { cleanNoticeText };
