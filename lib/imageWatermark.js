/**
 * Automatic image watermark (Msk 2026-12-19): bot jekono chobi
 * pathale chobir vitorei "MSK • Mahiru Shiina" watermark thakbe.
 * Main + sub-bot sob socket gateSocketFactory diye hoy, tai
 * sendMessage ek jaygay wrap korlei sob image path cover hoy.
 * Watermark fail hole asol chobi-i jabe, pathano atkabe na.
 */
const fs = require('fs');

const WATERMARK_TEXT = 'MSK • Mahiru Shiina';
// Double watermark thakbe na (Msk 2026-12-19): ekbar mark kora
// buffer retry/resend-e abar mark hobe na.
const markedBuffers = new WeakSet();

async function imageToBuffer(image) {
    if (Buffer.isBuffer(image)) return image;
    if (image && typeof image === 'object' && typeof image.url === 'string') {
        if (/^https?:\/\//i.test(image.url)) {
            const res = await fetch(image.url);
            if (!res.ok) throw new Error('image fetch ' + res.status);
            return Buffer.from(await res.arrayBuffer());
        }
        return fs.promises.readFile(image.url);
    }
    return null;
}

// Watermark box ekdom niche-dan kone flush boshe (Msk 2026-12-19):
// generate kora chobite provider-er nijer lekha (pollinations.ai)
// chobir ekdom nicher kinare thake — owner watermark pad diye upore
// bosle oita niche dekha jeto. Flush + ghono box diye oita dheke
// shudhu owner watermark-i thakbe, double watermark na.
function watermarkBox(width, height) {
    const fontSize = Math.max(14, Math.round(width * 0.035));
    const pad = Math.round(fontSize * 0.7);
    const textWidth = Math.round(WATERMARK_TEXT.length * fontSize * 0.58);
    const boxW = Math.min(width, textWidth + pad * 2);
    const boxH = Math.min(height, fontSize + pad * 2);
    return { fontSize, pad, boxW, boxH, left: Math.max(0, width - boxW), top: Math.max(0, height - boxH) };
}

async function addWatermark(buffer) {
    const sharp = require('sharp');
    const meta = await sharp(buffer).metadata();
    const width = meta.width || 512;
    const height = meta.height || 512;
    const { fontSize, boxW, boxH, left, top } = watermarkBox(width, height);
    const svg = Buffer.from(
        `<svg width="${boxW}" height="${boxH}" xmlns="http://www.w3.org/2000/svg">` +
        `<rect width="100%" height="100%" fill="black" fill-opacity="1"/>` +
        `<text x="50%" y="50%" dy=".35em" text-anchor="middle" font-family="sans-serif" ` +
        `font-size="${fontSize}" font-weight="bold" fill="white" fill-opacity="0.95">${WATERMARK_TEXT}</text></svg>`
    );
    return sharp(buffer)
        .composite([{ input: svg, left, top }])
        .jpeg({ quality: 90 })
        .toBuffer();
}

async function withWatermark(content) {
    if (!content || typeof content !== 'object' || !content.image) return content;
    if (content.__mahiruWatermarked) return content;
    if (Buffer.isBuffer(content.image) && markedBuffers.has(content.image)) return content;
    try {
        const buffer = await imageToBuffer(content.image);
        if (!buffer || !buffer.length) return content;
        const marked = await addWatermark(buffer);
        markedBuffers.add(marked);
        return { ...content, image: marked, __mahiruWatermarked: true };
    } catch (e) {
        return content; // watermark na holeo chobi jabe
    }
}

function guardImageWatermark(sock) {
    if (!sock || typeof sock.sendMessage !== 'function') return sock;
    const native = sock.sendMessage;
    if (native.__mahiruWatermark) return sock;
    const guarded = async function (jid, content, options) {
        const marked = await withWatermark(content);
        if (marked && marked.__mahiruWatermarked) delete marked.__mahiruWatermarked;
        return native.call(this === sock || !this ? sock : this, jid, marked, options);
    };
    guarded.__mahiruWatermark = true;
    sock.sendMessage = guarded;
    return sock;
}

function markAlreadyWatermarked(buffer) { if (Buffer.isBuffer(buffer)) markedBuffers.add(buffer); return buffer; }
module.exports = { WATERMARK_TEXT, watermarkBox, addWatermark, withWatermark, guardImageWatermark, markAlreadyWatermarked };
