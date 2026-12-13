const axios = require('axios');
const { exec } = require('child_process');
const fs = require('fs');
const path = require('path');
const webp = require('node-webpmux');
const crypto = require('crypto');

// some-random-api.com/animu now returns 403 for every type (verified
// 2026-12-13), so .animu uses free keyless sources instead, each
// live-verified for all 9 types:
//   media: nekos.best (primary) -> otakugifs.xyz (fallback)
//   quote: animechan.io (primary) -> dummyjson.com (fallback)
const HTTP_OPTS = { timeout: 10000, headers: { 'User-Agent': 'MahiruBot/3.0' } };

// nekos.best / otakugifs category name per .animu type
const CATEGORY = {
    nom: 'nom', poke: 'poke', cry: 'cry', kiss: 'kiss', pat: 'pat',
    hug: 'hug', wink: 'wink', 'face-palm': 'facepalm'
};

async function fetchAnimuMediaUrls(type) {
    const category = CATEGORY[type];
    const urls = [];
    for (let attempt = 0; attempt < 2 && !urls.length; attempt++) {
        try {
            const res = await axios.get(`https://nekos.best/api/v2/${category}`, HTTP_OPTS);
            const url = res.data && res.data.results && res.data.results[0] && res.data.results[0].url;
            if (url) urls.push(url);
        } catch {}
    }
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const res = await axios.get(`https://api.otakugifs.xyz/gif?reaction=${category}`, HTTP_OPTS);
            if (res.data && res.data.url) { urls.push(res.data.url); break; }
        } catch {}
    }
    return urls;
}

async function fetchAnimuQuote() {
    try {
        const res = await axios.get('https://api.animechan.io/v1/quotes/random', HTTP_OPTS);
        const d = res.data && res.data.data;
        if (d && d.content) {
            const who = d.character && d.character.name ? d.character.name : '';
            const anime = d.anime && d.anime.name ? d.anime.name : '';
            const credit = [who, anime].filter(Boolean).join(' — ');
            return credit ? `“${d.content}”\n— ${credit}` : `“${d.content}”`;
        }
    } catch {}
    const res = await axios.get('https://dummyjson.com/quotes/random', HTTP_OPTS);
    const d = res.data || {};
    if (d.quote) return d.author ? `“${d.quote}”\n— ${d.author}` : `“${d.quote}”`;
    return null;
}

function normalizeType(input) {
    const lower = (input || '').toLowerCase();
    if (lower === 'facepalm' || lower === 'face_palm') return 'face-palm';
    if (lower === 'quote' || lower === 'animu-quote' || lower === 'animuquote') return 'quote';
    return lower;
}

async function sendAnimu(sock, chatId, message, type) {
    const data = type === 'quote'
        ? { quote: await fetchAnimuQuote() }
        : { links: await fetchAnimuMediaUrls(type) };

    // Prefer link (gif/image). Send as sticker if applicable; fallback to image
    // helper to convert media buffer to sticker webp
    async function convertMediaToSticker(mediaBuffer, isAnimated) {
        const tmpDir = path.join(process.cwd(), 'tmp');
        if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });

        const inputExt = isAnimated ? 'gif' : 'jpg';
        const input = path.join(tmpDir, `animu_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${inputExt}`);
        const output = path.join(tmpDir, `animu_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.webp`);
        fs.writeFileSync(input, mediaBuffer);

        const ffmpegCmd = isAnimated 
            ? `ffmpeg -y -i "${input}" -vf "scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000,fps=15" -c:v libwebp -preset default -loop 0 -vsync 0 -pix_fmt yuva420p -quality 60 -compression_level 6 "${output}"`
            : `ffmpeg -y -i "${input}" -vf "scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000" -c:v libwebp -preset default -loop 0 -vsync 0 -pix_fmt yuva420p -quality 75 -compression_level 6 "${output}"`;

        await new Promise((resolve, reject) => {
            exec(ffmpegCmd, (err) => (err ? reject(err) : resolve()));
        });

        let webpBuffer = fs.readFileSync(output);

        // Add sticker metadata
        const img = new webp.Image();
        await img.load(webpBuffer);

        const json = {
            'sticker-pack-id': crypto.randomBytes(32).toString('hex'),
            'sticker-pack-name': 'অ্যানিমে স্টিকার',
            'emojis': ['🎌']
        };
        const exifAttr = Buffer.from([0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00]);
        const jsonBuffer = Buffer.from(JSON.stringify(json), 'utf8');
        const exif = Buffer.concat([exifAttr, jsonBuffer]);
        exif.writeUIntLE(jsonBuffer.length, 14, 4);
        img.exif = exif;

        const finalBuffer = await img.save(null);

        try { fs.unlinkSync(input); } catch {}
        try { fs.unlinkSync(output); } catch {}
        return finalBuffer;
    }

    if (data.links && data.links.length) {
        // Try each source in order: download + sticker-convert; a failed
        // download (e.g. CDN 403) falls through to the next source instead
        // of sending a dead image URL. NOTE: nekos.best 403s the generic
        // 'Mozilla/5.0' UA, so downloads must use the bot UA.
        for (const link of data.links) {
            const lower = link.toLowerCase();
            const isGifLink = lower.endsWith('.gif');
            const isImageLink = lower.match(/\.(jpg|jpeg|png|webp)$/);
            if (!isGifLink && !isImageLink) continue;
            try {
                const resp = await axios.get(link, {
                    responseType: 'arraybuffer',
                    timeout: 15000,
                    headers: { 'User-Agent': 'MahiruBot/3.0' }
                });
                const mediaBuf = Buffer.from(resp.data);
                const stickerBuf = await convertMediaToSticker(mediaBuf, isGifLink);
                await sock.sendMessage(
                    chatId,
                    { sticker: stickerBuf },
                    { quoted: message }
                );
                return;
            } catch (error) {
                console.error('Animu media source failed, trying next:', link, error && error.message);
            }
        }

        // Last resort: send the first source as an image
        try {
            await sock.sendMessage(
                chatId,
                { image: { url: data.links[0] }, caption: `অ্যানিমে: ${type}` },
                { quoted: message }
            );
            return;
        } catch {}
    }
    if (data.quote) {
        await sock.sendMessage(
            chatId,
            { text: data.quote },
            { quoted: message }
        );
        return;
    }

    await sock.sendMessage(
        chatId,
        { text: '❌ অ্যানিমে কনটেন্ট আনা যায়নি।' },
        { quoted: message }
    );
}

async function animeCommand(sock, chatId, message, args) {
    const subArg = args && args[0] ? args[0] : '';
    const sub = normalizeType(subArg);

    const supported = [
        'nom', 'poke', 'cry', 'kiss', 'pat', 'hug', 'wink', 'face-palm', 'quote'
    ];

    try {
        if (!sub) {
            await sock.sendMessage(chatId, { text: `ব্যবহার: .animu <ধরন>\nধরনসমূহ: ${supported.join(', ')}` }, { quoted: message });
            return;
        }

        if (!supported.includes(sub)) {
            await sock.sendMessage(chatId, { text: `❌ এই ধরনটি সমর্থিত নয়: ${sub}। এগুলোর একটি ব্যবহার করুন: ${supported.join(', ')}` }, { quoted: message });
            return;
        }

        await sendAnimu(sock, chatId, message, sub);
    } catch (err) {
        console.error('Error in animu command:', err);
        await sock.sendMessage(chatId, { text: '❌ অ্যানিমে কনটেন্ট আনতে সমস্যা হয়েছে।' }, { quoted: message });
    }
}

module.exports = { animeCommand };


