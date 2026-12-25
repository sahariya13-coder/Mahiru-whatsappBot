'use strict';
/**
 * Boro file part system (Msk 2026-12-25): Telegram Bot API upload
 * limit 50 MB, kintu getFile download limit 20 MB. Tai backup-er moto
 * file ja bot-ke abar download kore restore korte hobe, seta 18 MB
 * part-e bhag hoy — prottek part download joggo, sob part ele bot
 * header + sha256 miliye asol file jora dey. Onno outgoing file
 * 49 MB porjonto ek file-ei jay, tar beshi hole part.
 * Part format: prothom line "MAHIRU-PART-1 {json}\n", tarpor chunk.
 */
const crypto = require('crypto');

const MAGIC = 'MAHIRU-PART-1 ';
const BACKUP_PART_BYTES = 18 * 1024 * 1024; // download limit-er niche
const SEND_PART_BYTES = 49 * 1024 * 1024; // upload limit-er niche

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

function partFileName(fileName, index, total) {
    return String(fileName || 'file') + '.part' + index + 'of' + total;
}
function isPartFileName(name) {
    return /\.part\d+of\d+$/i.test(String(name || ''));
}

// buffer -> [{buffer, fileName, index, total}] ; chhoto hole ekta-i
// asol file (header chara), boro hole header shoho part.
function splitBuffer(buffer, fileName, { maxPartBytes = BACKUP_PART_BYTES } = {}) {
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('Empty file — part kora jabe na');
    const name = String(fileName || 'file');
    if (buffer.length <= maxPartBytes) return [{ buffer, fileName: name, index: 1, total: 1, part: false }];
    const id = crypto.randomUUID();
    const digest = sha256(buffer);
    // Header-er jayga rekhe chunk size.
    const chunkBytes = maxPartBytes - 512;
    const total = Math.ceil(buffer.length / chunkBytes);
    const parts = [];
    for (let i = 0; i < total; i++) {
        const chunk = buffer.subarray(i * chunkBytes, (i + 1) * chunkBytes);
        const header = Buffer.from(MAGIC + JSON.stringify({
            id, name, index: i + 1, total, size: buffer.length, sha256: digest,
        }) + '\n', 'utf8');
        parts.push({
            buffer: Buffer.concat([header, chunk]),
            fileName: partFileName(name, i + 1, total),
            index: i + 1, total, part: true,
        });
    }
    return parts;
}

function parsePart(buffer) {
    if (!Buffer.isBuffer(buffer)) return null;
    const nl = buffer.indexOf(0x0a);
    if (nl < 0 || nl > 1024) return null;
    const line = buffer.subarray(0, nl).toString('utf8');
    if (!line.startsWith(MAGIC)) return null;
    let meta;
    try { meta = JSON.parse(line.slice(MAGIC.length)); } catch { return null; }
    if (!meta || !meta.id || !meta.name || !(meta.index >= 1) || !(meta.total >= 1) ||
        meta.index > meta.total || !(meta.size > 0) || !/^[0-9a-f]{64}$/.test(String(meta.sha256 || ''))) return null;
    return { meta, chunk: buffer.subarray(nl + 1) };
}

// Sob part buffer (jekono order) -> asol buffer. Bhul/kom part hole
// throw, ordhek file kokhono ferot na.
function joinParts(buffers) {
    const parsed = (buffers || []).map(parsePart);
    if (!parsed.length || parsed.some(p => !p)) throw new Error('Part file thik nai — Mahiru part file pathao');
    const first = parsed[0].meta;
    const byIndex = new Map();
    for (const p of parsed) {
        if (p.meta.id !== first.id || p.meta.name !== first.name || p.meta.total !== first.total ||
            p.meta.size !== first.size || p.meta.sha256 !== first.sha256)
            throw new Error('Part gulo ek file-er na — ek-i backup/file-er sob part pathao');
        if (byIndex.has(p.meta.index)) throw new Error('Part ' + p.meta.index + ' duibar esheche');
        byIndex.set(p.meta.index, p.chunk);
    }
    if (byIndex.size !== first.total) {
        const missing = [];
        for (let i = 1; i <= first.total; i++) if (!byIndex.has(i)) missing.push(i);
        throw new Error('Part baki ache: ' + missing.join(', ') + ' (' + byIndex.size + '/' + first.total + ' esheche)');
    }
    const chunks = [];
    for (let i = 1; i <= first.total; i++) chunks.push(byIndex.get(i));
    const buffer = Buffer.concat(chunks);
    if (buffer.length !== first.size || sha256(buffer) !== first.sha256)
        throw new Error('Part jora diye file milche na (size/hash mismatch) — part gulo abar pathao');
    return { buffer, fileName: first.name, total: first.total };
}

module.exports = { splitBuffer, parsePart, joinParts, isPartFileName, partFileName, BACKUP_PART_BYTES, SEND_PART_BYTES };
