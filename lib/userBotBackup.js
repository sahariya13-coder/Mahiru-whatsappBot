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

const ROOT = path.resolve(__dirname, '..');
const KIND = 'user-bot-backup';
const MAX_BYTES = 19 * 1024 * 1024;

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
    if (!Number.isInteger(slot) || slot < 1) throw new Error('Bot slot thik nai');
    if (!ownerTgId) throw new Error('Owner id nai — backup hobe na');
    const files = {};
    if (includeSession) collectDir(path.join(root, `session-sub${slot}`), `session-sub${slot}`, files);
    if (includeSession && !files[`session-sub${slot}/creds.json`])
        throw new Error('Tomar Bot-er session nai (pair kora nai) — age pair koro, ba Normal Backup nao');
    const registry = readJson(path.join(root, 'data', 'subbots.json'), {});
    const pairing = readJson(path.join(root, 'data', 'pairing-mode.json'), {});
    const meta = {
        slot, ownerTgId: String(ownerTgId), includeSession: !!includeSession,
        registryEntry: registry[slot] || registry[String(slot)] || null,
        pairingMode: pairing.subModes?.[String(slot)] || null,
    };
    const { bundle, key, header } = transfer.createBundleFromFiles(files, { kind: KIND, meta });
    if (bundle.length > MAX_BYTES) throw new Error('Backup ' + (bundle.length / 1048576).toFixed(1) + ' MB — Telegram 20 MB limit cross korbe');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    return {
        buffer: bundle, key: key.toString('base64'), header,
        fileName: `AmarBot-Backup-${stamp}.bin`, size: bundle.length,
        fileCount: header.fileCount, includeSession: !!includeSession,
    };
}

// Validate without writing. Onner backup / onno slot / bhul key = reject.
function inspectUserBotBackup(buffer, keyText, { slot, ownerTgId } = {}) {
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('Empty backup file');
    const key = transfer.parseKey(keyText);
    const { header, payload } = transfer.decryptBundle(buffer, key);
    if (payload.kind !== KIND) throw new Error('Ei file tomar Bot-er backup na');
    const meta = payload.meta || {};
    // slot na dile (unconnected/guest restore) malikana ownerTgId diyei
    // verify hoy; target slot pore allocate + session remap hoy.
    if ((slot && Number(meta.slot) !== Number(slot) && !meta.allowRemap) || String(meta.ownerTgId) !== String(ownerTgId))
        throw new Error('Ei backup onno karo / onno Bot-er — restore hobe na');
    const prefix = `session-sub${Number(meta.slot)}/`;
    for (const rel of Object.keys(payload.files || {})) {
        const norm = path.posix.normalize(rel);
        if (!norm.startsWith(prefix) || norm.includes('..') || path.posix.basename(norm) === '.env')
            throw new Error('Backup-e onno Bot-er file ache — restore bondho');
    }
    if (meta.includeSession) {
        const raw = payload.files[prefix + 'creds.json'];
        if (!raw) throw new Error('Backup-e session nai');
        let creds; try { creds = JSON.parse(Buffer.from(raw, 'base64').toString('utf8')); } catch { throw new Error('Backup session corrupt'); }
        if (!creds || !(creds.registered || creds.me?.id)) throw new Error('Backup session registered na');
    }
    return { header, meta, createdAt: payload.createdAt || null, fileCount: header.fileCount };
}

// Caller safety backup age ney. Session dir archive kore swap,
// registry/pairing shudhu nijer slot merge — onno slot untouched.
function restoreUserBotBackup(buffer, keyText, { root = ROOT, slot, ownerTgId } = {}) {
    const info = inspectUserBotBackup(buffer, keyText, { ownerTgId }); // malik verify; slot remap niche
    if (!slot) slot = info.meta.slot;
    const key = transfer.parseKey(keyText);
    const { payload } = transfer.decryptBundle(buffer, key);
    slot = Number(slot);
    const stamp = Date.now();
    const entries = Object.entries(payload.files || {});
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
        registry[slot] = info.meta.registryEntry;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(registry, null, 2));
    }
    if (info.meta.pairingMode) {
        const file = path.join(root, 'data', 'pairing-mode.json');
        const pairing = readJson(file, {});
        pairing.subModes = { ...(pairing.subModes || {}), [String(slot)]: info.meta.pairingMode };
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(pairing, null, 2));
    }
    return { fileCount: info.fileCount, createdAt: info.createdAt, includeSession: !!info.meta.includeSession };
}

module.exports = { createUserBotBackup, inspectUserBotBackup, restoreUserBotBackup, KIND };
