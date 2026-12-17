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
function scopedPathForScope(name, scope) {
    const slot = slotOfScope(scope);
    const dir = slot ? path.join(ROOT, 'data', 'sub-' + slot) : path.join(ROOT, 'data');
    const full = path.join(dir, name);
    try { fs.mkdirSync(path.dirname(full), { recursive: true }); } catch {}
    return full;
}
function scopedDataPath(name) {
    return scopedPathForScope(name, currentScope());
}
// Legacy shared file (env-override test file / data/<name>) theke
// slot-er nijer file: pasher sub-<slot>/ folder-e eki basename.
// Main/legacy file kokhono move/delete hoy na — sub file prothom
// write-e toiri hoy, legacy keyed data read-fallback hishebe thake.
function siblingScopedPath(file, slot) {
    const n = Number(slot);
    if (!Number.isInteger(n) || n < 1) return file;
    return path.join(path.dirname(file), 'sub-' + n, path.basename(file));
}
// data/sub-<slot> folder ache emon slot gula (scheduler/sweep scan).
function discoverSubSlots() {
    try {
        return fs.readdirSync(path.join(ROOT, 'data'), { withFileTypes: true })
            .filter(e => e.isDirectory() && /^sub-\d+$/.test(e.name))
            .map(e => Number(e.name.slice(4)))
            .filter(n => Number.isInteger(n) && n >= 1)
            .sort((a, b) => a - b);
    } catch { return []; }
}
// In-memory singleton class (memoryEngine/knowledgeEngine/
// styleLearner) per-scope alada instance: main instance ager motoi
// (eager), sub instance prothom sub-scope access-e toiri hoye tar
// nijer data/sub-<slot>/ file load kore. Proxy current ALS scope-er
// instance-e forward kore, tai existing caller/export bodlay na.
function scopedSingleton(create) {
    const instances = new Map();
    const instance = () => {
        const scope = currentScope();
        if (!instances.has(scope)) instances.set(scope, create(scope));
        return instances.get(scope);
    };
    instance(); // main eager — boot behaviour ager moto
    return new Proxy({}, {
        get(_t, prop) {
            if (prop === '__allInstances') return [...instances.values()];
            const inst = instance();
            const value = Reflect.get(inst, prop, inst);
            return typeof value === 'function' ? value.bind(inst) : value;
        },
        set(_t, prop, value) {
            return Reflect.set(instance(), prop, value);
        },
        has(_t, prop) { return prop in instance(); },
        ownKeys() { return Reflect.ownKeys(instance()); },
        getOwnPropertyDescriptor(_t, prop) {
            const d = Reflect.getOwnPropertyDescriptor(instance(), prop);
            return d ? { ...d, configurable: true } : undefined;
        },
    });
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

// Existing main file path unchanged (cwd/ROOT jekhanei hok), sub
// hole data/sub-<slot>/<name>. Config store gula main-er purano
// file-i porbe/likhbe, sub nijer file-e (Chunk B, 2026-12-17).
function scopedFilePath(mainFile, name, scope = currentScope()) {
    const slot = slotOfScope(scope);
    if (!slot) return mainFile;
    const full = path.join(ROOT, 'data', 'sub-' + slot, name || path.basename(String(mainFile || 'data.json')));
    try { fs.mkdirSync(path.dirname(full), { recursive: true }); } catch {}
    return full;
}
/**
 * Per-scope JSON config store: main data existing file theke,
 * sub data data/sub-<slot>/<name> theke. Sub file na thakle
 * first-use-e defaults seed hoye file toiri hoy — main-er private
 * config/memory copy hoy na. seed(data, mainData, scope) chaile
 * shudhu oi slot-er nijer prefixed entry (sub:N|...) tule ante
 * pare, main-er entry na. Main file missing hole defaults memory-te
 * thake, save na kora porjonto file toiri hoy na (ager behaviour).
 */
function createScopedJsonStore({ name, mainFile, fallbackFile = '', defaults, normalize, seed } = {}) {
    const cache = new Map();
    const fileFor = (scope = currentScope()) => scopedFilePath(mainFile, name, scope);
    function writeAtomic(file, data) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tmp = file + '.tmp-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
        fs.renameSync(tmp, file);
        return file;
    }
    function load(scope) {
        if (cache.has(scope)) return cache.get(scope);
        const file = fileFor(scope);
        let data = null;
        let found = false;
        for (const candidate of [file, scope === 'main' ? fallbackFile : ''].filter(Boolean)) {
            try {
                const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'));
                if (parsed && typeof parsed === 'object') { data = parsed; found = true; break; }
            } catch {}
        }
        if (!found) {
            data = typeof defaults === 'function' ? defaults() : {};
            if (scope !== 'main') {
                if (typeof seed === 'function') {
                    try { seed(data, load('main'), scope); } catch {}
                }
                try { writeAtomic(file, data); } catch {}
            }
        }
        if (typeof normalize === 'function') {
            const normalized = normalize(data, scope);
            if (normalized && typeof normalized === 'object') data = normalized;
        }
        cache.set(scope, data);
        return data;
    }
    return {
        name,
        file: fileFor,
        fileFor,
        get: (scope = currentScope()) => load(scope),
        save(scope = currentScope()) { return writeAtomic(fileFor(scope), load(scope)); },
        reload(scope = currentScope()) { cache.delete(scope); return load(scope); },
        cachedScopes: () => [...cache.keys()],
    };
}
// botConfig/contactProfiles-er moto module-level object reference
// rekhei scope onujayi alada data: proxy prottek access-e current
// scope-er store object-e jay. Spread/keys/JSON.stringify chole.
function scopedProxy(store) {
    return new Proxy({}, {
        get: (_t, prop) => store.get()[prop],
        set: (_t, prop, value) => { store.get()[prop] = value; return true; },
        deleteProperty: (_t, prop) => { delete store.get()[prop]; return true; },
        has: (_t, prop) => prop in store.get(),
        ownKeys: () => Reflect.ownKeys(store.get()),
        getOwnPropertyDescriptor: (_t, prop) => {
            const desc = Reflect.getOwnPropertyDescriptor(store.get(), prop);
            return desc ? { ...desc, configurable: true } : undefined;
        },
    });
}

module.exports = {
    scopeOfSock, runWithSock, runWithScope, currentScope,
    isSubScope, slotOfScope, scopedDataPath, scopedDataDir, scopedKey,
    readScopedJson, writeScopedJson, scopedPathForScope,
    siblingScopedPath, discoverSubSlots, scopedSingleton,
    scopedFilePath, createScopedJsonStore, scopedProxy,
};
