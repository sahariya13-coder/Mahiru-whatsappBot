'use strict';
// Video/Audio loading card (Msk 2026-12-17): thumbnail image +
// caption-e Mahiru frame, loading 1 theke 100 porjonto edit hoye
// barbe jotokkhon download na sesh hoy; 100 hole media asbe, tarpor
// thumbnail-soho loading message delete. Caption edit WhatsApp
// protocol edit (channelToWhatsApp-er moto: original media proto-r
// caption bodle protocolMessage type 14 relay). Image pathano na
// gele text loading message edit hobe, seshe delete.

function loadingCaption(info, kind, pct) {
    const filled = Math.round(pct / 10);
    const bar = '▓'.repeat(filled) + '░'.repeat(10 - filled);
    const icon = kind === 'Audio' ? '🎵' : '🎬';
    return (info ? info + '\n\n' : '') +
        '╭───「 ✦ *Mahiru Shiina* ✦ 」───╮\n' +
        '│ ' + icon + ' *' + kind + '* পাঠানো হচ্ছে...\n' +
        '│ ⏳ Loading: *' + pct + '%*\n' +
        '│ ' + bar + '\n' +
        '╰────────────────────╯';
}

function errorCaption(info, kind, text) {
    return (info ? info + '\n\n' : '') +
        '╭───「 ✦ *Mahiru Shiina* ✦ 」───╮\n' +
        '│ ❌ *' + kind + '* পাঠানো যায়নি\n' +
        '│ ' + text + '\n' +
        '╰────────────────────╯';
}

async function startLoading(sock, chatId, opts = {}) {
    const kind = opts.kind === 'Audio' ? 'Audio' : 'Video';
    const info = String(opts.info || '').trim();
    const intervalMs = opts.intervalMs || 800;
    let pct = 1;
    let sent = null;
    let isImage = false;
    if (opts.imageUrl) {
        try {
            sent = await sock.sendMessage(chatId, {
                image: { url: opts.imageUrl },
                caption: loadingCaption(info, kind, pct),
            }, { quoted: opts.quoted });
            isImage = true;
        } catch { sent = null; }
    }
    if (!sent) {
        sent = await sock.sendMessage(chatId, {
            text: loadingCaption(info, kind, pct),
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
        if (editing) return;
        editing = true;
        try { await editCaption(loadingCaption(info, kind, pct)); }
        catch { /* edit fail hole loading theme thakbe, media atkabena */ }
        finally { editing = false; }
    }

    const timer = setInterval(() => {
        if (stopped || pct >= 97) return;
        // 90-er ghore dhire — download sesh na hole 100 hobe na
        const step = pct < 50 ? 9 : pct < 80 ? 6 : pct < 92 ? 3 : 1;
        editTo(Math.min(97, pct + step));
    }, intervalMs);
    if (timer.unref) timer.unref();

    return {
        // Download sesh: 100% edit, tarpor caller media pathabe
        async complete() {
            stopped = true;
            clearInterval(timer);
            try { await editCaption(loadingCaption(info, kind, 100)); } catch {}
        },
        // Media pathano sesh: thumbnail-soho loading delete
        async remove() {
            stopped = true;
            clearInterval(timer);
            if (!key?.id) return;
            try { await sock.sendMessage(chatId, { delete: key }); } catch {}
        },
        // Error: loading message-ei error, duplicate message na.
        // Edit na hole false — caller tokhon alada error pathabe.
        async fail(text) {
            stopped = true;
            clearInterval(timer);
            try { return await editCaption(errorCaption(info, kind, text)); }
            catch { return false; }
        },
        stop() { stopped = true; clearInterval(timer); },
        get pct() { return pct; },
    };
}

module.exports = { startLoading, loadingCaption, errorCaption };
