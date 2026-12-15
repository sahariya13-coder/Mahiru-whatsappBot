'use strict';
/**
 * Automatic backup file once per day (Msk 2026-12-14 20:39-20:41):
 * update / pairing-mode change / re-pair / restore safety —
 * automatic backup file ek dine (Asia/Dhaka date) ekbar-i jabe.
 * EXEMPT (Msk 2026-12-15): scheduled daily backup (raat 12:00 AM
 * Asia/Dhaka + scheduled time) gate-e atke na — oidn age automatic
 * backup hoileo daily backup ashbei. Daily pathanor por mark hoy,
 * tai pore update/pair/restore gate ager motoi skip korbe.
 * Manual Backup button chaple
 * sobsomoy jabe (gate nai). Scope alada: main ekta, prottek sub-bot
 * slot alada — owner-er auto backup gele sub owner-er safety backup
 * skip hobe na.
 * Marker: data/auto-backup-sent.json { [scope]: {date, source, at} }
 * Send fail hole mark hoy na — pore abar try kora jabe.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');

function markerFile() {
    return process.env.MAHIRU_AUTO_BACKUP_MARKER ||
        path.join(ROOT, 'data', 'auto-backup-sent.json');
}
function dhakaDateKey(date = new Date()) {
    const p = {};
    for (const part of new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Dhaka', day: '2-digit', month: '2-digit', year: 'numeric'
    }).formatToParts(date instanceof Date ? date : new Date(date))) p[part.type] = part.value;
    return `${p.year}-${p.month}-${p.day}`;
}
function readMarker(file = markerFile()) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { return {}; }
}
// true = aaj ei scope-e automatic backup file already geche, skip koro.
function autoBackupAlreadySentToday(scope = 'main', date = new Date(), file) {
    const entry = readMarker(file)[String(scope || 'main')];
    return Boolean(entry && entry.date === dhakaDateKey(date));
}
function markAutoBackupSent(scope = 'main', source = '', date = new Date(), file = markerFile()) {
    try {
        const all = readMarker(file);
        all[String(scope || 'main')] = {
            date: dhakaDateKey(date), source: String(source || ''),
            at: (date instanceof Date ? date : new Date(date)).toISOString()
        };
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(all, null, 2));
        return true;
    } catch { return false; }
}
module.exports = { dhakaDateKey, autoBackupAlreadySentToday, markAutoBackupSent, markerFile };
