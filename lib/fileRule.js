'use strict';
/** 📎 File rule (Msk 2026-12-15): WhatsApp-এ যেকোনো file 2GB
 * পর্যন্ত file হিসেবেই যাবে, link শুধু 2GB-এর বেশি হইলে।
 * Download stream কইরা temp file-এ নামে (RAM buffer না),
 * disk guard আছে, পাঠানোর পর temp clean.
 * WhatsApp media type limit: video ~64MB, image/audio ~16MB —
 * এর বেশি হইলে document file হিসেবে যায় (link না).
 * Telegram bot: send limit 50MB, download limit 20MB (bot API). */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pipeline } = require('stream/promises');
const { Readable, Transform } = require('stream');

const WA_MAX_BYTES = 2 * 1024 * 1024 * 1024;
const TG_SEND_MAX_BYTES = 49 * 1024 * 1024;
const TG_DOWNLOAD_MAX_BYTES = 20 * 1024 * 1024;
const WA_VIDEO_MAX = 64 * 1024 * 1024;
const WA_MEDIA_MAX = 16 * 1024 * 1024;
const UA = 'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36';

const fmtSize = (n) => {
    n = Number(n) || 0;
    if (!n) return 'জানা নাই';
    if (n >= 1024 ** 3) return (n / 1024 ** 3).toFixed(2) + ' GB';
    if (n >= 1024 ** 2) return (n / 1024 ** 2).toFixed(1) + ' MB';
    if (n >= 1024) return (n / 1024).toFixed(0) + ' KB';
    return n + ' B';
};

function diskGuard(knownBytes) {
    try {
        const st = fs.statfsSync(os.tmpdir());
        const free = st.bavail * st.bsize;
        if (knownBytes && free < knownBytes + 100 * 1024 * 1024)
            throw new Error('file-disk-full');
    } catch (e) { if (/file-disk-full/.test(e.message)) throw e; }
}

/** URL stream download -> temp file. Returns {path, size, cleanup}.
 *  maxBytes-এর বেশি হইলে 'file-too-big:<size>' error, temp clean. */
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000; // age 30 minute chilo
const DOWNLOAD_STALL_MS = 60 * 1000; // 60s kono byte na ele abort
async function downloadToTemp(url, opts = {}) {
    const maxBytes = opts.maxBytes || WA_MAX_BYTES;
    const fetchImpl = opts.fetchImpl || fetch;
    if (opts.knownBytes && opts.knownBytes > maxBytes)
        throw new Error('file-too-big:' + fmtSize(opts.knownBytes));
    diskGuard(opts.knownBytes);
    // Mot somoy + stall: atke thaka connection card jomiye rakhbe na,
    // error eshe caller porer provider/candidate try korbe.
    const ctrl = new AbortController();
    const totalMs = opts.timeout || DOWNLOAD_TIMEOUT_MS;
    const stallMs = opts.stallTimeout || DOWNLOAD_STALL_MS;
    let stallTimer = null;
    const armStall = () => {
        clearTimeout(stallTimer);
        stallTimer = setTimeout(() => ctrl.abort(new Error('download stalled')), stallMs);
    };
    const totalTimer = setTimeout(() => ctrl.abort(new Error('download timeout')), totalMs);
    armStall();
    let res;
    try {
        res = await fetchImpl(url, {
            headers: { 'User-Agent': UA, ...(opts.headers || {}) },
            signal: ctrl.signal,
            redirect: 'follow',
        });
    } catch (e) {
        clearTimeout(totalTimer); clearTimeout(stallTimer);
        throw e;
    }
    if (!res?.ok) {
        clearTimeout(totalTimer); clearTimeout(stallTimer);
        throw new Error('download http ' + res?.status);
    }
    const declared = Number(res.headers?.get?.('content-length')) || 0;
    if (declared > maxBytes) {
        clearTimeout(totalTimer); clearTimeout(stallTimer);
        try { await res.body?.cancel?.(); } catch {}
        throw new Error('file-too-big:' + fmtSize(declared));
    }
    try { diskGuard(declared); } catch (e) {
        clearTimeout(totalTimer); clearTimeout(stallTimer);
        throw e;
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-file-'));
    const filePath = path.join(dir, opts.fileName || 'file.bin');
    const cleanup = () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} };
    try {
        let bytes = 0;
        const counter = new Transform({
            transform(chunk, enc, cb) {
                armStall();
                bytes += chunk.length;
                try { opts.onProgress?.(bytes, declared); } catch {}
                if (bytes > maxBytes) return cb(new Error('file-too-big:' + fmtSize(bytes)));
                cb(null, chunk);
            },
        });
        if (res.body && typeof res.body.getReader === 'function') {
            await pipeline(Readable.fromWeb(res.body), counter, fs.createWriteStream(filePath));
        } else if (res.body && typeof res.body.pipe === 'function') {
            await pipeline(res.body, counter, fs.createWriteStream(filePath));
        } else {
            const buf = Buffer.from(await res.arrayBuffer());
            if (buf.length > maxBytes) throw new Error('file-too-big:' + fmtSize(buf.length));
            bytes = buf.length;
            try { opts.onProgress?.(bytes, declared || bytes); } catch {}
            await fs.promises.writeFile(filePath, buf);
        }
        return { path: filePath, size: bytes, cleanup };
    } catch (e) { cleanup(); throw e; }
    finally { clearTimeout(totalTimer); clearTimeout(stallTimer); }
}

/** WhatsApp content বাছাই: media type limit-এর ভিতরে হইলে
 *  video/image/audio, বেশি হইলে document file (link না). */
function waContent({ filePath, buffer, size, mime, fileName, caption }) {
    const src = filePath ? { url: filePath } : buffer;
    const m = String(mime || 'application/octet-stream');
    if (m.startsWith('video/') && size <= WA_VIDEO_MAX)
        return { video: src, mimetype: m, fileName, caption };
    if (m.startsWith('image/') && size <= WA_MEDIA_MAX)
        return { image: src, caption };
    if (m.startsWith('audio/') && size <= WA_MEDIA_MAX)
        return { audio: src, mimetype: m };
    return { document: src, mimetype: m, fileName: fileName || 'file', caption };
}

/** URL থাইকা নামাইয়া WhatsApp-এ file পাঠাও (2GB পর্যন্ত). */
async function sendUrlAsWaFile(sock, chatId, url, opts = {}) {
    const dl = await downloadToTemp(url, opts);
    try {
        const content = waContent({
            filePath: dl.path, size: dl.size, mime: opts.mime,
            fileName: opts.fileName, caption: opts.caption,
        });
        try { await opts.onBeforeSend?.(); } catch {}
        await sock.sendMessage(chatId, content, opts.quoted ? { quoted: opts.quoted } : undefined);
        return { how: 'file', size: dl.size, asDocument: Boolean(content.document) };
    } finally { dl.cleanup(); }
}

module.exports = { WA_MAX_BYTES, TG_SEND_MAX_BYTES, TG_DOWNLOAD_MAX_BYTES,
    DOWNLOAD_TIMEOUT_MS, DOWNLOAD_STALL_MS,
    WA_VIDEO_MAX, WA_MEDIA_MAX, fmtSize, diskGuard, downloadToTemp,
    waContent, sendUrlAsWaFile };
