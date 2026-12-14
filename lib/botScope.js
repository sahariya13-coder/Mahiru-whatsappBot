'use strict';
/**
 * Per-bot data isolation (Msk 2026-12-14 21:24): sub-bot-er sob data
 * alada thakbe, main bot-er data-r sathe milbe na.
 *
 * Message handling runs inside an AsyncLocalStorage scope keyed by
 * the receiving socket: main -> 'main', sub slot N -> 'sub:N'.
 * Data stores resolve their file through scopedDataPath(): main
 * keeps the existing data/<name> file (no migration, behaviour
 * unchanged), sub uses data/sub-<slot>/<name> so its bans,
 * warnings, group settings, rules, AI memory, antidelete store,
 * counts etc. can never read/write main's files (or another
 * sub-bot's). In-memory maps that stay in one process use
 * scopedKey() prefix instead.
 */
const { AsyncLocalStorage } = require('async_hooks');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const als = new AsyncLocalStorage();

function scopeOfSock(sock) {
    const slot = Number(sock?.__mahiruSlot);
    return sock?.__mahiruBotKind === 'sub' && Number.isInteger(slot) && slot >= 1
        ? 'sub:' + slot : 'main';
}
function runWithSock(sock, fn) {
    return als.run(scopeOfSock(sock), fn);
}
function runWithScope(scope, fn) {
    return als.run(/^(main|sub:\d+)$/.test(String(scope || '')) ? String(scope) : 'main', fn);
}
function currentScope() {
    return als.getStore() || 'main';
}
function isSubScope() {
    return currentScope().startsWith('sub:');
}
function slotOfScope(scope = currentScope()) {
    const m = /^sub:(\d+)$/.exec(String(scope || ''));
    return m ? Number(m[1]) : null;
}
// data/<name> for main, data/sub-<slot>/<name> for a sub-bot.
// Parent folder auto-create (nested name holeo) — isolation-er por
// data/sub-<slot>/antidelete-media na thakay ENOENT asto.
function scopedDataPath(name) {
    const slot = slotOfScope();
    const dir = slot ? path.join(ROOT, 'data', 'sub-' + slot) : path.join(ROOT, 'data');
    const full = path.join(dir, name);
    try { fs.mkdirSync(path.dirname(full), { recursive: true }); } catch {}
    return full;
}
// Scoped folder nijei (media dir type): folder auto-create kore path dey.
function scopedDataDir(name) {
    const full = scopedDataPath(name);
    try { fs.mkdirSync(full, { recursive: true }); } catch {}
    return full;
}
// For in-memory maps shared by the whole process: main key unchanged,
// sub key prefixed so the same chat/user never collides with main.
// Scoped JSON read (Msk 2026-12-14 22:05): sub slot-er data file
// na thakle ENOENT error report asto (data/sub-1/banned.json).
// Missing/empty/corrupt file -> fallback, file auto-create,
// console.error na (error report jabe na).
function readScopedJson(name, fallback) {
    const file = scopedDataPath(name);
    const clone = () => JSON.parse(JSON.stringify(fallback));
    try {
        const raw = fs.readFileSync(file, 'utf8');
        if (!raw.trim()) return clone();
        const parsed = JSON.parse(raw);
        return parsed === null || parsed === undefined ? clone() : parsed;
    } catch (e) {
        if (e && e.code === 'ENOENT') {
            try { fs.writeFileSync(file, JSON.stringify(fallback, null, 2), 'utf8'); } catch {}
        }
        return clone();
    }
}
function writeScopedJson(name, value) {
    const file = scopedDataPath(name);
    fs.writeFileSync(file, JSON.stringify(value, null, 2), 'utf8');
    return file;
}
function scopedKey(key) {
    const scope = currentScope();
    return scope === 'main' ? String(key) : scope + '|' + String(key);
}

module.exports = {
    scopeOfSock, runWithSock, runWithScope, currentScope,
    isSubScope, slotOfScope, scopedDataPath, scopedDataDir, scopedKey,
    readScopedJson, writeScopedJson,
};
