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

// Halka watermark (Msk 2026-12-19): age provider-er (pollinations.ai)
// lekha jemon halka chilo, owner watermark tar cheyeo halka hobe —
// ghono kalo box na, shudhu choto halka sada lekha niche-dan kone.
// Provider lekha chobir ekdom nicher kinare thake; oita dhakte
// watermark strip-er thik uporer ongsho ultiye (flip) strip-er upor
// bosano hoy, tai provider lekha muche jay, ghono box lage na.
function watermarkBox(width, height) {
    const fontSize = Math.max(11, Math.round(width * 0.022));
    const padX = Math.round(fontSize * 0.6);
    const padY = Math.round(fontSize * 0.45);
    const textWidth = Math.round(WATERMARK_TEXT.length * fontSize * 0.52);
    const boxW = Math.min(width, textWidth + padX * 2);
    const boxH = Math.min(height, fontSize + padY * 2);
    return { fontSize, pad: padX, boxW, boxH, left: Math.max(0, width - boxW), top: Math.max(0, height - boxH) };
}

async function addWatermark(buffer) {
    const sharp = require('sharp');
    const meta = await sharp(buffer).metadata();
    const width = meta.width || 512;
    const height = meta.height || 512;
    const { fontSize, boxW, boxH, left, top } = watermarkBox(width, height);
    const layers = [];
    // Provider lekha dhaka: strip-er uporer soman ongsho flip kore
    // strip-e bosale lekha muche jay, chobir rong-i thake.
    if (top >= boxH && boxW > 0 && boxH > 0) {
        try {
            const cover = await sharp(buffer)
                .extract({ left, top: top - boxH, width: boxW, height: boxH })
                .flip()
                .png()
                .toBuffer();
            layers.push({ input: cover, left, top });
        } catch (e) { /* cover na holeo halka lekha bosbe */ }
    }
    const svg = Buffer.from(
        `<svg width="${boxW}" height="${boxH}" xmlns="http://www.w3.org/2000/svg">` +
        `<text x="51%" y="52%" dy=".35em" text-anchor="middle" font-family="sans-serif" ` +
        `font-size="${fontSize}" fill="black" fill-opacity="0.15">${WATERMARK_TEXT}</text>` +
        `<text x="50%" y="50%" dy=".35em" text-anchor="middle" font-family="sans-serif" ` +
        `font-size="${fontSize}" fill="white" fill-opacity="0.38">${WATERMARK_TEXT}</text></svg>`
    );
    layers.push({ input: svg, left, top });
    return sharp(buffer)
        .composite(layers)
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

// Image gen chobi: kono watermark-i na (Msk 2026-12-20). Provider
// lekha (pollinations.ai) chobir ekdom niche-dan kone thake, tai
// nicher strip crop kore bad deya hoy; buffer mark kore deya hoy
// jate socket guard owner watermark-o na bosay. Crop fail hole
// asol chobi-i jabe (pathano atkabe na), tobe mark thakbe.
async function stripProviderWatermark(buffer) {
    try {
        const sharp = require('sharp');
        const meta = await sharp(buffer).metadata();
        const width = meta.width || 512;
        const height = meta.height || 512;
        const { boxH } = watermarkBox(width, height);
        const cropH = Math.max(1, height - boxH);
        const cropped = await sharp(buffer)
            .extract({ left: 0, top: 0, width, height: cropH })
            .jpeg({ quality: 92 })
            .toBuffer();
        return markAlreadyWatermarked(cropped);
    } catch (e) {
        return markAlreadyWatermarked(buffer);
    }
}
module.exports = { WATERMARK_TEXT, watermarkBox, addWatermark, withWatermark, guardImageWatermark, markAlreadyWatermarked, stripProviderWatermark };
