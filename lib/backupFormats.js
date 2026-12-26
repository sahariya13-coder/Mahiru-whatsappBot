'use strict';
/**
 * Sob backup format restore-e neoa (Msk 2026-12-14 17:44): bot jei
 * format-e backup dey, sei format-ei restore hobe. Extension na,
 * CONTENT dekhe chena hoy:
 *  - .bin      encrypted bundle (header magic MAHIRU-TRANSFER-1, key lage)
 *  - .json.gz  Normal backup (gzip JSON payload)
 *  - .gz       same gzip payload, onno nam-e
 *  - .json     plain JSON payload
 *  - .zip      vitore .bin/.json.gz/.json, ba direct data/ file
 */
const zlib = require('zlib');

const FORMAT_TEXT = '.bin / .json.gz / .json / .gz / .zip';
const MAGIC = 'MAHIRU-TRANSFER-1';

function isEncryptedBundle(buffer) {
    if (!Buffer.isBuffer(buffer) || !buffer.length) return false;
    const nl = buffer.indexOf(0x0a);
    if (nl < 0 || nl > 4096) return false;
    try { return JSON.parse(buffer.slice(0, nl).toString('utf8')).magic === MAGIC; }
    catch { return false; }
}

function validatePlainPayload(payload) {
    if (!payload || typeof payload !== 'object' || !payload.files ||
        typeof payload.files !== 'object' || Array.isArray(payload.files))
        throw new Error('এই file Mahiru backup না — সঠিক backup file পাঠাও');
    const native = payload.app === 'Mahiru WhatsApp Bot' && payload.format === 1;
    const legacy = payload.meta && typeof payload.meta.bot === 'string' &&
        /mahiru|মাহিরু/i.test(payload.meta.bot);
    if (!native && !legacy)
        throw new Error('এই file Mahiru backup না — সঠিক backup file পাঠাও');
    if (!Object.keys(payload.files).length) throw new Error('Backup file খালি — restore হবে না');
    return payload;
}

// Minimal zip reader (store + deflate) — no extra dependency.
function readZip(buffer) {
    // End of central directory record scan (last 64KB).
    let eocd = -1;
    for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65558); i--) {
        if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Zip file corrupt — backup পড়া যায় নাই');
    const count = buffer.readUInt16LE(eocd + 10);
    let off = buffer.readUInt32LE(eocd + 16);
    const entries = {};
    for (let n = 0; n < count; n++) {
        if (buffer.readUInt32LE(off) !== 0x02014b50) throw new Error('Zip file corrupt — backup পড়া যায় নাই');
        const method = buffer.readUInt16LE(off + 10);
        const compSize = buffer.readUInt32LE(off + 20);
        const nameLen = buffer.readUInt16LE(off + 28);
        const extraLen = buffer.readUInt16LE(off + 30);
        const commentLen = buffer.readUInt16LE(off + 32);
        const localOff = buffer.readUInt32LE(off + 42);
        const name = buffer.slice(off + 46, off + 46 + nameLen).toString('utf8');
        off += 46 + nameLen + extraLen + commentLen;
        if (name.endsWith('/')) continue;
        if (buffer.readUInt32LE(localOff) !== 0x04034b50) throw new Error('Zip file corrupt — backup পড়া যায় নাই');
        const lNameLen = buffer.readUInt16LE(localOff + 26);
        const lExtraLen = buffer.readUInt16LE(localOff + 28);
        const dataStart = localOff + 30 + lNameLen + lExtraLen;
        const comp = buffer.slice(dataStart, dataStart + compSize);
        let data;
        if (method === 0) data = Buffer.from(comp);
        else if (method === 8) data = zlib.inflateRawSync(comp);
        else throw new Error('Zip compression support নাই — অন্য format-এ backup পাঠাও');
        entries[name.replace(/\\/g, '/')] = data;
    }
    return entries;
}

function payloadFromZip(buffer) {
    const entries = readZip(buffer);
    const names = Object.keys(entries);
    // Vitore ekta backup file thakle oitai (nested .bin/.json.gz/.json).
    for (const name of names) {
        const inner = entries[name];
        if (isEncryptedBundle(inner)) return { encrypted: inner };
        try { return { payload: parsePlainBackup(inner) }; } catch {}
    }
    // Direct file zip: data/... + settings.js/config.js/session-subN/...
    const files = {};
    for (const name of names) {
        const rel = name.replace(/^\.\//, '');
        if (/^(data|session-sub\d+)\//.test(rel) || ['settings.js', 'config.js', 'baileys_store.json'].includes(rel))
            files[rel] = entries[name].toString('base64');
    }
    if (Object.keys(files).length)
        return { payload: validatePlainPayload({ app: 'Mahiru WhatsApp Bot', format: 1, createdAt: null, files }) };
    throw new Error('Zip-এর ভিতরে Mahiru backup পাওয়া যায় নাই');
}

/**
 * Content diye detect. Return:
 *  { kind:'encrypted', format:'.bin', buffer }          — key lagbe
 *  { kind:'plain', format:'.json.gz'|'.json'|'.gz'|'.zip', payload }
 */
function detectBackup(buffer) {
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('Backup file খালি');
    if (isEncryptedBundle(buffer)) return { kind: 'encrypted', format: '.bin', buffer };
    if (buffer.length > 4 && buffer.readUInt32LE(0) === 0x04034b50) {
        const z = payloadFromZip(buffer);
        if (z.encrypted) return { kind: 'encrypted', format: '.zip', buffer: z.encrypted };
        return { kind: 'plain', format: '.zip', payload: z.payload };
    }
    if (buffer[0] === 0x1f && buffer[1] === 0x8b) {
        let payload;
        try { payload = JSON.parse(zlib.gunzipSync(buffer).toString('utf8')); }
        catch { throw new Error('Backup file corrupt — পড়া যায় নাই, সঠিক file আবার পাঠাও'); }
        return { kind: 'plain', format: '.json.gz', payload: validatePlainPayload(payload) };
    }
    const text = buffer.toString('utf8').trimStart();
    if (text.startsWith('{')) {
        let payload;
        try { payload = JSON.parse(text); }
        catch { throw new Error('Backup file corrupt — পড়া যায় নাই, সঠিক file আবার পাঠাও'); }
        return { kind: 'plain', format: '.json', payload: validatePlainPayload(payload) };
    }
    throw new Error('এই file Mahiru backup না — ' + FORMAT_TEXT + ' format-এর backup file পাঠাও');
}

// Encrypted backup-er kind key diye chena (Msk 2026-12-26): owner
// bhul restore poth bechhe nileo bot nije kind chine thik pothe
// nibe — Amar Bot backup Full Restore-e dile fail na.
function encryptedKind(buffer, keyText) {
    const transfer = require('./sessionTransfer');
    const key = transfer.parseKey(keyText);
    const { header, payload } = transfer.decryptBundle(buffer, key);
    return { kind: payload.kind || null, meta: payload.meta || {},
        createdAt: payload.createdAt || header.createdAt || null,
        fileCount: header.fileCount };
}

function parsePlainBackup(buffer) {
    const d = detectBackup(buffer);
    if (d.kind !== 'plain') throw new Error('এইটা encrypted backup (.bin) — key দিয়ে restore করতে হবে');
    return d.payload;
}

// File name diye backup mone hoy kina (no-pending document routing).
function isBackupFileName(name) {
    const n = String(name || '');
    return /\.(bin|json\.gz|gz|zip)$/i.test(n) &&
        /(mahiru|amarbot|backup)/i.test(n) || /\.json\.gz$/i.test(n);
}
function isRestoreFileName(name) {
    return /\.(bin|json\.gz|json|gz|zip)$/i.test(String(name || ''));
}

module.exports = { detectBackup, parsePlainBackup, encryptedKind, isEncryptedBundle, isBackupFileName, isRestoreFileName, FORMAT_TEXT };
