'use strict';
/** Msk 2026-12-15 — 2+8+15:
 * 2  @admin Report Card (.report reply -> Telegram Delete/Warn/Kick/Ignore)
 * 8  Screenshot Error Doctor (error screenshot -> somossa + setting check)
 * 15 Server Auto Backup Msk bad dise — VPN bot-e ashbe na.
 * Main/sub alada data (scoped), tag not number, two styles.
 * Federation Ban queue-te ache — ekhane na. */
const crypto = require('crypto');
const { readScopedJson, writeScopedJson, runWithScope, slotOfScope } = require('./botScope');
const { formatDhaka } = require('./timeFormat');

const FILE = 'features2815.json';
const DEFAULTS = () => ({ reports: [], doctor: { on: true } });
function load() {
    const d = readScopedJson(FILE, DEFAULTS());
    const out = { ...DEFAULTS(), ...(d && typeof d === 'object' ? d : {}) };
    out.doctor = { on: true, ...(out.doctor || {}) };
    if (!Array.isArray(out.reports)) out.reports = [];
    return out;
}
function save(d) { writeScopedJson(FILE, d); return d; }
const id = (p) => p + crypto.randomBytes(4).toString('hex');
const cleanText = (s, n = 500) => String(s || '').replace(/@\d{8,}/g, '@user').slice(0, n);

/* ---------- 2. Report Card ---------- */
function createReport({ groupJid, groupName, reporterLabel, targetJid, targetLabel, msgId, text, slot }) {
    const d = load();
    const rec = { id: id('r'), groupJid, groupName: groupName || 'Group',
        reporterLabel: cleanText(reporterLabel, 80), targetJid, targetLabel: cleanText(targetLabel, 80),
        msgId, text: cleanText(text, 800) || '(media / খালি message)',
        slot: slot || null, status: 'pending', at: Date.now() };
    d.reports = [rec, ...d.reports].slice(0, 100);
    save(d);
    return rec;
}
const listReports = (status) => load().reports.filter(r => !status || r.status === status);
const getReport = (rid) => load().reports.find(r => r.id === rid) || null;
function setReportStatus(rid, status) {
    const d = load(); const r = d.reports.find(x => x.id === rid);
    if (!r) return null; r.status = status; r.actedAt = Date.now(); save(d); return r;
}
function reportCardText(r) {
    return ['🚨 @admin Report Card', '',
        `👥 Group: ${r.groupName}`,
        `👤 যার বিরুদ্ধে: ${r.targetLabel}`,
        `📣 Report করছে: ${r.reporterLabel}`,
        `🕒 ${formatDhaka(r.at)}`, '',
        '💬 Message:', r.text, '',
        r.status === 'pending' ? 'নিচের button-এ action নাও — group-এ যাওয়া লাগবে না।'
            : `✅ অবস্থা: ${r.status}`].join('\n');
}
const reportKeyboard = (r) => ({ inline_keyboard: [
    [{ text: '🗑️ Delete', callback_data: 'rpt:del:' + r.id, style: 'danger' },
     { text: '⚠️ Warn', callback_data: 'rpt:warn:' + r.id, style: 'primary' }],
    [{ text: '🚫 Kick', callback_data: 'rpt:kick:' + r.id, style: 'danger' },
     { text: '🙈 Ignore', callback_data: 'rpt:ignore:' + r.id }],
    [{ text: '🚨 Report List', callback_data: 'reports', style: 'primary' },
     { text: '🏠 Main Menu', callback_data: r.slot ? 'subctx:' + r.slot + ':menu' : 'menu' }]] });

/** Telegram button action: asol WhatsApp-e kaj kore confirm. */
async function actOnReport(sock, rid, verb) {
    const r = getReport(rid);
    if (!r) return { ok: false, text: '❌ এই report আর নাই (expire হইছে)।' };
    if (r.status !== 'pending') return { ok: false, text: `ℹ️ এই report-এ আগেই action নেওয়া হইছে: ${r.status}`, rec: r };
    if (verb === 'ignore') { setReportStatus(rid, 'ignored'); return { ok: true, text: '🙈 Report ignore করা হইছে।', rec: r }; }
    if (!sock) return { ok: false, text: '❌ WhatsApp connected না — action হয় নাই।', rec: r };
    // Owner/sudo bad (Msk 2026-12-17): report button-eo owner-er
    // message delete / warn / kick hobe na.
    if (await require('./ownerExempt').isExemptTarget(sock, r.targetJid, r.groupJid)) {
        setReportStatus(rid, 'ignored');
        return { ok: false, text: '👑 Owner/Sudo-র উপর এই action করা যাবে না — ignore করা হইছে।', rec: r };
    }
    try {
        if (verb === 'del') {
            await sock.sendMessage(r.groupJid, { delete: { remoteJid: r.groupJid, id: r.msgId, fromMe: false, participant: r.targetJid } });
            setReportStatus(rid, 'deleted');
            return { ok: true, text: '🗑️ Message delete request পাঠানো হইছে।', rec: r };
        }
        if (verb === 'warn') {
            const warnings = readScopedJson('warnings.json', {});
            warnings[r.groupJid] = warnings[r.groupJid] || {};
            warnings[r.groupJid][r.targetJid] = (warnings[r.groupJid][r.targetJid] || 0) + 1;
            const count = warnings[r.groupJid][r.targetJid];
            let kicked = false;
            if (count >= 3) { delete warnings[r.groupJid][r.targetJid]; kicked = true; }
            writeScopedJson('warnings.json', warnings);
            await sock.sendMessage(r.groupJid, {
                text: `*『 WARNING ALERT 』*\n\n👤 *Warned User:* ${r.targetLabel}\n⚠️ *Warning Count:* ${count}/3\n📅 *Date:* ${formatDhaka()}`,
                mentions: [r.targetJid] });
            if (kicked) await sock.groupParticipantsUpdate(r.groupJid, [r.targetJid], 'remove');
            setReportStatus(rid, kicked ? 'warned+kicked' : 'warned');
            return { ok: true, text: `⚠️ Warn দেওয়া হইছে (${count}/3)${kicked ? ' — 3 বার হইছে, kick-ও হইছে' : ''}।`, rec: r };
        }
        if (verb === 'kick') {
            await sock.groupParticipantsUpdate(r.groupJid, [r.targetJid], 'remove');
            setReportStatus(rid, 'kicked');
            return { ok: true, text: '🚫 Group থাইকা বের করা হইছে।', rec: r };
        }
    } catch (e) {
        return { ok: false, text: '❌ Action হয় নাই: ' + cleanText(e.message, 200) + '\nBot group admin আছে কিনা check করো।', rec: r };
    }
    return { ok: false, text: '❌ অজানা action।', rec: r };
}

/* ---------- 8. Screenshot Error Doctor ---------- */
const doctorOn = () => load().doctor.on !== false;
function setDoctor(on) { const d = load(); d.doctor.on = !!on; save(d); return d.doctor.on; }
const DOCTOR_PROMPT = 'তুমি Screenshot Error Doctor। এই screenshot-এ যে error/problem দেখা যাইতাছে, বাংলায় সহজ কইরা বলো:\n'
    + '1) 🩺 সমস্যা কি (এক লাইনে)\n2) 🔍 কেন হইছে (সম্ভাব্য কারণ)\n'
    + '3) ✅ কোন ৩টা setting/step check করবো (নম্বর দিয়া, সহজ ভাষায়)\n'
    + 'VPN/config/app error হইলে server, payload/SNI, permission, internet — যেটা খাটে। '
    + 'Screenshot-এ error না থাকলে সেটাই বলো। Number/password/secret থাকলে ওইটা লিখবা না। ছোট কইরা বলো, বাড়তি কথা না।';
async function diagnoseScreenshot(buffer, mimeType, note) {
    const { chatWithMahiruAI } = require('./mahiruAI');
    const reply = await chatWithMahiruAI({
        uid: 'errdoctor', text: (note ? 'User-এর কথা: ' + note + '\n' : '') + DOCTOR_PROMPT,
        image: { data: buffer.toString('base64'), mimeType: mimeType || 'image/jpeg' } });
    return '🩺 *Screenshot Error Doctor*\n\n' + cleanText(reply, 2500);
}

module.exports = { load, save, cleanText,
    createReport, listReports, getReport, setReportStatus, reportCardText, reportKeyboard, actOnReport,
    doctorOn, setDoctor, diagnoseScreenshot, DOCTOR_PROMPT,
    runWithScope, slotOfScope };
