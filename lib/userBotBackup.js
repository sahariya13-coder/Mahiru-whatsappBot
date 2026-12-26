'use strict';
/**
 * Normal user nijer Bot backup/restore (Msk 2026-12-14 16:48).
 * Existing backup system-er-i scoped version: owner-er Normal/Full
 * alada thake; normal user (nijer bot-er malik) shudhu NIjer bot-er
 * backup nite/restore korte parbe — onno karo bot/main bot na.
 * Bundle existing AES-256-GCM format (lib/sessionTransfer), meta-te
 * slot + owner Telegram id bandha: onner backup restore reject.
 * Vitore: nijer session folder (Full hole), nijer registry entry +
 * pairing mode (meta hishebe — onno slot-er data chhobe na).
 * .env/secret kokhono na, session plain kokhono na.
 */
const fs = require('fs');
const path = require('path');
const transfer = require('./sessionTransfer');
const { detectBackup } = require('./backupFormats');

const ROOT = path.resolve(__dirname, '..');
const KIND = 'user-bot-backup';
// Upload limit 50 MB, download limit 20 MB — boro backup fail na kore
// 18 MB part-e jay, restore-e sob part jora hoy (lib/fileParts).
const MAX_BYTES = 18 * 1024 * 1024;

function readJson(file, fallback) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')) || fallback; } catch { return fallback; }
}
function collectDir(absDir, relBase, out = {}) {
    if (!fs.existsSync(absDir)) return out;
    for (const e of fs.readdirSync(absDir, { withFileTypes: true })) {
        const full = path.join(absDir, e.name);
        const rel = relBase + '/' + e.name;
        if (e.isDirectory()) collectDir(full, rel, out);
        else if (e.isFile() && e.name !== '.env') out[rel] = fs.readFileSync(full).toString('base64');
    }
    return out;
}

function createUserBotBackup({ root = ROOT, slot, ownerTgId, includeSession = true } = {}) {
    slot = Number(slot);
    if (!Number.isInteger(slot) || slot < 1) throw new Error('Bot slot ঠিক নাই');
    if (!ownerTgId) throw new Error('Owner id নাই — backup হবে না');
    const files = {};
    if (includeSession) collectDir(path.join(root, `session-sub${slot}`), `session-sub${slot}`, files);
    if (includeSession && !files[`session-sub${slot}/creds.json`])
        throw new Error('তোমার Bot-এর session নাই (pair করা নাই) — আগে pair করো, ba Normal Backup নাও');
    if (includeSession) {
        let creds = null;
        try { creds = JSON.parse(Buffer.from(files[`session-sub${slot}/creds.json`], 'base64').toString('utf8')); } catch {}
        if (!creds || creds.registered !== true || !creds.me?.id
            || !Object.keys(files).some(rel => rel.startsWith(`session-sub${slot}/pre-key-`)))
            throw new Error('তোমার Bot এখনো পুরো connected না (session incomplete) — connected হলে Full Backup নাও, ba Normal Backup নাও');
    }
    // Nijer slot-er alada data folder (ban/warn/rules/group/AI counts
    // ityadi) backup-e thakbe — main/onno sub-er data na.
    collectDir(path.join(root, 'data', `sub-${slot}`), `data/sub-${slot}`, files);
    const registry = readJson(path.join(root, 'data', 'subbots.json'), {});
    // Scoped file age (data/sub-N/... collectDir-e backup-e achei),
    // legacy shared keyed file fallback — meta purano backup format-ei.
    const pairing = readJson(path.join(root, 'data', 'pairing-mode.json'), {});
    const scopedPairing = readJson(path.join(root, 'data', `sub-${slot}`, 'pairing-mode.json'), {});
    const subSettingsAll = readJson(path.join(root, 'data', 'subbot-settings.json'), {});
    const scopedSettings = readJson(path.join(root, 'data', `sub-${slot}`, 'subbot-settings.json'), null);
    const subSudoAll = readJson(path.join(root, 'data', 'subbot-sudo.json'), {});
    const scopedSudo = readJson(path.join(root, 'data', `sub-${slot}`, 'subbot-sudo.json'), null);
    const meta = {
        slot, ownerTgId: String(ownerTgId), includeSession: !!includeSession,
        registryEntry: registry[slot] || registry[String(slot)] || null,
        pairingMode: scopedPairing.mode || pairing.subModes?.[String(slot)] || null,
        subSettings: scopedSettings || subSettingsAll[String(slot)] || null,
        subSudo: Array.isArray(scopedSudo) ? scopedSudo
            : (Array.isArray(subSudoAll[String(slot)]) ? subSudoAll[String(slot)] : null),
    };
    const { bundle, key, header } = transfer.createBundleFromFiles(files, { kind: KIND, meta });
    const fileName = require('./backupCard').backupFileName('AmarBot-Backup', '.bin');
    return {
        buffer: bundle, key: key.toString('base64'), header,
        parts: require('./fileParts').splitBuffer(bundle, fileName),
        fileName, size: bundle.length,
        fileCount: header.fileCount, includeSession: !!includeSession,
    };
}

// Validate without writing. Onner backup / onno slot / bhul key = reject.
function inspectUserBotBackup(buffer, keyText, { slot, ownerTgId, assignedOwnerTgId, isBotOwner } = {}) {
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('Empty backup file');
    const key = transfer.parseKey(keyText);
    const { header, payload } = transfer.decryptBundle(buffer, key);
    if (payload.kind !== KIND) throw new Error('এই file তোমার Bot-এর backup না');
    const meta = payload.meta || {};
    // slot na dile (unconnected/guest restore) malikana ownerTgId diyei
    // verify hoy; target slot pore allocate + session remap hoy.
    // Malikana: backup-er meta owner, BA target slot-er assigned
    // malik (admin/owner onner hoye backup nile meta-te tar id
    // thakte pare — slot malik nijer backup restore parbe), BA
    // Bot Owner nije (Normal User Mode-e nijer Bot restore).
    const ownerOk = String(meta.ownerTgId) === String(ownerTgId)
        || (assignedOwnerTgId && String(assignedOwnerTgId) === String(ownerTgId))
        || !!isBotOwner;
    if ((slot && Number(meta.slot) !== Number(slot) && !meta.allowRemap) || !ownerOk)
        throw new Error('এই backup অন্য কারো / অন্য Bot-এর — restore হবে না');
    const prefix = `session-sub${Number(meta.slot)}/`;
    const dataPrefix = `data/sub-${Number(meta.slot)}/`;
    for (const rel of Object.keys(payload.files || {})) {
        const norm = path.posix.normalize(rel);
        if ((!norm.startsWith(prefix) && !norm.startsWith(dataPrefix)) || norm.includes('..') || path.posix.basename(norm) === '.env')
            throw new Error('Backup-এ অন্য Bot-এর file আছে — restore বন্ধ');
    }
    if (meta.includeSession) {
        const raw = payload.files[prefix + 'creds.json'];
        if (!raw) throw new Error('Backup-এ session নাই');
        let creds; try { creds = JSON.parse(Buffer.from(raw, 'base64').toString('utf8')); } catch { throw new Error('Backup session corrupt'); }
        if (!creds || creds.registered !== true || !creds.me?.id) throw new Error('Backup session registered না');
        if (!Object.keys(payload.files || {}).some(rel => rel.startsWith(prefix + 'pre-key-')))
            throw new Error('Backup session incomplete (pre-key নাই) — restore-এ connect হবে না, আগে Bot connected করে Full Backup নাও');
    }
    return { header, meta, createdAt: payload.createdAt || null, fileCount: header.fileCount };
}

// Caller safety backup age ney. Session dir archive kore swap,
// registry/pairing shudhu nijer slot merge — onno slot untouched.
function restoreUserBotBackup(buffer, keyText, { root = ROOT, slot, ownerTgId, assignedOwnerTgId, isBotOwner } = {}) {
    const info = inspectUserBotBackup(buffer, keyText, { ownerTgId, assignedOwnerTgId, isBotOwner }); // malik verify; slot remap niche
    if (!slot) slot = info.meta.slot;
    const key = transfer.parseKey(keyText);
    const { payload } = transfer.decryptBundle(buffer, key);
    slot = Number(slot);
    const stamp = Date.now();
    const entries = Object.entries(payload.files || {})
        .filter(([rel]) => rel.startsWith(`session-sub${Number(info.meta.slot)}/`));
    // Nijer slot-er data folder restore (target slot-e remap).
    for (const [rel, b64] of Object.entries(payload.files || {})) {
        const dataPrefix = `data/sub-${Number(info.meta.slot)}/`;
        if (!rel.startsWith(dataPrefix)) continue;
        const norm = path.posix.normalize(rel);
        if (norm.includes('..') || path.posix.basename(norm) === '.env') continue;
        const dest = path.join(root, 'data', `sub-${slot}`, norm.slice(dataPrefix.length));
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, Buffer.from(String(b64), 'base64'), { mode: 0o600 });
    }
    if (entries.length) {
        const staged = path.join(root, `.user-restore-staging-${stamp}`, `session-sub${slot}`);
        for (const [rel, b64] of entries) {
            const remapped = rel.replace(`session-sub${Number(info.meta.slot)}/`, `session-sub${slot}/`);
            const dest = path.join(root, `.user-restore-staging-${stamp}`, remapped);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.writeFileSync(dest, Buffer.from(String(b64), 'base64'), { mode: 0o600 });
        }
        const destDir = path.join(root, `session-sub${slot}`);
        if (fs.existsSync(destDir) && fs.readdirSync(destDir).length) {
            const aside = path.join(root, '.mahiru-session-backups', `session-sub${slot}-pre-user-restore-${stamp}`);
            fs.mkdirSync(path.dirname(aside), { recursive: true });
            fs.renameSync(destDir, aside);
        } else if (fs.existsSync(destDir)) fs.rmSync(destDir, { recursive: true, force: true });
        fs.renameSync(staged, destDir);
        fs.rmSync(path.join(root, `.user-restore-staging-${stamp}`), { recursive: true, force: true });
    }
    if (info.meta.registryEntry) {
        const file = path.join(root, 'data', 'subbots.json');
        const registry = readJson(file, {});
        // Session restore manei connect: backup-er OFF mode / 401
        // count ferot ele bot connect hoto na (Msk 2026-12-26).
        registry[slot] = info.meta.includeSession
            ? { ...info.meta.registryEntry, mode: 'on', enabled: true, pending: false, consecutive401: 0 }
            : info.meta.registryEntry;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(registry, null, 2));
    }
    // Meta restore scoped file-ei (data/sub-N/...) — legacy shared
    // file-e onno slot-er data chhowa hoy na.
    const writeScoped = (name, data) => {
        const file = path.join(root, 'data', `sub-${slot}`, name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(data, null, 2));
    };
    if (info.meta.pairingMode) writeScoped('pairing-mode.json', { mode: info.meta.pairingMode });
    if (info.meta.subSettings) writeScoped('subbot-settings.json', info.meta.subSettings);
    if (Array.isArray(info.meta.subSudo)) writeScoped('subbot-sudo.json', info.meta.subSudo);
    return { fileCount: info.fileCount, createdAt: info.createdAt, includeSession: !!info.meta.includeSession };
}


// Plain format (.json.gz/.json/.gz/.zip) normal backup — Msk 2026-12-14
// 17:44: bot jei format-e backup dey sei format-e restore hobe. Plain
// file-e key/owner meta nai, tai normal user-er jonno SHUDHU nijer
// Bot-er scoped ongsho restore hoy: registry entry + pairing mode +
// session-subN (zip-e thakle). Main data/.env/settings kokhono na.
function decodeJsonSafe(b64) {
    if (!b64) return null;
    try { return JSON.parse(Buffer.from(String(b64), 'base64').toString('utf8')); }
    catch { return null; }
}
function plainScoped(payload) {
    const files = payload.files || {};
    const decodeJson = (rel) => {
        if (!files[rel]) return null;
        try { return JSON.parse(Buffer.from(String(files[rel]), 'base64').toString('utf8')); }
        catch { return null; }
    };
    const registry = decodeJson('data/subbots.json') || {};
    const pairing = decodeJson('data/pairing-mode.json') || {};
    const sessionSlots = [...new Set(Object.keys(files)
        .map((rel) => (rel.match(/^session-sub(\d+)\//) || [])[1]).filter(Boolean).map(Number))];
    const regSlots = Object.keys(registry).map(Number).filter((n) => Number.isInteger(n) && n > 0);
    return { files, registry, pairing, sessionSlots, regSlots };
}
function inspectUserBotPlainBackup(buffer, { slot } = {}) {
    const d = detectBackup(buffer);
    if (d.kind !== 'plain') throw new Error('এইটা encrypted backup — key লাগবে');
    const sc = plainScoped(d.payload);
    const sourceSlot = (slot && (sc.regSlots.includes(Number(slot)) || sc.sessionSlots.includes(Number(slot))))
        ? Number(slot)
        : (sc.sessionSlots[0] || sc.regSlots[0] || Number(slot) || null);
    const includeSession = !!(sourceSlot && sc.sessionSlots.includes(sourceSlot) &&
        sc.files[`session-sub${sourceSlot}/creds.json`]);
    if (includeSession) {
        let creds;
        try { creds = JSON.parse(Buffer.from(String(sc.files[`session-sub${sourceSlot}/creds.json`]), 'base64').toString('utf8')); }
        catch { throw new Error('Backup session corrupt'); }
        if (!creds || !(creds.registered || creds.me?.id)) throw new Error('Backup session registered না');
    }
    return {
        format: d.format, createdAt: d.payload.createdAt || d.payload.meta?.createdAt || null,
        fileCount: Object.keys(sc.files).length, includeSession, sourceSlot,
        hasRegistry: !!(sourceSlot && sc.registry[sourceSlot]),
    };
}
function restoreUserBotPlainBackup(buffer, { root = ROOT, slot, ownerTgId } = {}) {
    if (!ownerTgId) throw new Error('Owner id নাই — restore হবে না');
    const info = inspectUserBotPlainBackup(buffer, { slot });
    const { payload } = detectBackup(buffer);
    const sc = plainScoped(payload);
    slot = Number(slot || info.sourceSlot);
    if (!Number.isInteger(slot) || slot < 1) throw new Error('Bot slot ঠিক নাই');
    const stamp = Date.now();
    let written = 0;
    if (info.includeSession) {
        const prefix = `session-sub${info.sourceSlot}/`;
        const staged = path.join(root, `.user-restore-staging-${stamp}`, `session-sub${slot}`);
        for (const [rel, b64] of Object.entries(sc.files)) {
            if (!rel.startsWith(prefix)) continue;
            const norm = path.posix.normalize(rel);
            if (norm.includes('..') || path.posix.basename(norm) === '.env') continue;
            const dest = path.join(staged, norm.slice(prefix.length));
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.writeFileSync(dest, Buffer.from(String(b64), 'base64'), { mode: 0o600 });
            written++;
        }
        const destDir = path.join(root, `session-sub${slot}`);
        if (fs.existsSync(destDir) && fs.readdirSync(destDir).length) {
            const aside = path.join(root, '.mahiru-session-backups', `session-sub${slot}-pre-user-restore-${stamp}`);
            fs.mkdirSync(path.dirname(aside), { recursive: true });
            fs.renameSync(destDir, aside);
        } else if (fs.existsSync(destDir)) fs.rmSync(destDir, { recursive: true, force: true });
        fs.renameSync(staged, destDir);
        fs.rmSync(path.join(root, `.user-restore-staging-${stamp}`), { recursive: true, force: true });
    }
    if (info.sourceSlot && sc.registry[info.sourceSlot]) {
        const file = path.join(root, 'data', 'subbots.json');
        const registry = readJson(file, {});
        registry[slot] = sc.registry[info.sourceSlot];
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(registry, null, 2));
        written++;
    }
    // Nijer slot-er scoped data folder (thakle) target slot-e remap.
    if (info.sourceSlot) {
        const dataPrefix = `data/sub-${info.sourceSlot}/`;
        for (const [rel, b64] of Object.entries(sc.files)) {
            if (!rel.startsWith(dataPrefix)) continue;
            const norm = path.posix.normalize(rel);
            if (norm.includes('..') || path.posix.basename(norm) === '.env') continue;
            const dest = path.join(root, 'data', `sub-${slot}`, norm.slice(dataPrefix.length));
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.writeFileSync(dest, Buffer.from(String(b64), 'base64'), { mode: 0o600 });
            written++;
        }
    }
    const scopedPairing = info.sourceSlot
        ? decodeJsonSafe(sc.files[`data/sub-${info.sourceSlot}/pairing-mode.json`]) : null;
    const mode = scopedPairing?.mode
        || (info.sourceSlot && sc.pairing.subModes?.[String(info.sourceSlot)]);
    if (mode) {
        const file = path.join(root, 'data', `sub-${slot}`, 'pairing-mode.json');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify({ mode }, null, 2));
        written++;
    }
    return { fileCount: written || info.fileCount, createdAt: info.createdAt, includeSession: info.includeSession, format: info.format };
}

module.exports = { createUserBotBackup, inspectUserBotBackup, restoreUserBotBackup, inspectUserBotPlainBackup, restoreUserBotPlainBackup, KIND };
