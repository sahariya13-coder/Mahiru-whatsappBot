'use strict';
// Video/Audio loading card (Msk 2026-12-17): thumbnail image +
// caption-e Mahiru frame, loading 1 theke 100 porjonto edit hoye
// barbe jotokkhon download na sesh hoy; 100 hole media asbe, tarpor
// thumbnail-soho loading message delete. Caption edit WhatsApp
// protocol edit (channelToWhatsApp-er moto: original media proto-r
// caption bodle protocolMessage type 14 relay). Image pathano na
// gele text loading message edit hobe, seshe delete.

// Central loading format (Msk 2026-12-23): sob bot-e ek-i roop —
// kajer naam, [■■■■■■■□□□] 10 box + shotangsho, ar hisab thakle
// Size / Speed / ETA. WhatsApp main/sub ek-i code path (startLoading),
// Telegram control-o ei loadingText/formatLoadingText-i use kore,
// tai alada renderer thakbe na. Compressor bot alada project, ekhane na.
function loadingBar(pct) {
    const p = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    const filled = Math.round(p / 10);
    return '[' + '■'.repeat(filled) + '□'.repeat(10 - filled) + ']';
}

function fmtBytes(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n < 0) return '';
    if (n < 1024) return Math.round(n) + ' B';
    const units = ['KB', 'MB', 'GB', 'TB'];
    let v = n / 1024, i = 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return (v >= 100 ? v.toFixed(0) : v.toFixed(1).replace(/\.0$/, '')) + ' ' + units[i];
}

function fmtEta(sec) {
    const n = Number(sec);
    if (!Number.isFinite(n) || n < 0) return '';
    const s = Math.ceil(n);
    if (s < 60) return s + 's';
    if (s < 3600) return Math.floor(s / 60) + 'm ' + String(s % 60).padStart(2, '0') + 's';
    return Math.floor(s / 3600) + 'h ' + String(Math.floor(s % 3600 / 60)).padStart(2, '0') + 'm';
}

// Hisab line: ja ja jana ache shudhu tai (banano number na).
// stats: { bytes, totalBytes, speedBps, etaSec, done, total }
function loadingStatsLine(stats) {
    if (!stats || typeof stats !== 'object') return '';
    const parts = [];
    if (Number.isFinite(Number(stats.bytes)) && stats.bytes != null) {
        const total = Number(stats.totalBytes);
        parts.push('Size: ' + fmtBytes(stats.bytes) +
            (total > 0 ? ' / ' + fmtBytes(total) : ''));
    }
    if (Number(stats.done) >= 0 && Number(stats.total) > 0 && stats.done != null)
        parts.push('Done: ' + Math.round(stats.done) + '/' + Math.round(stats.total));
    if (Number(stats.speedBps) > 0)
        parts.push('Speed: ' + fmtBytes(stats.speedBps) + '/s');
    else if (stats.pending) parts.push('Speed: মাপা হচ্ছে');
    const eta = fmtEta(stats.etaSec);
    if (eta && Number(stats.etaSec) > 0) parts.push('ETA: ' + eta);
    else if (stats.pending) parts.push('ETA: মাপা হচ্ছে');
    if (stats.note) parts.push(String(stats.note));
    return parts.join(' • ');
}

function formatLoadingText(opts = {}) {
    const pct = Math.max(0, Math.min(100, Math.round(Number(opts.pct) || 0)));
    const kind = String(opts.kind || opts.title || 'Loading');
    const label = String(opts.label || 'হচ্ছে...');
    const stats = loadingStatsLine(opts.stats);
    const lines = [
        '╭───「 ✦ *Mahiru Shiina* ✦ 」───╮',
        '│ ⏳ ' + (opts.icon ? opts.icon + ' ' : '') + '*' + kind + '* ' + label,
        '│ ' + loadingBar(pct) + ' *' + pct + '%*',
    ];
    if (stats) lines.push('│ ' + stats);
    lines.push('╰────────────────────╯');
    return lines.join('\n');
}

function loadingCaption(info, kind, pct, iconOverride, stats, label) {
    const p = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    const icon = iconOverride || (kind === 'Audio' ? '🎵' : kind === 'Video' ? '🎬' : '⏳');
    const statsLine = loadingStatsLine(stats);
    // Info caption-ei kajer naam/Downloading/Duration/Views/Mahiru
    // Shiina ache; niche abar ek-i lekha double hobe na (Msk
    // 2026-12-20) — shudhu box bar + shotangsho + hisab line.
    if (info) return info + '\n\n⏳ ' + loadingBar(p) + ' *' + p + '%*' +
        (statsLine ? '\n' + statsLine : '');
    return formatLoadingText({ kind, pct: p, icon, label: label || 'পাঠানো হচ্ছে...', stats });
}

// Stage loading text (update/pair/telegram, Msk 2026-12-17/23):
// ek-i central frame/bar, label-e dhaper naam, shotangsho asol
// dhap/byte/count onujayi caller dey, hisab thakle stats-e.
function loadingText(kind, pct, icon, label, stats) {
    return formatLoadingText({ kind, pct, icon, label, stats });
}

function errorCaption(info, kind, text) {
    if (info) return info + '\n\n❌ *' + kind + '* পাঠানো যায়নি\n' + text;
    return '╭───「 ✦ *Mahiru Shiina* ✦ 」───╮\n' +
        '│ ❌ *' + kind + '* পাঠানো যায়নি\n' +
        '│ ' + text + '\n' +
        '╰────────────────────╯';
}

async function startLoading(sock, chatId, opts = {}) {
    const kind = String(opts.kind || 'Video');
    const icon = opts.icon || null;
    const info = String(opts.info || '').trim();
    const intervalMs = opts.intervalMs || 800;
    const label = opts.label || null;
    // manual: count/byte hisab-i asol progress (broadcast/apitest),
    // somoy-dhora ticker pct egiye nibe na.
    const manual = Boolean(opts.manual);
    let pct = 1;
    let stats = (opts.stats && typeof opts.stats === 'object') ? { ...opts.stats }
        : (opts.showStats ? { bytes: 0, pending: true } : null);
    let byteSample = null; // { at, bytes, total }
    const render = (p) => loadingCaption(info, kind, p, icon, stats, label);
    let sent = null;
    let isImage = false;
    // Thumbnail/logo sob loading-ei thakbe (Msk 2026-12-19): caller
    // thumbnail na dile bot-er nijer logo (assets/bot_image.jpg).
    let thumb = opts.imageBuffer || null;
    if (!thumb && !opts.imageUrl) {
        try { thumb = require('fs').readFileSync(require('path').join(__dirname, '..', 'assets', 'bot_image.jpg')); } catch {}
    }
    // Thumbnail buffer hisebe pathale jpegThumbnail preview porishkar
    // thake; url pathale client auto-download na korle blur preview
    // + download chihno dekhato (Msk 2026-12-26 screenshot).
    if (!thumb && opts.imageUrl) {
        try {
            const r = await fetch(opts.imageUrl, { signal: AbortSignal.timeout(8000) });
            if (r.ok) thumb = Buffer.from(await r.arrayBuffer());
        } catch {}
    }
    let jpegThumbnail = null;
    if (thumb) {
        try {
            const sharp = require('sharp');
            jpegThumbnail = await sharp(thumb).resize(320).jpeg({ quality: 70 }).toBuffer();
        } catch { jpegThumbnail = thumb.length <= 100000 ? thumb : null; }
    }
    if (opts.imageUrl || thumb) {
        try {
            sent = await sock.sendMessage(chatId, {
                image: thumb || { url: opts.imageUrl },
                ...(jpegThumbnail ? { jpegThumbnail } : {}),
                caption: render(pct),
            }, { quoted: opts.quoted });
            isImage = true;
        } catch { sent = null; }
    }
    if (!sent) {
        sent = await sock.sendMessage(chatId, {
            text: render(pct),
        }, { quoted: opts.quoted });
    }
    const key = sent?.key;
    const proto = sent?.message || null;
    let stopped = false;
    let editing = false;

    async function editCaption(text) {
        if (!key?.id) return false;
        if (isImage && proto?.imageMessage && sock.relayMessage) {
            const edited = structuredClone(proto);
            edited.imageMessage.caption = text;
            await sock.relayMessage(chatId,
                { protocolMessage: { key, type: 14, editedMessage: edited } }, {});
            return true;
        }
        if (!isImage) {
            await sock.sendMessage(chatId, { text, edit: key });
            return true;
        }
        return false;
    }

    async function editTo(next) {
        pct = next;
        if (editing) return; // choloman edit seshe latest pct abar edit hobe
        editing = true;
        try {
            let shown = '';
            while (!stopped) {
                const text = render(pct);
                if (text === shown) break;
                shown = text;
                await editCaption(text);
            }
        } catch { /* edit fail hole loading theme thakbe, media atkabena */ }
        finally { editing = false; }
    }

    // Asol progress (Msk 2026-12-17): andaje somoy dhore barbe na.
    // Caller byte/stage onujayi set()/setBytes() dibe; edit flood
    // erate kompokkhe 2% bodol + intervalMs gap.
    let lastEditAt = 0;
    let pendingTimer = null;
    async function set(next, nextStats) {
        if (stopped) return;
        if (nextStats && typeof nextStats === 'object')
            stats = { ...(stats || {}), ...nextStats };
        const target = Math.max(pct, Math.min(97, Math.round(next)));
        if (target <= pct && !nextStats) return;
        if (target <= pct) { // pct eki, hisab bodleche — edit hobe
            const now0 = Date.now();
            if (now0 - lastEditAt < intervalMs) return;
            lastEditAt = now0;
            await editTo(pct);
            return;
        }
        const now = Date.now();
        // Edit flood rokha: interval-er age edit na, kintu latest pct
        // hariye jabe na — interval seshe ekbar edit hobe.
        if (now - lastEditAt < intervalMs && target - pct < 10) {
            pct = target;
            if (!pendingTimer) {
                pendingTimer = setTimeout(() => {
                    pendingTimer = null;
                    if (!stopped) { lastEditAt = Date.now(); editTo(pct); }
                }, intervalMs - (now - lastEditAt));
                pendingTimer.unref?.();
            }
            return;
        }
        lastEditAt = now;
        await editTo(target);
    }
    // Download byte: total jana thakle asol shotangsho, na thakle
    // stage range-er moddhe byte barar sathe egobe (100 hobe na).
    async function setBytes(bytes, total, from = 10, to = 90) {
        // Size/Speed/ETA asol byte thekei (Msk 2026-12-23): prothom
        // sample theke goti, baki byte / goti = ETA. Notun stream
        // (video-r por audio, retry) ele sample reset.
        const now = Date.now();
        const b = Math.max(0, Number(bytes) || 0);
        const t = Math.max(0, Number(total) || 0);
        if (!byteSample || b < byteSample.bytes ||
            (t > 0 && byteSample.total > 0 && t !== byteSample.total))
            byteSample = { at: now, bytes: b, total: t };
        const elapsed = (now - byteSample.at) / 1000;
        const speedBps = elapsed >= 0.3 && b > byteSample.bytes
            ? (b - byteSample.bytes) / elapsed : 0;
        const nextStats = { bytes: b, totalBytes: t || undefined,
            speedBps: speedBps || undefined, pending: !speedBps || !(t > b),
            etaSec: speedBps > 0 && t > b ? (t - b) / speedBps : undefined,
            note: undefined };
        if (t > 0) return set(from + (to - from) * Math.min(1, b / t), nextStats);
        // Total jana na thakle andaje shotangsho barbe na (Msk
        // 2026-12-26: asol hisab-i, bhua na) — byte/speed-i dekhabe.
        return set(pct, nextStats);
    }

    // 1 theke 100 (Msk 2026-12-19): content na asa porjonto caption
    // edit hoye barbe. Asol byte/stage set() ele setai egiye thakbe;
    // na ele somoy onupate 90 porjonto, 100 shudhu complete()-e.
    const startedAt = Date.now();
    const ticker = setInterval(() => {
        if (stopped || manual) { if (stopped) clearInterval(ticker); return; }
        const byTime = Math.min(90, 1 + Math.floor((Date.now() - startedAt) / 250));
        if (byTime > pct) set(byTime);
    }, intervalMs);
    ticker.unref?.();
    // Caller complete/fail/remove na dakle (hang) loading card
    // chirokal atke thakbe na: 15 minute por error dekhiye sorbe.
    const maxTimer = setTimeout(() => {
        if (!stopped) failLoading('সময় বেশি লেগে গেছে, আবার চেষ্টা করুন।').catch(() => {});
    }, 15 * 60 * 1000);
    maxTimer.unref?.();

    async function removeLoading() {
        stopped = true; clearInterval(ticker); clearTimeout(maxTimer); clearTimeout(pendingTimer);
        if (!key?.id) return;
        // Delete fail hole loading card theke jeto (Msk screenshot
        // 2026-12-19: video esheche, card 50%-e roye geche).
        // Puro key diye 3 bar retry, fail log hobe.
        const fullKey = { remoteJid: key.remoteJid || chatId, fromMe: true, id: key.id,
            ...(key.participant ? { participant: key.participant } : {}) };
        for (let i = 0; i < 3; i++) {
            try { await sock.sendMessage(chatId, { delete: fullKey }); return; }
            catch (e) {
                if (i === 2) console.log('[loading] delete fail:', e?.message || e);
                else await new Promise(r => setTimeout(r, 800));
            }
        }
    }

    async function failLoading(text) {
        stopped = true; clearInterval(ticker); clearTimeout(maxTimer); clearTimeout(pendingTimer);
        let shown = false;
        try { shown = await editCaption(errorCaption(info, kind, text)); }
        catch { shown = false; }
        if (!shown) await removeLoading();
        return shown;
    }

    return {
        // Download sesh: 100% edit, tarpor caller media pathabe
        async complete() {
            stopped = true; clearInterval(ticker); clearTimeout(maxTimer); clearTimeout(pendingTimer);
            if (stats) stats = { ...stats, etaSec: undefined,
                ...(stats.totalBytes ? { bytes: stats.totalBytes } : {}),
                ...(stats.total ? { done: stats.total } : {}) };
            try { await editCaption(render(100)); } catch {}
        },
        // Media pathano sesh: thumbnail-soho loading delete
        remove: removeLoading,
        // Error: loading message-ei error, duplicate message na.
        // Edit na hole loading card delete kore false — caller tokhon
        // alada error pathabe, loading roye jabe na (.play pal pal
        // download http 403, Msk 2026-12-19).
        fail: failLoading,
        stop() { stopped = true; clearInterval(ticker); clearTimeout(maxTimer); clearTimeout(pendingTimer); },
        // Lomba download-e progress atke thakbe na: majhe majhe
        // egiye jabe, 90%-er beshi noy (asol sesh complete()-e).
        heartbeat(stepMs = 4000) {
            if (manual) return () => {}; // asol byte-i progress, somoy-dhora na
            const timer = setInterval(() => { if (!stopped && pct < 90) set(pct + 5); }, stepMs);
            timer.unref?.();
            return () => clearInterval(timer);
        },
        set, setBytes,
        get pct() { return pct; },
    };
}

module.exports = { startLoading, loadingCaption, errorCaption, loadingText, loadingBar, formatLoadingText, loadingStatsLine, fmtBytes, fmtEta };
