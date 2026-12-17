'use strict';
/**
 * Temporary Admin (Msk 2026-12-15): existing Sudo system-er upgrade —
 * group admin NA, shudhu bot-er admin (sudo privilege) nirdishto
 * somoyer jonno. Somoy Msk/sub-owner monmoto fix korte parbe
 * (30m / 3h / 1d / 7d...), meyad shesh hole auto remove + alert.
 * WhatsApp (.sudo temp / .tempadmin) ar Telegram control duijayga
 * thekei add/remove/list/time control. Main/sub alada scope:
 * main = 'main', sub = 'sub-<slot>' (sub temp admin shudhu oi
 * bot-ei cholbe, system command pabe na — systemCommands gate).
 * Storage: main data/temp-admin.json, sub data/sub-<slot>/temp-admin.json
 * [{jid,expiresAt,addedAt}] (legacy shared keyed file read-fallback).
 */
const fs = require('fs');
const path = require('path');

const file = () => process.env.MAHIRU_TEMP_ADMIN_FILE
    || path.join(__dirname, '..', 'data', 'temp-admin.json');

const scopeOf = (sockOrScope) => {
    if (typeof sockOrScope === 'string') {
        const s = sockOrScope.trim().toLowerCase();
        if (s === 'main') return 'main';
        const m = /^sub-?(\d+)$/.exec(s);
        return m ? 'sub-' + Number(m[1]) : null;
    }
    if (sockOrScope && typeof sockOrScope === 'object') {
        if (sockOrScope.__mahiruBotKind === 'sub' && Number(sockOrScope.__mahiruSlot) >= 1) {
            return 'sub-' + Number(sockOrScope.__mahiruSlot);
        }
        return 'main';
    }
    return null;
};
const slotOfScope = (scope) => {
    const m = /^sub-(\d+)$/.exec(String(scope || ''));
    return m ? Number(m[1]) : null;
};

function cleanJid(value) {
    const raw = String(value || '').trim().toLowerCase();
    const [user, domain] = raw.split('@');
    if (!user || !domain) return '';
    const digits = user.split(':')[0].replace(/\D/g, '');
    return digits ? digits + '@' + domain : '';
}

function readJson(f) {
    try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; }
}
function readAll() {
    const data = readJson(file());
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
}
const fileForScope = (scope) => {
    const slot = slotOfScope(scope);
    return slot ? require('./botScope').siblingScopedPath(file(), slot) : file();
};
function readScopeList(scope) {
    if (scope !== 'main') {
        const scoped = readJson(fileForScope(scope));
        if (Array.isArray(scoped)) return scoped;
    }
    const legacy = readAll()[scope];
    return Array.isArray(legacy) ? legacy : [];
}
function writeScopeList(scope, list) {
    const f = fileForScope(scope);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    // Main file legacy keyed format-ei thake (onno scope-er legacy
    // entry muche na); sub file shudhu nijer list.
    const data = scope === 'main' ? { ...readAll(), main: list } : list;
    const tmp = f + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, f);
}

// Somoy parse: 30m, 90min, 3h, 3hour, 1d, 2day, 1w, "30 minute",
// "3 ghonta/ঘণ্টা", "1 din/দিন". Shudhu number dile ghonta dhora hobe.
const UNIT_MS = {
    m: 60e3, min: 60e3, minute: 60e3, minutes: 60e3, 'মিনিট': 60e3,
    h: 3600e3, hr: 3600e3, hour: 3600e3, hours: 3600e3, ghonta: 3600e3, 'ঘণ্টা': 3600e3,
    d: 86400e3, day: 86400e3, days: 86400e3, din: 86400e3, 'দিন': 86400e3,
    w: 7 * 86400e3, week: 7 * 86400e3, weeks: 7 * 86400e3, 'সপ্তাহ': 7 * 86400e3,
};
const MAX_MS = 365 * 86400e3;
function parseDuration(raw) {
    const text = String(raw || '').trim().toLowerCase();
    if (!text) return 0;
    const m = /^(\d+(?:\.\d+)?)\s*([a-z\u0980-\u09ff]+)?$/.exec(text);
    if (!m) return 0;
    const n = Number(m[1]);
    if (!Number.isFinite(n) || n <= 0) return 0;
    const unit = m[2] || 'h';
    const mult = UNIT_MS[unit];
    if (!mult) return 0;
    const ms = Math.round(n * mult);
    return ms >= 60e3 && ms <= MAX_MS ? ms : 0;
}
function formatRemaining(expiresAt, now = Date.now()) {
    let ms = Math.max(0, Number(expiresAt) - now);
    const d = Math.floor(ms / 86400e3); ms -= d * 86400e3;
    const h = Math.floor(ms / 3600e3); ms -= h * 3600e3;
    const min = Math.ceil(ms / 60e3);
    if (d) return d + ' দিন ' + h + ' ঘণ্টা বাকি';
    if (h) return h + ' ঘণ্টা ' + (min % 60) + ' মিনিট বাকি';
    return min + ' মিনিট বাকি';
}

function listTempAdmins(scope, now = Date.now()) {
    const s = scopeOf(scope);
    if (!s) return [];
    const list = readScopeList(s);
    return list
        .map(e => ({ jid: cleanJid(e?.jid), expiresAt: Number(e?.expiresAt) || 0, addedAt: Number(e?.addedAt) || 0 }))
        .filter(e => e.jid && e.expiresAt > now)
        .sort((a, b) => a.expiresAt - b.expiresAt);
}
function addTempAdmin(scope, jid, durationMs, now = Date.now()) {
    const s = scopeOf(scope);
    const clean = cleanJid(jid);
    const ms = Number(durationMs) || 0;
    if (!s || !clean || ms < 60e3 || ms > MAX_MS) return null;
    const list = readScopeList(s)
        .filter(e => cleanJid(e?.jid) && cleanJid(e.jid) !== clean && Number(e.expiresAt) > now);
    const entry = { jid: clean, expiresAt: now + ms, addedAt: now };
    list.push(entry);
    writeScopeList(s, list);
    return entry;
}
function removeTempAdmin(scope, jid) {
    const s = scopeOf(scope);
    const clean = cleanJid(jid);
    if (!s || !clean) return false;
    const before = readScopeList(s);
    const after = before.filter(e => cleanJid(e?.jid) !== clean);
    if (after.length === before.length) return false;
    writeScopeList(s, after);
    return true;
}
function clearTempAdmins(scope) {
    const s = scopeOf(scope);
    if (!s) return false;
    if (!readScopeList(s).length) return false;
    writeScopeList(s, []);
    return true;
}
function isTempAdmin(scope, ...userIds) {
    const now = Date.now();
    const active = new Set(listTempAdmins(scope, now).map(e => e.jid));
    if (!active.size) return false;
    return userIds.flat(Infinity).some(id => active.has(cleanJid(id)));
}
// Meyad shesh gula remove kore ferot dey (alert-er jonno).
function sweepExpired(now = Date.now()) {
    // Main + legacy keyed scope + data/sub-<slot> folder scan —
    // prottek scope-er nijer file thekei sweep, alert scope shoho.
    const scopes = new Set(['main', ...Object.keys(readAll())]);
    try {
        for (const e of fs.readdirSync(path.dirname(file()), { withFileTypes: true })) {
            if (e.isDirectory() && /^sub-\d+$/.test(e.name)) scopes.add(e.name);
        }
    } catch {}
    const expired = [];
    for (const scope of scopes) {
        if (!scopeOf(scope)) continue;
        const list = readScopeList(scope);
        const keep = [];
        let changed = false;
        for (const e of list) {
            const jid = cleanJid(e?.jid);
            if (!jid) { changed = true; continue; }
            if (Number(e.expiresAt) > now) keep.push(e);
            else { expired.push({ scope, jid, expiresAt: Number(e.expiresAt) || 0 }); changed = true; }
        }
        if (changed) writeScopeList(scope, keep);
    }
    return expired;
}

module.exports = {
    scopeOf, slotOfScope, cleanJid, parseDuration, formatRemaining,
    listTempAdmins, addTempAdmin, removeTempAdmin, clearTempAdmins,
    isTempAdmin, sweepExpired, MAX_MS, fileForScope,
};
