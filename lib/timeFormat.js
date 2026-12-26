// Single Dhaka datetime format everywhere (Msk 2026-12-14):
// "14 Dec 2026, 1:36 AM" (Msk 2026-12-18: tarikh sohoj, sobai bujhbe) — English digits, 12-hour AM/PM, no seconds.
// bn-BD locale gave Bangla digits and the rich-table parser split the
// time at its colon, breaking the hour across cells.
const partsOf = (date) => {
    const d = date instanceof Date ? date : new Date(date ?? Date.now());
    const p = {};
    for (const part of new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', year: 'numeric',
        hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true, hourCycle: 'h12'
    }).formatToParts(d)) p[part.type] = part.value;
    // Altare Node/ICU en-GB hour12-e dupur/raat 12-ta '0' dito
    // (0:13 PM bug, Msk 2026-12-15) — 0 hoile 12 boshao.
    if (p.hour === '0' || p.hour === '00') p.hour = '12';
    return p;
};
const formatDhaka = (date) => {
    const p = partsOf(date);
    return `${Number(p.day)} ${p.month} ${p.year}, ${p.hour}:${p.minute} ${String(p.dayPeriod || '').toUpperCase()}`;
};
// File name-er sohoj tarikh (Msk 2026-12-26): 26-Dec-2026-12-36-PM
const formatDhakaFileStamp = (date) => {
    const p = partsOf(date);
    return `${p.day}-${p.month}-${p.year}-${p.hour}-${p.minute}-${String(p.dayPeriod || '').toUpperCase()}`;
};
const formatDhakaTime = (date) => {
    const p = partsOf(date);
    return `${p.hour}:${p.minute} ${String(p.dayPeriod || '').toUpperCase()}`;
};
// Mixed-overlay self-heal (Msk 2026-12-14 22:05): host-e purano
// index.js formatDhakaTime bare name-e use kore, import nai —
// ReferenceError asto update-er poreo. Ei module jekono updated
// file load korlei global-e boshe jay, tai stale file-er bare
// formatDhakaTime()/formatDhaka() ar throw korbe na.
global.formatDhaka = formatDhaka;
global.formatDhakaTime = formatDhakaTime;
module.exports = { formatDhaka, formatDhakaTime, formatDhakaFileStamp };
