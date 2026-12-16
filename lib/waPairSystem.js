/**
 * WhatsApp pair system (Msk 2026-12-15): normal user group/inbox-e
 * .pair dile dhap-e dhap-e — number -> code (group-e bolle code
 * group-ei, inbox-e bolle inbox-e) raw button Resend(30s)/Number
 * Change/Cancel -> pair/connect hole sheshe TG ID chaibe, Skip
 * button, TG ID bair korar URL button (Telegram control bot deep
 * link ?start=tgid, tap-e direct khulbe), username dile ID bair
 * korar try, bind hole Telegram control. Owner-er .pair/.subbot
 * ager subPairCommand-ei (duplicate na, upgrade).
 */
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const PENDING_FILE = path.join(ROOT, 'data', 'wa-pair-pending.json');
const RESEND_MS = 30000;
const FLOW_TTL_MS = 30 * 60 * 1000;

const pending = new Map(); // key -> flow (sock chara persist)
const watchers = new Map(); // key -> interval

function senderKeyOf(cands) {
    const list = (cands || []).filter(Boolean).map(String);
    const pn = list.find(v => v.endsWith('@s.whatsapp.net'));
    if (pn) return pn.split('@')[0].split(':')[0];
    const lid = list.find(v => v.toLowerCase().endsWith('@lid'));
    return lid ? lid.split('@')[0].split(':')[0] : (list[0] || '').split('@')[0];
}
const keyOf = (chatId, senderKey) => chatId + '|' + senderKey;

function persist() {
    try {
        fs.mkdirSync(path.dirname(PENDING_FILE), { recursive: true });
        const obj = {};
        for (const [k, v] of pending) { const { sock, ...rest } = v; obj[k] = rest; }
        const tmp = PENDING_FILE + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
        fs.renameSync(tmp, PENDING_FILE);
    } catch {}
}
function loadPersisted() {
    try {
        const obj = JSON.parse(fs.readFileSync(PENDING_FILE, 'utf8')) || {};
        for (const [k, v] of Object.entries(obj))
            if (v && Date.now() - (v.updatedAt || 0) < FLOW_TTL_MS) pending.set(k, v);
    } catch {}
}
loadPersisted();

function tgBotUsername() {
    return String(process.env.TELEGRAM_CONTROL_BOT_USERNAME ||
        process.env.TELEGRAM_BOT_USERNAME || 'MskControlBot').replace(/^@/, '');
}
const tgIdDeepLink = () => `https://t.me/${tgBotUsername()}?start=tgid`;

// Raw button: nativeFlow mixed (quick_reply + cta_url + cta_copy) —
// channel button-er proven relay path. cta_url tap-e direct link
// khule, cta_copy tap-e code copy hoy, dutoi message jay na.
// Fail hole clickable link shoho text fallback, ar copy button
// thakle code-ta alada message-e jay (long-press copy).
// LID -> PN resolve (Msk live log 2026-12-16 2:20 PM): order plain
// sent, COPY relay 2/2, kintu chat lid target same — server
// pathaise, client render kore nai. Karon: ager code shudhu
// signalRepository.lidMapping.getPNForLID() khujto, oita cache/
// reverse-store-e na thakle null, target LID-i roiya jaito.
// Baileys LID-addressed DM-er remoteJidAlt (PN) envelope thika
// mapping store-e save kore na, tai alt thakleo getPN null hoite
// pare. Ekhon source order: (1) caller/message alt (buyerKeys/
// senderCands/remoteJidAlt), (2) signal mapping, (3) mahiruCore
// lid_map, (4) main session reverse file. fromMe message-er alt
// neya hoy na — oita sender-er, recipient-er na, bhul chat-e
// jaite pare. Log-e shudhu via, number na.
const pnJidOf = (v) => {
    const s = String(v || '').trim().toLowerCase();
    if (s.endsWith('@s.whatsapp.net')) {
        const d = s.split('@')[0].split(':')[0].replace(/\D/g, '');
        return d.length >= 7 ? d + '@s.whatsapp.net' : '';
    }
    const d = s.replace(/\D/g, '');
    return !s.includes('@') && d.length >= 7 && d.length <= 15
        ? d + '@s.whatsapp.net' : '';
};
const messageAltJids = (quoted) => {
    const k = quoted?.key;
    if (!k || k.fromMe) return [];
    return [k.remoteJidAlt, k.participantAlt, k.senderPn, k.participantPn]
        .filter(Boolean);
};
const groupPnCache = new Map();
async function resolveCopyTarget(sock, chatId, quoted, opts = {}) {
    const chat = String(chatId || '');
    if (chat.endsWith('@g.us')) return { target: chatId, via: 'group' };
    if (pnJidOf(chat)) return { target: pnJidOf(chat), via: 'pn' };
    if (!chat.endsWith('@lid')) return { target: chatId, via: 'same' };
    const done = async (pn, via) => {
        const target = pnJidOf(pn);
        if (!target) return null;
        try {
            await sock?.signalRepository?.lidMapping
                ?.storeLIDPNMappings?.([{ lid: chat, pn: target }]);
        } catch {}
        return { target, via };
    };
    for (const c of [...(opts.altJids || []), ...messageAltJids(quoted)]) {
        const r = await done(c, 'alt');
        if (r) return r;
    }
    try {
        const r = await done(await sock?.signalRepository?.lidMapping
            ?.getPNForLID?.(chat), 'signal');
        if (r) return r;
    } catch {}
    try {
        const core = require('./mahiruCore');
        if (quoted?.key && !quoted.key.fromMe)
            core.registerLidMapping?.(quoted);
        const r = await done(core.resolvePhone?.(chat, quoted), 'lidmap');
        if (r) return r;
    } catch {}
    if (sock?.__mahiruBotKind !== 'sub') {
        try {
            const ids = require('./jidHelper').buildComparableIds(chat);
            for (const c of ids || []) {
                const r = await done(c, 'session');
                if (r) return r;
            }
        } catch {}
    }
    // Contacts scan (via none gap): contacts.upsert-e pair asleo
    // slimContact phoneNumber/lid fele dito — ekhon preserve hoy,
    // resolver store/sock contacts-e LID milaiya PN khuje.
    try {
        const buckets = [sock?.store?.contacts, sock?.contacts,
            require('./lightweight_store').contacts].filter(Boolean);
        for (const bucket of buckets) {
            for (const c of Object.values(bucket)) {
                if (!c || typeof c !== 'object') continue;
                const cLid = String(c.lid || (String(c.id || '').endsWith('@lid') ? c.id : ''))
                    .split(':')[0].toLowerCase();
                if (cLid !== chat.toLowerCase()) continue;
                const r = await done(c.phoneNumber || c.pn ||
                    (String(c.id || '').endsWith('@s.whatsapp.net') ? c.id : ''), 'contact');
                if (r) return r;
            }
        }
    } catch {}
    // Group participant scan fallback (timeout shoho): buyer kono
    // common group-e thakle participant phoneNumber-e PN thake.
    // Cache: positive 10min, negative 1min — order-e 2bar call
    // hoileo group fetch ekbar-i.
    try {
        const cached = groupPnCache.get(chat);
        if (cached && Date.now() - cached.at < (cached.pn ? 600000 : 60000)) {
            const r = await done(cached.pn, 'group');
            if (r) return r;
        } else if (typeof sock?.groupFetchAllParticipating === 'function') {
            const groups = await Promise.race([
                sock.groupFetchAllParticipating(),
                new Promise(res => setTimeout(() => res(null), 8000))]);
            let found = '';
            for (const g of Object.values(groups || {})) {
                for (const pt of g?.participants || []) {
                    const pLid = String(pt?.lid || pt?.participantLid ||
                        (String(pt?.id || '').endsWith('@lid') ? pt.id : ''))
                        .split(':')[0].toLowerCase();
                    if (pLid !== chat.toLowerCase()) continue;
                    found = pt?.phoneNumber || pt?.pn || pt?.participantPn ||
                        (String(pt?.id || '').endsWith('@s.whatsapp.net') ? pt.id : '');
                    if (found) break;
                }
                if (found) break;
            }
            groupPnCache.set(chat, { pn: found || '', at: Date.now() });
            const r = await done(found, 'group');
            if (r) return r;
        }
    } catch {}
    return { target: chatId, via: 'none' };
}

// Visible fallback (Msk approval 2026-12-16): sob shape variant
// DM LID target-e live fail, relay 2/2 via none — native cta_copy
// LID-te render hoy na. via none hoile native card-er bodle
// proven quick_reply button jabe; tap-e code alada plain
// message-e ashbe, long-press copy. Token memory-tei (pairing
// code disk-e na), 30min, ek chat-ei kaj kore.
const copyFallbacks = new Map();
const isCopyFallback = (t) => /^\.copyfallback:[a-f0-9]{24}$/i.test(String(t || '').trim());
async function handleCopyFallback(ctx) {
    const m = /^\.copyfallback:([a-f0-9]{24})$/i.exec(String(ctx.rawText || '').trim());
    if (!m) return false;
    const e = copyFallbacks.get(m[1].toLowerCase());
    if (!e || Date.now() - e.at > FLOW_TTL_MS || e.chatId !== ctx.chatId) {
        await ctx.sock.sendMessage(ctx.chatId, { text: '📋 Copy button-এর সময় শেষ — আবার order/pair করো।' },
            ctx.message ? { quoted: ctx.message } : {});
        return true;
    }
    await ctx.sock.sendMessage(ctx.chatId, { text: String(e.code) });
    console.log('[COPY] fallback tap plain sent chat',
        String(ctx.chatId).endsWith('@lid') ? 'lid' : 'pn');
    return true;
}
// Owner diagnostic: eki native Copy card PN + LID duita target-ei
// forceNative pathay, log-e [COPYDIAG] pn/lid relay — konta
// render hoy Msk phone-e deikha confirm korbe, guess na.
async function sendCopyDiagnostic(sock, pn, lid) {
    const out = [];
    for (const [kind, target] of [['pn', pnJidOf(pn)], ['lid', String(lid || '').trim().toLowerCase()]]) {
        if (!target || (kind === 'lid' && !target.endsWith('@lid'))) {
            out.push({ kind, mode: 'invalid' }); continue;
        }
        const r = await sendButtons(sock, target,
            '📋 *Copy Diagnostic — ' + kind.toUpperCase() + '*\nButton dekhle tap koira dekho copy hoy kina।',
            [{ text: '📋 Copy Test', copyCode: 'MAHIRU-COPY-TEST' }],
            null, { forceNative: true, noSeparateFallback: true });
        console.log('[COPYDIAG]', kind, r?.mode, r?.key?.id || 'no-key', 'via', r?.via);
        out.push({ kind, mode: r?.mode, via: r?.via });
    }
    return out;
}

async function sendButtons(sock, chatId, body, buttons, quoted, opts = {}) {
    // Pair Copy live fail (Msk 2026-12-16 1:55 PM): pairing card
    // mixed chilo (cta_copy + Resend/Cancel quick_reply, quoted) —
    // Catalog all-cta_copy private combo path-e jaito na, puro
    // card-i DM-e invisible, shudhu edited plain code message
    // dekha geche. Ekhon private mixed copy hoile Copy button
    // alada all-cta_copy card-e (private combo: biz v9/mixed +
    // bot biz_bot=1 + messageVersion 1 + cap 3, quote chara,
    // LID hoile PN target), Resend/Cancel quick_reply alada
    // card-e. Group path unchanged (split shudhu private).
    const isPriv = !String(chatId).endsWith('@g.us');
    // Deep research 2026-12-16 (onno bot/API compare): ek
    // message-e matro EKTA copy button thake — PilotStatus/
    // Combot/Zapster sobai 1 copy/message, beshi hoile baki
    // bad ba puro card Android-e drop. Catalog-e bKash+Nagad
    // 2ta cta_copy ek card-e chilo, tai card-i ashto na.
    // Ekhon private-e prottek copy button alada message-e,
    // 1ta koira. Group path unchanged.
    if (isPriv && !opts._split && buttons.length > 1 &&
        buttons.every(b => b.copyCode)) {
        let first = null, ok = 0;
        for (let i = 0; i < buttons.length; i++) {
            const r = await sendButtons(sock, chatId,
                i === 0 ? body : buttons[i].text,
                [buttons[i]], null, { ...opts, _split: true });
            if (!first) first = r;
            if (r?.mode === 'button' || r?.mode === 'fallback-button') ok++;
        }
        console.log('[COPY] private copy split 1-per-message:', ok,
            '/', buttons.length);
        return { mode: ok ? 'button' : (first?.mode || 'button-failed'),
            key: first?.key, copyButtons: ok, via: first?.via };
    }
    if (isPriv && !opts._split && buttons.some(b => b.copyCode) &&
        buttons.some(b => !b.copyCode)) {
        const copyRes = await sendButtons(sock, chatId, body,
            buttons.filter(b => b.copyCode), null, { ...opts, _split: true });
        const actRes = await sendButtons(sock, chatId,
            opts.actionBody || '👇 Option বেছে নাও:',
            buttons.filter(b => !b.copyCode), quoted, { ...opts, _split: true });
        console.log('[COPY] private mixed split:', copyRes?.mode, '+', actRes?.mode,
            'copyButtons', buttons.filter(b => b.copyCode).length);
        return { mode: copyRes.mode + '+' + actRes.mode, key: copyRes.key,
            copyKey: copyRes.key, actionKey: actRes.key, via: copyRes.via };
    }
    // Target age resolve — relay fail hoileo log-e via thik thakbo.
    const preResolved = isPriv && buttons.length &&
        buttons.every(b => b.copyCode)
        ? await resolveCopyTarget(sock, chatId, quoted, opts) : null;
    if (isPriv && buttons.length === 1 && buttons[0].copyCode &&
        preResolved?.via === 'none' && !opts.forceNative) {
        const token = crypto.randomBytes(12).toString('hex');
        for (const [k, v] of copyFallbacks)
            if (Date.now() - v.at > FLOW_TTL_MS) copyFallbacks.delete(k);
        copyFallbacks.set(token, { chatId, code: String(buttons[0].copyCode), at: Date.now() });
        const r = await sendButtons(sock, chatId,
            body + '\n👇 Button-e tap korlei copy korar number/code alada message-e ashbe, long-press koira copy koro।',
            [{ text: buttons[0].text, id: '.copyfallback:' + token }],
            null, { ...opts, _split: true });
        console.log('[COPY] private via-none visible fallback:', r?.mode, 'via none');
        return { mode: r?.mode === 'button' ? 'fallback-button' : r?.mode,
            key: r?.key, via: 'none', copyFallback: true };
    }
    try {
        if (!sock?.relayMessage) throw new Error('relay nai');
        const baileys = require('@whiskeysockets/baileys');
        const proto = baileys.proto;
        const nativeButtons = buttons.slice(0, 6).map(b => b.copyCode
            ? { name: 'cta_copy', buttonParamsJson: JSON.stringify(
                { display_text: b.text, copy_code: String(b.copyCode) }) }
            : b.url
            ? { name: 'cta_url', buttonParamsJson: JSON.stringify(
                { display_text: b.text, url: b.url, merchant_url: b.url }) }
            : { name: 'quick_reply', buttonParamsJson: JSON.stringify(
                { display_text: b.text, id: b.id }) });
        // Sob button path compare (Msk 2026-12-16 1:53 PM, update-er
        // poreo Catalog Copy nai): group channel button + welcome
        // RULES (buttonEngine) live render — duitai biz v9/mixed,
        // bot node nai, messageVersion nai, kintu group. DM-e
        // quick_reply (alive/menu) render hoy. Catalog DM all-
        // cta_copy group shape-e (e5361a4, bot/version chara) live
        // fail. Research (baileys-buttons + Baileys wiki 2026-12-12):
        // private chat-e biz v9/mixed + bot (biz_bot=1) node lage,
        // native flow-e messageVersion:1 lage, CTA max 3. Ei exact
        // combo (v9/mixed + bot + version1 + cap3) age live test-i
        // hoy nai — dc4d3a0-te bot chilo version chilo na, a30ea11-te
        // version+bot chilo kintu name cta_copy (v9/mixed na) ar
        // deploy-er agei e5361a4 supersede kore. Group path unchanged.
        const allCopy = nativeButtons.length > 0 &&
            nativeButtons.every(b => b.name === 'cta_copy');
        const isPrivate = !String(chatId).endsWith('@g.us');
        const privCopy = isPrivate && allCopy;
        const flowButtons = allCopy ? nativeButtons.slice(0, 3) : nativeButtons;
        const IM = proto.Message.InteractiveMessage;
        // Deep research 2026-12-16 (onno website/bot compare):
        // phone-e proven shape baileys-buttons/tristancage/
        // baileys_helper/gifted-btns — viewOnce wrapper, header
        // title khali (subtitle nai), footer khali object,
        // nativeFlow shudhu buttons (messageVersion/
        // messageParamsJson nai), biz v9/mixed + bot private.
        // Baileys wiki shape Web-source, phone unverified, tai
        // oita bad. Asol parthokko: 1 copy button/message
        // (upore split). Group path unchanged.
        // Group exact shape + 1 copy/message combo (Msk live
        // 2026-12-16 2:41 PM via none abar): group-e cta_copy
        // render hoy header title+subtitle khali, footer nai,
        // bot node nai, biz v9/mixed, viewOnce — kintu DM-e oi
        // shape age 2ta copy ek card-e live fail, tarpor split
        // ashar sathe shape-o bodle gechilo (subtitle bad, khali
        // footer, bot node). Group exact shape + 1-per-message
        // split combo kokhono live test-i hoy nai. Ekhon privCopy
        // exact group shape-e. Target original chatId-i (LID
        // hoileo) — PN resolve-er upor nirbhor na, proven DM
        // relay-r moto; resolver/log shudhu evidence-er jonno.
        // Al-Jin exact private shape (Msk approval 2026-12-16,
        // fallback live fail relay 2/2 via none): public bot
        // lib/native-buttons.js private quick_reply/url card-e
        // header/footer omit, contextInfo (quote hoile quote
        // context, naile {}), nativeFlow buttons +
        // messageParamsJson '', messageVersion nai, plain
        // interactiveMessage object (proto create na), biz
        // v9/mixed + bot node, viewOnce. Ager fallback-e khali
        // header present + messageVersion chilo — proven shape
        // gular konotar sathei milto na. Catalog fallback +
        // Pair Resend/Cancel ei path pabe. Group path unchanged,
        // PN paile native Copy (privCopy) ager motoi.
        const privAction = isPrivate && !allCopy;
        let quoteCtx = {};
        if (privAction && quoted) {
            try {
                const tmp = baileys.generateWAMessageFromContent(chatId,
                    { extendedTextMessage: { text: '.' } },
                    { quoted, userJid: sock?.user?.id });
                quoteCtx = tmp?.message?.extendedTextMessage?.contextInfo || {};
            } catch {}
        }
        const interactive = privAction ? {
            body: { text: String(body) },
            contextInfo: quoteCtx,
            nativeFlowMessage: { buttons: flowButtons, messageParamsJson: '' }
        } : IM.create(privCopy ? {
            header: IM.Header.create(
                { title: '', subtitle: '', hasMediaAttachment: false }),
            body: IM.Body.create({ text: String(body) }),
            nativeFlowMessage: IM.NativeFlowMessage.create(
                { buttons: flowButtons })
        } : {
            header: IM.Header.create(
                { title: '', subtitle: '', hasMediaAttachment: false }),
            body: IM.Body.create({ text: String(body) }),
            nativeFlowMessage: IM.NativeFlowMessage.create(
                { buttons: flowButtons, messageParamsJson: '', messageVersion: 1 })
        });
        // Private all-cta_copy: chat @lid hoile PN JID resolve
        // koira relay (Catalog order Copy-teo eki, shop.js) —
        // plain message LID-te render hoileo cta_copy interactive
        // LID-te drop hoite pare. Group target bodlabe na.
        let target = chatId, via = 'same';
        if (isPrivate && allCopy && preResolved) {
            via = preResolved.via;
            // PN paile native Copy PN target-ei (ager moto);
            // via none upore visible fallback-e geche.
            if (via !== 'none' && preResolved.target) target = preResolved.target;
        }
        const waMessage = baileys.generateWAMessageFromContent(target,
            { viewOnceMessage: { message: {
                messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
                interactiveMessage: interactive } } },
            privAction ? { userJid: sock?.user?.id }
                : { userJid: sock?.user?.id, quoted });
        const additionalNodes = [{ tag: 'biz', attrs: {}, content: [{ tag: 'interactive',
            attrs: { type: 'native_flow', v: '1' }, content: [
                { tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }] }] }];
        if (isPrivate && !allCopy)
            additionalNodes.push({ tag: 'bot', attrs: { biz_bot: '1' } });
        await sock.relayMessage(target, waMessage.message, {
            messageId: waMessage.key.id, additionalNodes });
        if (allCopy) console.log('[COPY] private all-copy relay:', waMessage.key.id,
            'chat', String(chatId).endsWith('@g.us') ? 'group'
                : String(chatId).endsWith('@lid') ? 'lid' : 'pn',
            'target', target === chatId ? 'same' : 'pn', 'via', via,
            'buttons', flowButtons.length);
        return { mode: 'button', key: waMessage.key, via };
    } catch (e) {
        // opts.noSeparateFallback (order card, Msk 2026-12-16):
        // plain order card agei geche, number card-er bhitorei ache —
        // button fail hoile alada plain number/body message ashbe na.
        if (opts.noSeparateFallback) {
            return { mode: 'button-failed', key: null, copyFallback: false, error: e.message, via: preResolved?.via };
        }
        const hints = buttons.map(b => b.copyCode
            ? `📋 ${b.text} — button kaj kore nai, code-ta niche alada message-e dilam, long-press kore copy koro`
            : b.url ? `🔗 ${b.text}: ${b.url}` : `• ${b.text} — লিখো: ${b.id}`).join('\n');
        const sent = await sock.sendMessage(chatId,
            { text: `${body}\n\n${hints}` }, quoted ? { quoted } : {});
        // Copy button fail: code shudhu code hishebei alada message-e,
        // jate long-press-e exact code-tai copy hoy (extra lekha na).
        let copyFallback = false;
        for (const b of buttons) if (b.copyCode) {
            await sock.sendMessage(chatId, { text: String(b.copyCode) });
            copyFallback = true;
        }
        return { mode: 'text-fallback', key: sent?.key, copyFallback, error: e.message };
    }
}

const codeButtons = (code) => [
    ...(code ? [{ text: '📋 Copy Code', copyCode: String(code) }] : []),
    { text: '🔁 Resend Code', id: '.pairresend' },
    { text: '📱 Number Change', id: '.pairnumchange' },
    { text: '❌ Cancel', id: '.paircancel' }];
const tgButtons = () => [
    { text: '🆔 TG ID বাইর করো', url: tgIdDeepLink() },
    { text: '⏭️ Skip', id: '.pairskip' }];

function codeText(flow, code) {
    return `🔑 *Pairing Code*\n\n` +
        `*${code}*\n\n` +
        `📱 Number: ${flow.number}\n` +
        `📋 নিচের *Copy Code* button-এ tap করলেই code copy হইবো।\n\n` +
        `ওই number-এর WhatsApp > Linked Devices > Link a Device > ` +
        `Link with phone number-এ code-টা দাও।\n` +
        `Connect হইলে এখানেই জানামু, তারপর TG ID চাইমু।`;
}
function tgAskText() {
    return `✅ *Bot connect হইছে!*\n\n` +
        `শেষ ধাপ: তোমার *Telegram ID* লিখো — ওই ID-তেই Bot bind হইবো, ` +
        `Telegram থাইকা control করতে পারবা।\n` +
        `ID না জানলে নিচের *TG ID বাইর করো* button-এ tap করো — ` +
        `সরাসরি Telegram control bot খুলবে, ওখানে তোমার TG ID card আসবে।\n` +
        `Username দিলেও চলবে (@username), ID বাইর করার try করমু।`;
}

async function askNumber(ctx, flow) {
    flow.stage = 'number'; flow.updatedAt = Date.now(); persist();
    // Plain prompt age nischit (Msk live 2026-12-16 1:58 PM):
    // number prompt shudhu interactive Cancel card chilo, DM-e
    // card invisible hoile prompt-o nai Cancel button-o nai,
    // step atke thakto. Ekhon plain message-e number + Cancel
    // lekhar upay age jabe, tarpor Cancel button card.
    await ctx.sock.sendMessage(ctx.chatId, { text:
        `🔗 *Bot Pair*\n\nতোমার WhatsApp number লিখো (country code সহ, যেমন 8801XXXXXXXXX)।\n` +
        `Pairing code এই chat-এই আসবে।\nবাতিল করতে *Cancel* লিখো।` },
        ctx.message ? { quoted: ctx.message } : {});
    await sendButtons(ctx.sock, ctx.chatId,
        '❌ Pair বাতিল করতে চাইলে:',
        [{ text: '❌ Cancel', id: '.paircancel' }], ctx.message);
}

async function startCode(ctx, flow, number) {
    const subBots = ctx.subBots || require('./subBots');
    flow.number = number; flow.stage = 'code'; flow.updatedAt = Date.now();
    const gen = await ctx.sock.sendMessage(ctx.chatId,
        { text: '🔑 Pairing code generate হচ্ছে...' }, { quoted: ctx.message });
    let r;
    try {
        r = await subBots.addSubBot(number, { meta: { waOwner: flow.senderKey } });
    } catch (e) {
        try { await ctx.sock.sendMessage(ctx.chatId,
            { text: `❌ Pair হয় নাই: ${e.message}`, edit: gen.key }); }
        catch { await ctx.sock.sendMessage(ctx.chatId, { text: `❌ Pair হয় নাই: ${e.message}` }); }
        pending.delete(flow.key); persist();
        return;
    }
    flow.slot = r.slot; flow.lastCodeAt = Date.now(); flow.updatedAt = Date.now();
    persist();
    // Code generate message-ei edit + raw button (button edit-e jay na,
    // tai code card button shoho notun message; generate-ta edit-e code)
    try { await ctx.sock.sendMessage(ctx.chatId, { text: codeText(flow, r.code), edit: gen.key }); } catch {}
    await sendButtons(ctx.sock, ctx.chatId, codeText(flow, r.code), codeButtons(r.code), ctx.message);
    watchConnect(ctx, flow);
}

function watchConnect(ctx, flow) {
    stopWatch(flow.key);
    const subBots = ctx.subBots || require('./subBots');
    const started = Date.now();
    const iv = setInterval(async () => {
        if (!pending.has(flow.key)) return stopWatch(flow.key);
        let b = null;
        try { b = subBots.listSubBots().find(x => x.slot === flow.slot); } catch {}
        if (b?.connected) {
            stopWatch(flow.key);
            flow.stage = 'tgid'; flow.updatedAt = Date.now(); persist();
            try { await sendButtons(flow.sock || ctx.sock, flow.chatId, tgAskText(), tgButtons()); } catch {}
            return;
        }
        if (Date.now() - started > FLOW_TTL_MS) {
            stopWatch(flow.key);
            if (flow.stage === 'code') { pending.delete(flow.key); persist(); }
        }
    }, 3000);
    iv.unref?.();
    watchers.set(flow.key, iv);
}
function stopWatch(key) {
    const iv = watchers.get(key);
    if (iv) { clearInterval(iv); watchers.delete(key); }
}

// Username -> TG ID: age bot-e start kora user-der record, tarpor
// Bot API getChat try (privacy-te fail hoite pare — tokhon ID chaibe).
async function resolveTgId(input, deps = {}) {
    const t = String(input || '').trim();
    if (/^\d{5,15}$/.test(t)) return { id: t };
    const m = /^@?([A-Za-z][A-Za-z0-9_]{3,31})$/.exec(t.replace(/^https?:\/\/t\.me\//i, ''));
    if (!m) return null;
    const username = m[1].toLowerCase();
    try {
        const tc = deps.telegramControl || require('./telegramControl');
        const known = tc.getTgUsernameId?.(username);
        if (known) return { id: String(known), username };
        const { token } = tc.tgConfig();
        if (token) {
            const fetchImpl = deps.fetchImpl || fetch;
            const res = await fetchImpl(`https://api.telegram.org/bot${token}/getChat`, {
                method: 'POST', headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ chat_id: '@' + username }) });
            const data = await res.json().catch(() => null);
            if (data?.ok && data.result?.id && data.result.type === 'private')
                return { id: String(data.result.id), username };
        }
    } catch {}
    return { username, unresolved: true };
}

async function bindTg(ctx, flow, input) {
    const tc = ctx.telegramControl || require('./telegramControl');
    const resolved = await resolveTgId(input, ctx);
    if (!resolved) {
        await ctx.sock.sendMessage(ctx.chatId, { text:
            '⚠️ সঠিক TG ID (শুধু number) বা @username লিখো। ID না জানলে TG ID বাইর করো button-এ tap করো, নাইলে Skip।' },
            { quoted: ctx.message });
        return;
    }
    if (resolved.unresolved) {
        await sendButtons(ctx.sock, ctx.chatId,
            `⚠️ @${resolved.username} থাইকা TG ID বাইর করা গেলো না (Telegram privacy)।\n` +
            `নিচের button-এ tap কইরা control bot-এ /start দিলে তোমার TG ID card আসবে — ওই ID-টা এখানে লিখো।`,
            tgButtons(), ctx.message);
        return;
    }
    const tgId = resolved.id;
    const admins = tc.getSubAdmins();
    const current = admins[flow.slot] ?? admins[String(flow.slot)];
    if (current && String(current) !== tgId) {
        await ctx.sock.sendMessage(ctx.chatId, { text:
            '🔒 এই Bot আগেই অন্য TG ID-তে bind আছে — বদলানো যাইবো না। Bot Owner-কে বলো।' },
            { quoted: ctx.message });
        pending.delete(flow.key); persist();
        return;
    }
    // Per-user limit (default 1): bind-er somoy check
    const mine = tc.slotsForSubAdmin(tgId, admins)
        .filter(sl => sl !== flow.slot);
    const ev = require('./subBotUserLimit').evaluateUserLimit({
        settings: tc.getSubBotUserLimitSettings(), userId: tgId, used: mine.length });
    if (!ev.canAdd) {
        await ctx.sock.sendMessage(ctx.chatId, { text:
            `🚫 এই TG ID-র Bot limit শেষ (${ev.used}/${ev.limit}) — bind হইলো না। ` +
            `Bot WhatsApp-এ চলবে, limit বাড়াইলে .pair bind <TG ID> দিয়া আবার bind করা যাইবো।` },
            { quoted: ctx.message });
        pending.delete(flow.key); persist();
        return;
    }
    tc.setSubAdmin(flow.slot, tgId);
    pending.delete(flow.key); persist();
    await sendButtons(ctx.sock, ctx.chatId,
        `✅ *Bind হইছে!*\n\n🆔 TG ID: ${tgId}\n` +
        `এখন Telegram control bot-এ /start দিলেই তোমার Bot control করতে পারবা।`,
        [{ text: '🎛️ Telegram Control খুলো', url: `https://t.me/${tgBotUsername()}?start=home` }],
        ctx.message);
}

const BUTTON_IDS = ['.pairresend', '.pairnumchange', '.paircancel', '.pairskip'];
const isPairButton = (t) => BUTTON_IDS.includes(String(t || '').trim().toLowerCase());

function flowFor(ctx) {
    const sk = senderKeyOf(ctx.senderCands);
    const key = keyOf(ctx.chatId, sk);
    let flow = pending.get(key);
    if (!flow) { // chat bodle gele sender diye khujo
        for (const v of pending.values()) if (v.senderKey === sk) { flow = v; break; }
    }
    if (flow && Date.now() - (flow.updatedAt || 0) > FLOW_TTL_MS && flow.stage !== 'tgid') {
        pending.delete(flow.key); persist(); return null;
    }
    if (flow) flow.sock = ctx.sock;
    return flow || null;
}
const hasPendingFor = (ctx) => Boolean(flowFor(ctx));

async function handleWaPair(ctx) {
    const text = String(ctx.rawText || '').trim();
    let low = text.toLowerCase();
    const sk = senderKeyOf(ctx.senderCands);
    let flow = flowFor(ctx);
    // Cancel sob stage-e sobar age (Msk live 2026-12-16 1:58 PM):
    // age Cancel check pending number answer-er pore chilo, tai
    // number stage-e Cancel/catalog trigger invalid number
    // hishebe dhora porto, cancel check porjonto pouchaito na.
    if (flow && /^(cancel|বাতিল)$/i.test(text)) low = '.paircancel';

    // Button tap
    if (isPairButton(low)) {
        if (!flow) return false;
        if (low === '.paircancel') {
            stopWatch(flow.key);
            if (flow.slot && flow.stage === 'code') {
                try { await (ctx.subBots || require('./subBots')).cancelSubBotPairing(flow.slot); } catch {}
            }
            pending.delete(flow.key); persist();
            await ctx.sock.sendMessage(ctx.chatId, { text: '❌ Pair বাতিল করা হইছে।' }, { quoted: ctx.message });
            return true;
        }
        if (low === '.pairskip') {
            if (flow.stage !== 'tgid') return true;
            pending.delete(flow.key); persist();
            await ctx.sock.sendMessage(ctx.chatId, { text:
                '⏭️ TG ID Skip করা হইছে — Bot WhatsApp-এই চলবে।\nপরে bind করতে: .pair bind <TG ID>' },
                { quoted: ctx.message });
            return true;
        }
        if (low === '.pairnumchange') {
            stopWatch(flow.key);
            if (flow.slot && flow.stage === 'code') {
                try { await (ctx.subBots || require('./subBots')).cancelSubBotPairing(flow.slot); } catch {}
            }
            flow.slot = null; flow.number = null;
            await askNumber(ctx, flow);
            return true;
        }
        if (low === '.pairresend') {
            if (flow.stage !== 'code' || !flow.slot) return true;
            const wait = RESEND_MS - (Date.now() - (flow.lastCodeAt || 0));
            if (wait > 0) {
                await ctx.sock.sendMessage(ctx.chatId, { text:
                    `⏳ Resend ${Math.ceil(wait / 1000)} second পর কাজ করবে — একই number-এ নতুন code আসবে।` },
                    { quoted: ctx.message });
                return true;
            }
            try {
                const r = await (ctx.subBots || require('./subBots')).resendSubBotCode(flow.slot);
                flow.lastCodeAt = Date.now(); flow.updatedAt = Date.now(); persist();
                await sendButtons(ctx.sock, ctx.chatId, codeText(flow, r.code), codeButtons(r.code), ctx.message);
                watchConnect(ctx, flow);
            } catch (e) {
                await ctx.sock.sendMessage(ctx.chatId, { text: `❌ Resend হয় নাই: ${e.message}` }, { quoted: ctx.message });
            }
            return true;
        }
        return true;
    }

    // .pair bind <tgid/@username> — pore bind (skip-er por)
    const bindM = /^\.pair\s+bind\s+(\S+)\s*$/i.exec(text);
    if (bindM) {
        const subBots = ctx.subBots || require('./subBots');
        const slot = subBots.findSlotByWaOwner?.(sk);
        if (!slot) {
            await ctx.sock.sendMessage(ctx.chatId, { text:
                '⚠️ তোমার pair করা Bot পাওয়া গেলো না। আগে .pair দিয়া Bot pair করো।' }, { quoted: ctx.message });
            return true;
        }
        await bindTg(ctx, { key: keyOf(ctx.chatId, sk), slot, senderKey: sk, chatId: ctx.chatId }, bindM[1]);
        return true;
    }

    // .pair [number] start
    const startM = /^\.pair(?:\s+(\+?[\d\s-]{7,20}))?\s*$/i.exec(text);
    if (startM) {
        if (flow) {
            await ctx.sock.sendMessage(ctx.chatId, { text:
                flow.stage === 'tgid' ? tgAskText()
                : flow.stage === 'code' ? '🔑 Pairing চলতাছে — উপরের code-টা WhatsApp-এ দাও। Resend / Number Change / Cancel button আছে।'
                : '🔗 Pair চলতাছে — তোমার WhatsApp number লিখো।' }, { quoted: ctx.message });
            if (flow.stage === 'tgid')
                await sendButtons(ctx.sock, ctx.chatId, tgAskText(), tgButtons(), ctx.message);
            return true;
        }
        // RAM slot agei check — jayga na thakle number chaibe na
        try {
            const ri = (ctx.subBots || require('./subBots')).ramInfo();
            if (ri.canAdd < 1) {
                await ctx.sock.sendMessage(ctx.chatId, { text:
                    `🚫 এখন জায়গা খালি নাই (${ri.current}/${ri.maxSubBots} Bot) — পরে আবার try করো।` },
                    { quoted: ctx.message });
                return true;
            }
        } catch {}
        flow = { key: keyOf(ctx.chatId, sk), chatId: ctx.chatId, senderKey: sk,
            stage: 'number', slot: null, number: null, sock: ctx.sock,
            createdAt: Date.now(), updatedAt: Date.now() };
        pending.set(flow.key, flow); persist();
        const num = (startM[1] || '').replace(/[^\d+]/g, '');
        if (num) await startCode(ctx, flow, num);
        else await askNumber(ctx, flow);
        return true;
    }

    // Pending answer (number / TG ID) — command na holei
    if (flow && !text.startsWith('.')) {
        if (flow.stage === 'number') {
            // Okkhorwala lekha (catalog trigger-er moto) pair step
            // atkabe na: flow batil hoiya lekha normal path-e jabe,
            // catalog ashbe. Shudhu digit-er bhul number-e warning.
            if (/[A-Za-z\u0980-\u09FF]/.test(text)) {
                stopWatch(flow.key);
                pending.delete(flow.key); persist();
                return false;
            }
            const num = text.replace(/[^\d+]/g, '');
            const { normalizeWhatsAppNumber, isValidWhatsAppNumber } = require('./phoneNumber');
            const digits = normalizeWhatsAppNumber(num);
            if (!digits || !isValidWhatsAppNumber(digits)) {
                await ctx.sock.sendMessage(ctx.chatId, { text:
                    '⚠️ সঠিক WhatsApp number লিখো (country code সহ, যেমন 8801XXXXXXXXX), নাইলে *Cancel* লিখো।' },
                    { quoted: ctx.message });
                return true;
            }
            await startCode(ctx, flow, digits);
            return true;
        }
        if (flow.stage === 'tgid') { await bindTg(ctx, flow, text); return true; }
        if (flow.stage === 'code') return false; // code opekkha, onno kotha choluk
    }
    return false;
}

module.exports = { handleWaPair, hasPendingFor, isPairButton, sendButtons,
    isCopyFallback, handleCopyFallback, sendCopyDiagnostic,
    resolveCopyTarget,
    tgBotUsername, tgIdDeepLink, resolveTgId, codeButtons, tgButtons,
    codeText, tgAskText, RESEND_MS, _pending: pending };
