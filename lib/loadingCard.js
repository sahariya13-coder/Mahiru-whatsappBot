'use strict';
// Video/Audio loading card (Msk 2026-12-17): thumbnail image +
// caption-e Mahiru frame, loading 1 theke 100 porjonto edit hoye
// barbe jotokkhon download na sesh hoy; 100 hole media asbe, tarpor
// thumbnail-soho loading message delete. Caption edit WhatsApp
// protocol edit (channelToWhatsApp-er moto: original media proto-r
// caption bodle protocolMessage type 14 relay). Image pathano na
// gele text loading message edit hobe, seshe delete.

// Screenshot style (Msk 2026-12-19 bikal): baksho baksho bar —
// 10ta baksho, bhora ongsho bhora baksho, baki faka baksho, pashe
// shotangsho (40% = 4ta bhora, 6ta faka). Screenshot-er line chikon
// bole owner ektu mota korte bolechen, tai chikon daag-er bodle
// mota ayot baksho. Ektana line bar noy.
function loadingBar(pct) {
    const p = Math.max(0, Math.min(100, Math.round(pct)));
    const filled = Math.round(p / 10);
    return '▰'.repeat(filled) + '▱'.repeat(10 - filled);
}

function loadingCaption(info, kind, pct, iconOverride) {
    const bar = loadingBar(pct);
    const icon = iconOverride || (kind === 'Audio' ? '🎵' : kind === 'Video' ? '🎬' : '⏳');
    // Info caption-ei Downloading/Duration/Views/Mahiru Shiina ache;
    // niche abar frame-e ek-i lekha double hobe na (Msk 2026-12-20)
    // — shudhu box bar + shotangsho.
    if (info) return info + '\n\n⏳ ' + bar + ' *' + pct + '%*';
    return '╭───「 ✦ *Mahiru Shiina* ✦ 」───╮\n' +
        '│ ⏳ *অপেক্ষা করুন* — ' + icon + ' *' + kind + '* পাঠানো হচ্ছে...\n' +
        '│ ' + bar + ' *' + pct + '%*\n' +
        '╰────────────────────╯';
}

// Stage loading text (update/pair, Msk 2026-12-17): ekই frame/bar,
// label-e dhaper naam, shotangsho asol dhap/byte onujayi caller dey.
function loadingText(kind, pct, icon, label) {
    const p = Math.max(1, Math.min(100, Math.round(pct)));
    const bar = loadingBar(p);
    return '╭───「 ✦ *Mahiru Shiina* ✦ 」───╮\n' +
        '│ ⏳ *অপেক্ষা করুন* — ' + (icon || '⏳') + ' *' + kind + '* ' + (label || 'হচ্ছে...') + '\n' +
        '│ ' + bar + ' *' + p + '%*\n' +
        '╰────────────────────╯';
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
    let pct = 1;
    let sent = null;
    let isImage = false;
    // Thumbnail/logo sob loading-ei thakbe (Msk 2026-12-19): caller
    // thumbnail na dile bot-er nijer logo (assets/bot_image.jpg).
    let thumb = opts.imageBuffer || null;
    if (!thumb && !opts.imageUrl) {
        try { thumb = require('fs').readFileSync(require('path').join(__dirname, '..', 'assets', 'bot_image.jpg')); } catch {}
    }
    if (opts.imageUrl || thumb) {
        try {
            sent = await sock.sendMessage(chatId, {
                image: opts.imageUrl ? { url: opts.imageUrl } : thumb,
                caption: loadingCaption(info, kind, pct, icon),
            }, { quoted: opts.quoted });
            isImage = true;
        } catch { sent = null; }
    }
    if (!sent) {
        sent = await sock.sendMessage(chatId, {
            text: loadingCaption(info, kind, pct, icon),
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
            let shownPct = -1;
            while (shownPct !== pct && !stopped) {
                shownPct = pct;
                await editCaption(loadingCaption(info, kind, pct, icon));
            }
        } catch { /* edit fail hole loading theme thakbe, media atkabena */ }
        finally { editing = false; }
    }

    // Asol progress (Msk 2026-12-17): andaje somoy dhore barbe na.
    // Caller byte/stage onujayi set()/setBytes() dibe; edit flood
    // erate kompokkhe 2% bodol + intervalMs gap.
    let lastEditAt = 0;
    let pendingTimer = null;
    async function set(next) {
        if (stopped) return;
        const target = Math.max(pct, Math.min(97, Math.round(next)));
        if (target <= pct) return;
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
        if (total > 0) return set(from + (to - from) * Math.min(1, bytes / total));
        return set(Math.min(to - 5, from + Math.log10(1 + bytes / 1048576) * 18));
    }

    // 1 theke 100 (Msk 2026-12-19): content na asa porjonto caption
    // edit hoye barbe. Asol byte/stage set() ele setai egiye thakbe;
    // na ele somoy onupate 90 porjonto, 100 shudhu complete()-e.
    const startedAt = Date.now();
    const ticker = setInterval(() => {
        if (stopped) { clearInterval(ticker); return; }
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
            try { await editCaption(loadingCaption(info, kind, 100, icon)); } catch {}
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
            const timer = setInterval(() => { if (!stopped && pct < 90) set(pct + 5); }, stepMs);
            timer.unref?.();
            return () => clearInterval(timer);
        },
        set, setBytes,
        get pct() { return pct; },
    };
}

module.exports = { startLoading, loadingCaption, errorCaption, loadingText, loadingBar };
