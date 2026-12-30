/**
 * Mahiru Telegram control bot (owner only).
 * Polling getUpdates (no webhook needed on Wispbyte).
 * - /start /help /status /details /backup for the configured owner chat
 * - Send a Mahiru .json.gz backup file here to restore it (safety backup first)
 * Access model:
 * - Original owner (BACKUP_TG_CHAT_ID / TELEGRAM_ADMIN_ID): full control,
 *   only they can add/remove additional main-bot Telegram admins.
 * - Added Bot Admin: main+sub control + notices, but Owner commands
 *   (lib/telegramRoles) are hidden AND denied — Owner/Admin alada.
 * - Sub-Bot Admin (global list, owner-added): controls ALL sub-bots, NOT main.
 * - Sub-bot owner (creator of / assigned to one sub-bot): DM only,
 *   sees/controls ONLY their own sub-bot(s); can pair/add their own.
 * - Anyone else DMing: limited welcome menu, can add their own sub-bot,
 *   sees no sub-bots and no main-bot data. Group/channel strangers: ignored.
 * Locked attempts are denied + logged (throttled).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const PROCESS_STARTED_AT = Date.now();
const settings = require('../settings');
const { normalizeWhatsAppNumber, isValidWhatsAppNumber, maskWhatsAppNumber } = require('./phoneNumber');
// Bangla guidance shown whenever a typed pairing number is rejected.
// Examples are format-only; the owner's number is only ever echoed masked.
const numberFormatHelp = (raw) => {
    const masked = maskWhatsAppNumber(raw);
    return '❌ নাম্বারটা ঠিকমতো বুঝতে পারি নাই' + (masked ? ` (পাইছি: ${masked})` : '') + '।\n' +
        'এই format-গুলার যেকোনো একটায় দাও:\n' +
        '• 01XXXXXXXXX\n• +8801XXXXXXXXX\n• 8801XXXXXXXXX\n' +
        'Space/dash থাকলেও চলবে, বাংলা সংখ্যায় (০১৭…) দিলেও চলবে। আবার লিখে পাঠাও।';
};
const { sendWithAck } = require('./waAck');
const flowCard = require('./flowCard');
const { sanitizeTelegramBody, sanitizeTelegramForm, truncateGraphemes } = require('./utf8Safe');
const { premiumBody, premiumHtml, premiumKeyboard, setPremiumEligible, getPremiumEligible, getPremiumEligibleAt, setAdminPremium, getAdminPremium, premiumRenderEnabled, setRenderMode, getRenderMode, getRenderModeAt, effectiveRenderMode, styleKeyboard, stripStyleKeyboard, hasButtonStyle, buttonStyle } = require('./premiumEmoji');
const { formatDhaka, formatDhakaTime } = require('./timeFormat');
const { isOwnerOnlyAction, isOwnerOnlyPendingKind, filterCatsForOwner } = require('./telegramRoles');
const subBind = require('./subBind');
// Central loading format (Msk 2026-12-23): WhatsApp main/sub-er
// sathe ek-i renderer, alada bar na.
const { loadingText: centralLoadingText } = require('./loadingCard');
const mainTransfer = require('./mainTransfer');

const ROOT = path.resolve(__dirname, '..');
// Restart exit: hosts do not auto-restart a clean process.exit, so the
// default spawns a replacement process first (lib/selfRestart). Tests
// inject deps.exitProcess to observe instead of really restarting.
const restartExit = (deps, reason) => deps?.exitProcess || ((code) => {
    if (code === 0) { try { require('./selfRestart').selfRestart({ reason }); return; } catch {} }
    setTimeout(() => process.exit(code), 500);
});
try { require('./localData').resolveLocalDataFile(path.join(ROOT, 'data', 'antibot.json')); } catch {}
const STATE_DIR = path.join(ROOT, '.mahiru-backup');
const STATE_FILE = path.join(STATE_DIR, 'telegram-state.json');
const MAX_RESTORE_BYTES = 20 * 1024 * 1024; // Telegram Bot API getFile download limit (upload 50 MB)
// Part jora deya boro file ekhane thake; fake file_id 'joined:<id>'
// diye porer dhap (restore confirm / WhatsApp send) asol buffer pay.
const joinedPartBuffers = new Map();
function stashJoinedBuffer(buffer) {
    const id = 'joined:' + require('crypto').randomUUID();
    joinedPartBuffers.set(id, { buffer, at: Date.now() });
    for (const [k, v] of joinedPartBuffers) if (Date.now() - v.at > 3600000) joinedPartBuffers.delete(k);
    return id;
}
async function downloadTgFileBuffer(fetchImpl, token, fileId) {
    const joined = joinedPartBuffers.get(String(fileId || ''));
    if (joined) return joined.buffer;
    let file;
    try { file = await tgApi(fetchImpl, token, 'getFile', { file_id: fileId }); }
    catch (e) {
        // 20 MB-er boro file getFile-e ashe na; MTProto diye namano hoy
        // jate ek file-er boro backup restore-o hoy (Msk 2026-12-25).
        const mtBuf = await require('./mtprotoSend').downloadFileMtproto({ token, fileId });
        if (mtBuf) return mtBuf;
        throw e;
    }
    const res = await fetchImpl(`https://api.telegram.org/file/bot${token}/${file.file_path}`, { signal: AbortSignal.timeout(120000) });
    if (!res.ok) throw new Error(`File download HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
}

let started = false;
let pendingBroadcast = null;
const mediaGroupCollectors = new Map(); // sender:media_group_id -> album being collected
let pendingInput = null; // {kind}
let lastGroupList = [];
let lastOwnerList = [];
let lastSudoList = [];
let lastUserPick = []; // [{digits,label}] for inline pickers
let lastChatIds = []; // chatIds in last shown chat-list order (callback index)
let lastWaGroups = [];
let lastWaMembers = [];
let lastWaChatIds = [];
let lastXChats = [];
let lastXGroups = [];
let lastXMsgs = [];
let lastXContacts = [];
let activeSubSlot = null; // Telegram control context: null=main bot, N=sub-bot slot
let navStack = []; // rendered-screen snapshots for ⬅️ Back (previous screen)
let navCurrent = null;
let pairingInfo = { code: null, qr: null, registered: null, updatedAt: 0, number: null };
// Tap-to-copy pairing code: <code> renders monospace in Telegram, tapping it copies.
// copy_text inline button (Bot API) copies on tap; stripped+retried if unsupported.
const escCode = (t) => String(t || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// Reply quote (Msk 2026-12-14): reply screen-er upore original message
// (sender + text/media+caption), sent confirm-eo same quote thake, jate
// bujha jay kon message-e reply gelo. Long quote rich partial-first
// details-e jay (richFromText), chhoto quote direct. Quote kokhono
// auto-delete hoy na — Telegram confirm + WhatsApp quoted reply +
// inbox confirmation record-e permanent thake (Msk 2026-12-14).
const REPLY_MEDIA_LABELS = { image: '📷 Photo', video: '🎥 Video', voice: '🎙️ Voice', audio: '🎵 Audio', sticker: '🏷️ Sticker', document: '📄 Document', animation: '🎬 Animation' };
const replyQuoteOf = (item = {}) => ({
    senderName: String(item.senderName || item.name || (item.fromMe ? 'Me' : 'WhatsApp User')).slice(0, 80),
    text: String(item.text || item.caption || item.preview || '').slice(0, 1000),
    type: String(item.type || item.mediaType || ''), fromMe: Boolean(item.fromMe)
});
const replyQuoteLines = (item) => {
    if (!item) return [];
    const q = replyQuoteOf(item);
    const label = REPLY_MEDIA_LABELS[q.type];
    const preview = label ? label + (q.text && q.text !== label ? ' — ' + q.text : '') : (q.text || '(media)');
    return [`↩️ Reply — ${escCode(q.senderName)}`,
        ...preview.split('\n').map(l => '❝ ' + escCode(l))];
};
const replyQuoteText = (item) => replyQuoteLines(item).join('\n');
const withReplyQuote = (heading, item, rest = '') =>
    [heading, replyQuoteText(item), rest].filter(Boolean).join('\n');
const pairingCodeText = (code) => `<code>${escCode(String(code||'').replace(/-/g,''))}</code>`;
// Owner 2026-12-13: code message must show which number the code was
// sent for. Shown only in owner Telegram; never logged.
const pairingNumberLine = (number) => {
    const d = String(number || '').replace(/\D/g, '');
    return d.length >= 7 ? `📱 Number: •••${d.slice(-2)}\nএই number-এর WhatsApp-এই code-ta দাও, অন্য number-এ কাজ করবে না.` : '';
};
// Connected-bot number display (owner Telegram only, Msk 2026-12-13
// 17:27): whichever bot is connected (main or sub) shows ITS OWN number,
// separately labeled; disconnected bots show no number. Number comes
// only from authenticated creds.me/sock.user (lib/waAuth), never from a
// saved/typed pairing number, and never goes to WhatsApp messages/logs.
const { botNumberLine, formatBotNumber, isWaAuthenticated } = require('./waAuth');
// Connected number ONLY on the Bot Owner's own screen (Msk 2026-12-14):
// normal user / Bot Admin / Sub-Bot Admin screen-e number na, shudhu
// Connected status. tgSessionIsOwner is set per update; notice paths
// pass showNumber explicitly per recipient.
const stripBotNumber = (text) => String(text || '')
    .replace(/[ \t]*—[ \t]*(?:\+?\d[\d\s-]{8,}\d|•••\d{2})/g, '')
    .replace(/^.*\b(?:Main Bot|Sub-Bot \d+|.+?) Number: (?:\+?\d|•••).*$/gm, '')
    .replace(/https:\/\/wa\.me\/\d+/g, 'https://wa.me/')
    .replace(/\n{3,}/g, '\n\n');
const subBotNumberLine = (b, showNumber = tgSessionIsOwner) => {
    const mode = b?.mode || (b?.status === 'off' ? 'off' : 'on');
    // Main/sub alada bujhte label-e (Sub-Bot) thakbei (2026-12-26).
    const label = subLabel(b?.slot).includes('Sub-Bot') ? subLabel(b?.slot) : subLabel(b?.slot) + ' (Sub-Bot)';
    if (mode === 'off') return `📱 ${label}: Full OFF 🔴 (session সংরক্ষিত আছে)`;
    if (mode === 'silent') return b?.connected
        ? `📱 ${label}: Silent ON 🔇${showNumber && b?.connectedNumber ? ' — ' + formatBotNumber(b.connectedNumber) : ''} (connected, normal silence — owner command চলবে)`
        : `📱 ${label}: Silent ON 🔇 (not connected ❌)`;
    return b?.connected
        ? `📱 ${label}: Connected ✅${showNumber && b?.connectedNumber ? ' — ' + formatBotNumber(b.connectedNumber) : ''}`
        : `📱 ${label}: Not connected ❌`;
};
const botLineForViewer = (label, sock, showNumber = tgSessionIsOwner) => {
    const line = botNumberLine(label, sock);
    return showNumber ? line : stripBotNumber(line);
};
const mainBotLine = (mainSock, showNumber = tgSessionIsOwner) => {
    try {
        const mode = require('./mainBotPower').getMode();
        if (mode === 'off') return '📱 Main Bot: Full OFF 🔴 (session সংরক্ষিত আছে)';
        if (mode === 'silent') return '📱 Main Bot: Silent ON 🔇 (connected, normal silence — owner command চলবে)';
    } catch {}
    return botLineForViewer('Main Bot', mainSock, showNumber);
};
const allBotNumberLines = (mainSock, subList, showNumber = tgSessionIsOwner) => [
    mainBotLine(mainSock, showNumber),
    ...((subList || []).filter(b => b && b.status !== 'empty').map(b => subBotNumberLine(b, showNumber)))
];
// /start pairing prompt (Msk 2026-12-14 17:57): bot connect na thakle
// ba log out hoye gele /start-ei pairing korte bolbe (Pair button
// upore). Connected thakle kichu chaibe na. Silent ON / Full OFF
// iccha kore off — tokhon pairing chaibe na, mode-i dekhabe.
const mainNeedsPairing = (mainSock) => {
    try { if (require('./mainBotPower').getMode() !== 'on') return false; } catch {}
    return !isWaAuthenticated(mainSock);
};
// Raw entry status 'connected' alone is never login (other-ID false
// login, Msk 2026-12-14 20:15): only b.connected (socket open +
// registered, lib/waAuth) may read Connected; anything else pairing.
const subStatusLabel = (b) => b?.connected ? 'Connected ✅'
    : (b?.status === 'connected' ? 'pairing' : (b?.status || 'offline'));
const subNeedsPairing = (b) => {
    if (!b || b.status === 'empty') return false;
    const mode = b.mode || (b.status === 'off' ? 'off' : 'on');
    return mode === 'on' && !b.connected;
};
const PAIRING_PROMPT_MAIN = '🔑 Bot connect নাই — Pair button চাপ দিয়ে pairing করতে হবে।';
const pairingPromptSub = (label) => `🔑 ${label} connect নাই — reconnect না হলে আবার pairing করতে হবে।`;
// Prompt heading-er thik niche, jate status card-er heading +
// partial/details structure na bhange.
const withPairingPrompt = (text, prompt) => {
    const lines = String(text || '').split('\n');
    return [lines[0], prompt, ...lines.slice(1)].join('\n');
};
const pairingFailureText = (e, number) => {
    const m = String(e?.message || e || '');
    const num = pairingNumberLine(number);
    if (/bad-request|403|429|401|restricted|restriction|rate|spam|blocked/i.test(m))
        return `❌ Pairing code WhatsApp accept করে নাই — account restriction / rate-limit থাকতে পারে, ba number-এ linked-device pairing এখন বন্ধ.\n${num}\nRestriction থাকলে উঠার আগে bar bar try করো না, account-এর ক্ষতি হতে পারে. Restriction উঠলে Resend চাপ দিয়ে নতুন code নাও (পুরানো code ar কাজ করবে না).`;
    if (/timeout|408|expired|expire/i.test(m))
        return `❌ Pairing code-এর সময় শেষ / WhatsApp response দেয় নাই — code-ta expire হয়ে গেছে.\n${num}\n30 second por Resend চাপ দিয়ে নতুন code নাও, পুরানো code ar কাজ করবে না.`;
    if (/invalid|wrong|number/i.test(m))
        return `❌ Number-ta ঠিক মনে হচ্ছে না — যে WhatsApp number দিয়ে pair করবা, ঠিক ওই number-তাই দাও.\n${num}\nEdit Number চাপ দিয়ে number check করে আবার দাও.`;
    return `❌ Pairing code generate failed: ${m.slice(0,200)}\n${num}\nএকটু wait করে Resend চাপ দাও (পুরানো code ar কাজ করবে না), না হলে Edit Number দিয়ে number check করো.`;
};
// Bot Owner tag: visible text stays @username only, tap opens the
// owner's Telegram profile (https://t.me/<username>).
const OWNER_TG_USERNAME = String(settings.ownerUsername || 'MSKBro0').replace(/^@+/, '').replace(/[^A-Za-z0-9_]/g, '');
const ownerTagLinkHtml = () => OWNER_TG_USERNAME
    ? `<a href="https://t.me/${OWNER_TG_USERNAME}">@${OWNER_TG_USERNAME}</a>` : 'Bot Owner';
const isBotOwnerPerson = (person = {}) => {
    const digits = (v) => String(v || '').replace(/\D/g, '');
    const ownerPhone = digits(settings.ownerNumber || settings.botOwnerNumber);
    if (ownerPhone && digits(person.phone) === ownerPhone) return true;
    const ownerLid = String(settings.botOwnerLid || '').trim().toLowerCase();
    if (ownerLid && String(person.lid || person.jid || '').trim().toLowerCase() === ownerLid) return true;
    const name = String(person.name || '').trim().replace(/^@+/, '').toLowerCase();
    return !!name && [OWNER_TG_USERNAME, settings.ownerDisplayName, settings.botOwner]
        .filter(Boolean).map(v => String(v).trim().replace(/^@+/, '').toLowerCase()).includes(name);
};
// Rich Messages (Bot API 10.1+, Msk 2026-12-13): structured heading +
// list/table screens via sendRichMessage / editMessageText rich_message /
// editEphemeralMessageText rich_message. InputRichMessage takes exactly
// one of html/markdown/blocks; we use html (h1-h6, p, ul/ol, table, hr,
// footer, tg-emoji all supported) with skip_entity_detection so names /
// previews never auto-link. Every user-generated string is escaped here;
// the only markup restored is our own <code> and https links we built
// (wa.me person links + channel report preview text_link/plain URL).
// Limits: 32768 chars / 500 blocks / 50 media -- builders cap well below.
// Notice-er raw lekha kokhono owner-ke dekhabe na (Msk 2026-12-20):
// central shared cleaner lib/noticeText — rich, plain fallback,
// classic caption, backup/apitest/update notice sob path-ei.
const { cleanNoticeText } = require('./noticeText');
const richInline = (t) => escCode(String(t || '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'))
    .replace(/&lt;code&gt;/g, '<code>').replace(/&lt;\/code&gt;/g, '</code>')
    .replace(/&lt;a href=&quot;(https:\/\/[^\s"&<>]+)&quot;&gt;/g, '<a href="$1">')
    .replace(/&lt;a href="(https:\/\/[^\s"<>]+)"&gt;/g, '<a href="$1">')
    .replace(/&lt;\/a&gt;/g, '</a>');
// Full-width card (Msk 2026-12-17 live screenshot): status card bubble
// ordhek width, dan dike faka, niche button full width. Telegram bubble
// width sobcheye lomba line onujayi hoy, tai central rich builder-e
// heading-er niche ekta lomba divider line thake — card button row-er
// soman width-er kachakachi jay. CENTRAL system: richFromText (sob
// send()/notice screen) + richListHtml (list/help screen) — notun
// command/screen banaleo auto full width pabe, alada kore kichu korte
// hobe na. Chhoto screen-e line-ta wrap hoy, lekha kata/overflow hoy na.
// Sotorko: asol width Telegram client thik kore, eta kachakachi ney.
const RICH_FULL_WIDTH_LINE = '─'.repeat(40);
// Separator wrap fix (Msk 2026-12-18 live check): 40-char line chhoto
// screen-e lomba line + chhoto dwitiyo line-e venge jeto. Rich card-e
// asol full-width divider (<hr>) — ek line-ei thake, wrap hoy na.
const richWidthHtml = () => '<hr>';
const richListHtml = (title, sections) => {
    let html = `<h2>${richInline(title)}</h2>` + richWidthHtml();
    for (const sec of sections || []) {
        if (sec.heading) html += `<h3>${richInline(sec.heading)}</h3>`;
        if (sec.text) html += `<p>${richInline(sec.text)}</p>`;
        const items = (sec.items || []).slice(0, 60);
        if (items.length) html += '<ul>' + items.map(i => `<li>${richInline(i)}</li>`).join('') + '</ul>';
        const rows = (sec.rows || []).slice(0, 60);
        if (rows.length) html += '<table bordered striped compact>' + rows.map(r =>
            `<tr><td>${richInline(r[0])}</td><td>${richInline(r[1])}</td></tr>`).join('') + '</table>';
    }
    return html.slice(0, 30000);
};
// Generic structured-screen converter: first line = heading, "Label: value"
// lines = table, "1. item" = ordered list, other lines = bullet list /
// paragraph. Plain fallback text stays the source of truth for nav/back.
const RICH_FOOTER = '';
// Filler lines deleted (Msk 2026-12-13): only main content, everywhere.
const FILLER_RE = /^(Bot:\s*.*Screen:.*|Main Bot-er status niche sundor kore sajano ache\.|Category select koro, Back dile ager screen-e firbe\.|⬅️?\s*Back\s*=\s*আগের screen.*|Nicher button diye .* manage koro:?|Abar pair korte hobe — nicher button.*|Button tap korle .* (toggle|ON\/OFF) hobe.*|Custom option delete korte niche .* button tap koro\.|⚠️ Mode change \/ Re-pair mane .* Ekhon kichu change hocche na\.|Sure hole Confirm chap dao\.|♻️ Uporer file-ta restore korte .* button tap koro.*|🤖 Button tap koro — type lagbe na:?|নিচের button দিয়ে .* করো।|Ei number-er WhatsApp-ei code-ta dao, onno number-e kaj korbe na\.|\/details — same as \/status|Button menu: \/start|🤖 Sub-Bot \d+( \(.*\))? control|Main bot alada session-e chole\.|Auto-reconnect chesta cholche\.|⚙️ Chat Actions — button tap koro:|🎨 Sticker ready! .*button tap koro:|✅ Export file upore pathano hoise\.)$/;
// Direction/instruction filler only (Msk 2026-12-13): delete the clause,
// keep full main content beautifully arranged — never over-shorten data.
const FILLER_CLAUSES = [
    [/ ?\(code-e tap korlei copy hobe\)/g, ''],
    [/\n?Connected hole ei message-tai edit hoye ✅ Connected dekhabe\./g, ''],
    [/,? ?(chat )?context ধরে রাখছি/g, ''], [/Context ধরে রাখছি, /g, ''],
    [/ ?Context dhore rakhsi\./g, ''], [/ ?WhatsApp-এ check করো।/g, ''],
    [/ ?Button tap koro:$/gm, ''], [/ ?\(tap = (toggle|done\/undone)\)/g, ''],
    [/, auto list/g, ''], [/ \(stored message-e\)/g, ''],
    [/ \(shudhu name, value na\)/g, ''],
    [/ ?— number deyar age kono (pairing )?code (asbe|hobe) na(, QR-o asbe na)?\.?/g, ''],
    [/\.? ?Number deyar age kono pairing code asbe na\./g, ''],
    [/ ?\(caption(-o| dile caption-o) ekshathe jabe\)/g, ''],
    [/ ?\(caption দিলে caption-ও একসাথে যাবে\)/g, ''], [/ ?\(caption-ও একসাথে যাবে\)/g, ''],
    [/, ba preset (option|button) (tap|use) koro:/g, ':'],
    [/, অথবা preset (option-এ tap|button ব্যবহার) করো:/g, ':'],
    [/ \(No slot available\)/g, ''], [/ \(reject hole rollback possible\)/g, ''],
    [/, remove korar kichu nai/g, ''], [/ \(quoted reply hobe\)/g, ''],
];
const stripFiller = (text) => {
    let t = String(text || '');
    for (const [re, rep] of FILLER_CLAUSES) t = t.replace(re, rep);
    return t.split('\n')
        .filter(l => !FILLER_RE.test(l.replace(/<[^>]+>/g, '').trim()))
        .join('\n').replace(/\n{3,}/g, '\n\n');
};
// Toggle/state screens (Msk 2026-12-14): top text lists every toggle
// ON/OFF; tapping a toggle re-renders through send() which edits the
// same message in place. Central: derived from the keyboard's own
// "Label: ON ✅ / OFF ❌" buttons, so no toggle screen is missed.
const toggleStateLines = (keyboard) => {
    const out = [];
    for (const row of keyboard?.inline_keyboard || []) {
        for (const btn of row || []) {
            const m = /^(?:(\d+)\.\s*)?(.+?):\s*(ON|OFF)\s*(✅|❌)?\s*$/.exec(String(btn?.text || '').trim());
            if (m) out.push({ serial: m[1] ? Number(m[1]) : out.length + 1, label: m[2].trim(), state: m[3] });
        }
    }
    return out;
};
const withToggleStateList = (text, keyboard) => {
    const states = toggleStateLines(keyboard);
    if (!states.length) return text;
    const plain = String(text || '').replace(/<[^>]+>/g, '');
    const missing = states.filter(s => !new RegExp(s.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[^\\n]*\\b' + s.state + '\\b').test(plain));
    if (!missing.length) return text;
    const lines = missing.map(s => `${s.serial}. ${s.label} — ${s.state} ${s.state === 'ON' ? '✅' : '❌'}`);
    const parts = String(text || '').split('\n');
    const head = parts[0] || '';
    const rest = parts.slice(1).join('\n').replace(/^\n+/, '');
    return [head, ...lines, ...(rest ? ['', rest] : [])].join('\n');
};
// Native details/summary (Msk screenshot 2026-12-13): collapsed row looks
// like a button (⌄ 📜 Group Rules) but is NOT a button — click the row
// itself expands full arranged sections in place, click again collapses.
const detailsHtml = (summary, innerHtml, open) =>
    `<details${open ? ' open' : ''}><summary>${richInline(summary)}</summary>${innerHtml}</details>`;
const isLongText = (text) => { const t = String(text || '').replace(/<[^>]+>/g, '');
    return t.length > 700 || t.split('\n').filter(l => l.trim()).length > 12; };
const richFromText = (text, opts = {}) => {
    text = cleanNoticeText(text);
    let lines = stripFiller(text).split('\n').map(l => l.trimEnd());
    // Single long paragraph (e.g. Sub-Bot RAM warning) -> heading + bullets,
    // never one giant plain-looking heading (Msk screenshot 2026-12-13).
    const nonEmpty = lines.filter(l => l.trim());
    if (nonEmpty.length === 1 && nonEmpty[0].trim().length > 70) {
        const t = nonEmpty[0].trim();
        const cut = t.indexOf(':');
        // Word boundary-te kata (Msk screenshot 2026-12-15): majhkhane
        // 'Prize' -> 'P' / 'rize' hoiya jeto. Sentence/space boundary
        // dhore heading chhoto, baki bullet-e.
        let splitAt = cut > 8 && cut < 60 ? cut + 1 : 0;
        if (!splitAt) {
            const sent = Math.max(t.lastIndexOf('।', 60), t.lastIndexOf('. ', 60));
            splitAt = sent > 8 ? sent + 1 : t.lastIndexOf(' ', 60);
            if (splitAt < 8) splitAt = t.indexOf(' ', 40);
            if (splitAt < 8) splitAt = 60;
        }
        const title = t.slice(0, splitAt).trim();
        const rest = t.slice(splitAt).trim();
        lines = [title, ...rest.split(/;\s*|\.\s+/).map(x => x.trim()).filter(Boolean)];
    }
    const first = lines.findIndex(l => l.trim());
    if (first < 0) return null;
    const headHtml = `<h2>${richInline(lines[first].trim())}</h2>` + richWidthHtml();
    // Partial-first (Msk 2026-12-13 23:39): first 3-6 lines visible, then
    // details row expands the rest. Blocks keep line counts + split fn.
    const blocks = [];
    let table = [], list = [], ordered = [];
    const tableHtml = rows => '<table bordered striped compact>' + rows.map(r =>
        `<tr><td>${richInline(r[0])}</td><td>${richInline(r[1])}</td></tr>`).join('') + '</table>';
    const listHtml = (tag, items) => `<${tag}>` + items.map(i => `<li>${richInline(i)}</li>`).join('') + `</${tag}>`;
    const flush = () => {
        if (table.length) { const rows=[...table]; blocks.push({html:tableHtml(rows),lines:rows.length,split:n=>[tableHtml(rows.slice(0,n)),tableHtml(rows.slice(n))]}); }
        if (ordered.length) { const it=[...ordered]; blocks.push({html:listHtml('ol',it),lines:it.length,split:n=>[listHtml('ol',it.slice(0,n)),listHtml('ol',it.slice(n))]}); }
        if (list.length) { const it=[...list]; blocks.push({html:listHtml('ul',it),lines:it.length,split:n=>[listHtml('ul',it.slice(0,n)),listHtml('ul',it.slice(n))]}); }
        table = []; list = []; ordered = [];
    };
    for (const raw of lines.slice(first + 1)) {
        const line = raw.trim();
        if (!line) { flush(); continue; }
        const num = line.match(/^\d+[.)]\s+(.+)$/);
        const kvRaw = line.match(/^([^:：]{2,42})[:：]\s*(.+)$/);
        // Time colon (1:36) is not a label separator — splitting there
        // broke the hour across table cells (Msk screenshot 2026-12-14).
        const kv = kvRaw && !/https?:\/\//.test(line) && !/<a\s/i.test(line) && !(/[0-9\u09E6-\u09EF]$/.test(kvRaw[1].trim()) && /^[0-9\u09E6-\u09EF]/.test(kvRaw[2].trim())) ? kvRaw : null;
        if (num && !/https?:/.test(line)) { if (table.length || list.length) flush(); ordered.push(num[1]); }
        else if (kv && !/https?:\/\//.test(kv[1])) { if (list.length || ordered.length) flush(); table.push([kv[1], kv[2]]); }
        else if (/^(—|--|Note:|Footer:)/.test(line)) { flush(); blocks.push({html:`<footer>${richInline(line.replace(/^(—|--|Note:|Footer:)\s*/, ''))}</footer>`,lines:1}); }
        else if (line.length > 180) { flush(); blocks.push({html:`<p>${richInline(line)}</p>`,lines:1}); }
        else { if (table.length || ordered.length) flush(); list.push(line); }
        if (blocks.reduce((a,b)=>a+b.html.length,0) > 28000) break;
    }
    flush();
    let html = headHtml + blocks.map(b => b.html).join('');
    if (!opts.noDetails && isLongText(text) && blocks.length) {
        // Visible partial: full screen jure (~18 line), tarpor Show more row;
        // /start status = Connection + Mode (incl. Chatbot Group/Inbox
        // ON/OFF, Msk 2026-12-15), details = System/Bot Info/Backup.
        const target = /Status/.test(lines[first]) ? 8 : 18; // full screen partial, tarpor Show more row (Msk 2026-12-16); Status card+button-ei full screen
        let seen = 0, cut = 0, partial = '', rest = '';
        while (cut < blocks.length && seen < target) {
            const b = blocks[cut], left = blocks.length - cut - 1;
            if (seen + b.lines > target + 1 && b.split) {
                const n = Math.max(1, target - seen);
                if (n < b.lines) { const [a, z] = b.split(n); partial += a; rest = z + blocks.slice(cut + 1).map(x => x.html).join(''); cut = blocks.length; break; }
            }
            if (!left && seen) break; // keep something inside details
            partial += b.html; seen += b.lines; cut++;
        }
        if (!rest) rest = blocks.slice(cut).map(b => b.html).join('');
        const title = lines[first].trim();
        const summary = /Status/.test(title) ? '📊 Full Status' : '📋 Full Details'; // dropdown row (Msk screenshot)
        if (partial && rest) html = headHtml + partial + detailsHtml(summary, rest, opts.open);
    }
    return html.slice(0, 30000);
};
// Notice/reply card (Msk 2026-12-13): EVERY Telegram reply/notice/message
// is flow+rich style — big heading, bold intro, section bullets, links,
// footer note; edit-in-place where a message id exists, plain fallback.
const richCaptionHtml = (caption) => {
    const lines = stripFiller(cleanNoticeText(caption)).split('\n').map(l => l.trimEnd()).filter((l,i,a)=>l.trim()||i<a.length-1);
    if (!lines.length) return '';
    const out = [`<b>${richInline(lines[0].trim())}</b>`, '<hr>'];
    for (const raw of lines.slice(1)) {
        const line = raw.trim(); if (!line) continue;
        const kvRaw = line.match(/^([^:：]{2,42})[:：]\s*(.+)$/);
        // Time colon (1:36) is not a label separator — splitting there
        // broke the hour across table cells (Msk screenshot 2026-12-14).
        const kv = kvRaw && !/https?:\/\//.test(line) && !/<a\s/i.test(line) && !(/[0-9\u09E6-\u09EF]$/.test(kvRaw[1].trim()) && /^[0-9\u09E6-\u09EF]/.test(kvRaw[2].trim())) ? kvRaw : null;
        if (/^(—|--|Note:|Footer:)/.test(line)) out.push(`<i>${richInline(line.replace(/^(—|--|Note:|Footer:)\s*/, ''))}</i>`);
        else if (kv && !/https?:\/\//.test(kv[1])) out.push(`• <b>${richInline(kv[1])}:</b> ${richInline(kv[2])}`);
        else out.push(`• ${richInline(line)}`);
    }

    return out.join('\n').slice(0, 1000);
};
const noticeKeyboard = (keyboard) => keyboard?.inline_keyboard?.length ? keyboard
    : { inline_keyboard: [[{ text: '📊 Status', callback_data: 'status' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] };

// In-card real buttons (Msk 2026-12-18, watchdog-e live-confirmed style):
// rich card-er BHITORE asol coloring button, card-er niche alada
// inline keyboard na, text/link akareo na. Official Bot API rich
// syntax: <tg-button-row><tg-button type="callback_data"
// style="primary|success|danger" data="...">Label</tg-button></tg-button-row>
// (url / copy_text type-o ache). Click callback_query-i pathay, tai
// ager handler/edit-in-place/Back/category sob ek-i thake. CENTRAL:
// sendRaw rich path + sendRichNotice/editRichNotice + sendRichMedia —
// main/sub/notun screen sob auto pabe. Rich reject hole plain fallback-e
// ager inline keyboard-i jabe, button kokhono harabe na.
const richAttr = (v) => escCode(v).replace(/"/g, '&quot;');
// Button label kata bondho (Msk 2026-12-18 live check): lomba label
// ek row-te chapachapi hole Telegram label kete dey ("Admi…", "Sub-…").
// Tai card-er bhitore row label-er doirgho onujayi venge sajano hoy —
// Admin/Sub-Bot Mode ek row, Normal User Mode alada row, lomba
// category button alada row. Callback/style/Back oporibortito.
const richButtonRows = (rows) => {
    const out = [];
    for (const row of rows) {
        const btns = (Array.isArray(row) ? row : []).filter(btn => btn?.text);
        let cur = [], width = 0;
        for (const btn of btns) {
            const w = [...String(btn.text)].length + 2;
            if (cur.length && width + w > 32) { out.push(cur); cur = []; width = 0; }
            cur.push(btn); width += w;
        }
        if (cur.length) out.push(cur);
    }
    return out;
};
const richButtonsHtml = (keyboard) => {
    const paired = pairSerialKeyboard(keyboard)?.inline_keyboard;
    if (!Array.isArray(paired) || !paired.length) return '';
    const rows = richButtonRows(paired);
    const out = [];
    rows.forEach((row, r) => {
        const btns = (Array.isArray(row) ? row : []).map((btn, c) => {
            if (!btn?.text) return '';
            const style = buttonStyle(btn, r, c, row.length);
            const st = style ? ` style="${style}"` : '';
            const label = richInline(btn.text);
            if (btn.callback_data) return `<tg-button type="callback_data"${st} data="${richAttr(btn.callback_data)}">${label}</tg-button>`;
            if (btn.url) return `<tg-button type="url"${st} data="${richAttr(btn.url)}">${label}</tg-button>`;
            if (btn.copy_text?.text) return `<tg-button type="copy_text"${st} data="${richAttr(btn.copy_text.text)}">${label}</tg-button>`;
            return '';
        }).filter(Boolean);
        if (btns.length) out.push(`<tg-button-row>${btns.join('')}</tg-button-row>`);
    });
    return out.join('');
};
// Previous-choice tag (Msk video style): button click-e porer screen-er
// upore ager pochondo tag hishebe. Callback theke label paoa jay na
// sobsomoy, tai navCurrent screen-e oi callback-er button label khuje.
const choiceTagHtml = (label) => label ? `<p>🏷️ ${richInline(label)}</p>` : '';

// Raw HTML kokhono owner-ke dekhabe na (Msk screenshot 2026-12-19
// raat 12:00 daily backup): rich reject hole fallback plain text —
// rich-only tag (h2/hr/ul/table/figure/tg-button) strip, entity decode.
const plainTextFromHtml = (text) => String(text || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:h[1-6]|p|li|tr|figure|figcaption|footer|details|summary)>/gi, '\n')
    .replace(/<hr\s*\/?>/gi, '\n')
    .replace(/<a href="[^"]*">([^<]*)<\/a>/gi, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n').trim();
const RICH_ONLY_TAG = /<\/?(?:h[1-6]|hr|ul|ol|li|table|tr|td|figure|figcaption|footer|details|summary|tg-button|tg-button-row)\b/i;
async function sendRichNotice(fetchImpl, token, chatId, text, keyboard) {
    const kb = noticeKeyboard(keyboard);
    const richHtml = richFromText(text);
    if (richHtml) {
        try { return await tgApi(fetchImpl, token, 'sendRichMessage', { chat_id: chatId, rich_message: { html: (richHtml + richButtonsHtml(kb)).slice(0, 30000), skip_entity_detection: true } }); }
        catch (e) { if (/message is not modified/i.test(e.message)) return null; }
    }
    text = cleanNoticeText(RICH_ONLY_TAG.test(String(text)) ? plainTextFromHtml(text) : text);
    const isHtml = /<a href=|<code>|&(?:amp|lt|gt);/.test(String(text));
    return tgApi(fetchImpl, token, 'sendMessage', { chat_id: chatId, text, ...(isHtml ? { parse_mode: 'HTML', disable_web_page_preview: true } : {}), reply_markup: kb });
}
async function editRichNotice(fetchImpl, token, chatId, messageId, text, keyboard) {
    const kb = noticeKeyboard(keyboard);
    const richHtml = richFromText(text);
    if (richHtml) {
        try { return await tgApi(fetchImpl, token, 'editMessageText', { chat_id: chatId, message_id: messageId, rich_message: { html: (richHtml + richButtonsHtml(kb)).slice(0, 30000), skip_entity_detection: true } }); }
        catch (e) { if (/message is not modified/i.test(e.message)) return null; }
    }
    text = cleanNoticeText(RICH_ONLY_TAG.test(String(text)) ? plainTextFromHtml(text) : text);
    const isHtml = /<a href=|<code>|&(?:amp|lt|gt);/.test(String(text));
    return tgApi(fetchImpl, token, 'editMessageText', { chat_id: chatId, message_id: messageId, text, ...(isHtml ? { parse_mode: 'HTML', disable_web_page_preview: true } : {}), reply_markup: kb });
}

// Media INSIDE the rich card (Msk pic 2026-12-13): sendRichMessage with
// InputRichMessage.media binding tg://<scheme>?id=file + attach:// upload,
// so the file/photo/video row renders inside the card (heading, bullets,
// media, footer), not as a separate document above a caption. Any
// rejection throws -> caller falls back to classic sendPhoto/Document
// with rich caption, so delivery never breaks.
// Document rich card-e NA (Msk screenshot 2026-12-19 raat 12:00):
// document placeholder diye rich card-e pathale Telegram file na
// diye raw HTML (<h2>/<figure>/<tg-button>) lekha hishebe dekhay —
// daily backup + inbox document duitatei hoyeche. Document sobsomoy
// classic sendDocument-e asol file jabe; caller-der fallback-i poth,
// tai ekhane throw kore sei fallback-e pathano hoy. Main/sub sob
// document (backup/inbox/export) central-ei thik.
const RICH_MEDIA_TYPES = { image: ['photo', 'photo'], video: ['video', 'video'],
    animation: ['video', 'animation'],
    audio: ['audio', 'audio'], voice: ['audio', 'voice_note'] };
async function sendRichMedia(fetchImpl, token, chatId, { buffer, type, caption, fileName, mimetype, keyboard, ephemeral } = {}) {
    const map = RICH_MEDIA_TYPES[type];
    if (!map || !buffer) throw new Error('rich media unsupported type: ' + type);
    const [scheme, mediaType] = map;
    const name = fileName || ('mahiru-media.' + (type === 'image' ? 'jpg' : type === 'video' || type === 'animation' ? 'mp4' : type === 'voice' ? 'ogg' : 'bin'));
    const cardHtml = richFromText(caption || ('📎 ' + name)) || `<h2>📎 ${richInline(name)}</h2>`;
    const html = cardHtml +
        `<figure><img src="tg://${scheme}?id=file"><figcaption>${richInline(name)}</figcaption></figure>` +
        richButtonsHtml(keyboard);
    return tgForm(fetchImpl, token, 'sendRichMessage', (mode) => {
        const form = new FormData();
        form.append('chat_id', chatId);
        const richHtml = (mode === 'full' || mode === 'text') ? premiumHtml(html) : html;
        form.append('rich_message', JSON.stringify({ html: richHtml, skip_entity_detection: true,
            media: [{ id: 'file', media: { type: mediaType, media: 'attach://file' } }] }));
        form.append('file', new Blob([buffer], { type: mimetype || 'application/octet-stream' }), name);
        // Button card-er bhitore (richButtonsHtml), niche reply_markup na.
        if (ephemeral) form.append('ephemeral_message_parameters', JSON.stringify(ephemeral));
        return form;
    }, 120000);
}
// Copy button (Msk screenshot 2026-12-15): jekhane copy system,
// sekhane 📋 Copy <jinish> button, click-ei copy (Telegram copy_text).
const copyButton = (label, text) => ({ text: '📋 Copy ' + label, copy_text: { text: String(text || '') } });
const copyCodeButton = (code) => copyButton('Code', code);
const stripCopyButtons = (keyboard) => {
    if (!keyboard?.inline_keyboard) return keyboard;
    const rows = keyboard.inline_keyboard.map(r => r.filter(b => !b.copy_text)).filter(r => r.length);
    return rows.length ? { inline_keyboard: rows } : undefined;
};
const hasCopyButton = (keyboard) => !!keyboard?.inline_keyboard?.some(r => r.some(b => b.copy_text));
// Resend cooldown (Msk 2026-12-13 09:30): after a pairing code is sent,
// Resend is locked for 30s with the countdown written ON the button
// ("🔁 Resend (30s)" -> 29s ... -> 1s), edited every second, then the
// normal "🔁 Resend / New Code" label returns. Tapping during cooldown
// gets a toast with the remaining seconds and generates NO new code
// (repeated requestPairingCode calls also risk WhatsApp rate limits).
const RESEND_COOLDOWN_MS = 30000;
const resendCooldowns = new Map(); // key -> {until, timer, chatId, messageId}
const resendRemainingSec = (key) => {
    const c = resendCooldowns.get(key);
    if (!c) return 0;
    return Math.max(0, Math.ceil((c.until - Date.now()) / 1000));
};
const resendLabel = (remaining) => remaining > 0 ? `🔁 Resend (${remaining}s)` : '🔁 Resend / New Code';
const pairCodeKeyboard = (code, remaining = 0) => ({ inline_keyboard: [
    ...(code ? [[copyCodeButton(code)]] : []),
    [{ text: '✏️ Edit Number', callback_data: 'pair_edit' },
     { text: resendLabel(remaining), callback_data: 'pair_resend', style: 'success' }],
    [{ text: '❌ Cancel', callback_data: 'pair_cancel' }]] });
const subPairKeyboard = (slot, code, remaining = 0) => ({ inline_keyboard: [
    ...(code ? [[copyCodeButton(code)]] : []),
    [{ text: '✏️ Edit Number', callback_data: 'subedit:' + slot },
     { text: resendLabel(remaining), callback_data: 'subresend:' + slot, style: 'success' }],
    [{ text: '❌ Cancel', callback_data: 'subbots' }, { text: '⬅️ Back', callback_data: 'menu' }]] });
function stopResendCountdown(key) {
    const c = resendCooldowns.get(key);
    if (c?.timer) clearInterval(c.timer);
    resendCooldowns.delete(key);
}
function startResendCountdown(key, { chatId, messageId, buildKeyboard, fetchImpl, token }) {
    stopResendCountdown(key);
    if (!chatId || !messageId || !token) return 0;
    const entry = { until: Date.now() + RESEND_COOLDOWN_MS, timer: null, chatId, messageId };
    resendCooldowns.set(key, entry);
    let lastShown = null;
    const tick = async () => {
        if (resendCooldowns.get(key) !== entry) return; // stopped (connected/home edit) — keyboard flip back na
        const remaining = resendRemainingSec(key);
        if (remaining === lastShown) return;
        lastShown = remaining;
        try {
            await tgApi(fetchImpl || fetch, token, 'editMessageReplyMarkup', {
                chat_id: chatId, message_id: messageId, reply_markup: buildKeyboard(remaining) });
        } catch { /* message deleted / not modified / rate limit: silent */ }
        if (remaining <= 0) stopResendCountdown(key);
    };
    entry.timer = setInterval(tick, 1000);
    if (entry.timer.unref) entry.timer.unref();
    tick(); // show (30s) immediately
    return RESEND_COOLDOWN_MS / 1000;
}
function setPairingInfo(info = {}) {
    pairingInfo = { ...pairingInfo, ...info, updatedAt: Date.now() };
    return pairingInfo;
}
/**
 * Wait for a pairing-ready WhatsApp socket instead of dead-ending with
 * "socket ready na" (2026-12-13: owner tapped pair between reconnect
 * attempts, activeSocket was null). Uses the ensure hook (recreates /
 * fast-forwards the socket) when available, else polls getSock.
 * Returns the socket, or null after timeoutMs.
 */
async function waitForPairingSocket({ getSock, ensurePairingSocket, timeoutMs = 25000, pollMs = 500 } = {}) {
    const ready = (sock) => Boolean(sock?.user
        || (sock?.requestPairingCode && (sock.ws?.readyState === 1 || sock.ws?.readyState === undefined)));
    let sock = null;
    try { sock = getSock?.() || null; } catch {}
    if (ready(sock)) return sock;
    const ensure = ensurePairingSocket || global.__mahiruEnsurePairingSocket;
    if (typeof ensure === 'function') {
        try { sock = await ensure(timeoutMs); } catch {}
        if (ready(sock)) return sock;
    }
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try { sock = getSock?.() || null; } catch { sock = null; }
        if (ready(sock)) return sock;
        await new Promise(r => setTimeout(r, pollMs));
    }
    return ready(sock) ? sock : null;
}
async function sendPairingToTelegram(info = {}) {
    // Text pairing code ALWAYS wins over QR (Msk 2026-12-13: code must come
    // as text, never QR-only). A stale qr in pairingInfo used to shadow the
    // code forever: QR photo sent, code never sent.
    if (info.code) {
        try { require('./pairingGate').assertPairingAllowed('main', info.number); }
        catch { return false; } // auto code before number entry: never send
        info = { ...info, qr: null };
    }
    if (info.registered) stopResendCountdown('main'); // paired: no more countdown edits
    setPairingInfo(info);
    const { token, chatId } = tgConfig();
    if (!token || !chatId) return false;
    try {
        if (info.error) {
            await sendRichNotice(fetch, token, chatId, `❌ Pairing code generate হয়নি: ${String(info.error).slice(0, 300)}\n\nPair button চাপ দিয়ে WhatsApp number-ta দাও, তারপর code আসবে.`, { inline_keyboard: [[
                    { text: '🔁 Resend / New Code', callback_data: 'pair_resend', style: 'success' },
                    { text: '✏️ Edit Number', callback_data: 'pair_edit', style: 'primary' }],
                    [{ text: '❌ Cancel', callback_data: 'pair_cancel' }]] });
            return true;
        }
        if (pairingInfo.code) {
            // ONE text-code message, edited in place on Resend — never a
            // stream of new messages, never QR (Msk 2026-12-13).
            if (pairingInfo.codeMessageId && pairingInfo.sentCode === pairingInfo.code && !info.force) return true;
            const pairBody = { chat_id: chatId, parse_mode: 'HTML',
                text: `🔑 Mahiru Pairing Code (code-এ tap করলেই copy হবে):\n${pairingCodeText(pairingInfo.code)}\n${pairingNumberLine(pairingInfo.number)}\n\nWhatsApp &gt; Settings &gt; Linked Devices &gt; Link a Device &gt; "Link with phone number" &gt; code-ta দাও.\n⚠️ Code কারো সাথে share করো না! Expire হলে 🔁 Resend চাপ দাও — নতুন code আসলে পুরানো code ar কাজ করবে না, শুধু এই message-এর latest code-তাই দাও.\nConnected হলে এই message-তাই edit হয়ে 🏠 home screen-এ চলে যাবে.`,
                reply_markup: pairCodeKeyboard(pairingInfo.code, RESEND_COOLDOWN_MS / 1000) };
            const startCooldown = () => startResendCountdown('main', {
                chatId, messageId: pairingInfo.codeMessageId, token,
                buildKeyboard: (remaining) => pairCodeKeyboard(pairingInfo.code, remaining) });
            if (pairingInfo.codeMessageId) {
                try {
                    await tgApi(fetch, token, 'editMessageText', { ...pairBody, message_id: pairingInfo.codeMessageId });
                    setPairingInfo({ sentCode: pairingInfo.code });
                    startCooldown();
                    return true;
                } catch (e) {
                    if (/message is not modified/i.test(e.message)) { setPairingInfo({ sentCode: pairingInfo.code }); startCooldown(); return true; }
                    setPairingInfo({ codeMessageId: null }); // fall through to fresh send
                }
            }
            let sentMsg;
            try { sentMsg = await tgApi(fetch, token, 'sendMessage', pairBody); }
            catch { sentMsg = await tgApi(fetch, token, 'sendMessage', { ...pairBody, reply_markup: undefined }); }
            if (sentMsg?.message_id) setPairingInfo({ codeMessageId: sentMsg.message_id, sentCode: pairingInfo.code });
            startCooldown();
            return true;
        }
        if (pairingInfo.qr) {
            // QR image sending is REMOVED for main-bot pairing (owner wants
            // text code only; qr events every ~20s caused 2-3 QR/minute
            // spam 2026-12-13). One throttled notice per 5 minutes instead:
            // code-coming when a number is saved, number prompt when not.
            if (Date.now() - (pairingInfo.qrNoticeAt || 0) > 300000) {
                setPairingInfo({ qrNoticeAt: Date.now() });
                await sendRichNotice(fetch, token, chatId, '🔴 Mahiru WhatsApp connected না. Pair করতে চাইলে Pair button চাপ দাও, তারপর WhatsApp number-ta type করে দাও — number দেওয়ার আগে কোনো pairing code আসবে না, QR-ও আসবে না.', { inline_keyboard: [[
                        { text: '🔑 Pair করো', callback_data: 'pair', style: 'success' },
                        { text: '❌ Cancel', callback_data: 'pair_cancel' }]] });
            }
            return true;
        }
        if (info.loggedOut) {
            try { if (require('./mainBotPower').getMode() !== 'on') return true; } catch {}
            if (!require('./noticeThrottle').shouldSend('logged-out-pair-notice')) return true;
            await sendRichNotice(fetch, token, chatId, '🚨 Mahiru WhatsApp logged out!\nআবার login করতে Pair button চাপ দিয়ে WhatsApp number-ta type করে দাও — number দেওয়ার আগে কোনো pairing code আসবে না.', { inline_keyboard: [[{ text: '🔑 Pair করো', callback_data: 'pair', style: 'success' }]] });
            return true;
        }
    } catch (e) { console.warn('[TG CONTROL] Pairing send failed:', e.message); }
    return false;
}

// Sub-bot pairing message tracking: pairing-code message edits in place to
// ✅ Connected + management buttons when the sub-bot connects.
const subPairState = () => { const st = readState(); return st.subPairMessages || {}; };
// Owner view mode persist (Msk 2026-12-15): Normal/Sub-Bot Mode-e
// thakle typed /restore /start /help main bot-e jabe na, mode onujayi.
const getOwnerViewMode = () => ['normal', 'sub'].includes(readState().ownerViewMode) ? readState().ownerViewMode : 'admin';
const setOwnerViewMode = (m) => { const st = readState(); st.ownerViewMode = m; writeState(st); };
function saveSubPair(slot, info) {
    const st = readState(); st.subPairMessages = { ...(st.subPairMessages || {}), [slot]: info }; writeState(st);
}
function clearSubPair(slot) {
    const st = readState(); if (st.subPairMessages) delete st.subPairMessages[slot]; writeState(st);
}
// Per-sub-bot Telegram admin: { slot: telegramUserId }. That ID may DM this
// bot and control ONLY that sub-bot; main bot stays main-admin only.
const getSubAdmins = () => { const a = readState().subAdmins; return (a && typeof a === 'object') ? a : {}; };
function setSubAdmin(slot, telegramId) {
    const st = readState(); st.subAdmins = { ...(st.subAdmins || {}) };
    if (telegramId) st.subAdmins[slot] = String(telegramId); else delete st.subAdmins[slot];
    writeState(st); return st.subAdmins;
}
const slotsForSubAdmin = (senderId, subAdmins = getSubAdmins()) =>
    Object.entries(subAdmins || {}).filter(([slot, id]) => /^\d+$/.test(slot) && String(id) === String(senderId)).map(([slot]) => Number(slot)).sort((a, b) => a - b);
const slotForSubAdmin = (senderId, subAdmins = getSubAdmins()) => slotsForSubAdmin(senderId, subAdmins)[0] ?? null;
// Additional MAIN-bot Telegram admins (persisted): full main+sub control.
// Only the original owner can add/remove them; they cannot manage admins.
const getMainAdmins = () => { const a = readState().mainAdmins; return Array.isArray(a) ? [...new Set(a.map(String).filter(id => /^\d{5,15}$/.test(id)))] : []; };
function setMainAdmins(ids) {
    const st = readState();
    st.mainAdmins = [...new Set((ids || []).map(String).filter(id => /^\d{5,15}$/.test(id)))];
    writeState(st); return st.mainAdmins;
}
// Global Sub-Bot Admins (persisted): control ALL sub-bots, NOT main bot.
// Distinct from per-sub-bot owner (state.subAdmins slot->id, own sub only).
const getSubBotAdmins = () => { const a = readState().subBotAdmins; return Array.isArray(a) ? [...new Set(a.map(String).filter(id => /^\d{5,15}$/.test(id)))] : []; };
function setSubBotAdmins(ids) {
    const st = readState();
    st.subBotAdmins = [...new Set((ids || []).map(String).filter(id => /^\d{5,15}$/.test(id)))];
    writeState(st); return st.subBotAdmins;
}
// Telegram bot users (Msk 2026-12-14 20:21): jara bot start/DM korche
// tader ID state-e thakbe — Telegram Broadcast tader kachei jabe.
// Blocked user mark hoye thakbe, porer broadcast-e skip.
const getTgUsers = () => { const u = readState().tgUsers; return (u && typeof u === 'object') ? u : {}; };
function recordTgUser(id, from) {
    const uid = String(id || '');
    if (!/^\d{5,15}$/.test(uid)) return;
    const st = readState(); st.tgUsers = (st.tgUsers && typeof st.tgUsers === 'object') ? st.tgUsers : {};
    const prev = st.tgUsers[uid] || {};
    const username = String(from?.username || prev.username || '').replace(/^@/, '').toLowerCase();
    const name = [from?.first_name, from?.last_name].filter(Boolean).join(' ') || prev.name || '';
    st.tgUsers[uid] = { firstSeen: prev.firstSeen || Date.now(), lastSeen: Date.now(), blocked: false,
        ...(username ? { username } : {}), ...(name ? { name } : {}) };
    writeState(st);
    // Ei user kono slot-e bind thakle naamta bind record-eo save —
    // pore sob jaygay Sub-Bot N-er bodle naam dekhabe.
    try { for (const slot of slotsForSubAdmin(uid)) subBind.updateBindName(slot, uid, { name, username }); } catch {}
}
// WhatsApp pair: @username dile TG ID bair korar try — bot-e age
// start kora user-der record theke (privacy-te getChat fail holeo).
function getTgUsernameId(username) {
    const u = String(username || '').replace(/^@/, '').toLowerCase();
    for (const [id, v] of Object.entries(getTgUsers()))
        if (v?.username === u) return id;
    return null;
}
// TG ID card (deep link ?start=tgid): copy korar moto ID + naam/
// username, niche Home. Normal /start status home ager motoi.
function tgIdCardText(from, senderId) {
    const name = [from?.first_name, from?.last_name].filter(Boolean).join(' ');
    const username = from?.username ? '@' + from.username : '';
    return '🆔 <b>তোমার TG ID</b>\n\n' +
        (name ? `👤 নাম: ${escCode(name)}\n` : '') +
        (username ? `🔖 Username: ${escCode(username)}\n` : '') +
        `🆔 TG ID: <code>${escCode(String(senderId))}</code>\n\n` +
        'ID-তে tap করলেই copy হবে — WhatsApp pair-এর শেষ ধাপে এই ID-টা লিখো।';
}
function markTgUserBlocked(id) {
    const st = readState(); if (!st.tgUsers?.[String(id)]) return;
    st.tgUsers[String(id)].blocked = true; writeState(st);
}
function tgBroadcastRecipients(config = tgConfig(), deps = {}) {
    const users = getTgUsers();
    const ids = new Set(Object.keys(users).filter(id => !users[id]?.blocked));
    for (const id of [...(mainAdminIds(config) || []), ...(deps.mainAdmins || getMainAdmins()), ...(deps.subBotAdmins || getSubBotAdmins()),
        ...Object.values(deps.subAdmins || getSubAdmins())]) {
        if (/^\d{5,15}$/.test(String(id)) && !users[String(id)]?.blocked) ids.add(String(id));
    }
    return [...ids];
}
// Admin Broadcast toggle (Msk 2026-12-14 20:21): Owner ON/OFF korte
// parbe, default ON. OFF hole Bot Admin + Sub-Bot Admin + Sub-Bot
// Owner button dekhbeo na, use-o parbe na; Owner sobsomoy parbe.
const adminBroadcastEnabled = () => readState().adminBroadcast !== false;
function setAdminBroadcast(on) {
    const st = readState(); st.adminBroadcast = !!on; writeState(st); return st.adminBroadcast;
}
const maskTelegramId = (id) => { const s = String(id || ''); return s.length > 4 ? s.slice(0, 2) + '•••' + s.slice(-2) : (s ? '•••' : ''); };
// Sub label (Msk 2026-12-17): sob jaygay Sub-Bot <slot>-er bodle bind
// kora Telegram user-er naam. Naam bind record (data/sub-<slot>/
// bind.json) ba local state tgUsers theke — render-e network call na.
// Naam na thakle @username, tao na thakle masked ID; bind-i na thakle
// ager Sub-Bot <slot>. Prottek slot-er nijer bind naam.
const subBindName = (slot) => {
    try {
        const rec = subBind.readBind(slot);
        const id = rec?.telegramId || getSubAdmins()[slot];
        if (!id) return null;
        return subBind.displayNameFor(
            rec && String(rec.telegramId) === String(id) ? rec : { telegramId: String(id) },
            getTgUsers()[String(id)]);
    } catch { return null; }
};
const subLabel = (slot) => subBindName(slot) || `Sub-Bot ${slot}`;
// Per-user Sub-Bot add limit (Msk 2026-12-14): other users default 1
// sub-bot each; owner changes global default and/or per-user override
// from Sub-Bots -> User Limit. Persisted in telegram-state.json.
const subBotUserLimit = require('./subBotUserLimit');
const getSubBotUserLimitSettings = () => subBotUserLimit.normalizeSettings(readState().subBotUserLimit);
function saveSubBotUserLimitSettings(settings) {
    const st = readState();
    st.subBotUserLimit = subBotUserLimit.normalizeSettings(settings);
    writeState(st);
    return st.subBotUserLimit;
}
let tgSessionRole = 'main'; // 'main' | 'sub' — set per update (polling is sequential)
let tgSessionIsOwner = true; // Owner vs Bot Admin menu filter, set per update
const subManageKeyboard = (slot) => tgSessionRole === 'sub' ? ({ inline_keyboard: [
    [{ text: '📊 Status', callback_data: 'substatus:' + slot }, { text: '🔁 Restart / Reconnect', callback_data: 'subrestart:' + slot }],
    [{ text: '✏️ Rename / Edit', callback_data: 'subrename:' + slot }, { text: '⏻ ON / Silent / OFF', callback_data: 'subpower:' + slot }],
    [{ text: '📱 Pairing Mode', callback_data: 'subpairmode:' + slot }, { text: '🚪 Logout', callback_data: 'sublogout:' + slot, style: 'danger' }],
    [{ text: '🎛️ Full Control (আমার Bot)', callback_data: 'subctx:' + slot + ':menu' }]] })
: ({ inline_keyboard: [
    [{ text: '📊 Status', callback_data: 'substatus:' + slot }, { text: '🔁 Restart / Reconnect', callback_data: 'subrestart:' + slot }],
    [{ text: '✏️ Rename / Edit', callback_data: 'subrename:' + slot }, { text: '🗑️ Remove', callback_data: 'subremove:' + slot }],
    [{ text: '🚪 Logout', callback_data: 'sublogout:' + slot, style: 'danger' }],
    [{ text: '🎛️ Full Control (এই Sub-Bot)', callback_data: 'subctx:' + slot + ':menu' }, { text: '⏻ ON / Silent / OFF', callback_data: 'subpower:' + slot }],
    [{ text: '📱 Pairing Mode', callback_data: 'subpairmode:' + slot }],
    ...(tgSessionIsOwner ? [[{ text: '🔗 Bind / Full Transfer (Telegram)', callback_data: 'subadmin:' + slot }]] : []),
    [{ text: '⬅️ Back to Sub-Bots', callback_data: 'subbots' }]] });
// Home inline screen (Msk 2026-12-14 19:14): pairing connect hole
// pairing message-tai edit hoye home screen-e chole jabe — main bot
// Main Menu home, sub-bot tar nijer home, normal user nijer Bot home.
// subctx menu-o ei ek helper-i use kore, tai home kokhono alada hobe na.
// Sub home main bot-er moto category sajano (Msk 2026-12-17):
// age 24-28ta lomba single row chilo, main home-e 4ta category.
// Ekhon eki category/label/icon/order: Status & Info, WhatsApp,
// Control, Bots & Backup — category chaple main-er moto 2ta kore
// button. Notun sub feature ekhane ek line add korlei category-te
// auto sajano thakbe. Owner/system jinish sub-e nai.
const subHomeCats = (slot, own = false) => [
    ['status', '📊 Status & Info', [
        ['📊 Status & Manage', 'substatus:' + slot],
        ['📋 Details', 'details'],
        ...(own ? [['🏓 Ping', 'ping']] : []),
        ['🧾 Logs', 'logs'],
        ['🩺 Health Check', 'health'],
        ['🏆 Top Commands', 'topcmd'],
        ['👥 Group Stats', 'groupstats'],
        ['📊 Command Stats', 'cmdstats'],
        ['⬆️ Version Check', 'versioncheck']
    ]],
    ['whatsapp', '💬 WhatsApp', [
        ['👥 Groups', 'subctx:' + slot + ':groups'],
        ['📥 WhatsApp Inbox', 'subctx:' + slot + ':inbox'],
        ['📱 WA Control', 'subctx:' + slot + ':wa'],
        ['📢 Broadcast', 'subctx:' + slot + ':broadcast'],
        ['📣 Telegram Broadcast', 'tgbroadcast'],
        ['👤 Profile & Status', 'subctx:' + slot + ':profile'],
        ['🎁 Giveaway', 'subctx:' + slot + ':giveaway'],
        ['📱 APK Downloader', 'subctx:' + slot + ':apkdl'],
        ['🚨 Report List', 'subctx:' + slot + ':reports'],
        ['🩺 Error Doctor', 'subctx:' + slot + ':errdoctor'],
        ['✨ Post Sajano', 'subctx:' + slot + ':postsajano'],
        ['🩺 Log Doctor', 'subctx:' + slot + ':logdoctor'],
        ['🖥️ Server Status', 'subctx:' + slot + ':srvstatus'],
        ['🧠 ভুল থেকে শেখে', 'subctx:' + slot + ':learn'],
        ['💳 Payment Verify', 'subctx:' + slot + ':payments'],
        ['📝 Customer Note', 'subctx:' + slot + ':custnotes'],
        ['👤 Shadow Admin', 'subctx:' + slot + ':shadowadmin'],
        ['🛒 Catalog / Order', 'subctx:' + slot + ':shop'],
        ['🛡️ Federation Ban', 'subctx:' + slot + ':fedban'],
        ['💬 Reply Options', 'replyopts'],
        ['🚫 Ban List', 'banlist'],
        ['📞 Anticall', 'anticall'],
        ['📣 Channel → WhatsApp', 'subctx:' + slot + ':chanwa']
    ]],
    ['control', '⚙️ Control', [
        ['🔐 Mode', 'subctx:' + slot + ':mode'],
        ['⚙️ All Toggles', 'subctx:' + slot + ':toggles'],
        ['✨ Extra Control', 'subctx:' + slot + ':extra'],
        ...(own ? [['🎉 Fun / Tools', 'x:fun']] : []),
        [own ? '🛡️ আমার Bot Sudo' : '🛡️ এই Bot-এর Sudo', 'subctx:' + slot + ':sudo'],
        ['⏳ Temporary Admin', 'subctx:' + slot + ':tempadmin']
    ]],
    ...(own ? [['bots', '🤖 Bots & Backup', [
        ['💾 আমার Bot Backup / Restore', 'mybackup:' + slot],
        ['📱 Pairing Mode', 'subpairmode:' + slot],
        ['📅 Daily Report', 'x:daily']
    ]]] : [])
];
const subHomeKeyboard = (slot, own = false) => ({ inline_keyboard: [
    ...subHomeCats(slot, own).map(([id, label, cmds], i) =>
        [{ text: `${i + 1}. ${label} (${cmds.length})`, callback_data: `subctx:${slot}:cat-${id}` }]),
    [{ text: '❓ Help — সব Command কিভাবে কাজ করে', callback_data: 'help' }],
    ...(own ? [] : [[{ text: '⬅️ Back to Sub-Bots', callback_data: 'subbots' }, { text: '🏠 Main Bot Menu', callback_data: 'menu' }]])
] });
const subCatKeyboard = (slot, own, catId) => {
    const cat = subHomeCats(slot, own).find(c => c[0] === catId);
    if (!cat) return null;
    const rows = [];
    for (let i = 0; i < cat[2].length; i += 2)
        rows.push(cat[2].slice(i, i + 2).map(([text, callback_data]) => ({ text, callback_data })));
    rows.push([{ text: '⬅️ Back', callback_data: 'subctx:' + slot + ':menu' },
        own ? { text: '🏠 Main Menu', callback_data: 'subctx:' + slot + ':menu' }
            : { text: '🏠 Main Bot Menu', callback_data: 'menu' }]);
    return { title: cat[1], keyboard: { inline_keyboard: rows } };
};
const mainHomeKeyboard = () => mainKeyboard();
const subPersonText = (name, phone) => {
    const clean = String(name || '').trim();
    return clean ? '@' + escCode(clean.replace(/^@+/, '')) : 'WhatsApp User';
};
// Connect/disconnect notice state per bot (Msk 2026-12-13 07:42):
// connected -> ✅ notice, disconnected -> 🔴 notice only if still down
// after 45s (transient flaps stay silent), logout/401 -> 🚨 IMMEDIATE,
// distinct, never debounced. One notice per state change.
const connNoticeState = new Map(); // key -> {state, timer, notifiedDown}
const connTime = () => formatDhaka();
const fmtBackupDate = (v) => {
    if (!v) return 'জানা নেই';
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? String(v) : formatDhaka(d);
};
const connReason = (code) => ({ 401: 'Logged out', 408: 'Connection timeout', 428: 'Connection closed', 440: 'অন্য session conflict', 515: 'Restart required', 503: 'Service unavailable' }[Number(code)] || (code ? 'Code ' + code : 'Unknown'));
async function notifySubBotEvent(ev = {}) {
    const { token, chatId } = tgConfig();
    if (!token || !chatId || !ev.slot) return false;
    const _key = 'sub:' + ev.slot;
    const _st = connNoticeState.get(_key) || { state: 'unknown', timer: null, notifiedDown: false };
    connNoticeState.set(_key, _st);
    if (ev.type === 'disconnected') {
        if (_st.state === 'disconnected' || _st.state === 'logged-out') return true;
        _st.state = 'disconnected'; _st.notifiedConnected = false;
        clearTimeout(_st.timer);
        _st.timer = setTimeout(() => {
            if (_st.state !== 'disconnected') return;
            _st.notifiedDown = true;
            notifySubBotEvent({ ...ev, type: 'disconnected-notice' }).catch(() => {});
        }, 45000);
        _st.timer.unref?.();
        return true; // debounced; notice only if still down after 45s
    }
    if (ev.type === 'connected') {
        clearTimeout(_st.timer);
        const wasDown = _st.notifiedDown || _st.state === 'logged-out';
        const first = _st.state === 'unknown' || !_st.notifiedConnected;
        _st.state = 'connected'; _st.notifiedDown = false;
        if (!wasDown && !first && !subPairState()[ev.slot]?.pairing) return true; // quick flap: silent
        _st.notifiedConnected = true;
        if (wasDown && !first) ev = { ...ev, reconnected: true };
    }
    if (ev.type === 'logged-out' || ev.type === 'pairing-failed') {
        clearTimeout(_st.timer); _st.state = ev.type; _st.notifiedDown = true; _st.notifiedConnected = false;
        // Logout hole automatic abar login prompt (Msk 2026-12-14
        // 20:16) — kintu Silent ON / Full OFF iccha kore off, tokhon
        // prompt na, ager login state-o thakbe na.
        if (ev.type === 'logged-out') {
            let mode = ev.mode;
            if (!mode) { try { mode = require('./subBots').getSubBotMode(ev.slot); } catch {} }
            if (mode === 'silent' || mode === 'off') { clearSubPair(ev.slot); return true; }
        }
        // Pairing message must not keep flipping its keyboard back to
        // Copy/Resend after the error card replaces the code text.
        stopResendCountdown('sub:' + ev.slot);
    }
    if (ev.type === 'disconnected-notice') ev = { ...ev, type: 'disconnected' };
    const slot = ev.slot;
    const tracked = subPairState()[slot] || {};
    const number = ev.number || tracked.number || '';
    const name = ev.name || tracked.name || '';
    // Pairing/connected notice goes to the sub-bot OWNER's chat (the tracked
    // pairing message lives there and edits in place); main admin also gets a
    // copy when the owner is someone else. Unassigned sub-bots: main only.
    const ownerId = getSubAdmins()[slot] ? String(getSubAdmins()[slot]) : '';
    // Sub report shudhu sub-owner-er Telegram-e: ownerId thakle setai
    // primary (pairing tracked chat Bot Owner-er holeo report owner-e
    // jabe na); ownerId na thakle tracked chat jodi Bot Owner-er na hoy
    // tobei seta, na hole report jabe na/log hobe — owner fallback na.
    // Pairing flow je chat theke start, Connected/pairing-failed edit
    // oi chat-ei jabe — Bot Owner nije subbot pair korle subAdmin
    // entry thake na bole age primaryChat faka hoye Connected lekha
    // asto na (Msk 2026-12-17). Pairing sesh hole ager niyom-i:
    // sub report sudhu sub-owner, owner fallback na.
    const primaryChat = ownerId || ((tracked.pairing || tracked.awaitingNumber) && tracked.chatId ? tracked.chatId
        : (tracked.chatId && String(tracked.chatId) !== String(chatId) ? tracked.chatId : ''));
    if (!primaryChat) {
        console.warn('[TG CONTROL] sub-bot event report recipient resolve hoy nai (sub-owner nai) — owner fallback na.');
        return false;
    }
    const isMainChat = String(primaryChat) === String(chatId);
    // Normal user: no internal slot label ('Bot 1'), just their Bot.
    const label = isMainChat ? subLabel(slot) : 'তোমার Bot';
    let text;
    if (ev.type === 'connected') text = `✅ ${label} ${ev.reconnected ? 'আবার Connected' : 'Connected'}!\n📱 ${label} Number: ${formatBotNumber(number) || 'unknown'}\n👤 ${subPersonText(name, number)}\n🕒 ${connTime()}${isMainChat ? (() => { try { const ri = require('./subBots').ramInfo(); return `\n📌 Slot: ভরা ${ri.current}/${ri.maxSubBots}, খালি ${ri.freeSlots}টা`; } catch { return ''; } })() : ''}\n\nনিচের button দিয়ে ${isMainChat ? 'Sub-Bot' : 'Bot'} manage করো:`;
    else if (ev.type === 'pairing-failed') text = `❌ ${label} pairing হয়নি (401).\n🕒 ${connTime()}\n\nWhatsApp আগের session-টা accept করে নাই — পুরানো code আর কাজ করবে না. নিচের Resend চাপ দিলে একই number-এ নতুন code এই message-এই আসবে.`;
    else if (ev.type === 'logged-out') text = `🚨 ${label} LOGGED OUT (401)!\n👤 ${subPersonText(name, number)}\n🕒 ${connTime()}\n\nআবার login করতে Pair button চাপ দিয়ে WhatsApp number-ta type করে দাও — number দেওয়ার আগে কোনো pairing code আসবে না.`;
    else text = `🔴 ${label} disconnected\n📌 কারণ: ${connReason(ev.code)}\n👤 ${subPersonText(name, number)}\n🕒 ${connTime()}\nAuto-reconnect চেষ্টা চলছে.`;
    // Pairing connect: pairing message-tai home screen-e edit hobe
    // (manage card na). Reconnect notice ager manage card-ei thakbe.
    const pairingConnect = ev.type === 'connected' && !!(tracked.pairing || tracked.awaitingNumber);
    if (pairingConnect) stopResendCountdown('sub:' + slot);
    // Pairing fail: error + Resend/Edit Number oi pairing message-ei
    // thakbe (Msk 2026-12-14 19:14) — Resend = same number, new code.
    // Logout: automatic re-login prompt — Pair button number chaibe
    // (subadd flow), ager Connected/manage card thakbe na. Normal user
    // shudhu nijer Bot-er prompt, owner copy-teo eki Pair prompt.
    const loggedOutKeyboard = { inline_keyboard: [
        [{ text: isMainChat ? `🔑 ${subLabel(slot)} Pair করো` : '🔑 আমার Bot Pair করো', callback_data: 'subadd', style: 'success' }],
        [{ text: '🏠 Main Menu', callback_data: isMainChat ? 'menu' : 'guestmenu' }]] };
    const noticeKeyboard = ev.type === 'logged-out' ? loggedOutKeyboard
        : ev.type === 'pairing-failed'
        ? { inline_keyboard: [
            [{ text: '🔁 Resend / New Code', callback_data: 'subresend:' + slot, style: 'success' },
             { text: '✏️ Edit Number', callback_data: 'subedit:' + slot }],
            [{ text: '❌ Cancel', callback_data: isMainChat ? 'subbots' : 'guestmenu' },
             { text: '🏠 Main Menu', callback_data: isMainChat ? 'menu' : 'guestmenu' }]] }
        : null;
    const prevRole = tgSessionRole;
    try {
        tgSessionRole = String(primaryChat) === String(chatId) ? 'main' : 'sub';
        const primaryText = String(primaryChat) === String(chatId) ? text : subBotUserLimit.guestSafeText(stripBotNumber(text));
        const kb = noticeKeyboard || (pairingConnect ? subHomeKeyboard(slot, !isMainChat) : subManageKeyboard(slot));
        let delivered = false;
        if (tracked.messageId) {
            try {
                await editRichNotice(fetch, token, primaryChat, tracked.messageId, primaryText, kb);
                if (ev.type === 'logged-out') clearSubPair(slot);
                else if (ev.type === 'pairing-failed') saveSubPair(slot, { messageId: tracked.messageId, number, name, chatId: String(primaryChat), pairing: false });
                else saveSubPair(slot, { messageId: tracked.messageId, number, name, chatId: String(primaryChat) });
                delivered = true;
            } catch (e) {
                if (/message is not modified/i.test(e.message)) delivered = true;
                else if (ev.type === 'logged-out') {
                    // Ager Connected card edit na hole delete — login
                    // ache emon purano card chat-e thakbe na.
                    try { await tgApi(fetch, token, 'deleteMessage', { chat_id: primaryChat, message_id: tracked.messageId }); } catch {}
                }
            }
        }
        if (!delivered) {
            const sent = await sendRichNotice(fetch, token, primaryChat, primaryText, kb);
            if (sent?.message_id && ev.type !== 'logged-out') saveSubPair(slot, { messageId: sent.message_id, number, name, chatId: String(primaryChat), pairing: false });
            if (ev.type === 'logged-out') clearSubPair(slot);
        }
        tgSessionRole = 'main';
        // Copy loop bondho: sub event report Bot Owner/admin-er kache
        // automatic push na, shudhu sub-owner (primary) pabe.
        for (const id of []) {
            if (String(id) === String(primaryChat)) continue;
            const copyText = ev.type === 'pairing-failed'
                ? `❌ ${subLabel(slot)} pairing হয়নি (401).\n🕒 ${connTime()}\nUser-কে আবার Pair করতে বলা হয়েছে.`
                : ev.type === 'logged-out'
                ? `🚨 ${subLabel(slot)} LOGGED OUT (401)!\n🕒 ${connTime()}\nUser-কে automatic abar login prompt pathano hoise — Pair button-e WhatsApp number chaibe.`
                : text.replace('তোমার Bot', subLabel(slot));
            try { await sendRichNotice(fetch, token, id, (String(id) === String(chatId) ? copyText : stripBotNumber(copyText)) + (ownerId ? `\n👤 Owner TG: ${maskTelegramId(ownerId)}` : ''), noticeKeyboard || subManageKeyboard(slot)); } catch {}
        }
        return true;
    } catch (e) { console.warn('[TG CONTROL] Sub-bot event notice failed:', e.message); return false; }
    finally { tgSessionRole = prevRole; }
}
function rememberSubPairMessage(slot, result, number, name, chatId, code) {
    const mid = result?.message_id;
    if (slot && mid) saveSubPair(slot, { messageId: mid, number: number || '', name: name || '', chatId: chatId ? String(chatId) : '', pairing: !!code });
    if (slot && mid && code) {
        const { token, chatId: mainChatId } = tgConfig();
        startResendCountdown('sub:' + slot, {
            chatId: chatId || mainChatId, messageId: mid, token,
            buildKeyboard: (remaining) => subPairKeyboard(slot, code, remaining) });
    }
}

let polling = false;

function tgConfig() {
    // Main Full Transfer (Msk 2026-12-17): transfer hole effective
    // owner/chat notun user-i; purono env owner normal user.
    const transferred = mainTransfer.transferredOwnerId();
    if (transferred) return {
        token: String(process.env.BACKUP_TG_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '').trim(),
        chatId: transferred, adminIds: [transferred] };
    return {
        token: String(process.env.BACKUP_TG_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '').trim(),
        chatId: String(process.env.BACKUP_TG_CHAT_ID || process.env.TELEGRAM_CHAT_ID || '').trim(),
        // Optional explicit admin sender id(s), comma/space separated. Needed
        // only when BACKUP_TG_CHAT_ID is a group; in a private chat the chat
        // id already equals the admin's user id.
        adminIds: String(process.env.BACKUP_TG_ADMIN_ID || process.env.TELEGRAM_ADMIN_ID || '')
            .split(/[\s,]+/).map(s => s.trim()).filter(Boolean)
    };
}

// Admin lock check for EVERY Telegram entry point (message, edited message,
// callback_query incl. media-forward/sub-bot/extra buttons, document restore,
// media upload, pairing). Inline queries / channel posts carry no message and
// are rejected here; polling also never requests them.
// Roles: 'main' = configured admin id in the configured chat (full control).
// 'sub'  = a Telegram id assigned to ONE sub-bot, DMing the bot (private chat
//          id == their user id); restricted to that sub-bot by the action
//          allowlist below. Everyone else is denied.
function mainAdminIds(config) {
    const transferred = mainTransfer.transferredOwnerId();
    if (transferred) return [transferred];
    return (config.adminIds && config.adminIds.length)
        ? config.adminIds.map(String)
        : (Number(config.chatId) > 0 ? [String(config.chatId)] : null); // group chat, no admin env: legacy chat-only
}
function isAuthorizedTelegramUpdate(update, config, subAdmins, mainAdmins, subBotAdmins) {
    const msg = update?.message || update?.edited_message || update?.callback_query?.message;
    if (!msg) return { ok: false, reason: 'no-message' };
    const from = update?.callback_query?.from || msg.from;
    const senderId = from?.id != null ? String(from.id) : '';
    if (!senderId || from?.is_bot) return { ok: false, reason: 'unauthorized-sender', chatId: msg.chat?.id, senderId: senderId || null };
    const adminIds = mainAdminIds(config);
    const effChatId = mainTransfer.effectiveOwnerChatId(config.chatId);
    const addedAdmins = (mainAdmins || getMainAdmins()).map(String);
    const isOwner = !!(adminIds && adminIds.includes(senderId));
    const isDm = String(msg.chat?.id) === senderId;
    if (isOwner && (String(msg.chat?.id) === String(effChatId) || isDm)) {
        return { ok: true, role: 'main', senderId, isOwner: true, legacyGroupChat: false };
    }
    if (addedAdmins.includes(senderId) && (String(msg.chat?.id) === String(effChatId) || isDm)) {
        return { ok: true, role: 'main', senderId, isOwner: false };
    }
    if (String(msg.chat?.id) === String(effChatId) && !adminIds) {
        return { ok: true, role: 'main', senderId, isOwner: false, legacyGroupChat: true };
    }
    const slots = slotsForSubAdmin(senderId, subAdmins || getSubAdmins());
    const globalSubAdmins = (subBotAdmins || getSubBotAdmins()).map(String);
    if (String(msg.chat?.id) === senderId && !(adminIds || []).includes(senderId) && !addedAdmins.includes(senderId)) {
        if (globalSubAdmins.includes(senderId)) return { ok: true, role: 'sub', allSubs: true, slot: slots[0] ?? null, slots, senderId };
        if (slots.length) return { ok: true, role: 'sub', slot: slots[0], slots, senderId };
    }
    // Anyone else DMing the bot gets a limited welcome menu (add/see only
    // their OWN sub-bot). No main bot, no other people's sub-bots, no data.
    if (String(msg.chat?.id) === senderId && msg.chat?.type !== 'group' && msg.chat?.type !== 'supergroup' && msg.chat?.type !== 'channel') {
        return { ok: true, role: 'guest', senderId };
    }
    return { ok: false, reason: String(msg.chat?.id) === String(effChatId) ? 'unauthorized-sender' : 'unauthorized-chat', chatId: msg.chat?.id, senderId };
}

// What a per-sub-bot Telegram admin may do: ONLY their own sub-bot (status /
// restart / rename / ON-OFF, its groups, WA group control, broadcast to its
// groups, its profile/status, harmless fun/util tools). Denied: main menu,
// other sub-bots, add/remove/pairing, owner/sudo, backup/restore, update,
// restart, mode/toggles/global settings, shared inbox/contacts/search,
// media-forward actions, extra-control global tools.
const SUB_ADMIN_X_ACTIONS = new Set(['x:statusmedia','x:profilepic','x:fun','x:lyrics','x:downloader','x:calc','x:qr','x:convert','x:shorten','x:github','x:screenshot','x:info','x:util','x:translatetext','x:ttsmenu','x:stickermaker','x:imageai','x:aiimage','x:blur','x:emojimix','x:textmaker','x:transcribe']);
// System/global Extra action (Msk 2026-12-14 21:00): sub-owner
// nijer bot-er tool pabe, kintu pura bot/host/global setting
// (backup schedule/restore, announce-all, alert/cooldown/night/
// power/media-forward/group-notice/join-leave/language/daily)
// old button tap-eo cholbe na.
const SUB_OWNER_X_DENIED = ['x:backup','x:restorefile','x:subcontrol','x:healthalert','x:ramalert','x:errorfix','x:language','x:lang:','x:weekly','x:announce','x:alert','x:cooldown','x:cdtoggle','x:cdsec','x:night','x:pw','x:groupnotices','x:joinleave','x:hatoggle','x:hadisk','x:ratoggle','x:rapercent'];
function isSubAdminActionAllowed(action, slotOrSlots) {
    const a = String(action || '');
    const slots = (Array.isArray(slotOrSlots) ? slotOrSlots : [slotOrSlots]).map(Number);
    if (a === 'ping' || a === 'groups' || a.startsWith('groups:')) return true;
    if (a === 'giveaway' || a.startsWith('giveaway:')) return true; // nijer bot-er group-e giveaway
    if (a === 'apkdl' || a.startsWith('apkdl:')) return true; // nijer bot diye APK pathano
    if (a === 'reports' || a.startsWith('rpt:')) return true; // nijer bot-er report card action
    if (a === 'errdoctor' || a.startsWith('errdoctor:')) return true;
    if (a === 'postsajano' || a.startsWith('postsajano:')) return true; // nijer bot diye post
    if (a === 'logdoctor' || a.startsWith('logdoctor:')) return true;
    if (a === 'srvstatus' || a.startsWith('srvstatus:')) return true; // nijer server list
    if (a === 'learn' || a.startsWith('learn:')) return true; // nijer bot-er shekhano
    if (a === 'payments' || a.startsWith('pay:') || a === 'custnotes' || a.startsWith('custnotes:') || a === 'shadowadmin' || a.startsWith('shadow:')) return true;
    if (a === 'shop' || a.startsWith('shop:')) return true; // nijer catalog/order/invoice
    if (a === 'chanwa' || a.startsWith('chanwa:')) return true; // nijer Telegram channel -> nijer WhatsApp group (data sub-<slot> file-e alada)
    if (a === 'fedban' || a.startsWith('fedban:')) return true; // nijer federation ban list
    // Main/sub parity (Chunk A): nijer bot-er Details/Logs/Health/Top/
    // Stats/Version/Reply Options/Ban List/Anticall — handler-e data
    // activeSubSlot onujayi scoped, system/owner screen (tools/storage/
    // sessioninfo/envcheck/localdata/backuplist/update) ekhane nai.
    // Telegram Broadcast Admin Broadcast toggle diye gated (handler-e).
    if (['details','logs','logs20','health','topcmd','groupstats','cmdstats',
        'versioncheck','replyopts','replyoptadd','banlist','anticall',
        'anticall_on','anticall_off','tgbroadcast','tgbroadcast_yes'].includes(a)
        || a.startsWith('replyoptdel:')) return true;
    // Nijer bot-er group/inbox message report theke easily reply (Msk
    // 2026-12-14 22:01); rec slot check handler-e, onner rec locked.
    if (a.startsWith('fwd:') || a.startsWith('fwdpreset:')) return true;
    if (a === 'wa' || a === 'wacat:profile' || a.startsWith('wagroups') || a.startsWith('wagroup:') ||
        a.startsWith('wamembers:') || a.startsWith('wamember:') || a.startsWith('waact:') ||
        a === 'wa:status' || a === 'wa:profilename' || a === 'wa:profileabout' || a.startsWith('wa:presence:')) return true;
    if (a.startsWith('wasendpreset:')) return true;
    if (a === 'broadcast' || a === 'bccustom' || a === 'broadcast_yes' || a.startsWith('bcpreset:')) return true;
    if (a.startsWith('custbtn:')) return true; // customize button (nijer bot-er message/broadcast, save set sub-<slot> file-e)
    if (a === 'nav:back' || a === 'eph:revert' || a === 'menu' || a === 'subbots' || a === 'subcat:list' || a === 'subadd' || a === 'guestmenu' || a === 'guesthelp' || a === 'guestlist' || a === 'noslot' || a === 'sublimit' || a === 'backup' || a === 'restore' || a === 'help' || a.startsWith('help:')) return true;
    const own = (prefix) => slots.some(slot => a === prefix + slot || a === prefix + slot + '_yes'
        || a.startsWith(prefix + slot + ':')); // subpower:<slot>:on|silent|off
    if (own('substatus:') || own('substatusfull:') || own('subrestart:') || own('subrename:') || own('subpower:') ||
        own('subremove:') || own('subhide:') || own('subunhide:') || own('sublogout:') || own('subresend:') || own('subedit:') || own('mybackup:')) return true;
    // Own sub-bot pairing mode (view / switch / re-pair own slot only).
    if (a.startsWith('subpairmode:')) return slots.includes(Number(a.split(':')[1]));
    if (a.startsWith('subctx:')) {
        const [, slotRaw, target] = a.split(':');
        return slots.includes(Number(slotRaw)) && ['menu','inbox','groups','wa','broadcast','profile','toggles','mode','extra','sudo','giveaway','apkdl','reports','errdoctor','postsajano','logdoctor','srvstatus','learn','tempadmin','payments','custnotes','shadowadmin','shop','fedban','chanwa','cat-status','cat-whatsapp','cat-control','cat-bots'].includes(target || 'menu');
    }
    // Nijer bot-er alada Sudo list (Msk 2026-12-14 21:10): shudhu
    // nijer slot, onno slot/main sudo locked-i thakbe.
    if (/^subsudo(add)?:\d+$/.test(a) || /^subsudo:\d+$/.test(a)) return slots.includes(Number(a.split(':')[1]));
    if (/^subsudodel:\d+:\d+$/.test(a)) return slots.includes(Number(a.split(':')[1]));
    // Nijer bot-er Temporary Admin (Msk 2026-12-15): shudhu nijer slot.
    if (/^subtemp(add)?:\d+$/.test(a)) return slots.includes(Number(a.split(':')[1]));
    if (/^subtempdel:\d+:\d+$/.test(a)) return slots.includes(Number(a.split(':')[1]));
    // Main/sub parity: nijer bot-er Inbox/Toggles/Mode/Group Toggles.
    // Mode/Toggle per-bot (lib/subBotSettings) — main-er global na.
    if (a === 'inbox' || a.startsWith('inboxchats:') || a.startsWith('inboxchat:') ||
        a.startsWith('inboxview:') || a.startsWith('inboxreply:') || a.startsWith('inboxmsgreply:') ||
        a.startsWith('inboxpreset:') || a.startsWith('inboxmsgpreset:') ||
        a.startsWith('inboxchatreply:') || a.startsWith('inboxchatpreset:') ||
        // Nijer inbox screen-er button (Msk 2026-12-25 audit: Recent/
        // Ignore/Clear chaple sub-admin-denied asto) + Ping screen-er
        // Status button — handler activeSubSlot scoped.
        a === 'inboxrecent' || a === 'inboxown' || a === 'inboxclear' || a === 'inboxclear_yes' ||
        a === 'status') return true;
    if (a === 'toggles' || a.startsWith('togcat:') || a.startsWith('tg:') ||
        a === 'gtoggles' || a.startsWith('gtoggles:') || a.startsWith('gp:') || a.startsWith('gf:')) return true;
    if (a === 'mode' || a === 'mode_group' || a === 'mode_inbox') return true;
    // Nijer bot-er group Active/Deactive/Delete: notice callback-e
    // slot bosano thake, shudhu nijer slot-er-tai cholbe.
    if (/^ngact:\d+:/.test(a) || /^ngleave(yes)?:\d+:/.test(a)) {
        return slots.includes(Number(a.split(':')[1]));
    }
    if (a === 'gactpick' || a.startsWith('gactpick:') || a.startsWith('ga:') ||
        a.startsWith('ga2:') || a.startsWith('gdel:')) return true;
    // Extra Tools: nijer bot-er chat/group/automation/ai tool cholbe;
    // system/global (backup schedule, sub-control, health/RAM alert,
    // language, error-fix) sub owner pabe na.
    if (a === 'x:menu' || a.startsWith('x:cat:')) return true;
    if (a.startsWith('x:') && !SUB_OWNER_X_DENIED.some(d => a === d || a.startsWith(d + ':') || a.startsWith(d))) return true;
    if (SUB_ADMIN_X_ACTIONS.has(a) || a.startsWith('x:funpick:') || a.startsWith('x:infopick:') || a.startsWith('x:animu') || a.startsWith('x:hang') || a.startsWith('x:shayari') || a.startsWith('x:joke') || a.startsWith('x:mention') || a.startsWith('x:compliment') || a.startsWith('x:fact') || a.startsWith('x:ttspick') || a.startsWith('x:tod') || a.startsWith('x:wyr') || a.startsWith('x:guess') || a.startsWith('x:quiz') || a.startsWith('x:ttt') || a.startsWith('x:bd') || a.startsWith('x:voicefun') || a.startsWith('x:emojisticker')) return true;
    return false;
}
const isGuestActionAllowed = (action) => ['nav:back','eph:revert','guestmenu','guesthelp','guestlist','menu','subbots','subcat:list','subadd','noslot','sublimit','ping','backup','restore','help'].includes(String(action || '')) || String(action || '').startsWith('help:') || /^mybackup:\d+:(restore|restore_yes|cancel)$/.test(String(action || ''));
// Guest Resend/Edit (Msk 2026-12-14 19:18): pairing fail hole setSubAdmin
// porjonto pouchato na, user guest-i theke jeto — nijer Resend button-ei
// locked dekhato. Nijer pending pairing (assigned slot, ba tracked pairing
// message nijer chat-e) hole Resend/Edit cholbe; onner slot locked-i thakbe.
function guestOwnPairingSlot(action, senderId, subAdmins, pairState) {
    const m = /^sub(?:resend|edit|pairmode):(\d+)(?::.*)?$/.exec(String(action || ''));
    if (!m || !senderId) return null;
    const slot = Number(m[1]);
    const assigned = (subAdmins || {})[slot] ?? (subAdmins || {})[String(slot)];
    if (assigned) return String(assigned) === String(senderId) ? slot : null;
    const tracked = (pairState || {})[slot] || (pairState || {})[String(slot)];
    return tracked && String(tracked.chatId || '') === String(senderId) ? slot : null;
}
const SUB_ADMIN_PENDING_KINDS = new Set(['replyopt-add','giveaway-prize','giveaway-time','giveaway-winners','giveaway-vault-name','giveaway-vault-content','giveaway-select','apk-name','errdoctor-photo','postsajano-text','logdoctor-text','srvstatus-name','srvstatus-target','learn-q','learn-a','payverify-photo','custnote-add','shadow-add','wa-status','wa-profile-name','wa-profile-about','wa-group-name','wa-group-desc',
    'x-lyrics','x-downloader','x-calculator','x-qr','x-shorten','x-convert','x-github','x-screenshot','x-emojimix',
    'x-textmaker','x-imageai','x-translate-text','x-media-status','x-media-profilepic','x-media-sticker','x-media-blur','x-media-transcribe',
    // Extra Tools + Inbox input (nijer bot-er asol pending kind gula)
    'inbox-reply','inbox-chat-reply','inbox-msg-reply','custbtn-draft','custbtn-input','x-sched-text','x-sched-custom','x-sched-delay',
    'x-autoreply','x-reminder','x-afk-message','x-keyword','x-groupcreate','x-groupjoin','x-whitelist',
    'x-vote','x-note','x-todo','x-birthday','x-bddate','x-search','x-poll','x-location','x-invite',
    'x-welcome-set','x-rules-set','x-goodbye-set','x-edit','x-hidetag','x-runcmd','x-tts','wa-send','sub-sudo-add','sub-temp-add','sub-temp-duration','x-fwd-reply',
    // Chat-picker pending (fun/animu/hangman/...): picker screen-e
    // text dileo flow bhangbe na, denial-e pending muche jabe na
    // (Msk 2026-12-25 audit). Nijer bot restore file/confirm-o.
    'x-fun-pick','x-animu-pick','x-bd-pick','x-forward-pick','x-guess-pick',
    'x-hangman-pick','x-joke-pick','x-compliment-pick','x-fact-pick','x-shayari-pick',
    'x-tod-pick','x-translate-pick','x-ttt-pick','x-voicefun-pick','x-wyr-pick',
    'my-restore-file','my-restore-key','my-restore-confirm',
    'apk-pick','pick-search','postsajano-preview','srvstatus-group-pick',
    'x-animu','x-funmention','x-guess','x-guessword','x-hangman','x-held-media',
    'x-joke','x-compliment','x-fact','x-quiz-answer','x-shayari','x-sticker-send','x-ttt','x-wyr',
    'shop-item-add-name','shop-item-add-price','shop-item-add-time','shop-item-add-desc','shop-item-edit-name','shop-item-edit-price','shop-item-edit-time','shop-item-edit-desc','shop-trigger-add','shop-trigger-edit','shop-payinfo','shop-delivery','shop-item-delivery','shop-copybtn-add-text','shop-copybtn-add-copy','shop-copybtn-edit-text','shop-copybtn-edit-copy','shop-orderbtn-add-text','shop-orderbtn-add-value','shop-orderbtn-edit-text','shop-orderbtn-edit-value','shop-biz-image','shop-item-image','shop-item-image-url','custnote-add-note','chanwa-channel','chanwa-group','chanwa-wm-text','chanwa-btn-add-text','chanwa-btn-add-link','chanwa-btn-addcopy-text','chanwa-btn-addcopy-copy','chanwa-btn-edit-text','chanwa-btn-edit-link','chanwa-btn-edit-copy']);

const unauthorizedLogAt = new Map(); // "chat:sender" -> last log ms (throttle)
function logUnauthorizedAttempt(auth, update) {
    const key = `${auth.chatId ?? '?'}:${auth.senderId ?? '?'}`;
    const now = Date.now();
    if (now - (unauthorizedLogAt.get(key) || 0) < 60000) return;
    if (unauthorizedLogAt.size > 200) unauthorizedLogAt.clear();
    unauthorizedLogAt.set(key, now);
    const kind = update?.callback_query ? 'callback' : update?.edited_message ? 'edited-message' : 'message';
    console.warn(`[TG CONTROL] 🔒 Unauthorized ${kind} ignored (chat=${auth.chatId ?? '?'}, sender=${auth.senderId ?? '?'}, reason=${auth.reason}).`);
}

function readState() {
    try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) || {}; } catch { return {}; }
}
function writeState(state) {
    try {
        fs.mkdirSync(STATE_DIR, { recursive: true });
        const tmp = STATE_FILE + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, JSON.stringify(state));
        fs.renameSync(tmp, STATE_FILE);
    } catch (e) { console.warn('[TG CONTROL] State save warning:', e.message); }
}

// Premium emoji render state (verified Bot API rule, 2026-12-13): custom
// emoji are allowed only if the bot OWNER (BotFather creator account) has
// Telegram Premium (then all viewers in private/group/supergroup chats see
// them) or the bot has a Fragment-purchased username. An admin added in
// code having Premium does NOT entitle the bot; viewer Premium is
// irrelevant. So premium rendering is attempted for EVERYONE and Telegram's
// response decides: API rejection or silent stripping downgrades the
// persisted render mode (full -> text/buttons -> plain normal emoji),
// re-tested after 6h or when the owner interacts with is_premium true.
// Per-admin is_premium is still tracked (diagnostics + owner re-test
// trigger) and persisted in telegram-state.json; it never gates rendering.
// There is no Bot API method to query the creator's Premium status (getMe
// returns the bot user), so round-trip response is the source of truth.
let premiumStateSeeded = false;
let premiumAdmins = {}; // telegramUserId -> bool, admin-role users only
function seedPremiumRenderState() {
    if (premiumStateSeeded) return;
    premiumStateSeeded = true;
    try {
        const saved = readState().premiumRender || {};
        if (saved.admins && typeof saved.admins === 'object') premiumAdmins = { ...saved.admins };
        else if (typeof saved.adminPremium === 'boolean') setAdminPremium(saved.adminPremium);
        if (typeof saved.eligible === 'boolean') setPremiumEligible(saved.eligible, Number(saved.eligibleAt) || Date.now());
        if (saved.mode) setRenderMode(saved.mode, Number(saved.modeAt) || Date.now());
    } catch {}
    recomputePremiumFlag();
}
function persistPremiumRenderState() {
    try {
        const st = readState();
        st.premiumRender = { admins: premiumAdmins, adminPremium: getAdminPremium(), eligible: getPremiumEligible(), eligibleAt: getPremiumEligibleAt(), mode: getRenderMode(), modeAt: getRenderModeAt(), updatedAt: Date.now() };
        writeState(st);
    } catch {}
}
// Current admin ids across every role; removed admins stop counting.
function currentAdminIds(config = tgConfig()) {
    const ids = new Set([...(mainAdminIds(config) || []), ...getMainAdmins(), ...getSubBotAdmins(), ...Object.values(getSubAdmins())].map(String));
    return [...ids].filter(id => /^\d{5,15}$/.test(id));
}
// Diagnostic only: does any CURRENT admin have Premium? Never gates
// rendering (Telegram entitlement keys to the bot creator, see above).
function recomputePremiumFlag(config) {
    const ids = currentAdminIds(config);
    const known = ids.filter(id => typeof premiumAdmins[id] === 'boolean');
    const anyPremium = known.some(id => premiumAdmins[id] === true);
    const next = anyPremium ? true : (ids.length && known.length === ids.length ? false : null);
    setAdminPremium(next);
    return next;
}
const premiumRenderState = () => { seedPremiumRenderState(); recomputePremiumFlag(); return { adminPremium: getAdminPremium(), admins: { ...premiumAdmins }, eligible: getPremiumEligible(), mode: effectiveRenderMode(), enabled: premiumRenderEnabled() }; };
// Track is_premium for every admin-role user on interaction (main/sub;
// guests are not admins and never count).
function learnAdminPremium(update, auth, config = tgConfig()) {
    seedPremiumRenderState();
    const from = update?.callback_query?.from || update?.message?.from || update?.edited_message?.from;
    if (!from?.id || from.is_bot || !auth?.ok || (auth.role !== 'main' && auth.role !== 'sub')) return;
    const id = String(from.id);
    const isPremium = from.is_premium === true; // absent field = not Premium
    if (premiumAdmins[id] !== isPremium) {
        premiumAdmins[id] = isPremium;
        recomputePremiumFlag(config);
        persistPremiumRenderState();
    } else {
        recomputePremiumFlag(config);
    }
    // Owner (BotFather creator, when identifiable) interacting with active
    // Premium re-tests a previous downgrade immediately.
    const owners = mainAdminIds(config) || [];
    const isOwnerUser = owners.length ? owners.includes(id) : auth.role === 'main';
    if (isOwnerUser && isPremium && effectiveRenderMode() !== 'full') {
        setRenderMode('full'); setPremiumEligible(null); persistPremiumRenderState();
        console.log('[TG CONTROL] premium emoji re-test: owner has Telegram Premium, render mode reset to full.');
    }
}

// Serial list layout (Msk 2026-12-13): NOT one long column. Serial buttons
// ("1. Name", "2. Name", ...) sit 2 per row side by side (1-2, 3-4, ...);
// an odd last item stays alone in its row = full-width/long button.
// A per-item secondary action row right after its serial button
// (Remove/Star/Reject/Delete N) pairs the same way under its primaries.
// Non-serial rows (nav/footer/tabs/actions) pass through untouched, below.
const serialNoOf = (btn) => {
    const m = /^(?:➖\s*)?(\d+)\.\s/.exec(String(btn?.text || ''));
    return m ? Number(m[1]) : null;
};
const secondaryNoOf = (btn) => {
    const m = /^(?:\S+\s+)?(Remove|Star|Reject(?: Call)?|Delete)\s+(\d+)$/.exec(String(btn?.text || ''));
    return m ? Number(m[2]) : null;
};
function pairSerialKeyboard(keyboard) {
    const rawRows = keyboard?.inline_keyboard;
    if (!Array.isArray(rawRows)) return keyboard;
    // Drop exact duplicate buttons within a row (same text + callback_data),
    // e.g. the 'Main Menu' + 'Main Menu' row Msk saw 2026-12-13.
    const rows = rawRows.map(row => {
        if (!Array.isArray(row) || row.length < 2) return row;
        const seen = new Set();
        return row.filter(btn => {
            const key = String(btn?.text || '') + '|' + String(btn?.callback_data || '');
            if (seen.has(key)) return false;
            seen.add(key); return true;
        });
    }).filter(row => !Array.isArray(row) || row.length);
    if (rows.length < 2) return { ...keyboard, inline_keyboard: rows };
    const out = [];
    let i = 0;
    while (i < rows.length) {
        const first = rows[i]?.length === 1 ? serialNoOf(rows[i][0]) : null;
        if (first === null) { out.push(rows[i]); i++; continue; }
        const items = [];
        while (i < rows.length && rows[i]?.length === 1 && serialNoOf(rows[i][0]) !== null) {
            const item = { btn: rows[i][0], secondary: null };
            const no = serialNoOf(item.btn);
            i++;
            if (i < rows.length && rows[i]?.length === 1 && secondaryNoOf(rows[i][0]) === no) {
                item.secondary = rows[i][0]; i++;
            }
            items.push(item);
        }
        for (let j = 0; j < items.length; j += 2) {
            const pair = items.slice(j, j + 2);
            out.push(pair.map(it => it.btn));
            const secs = pair.filter(it => it.secondary).map(it => it.secondary);
            if (secs.length) out.push(secs);
        }
    }
    return { ...keyboard, inline_keyboard: out };
}

async function tgApi(fetchImpl, token, method, body, timeoutMs = 30000) {
    const call = async (b) => {
        const res = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(sanitizeTelegramBody(b || {})),
            signal: AbortSignal.timeout(timeoutMs)
        });
        let payload = null;
        try { payload = await res.json(); } catch {}
        if (!res.ok || payload?.ok !== true) {
            throw new Error(payload?.description || `Telegram HTTP ${res.status}`);
        }
        return payload.result;
    };
    // Semantic button colors on every surface, premium or plain mode alike
    // (success/danger/primary/default, see premiumEmoji.buttonStyle).
    if (body?.reply_markup) body = { ...body, reply_markup: styleKeyboard(pairSerialKeyboard(body.reply_markup)) };
    // If Telegram ever rejects `style` itself, retry once without colors.
    const callNoStyle = async (b) => {
        try { return await call(b); }
        catch (e) {
            if (/message is not modified/i.test(e.message) || !hasButtonStyle(b?.reply_markup)) throw e;
            console.warn('[TG CONTROL] button style rejected, retrying without colors:', e.message);
            return call({ ...b, reply_markup: stripStyleKeyboard(b.reply_markup) });
        }
    };
    // Internal opt-out (never sent to Telegram): ephemeral sends skip the
    // premium staged fallback so an ephemeral rejection cannot be mistaken
    // for a premium-emoji rejection and downgrade the persisted mode.
    if (body?.__skipPremiumStages) { const { __skipPremiumStages, ...rest } = body; return callNoStyle(rest); }
    seedPremiumRenderState(); recomputePremiumFlag();
    // Premium emoji attempted for ALL viewers (entitlement is the bot
    // creator's Premium / Fragment username, decided by Telegram itself).
    // Persisted render mode 'plain' -> original body, normal emoji labels.
    const mode = effectiveRenderMode();
    if (mode === 'plain') return callNoStyle(body);
    const stageModes = mode === 'full' ? ['full', 'text', 'buttons'] : [mode];
    const stages = stageModes.map(m => [m, premiumBody(method, body, m)]).filter(([, b]) => b);
    if (!stages.length) return callNoStyle(body);
    // Staged fallback: full -> tg-emoji text + plain buttons -> plain text +
    // icon buttons -> plain. One rejected field must not kill premium emoji
    // everywhere; the exact API error is logged, and the working stage is
    // persisted as the new render mode so errors do not repeat per message.
    let lastErr = null;
    for (const [stageMode, stage] of stages) {
        try {
            const result = await call(stage);
            if (stageMode !== mode) { setRenderMode(stageMode); persistPremiumRenderState(); console.warn(`[TG CONTROL] premium emoji downgraded to '${stageMode}' mode (persisted).`); }
            learnPremiumEligibility(stage, result);
            return result;
        } catch (e) {
            if (/message is not modified/i.test(e.message)) throw e;
            lastErr = e;
            console.warn(`[TG CONTROL] premium emoji '${stageMode}' stage rejected, trying next fallback:`, e.message);
        }
    }
    setRenderMode('plain'); setPremiumEligible(false); persistPremiumRenderState();
    console.warn('[TG CONTROL] premium emoji rejected at every stage, downgraded to plain normal emoji (persisted, re-test in 6h or on owner Premium interaction):', lastErr?.message);
    return callNoStyle(body);
}
// Telegram silently strips custom emoji (ok:true, no error) when the bot
// CREATOR account has no Premium / Fragment username. Learn that from the
// round trip ONLY via custom_emoji entities in returned text/caption:
// icon_custom_emoji_id is echoed verbatim in reply_markup regardless of
// eligibility, so a returned button icon proves nothing (that false
// positive kept blank, emoji-less button labels sending before). Stripped
// -> persisted plain mode (normal emoji everywhere), re-tested after 6h or
// when the owner interacts with is_premium true.
function learnPremiumEligibility(sentBody, result) {
    if (!result || typeof result !== 'object') return;
    const sent = JSON.stringify(sentBody || {});
    if (!/tg-emoji/.test(sent)) return; // buttons-only: cannot learn, keep mode
    const ents = [...(result.entities || []), ...(result.caption_entities || [])];
    const ok = ents.some(e => e.type === 'custom_emoji');
    if (ok) {
        if (getPremiumEligible() !== true) { setPremiumEligible(true); persistPremiumRenderState(); console.log('[TG CONTROL] premium emoji active (custom_emoji entity round-trip confirmed)'); }
        return;
    }
    setPremiumEligible(false); setRenderMode('plain'); persistPremiumRenderState();
    console.warn('[TG CONTROL] premium emoji stripped by Telegram (entities removed, no error): bot CREATOR account needs active Telegram Premium, or bot needs a Fragment username. Downgraded to normal emoji for everyone (persisted, re-test in 6h or on owner Premium interaction).');
}
// FormData (photo/document/...) with premium caption + button icons;
// build(premium) must return a fresh FormData each call for the plain retry.
async function tgForm(fetchImpl, token, method, build, timeoutMs = 60000) {
    const post = async (form) => {
        const res = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', body: sanitizeTelegramForm(form), signal: AbortSignal.timeout(timeoutMs) });
        let payload = null;
        try { payload = await res.json(); } catch {}
        if (!res.ok || payload?.ok !== true) throw new Error(payload?.description || `Telegram HTTP ${res.status}`);
        return payload.result;
    };
    seedPremiumRenderState(); recomputePremiumFlag();
    const mode = effectiveRenderMode();
    try {
        const form = build(mode);
        const result = await post(form);
        if (mode === 'full' || mode === 'text') {
            const sent = [...form.entries()].map(([, v]) => typeof v === 'string' ? v : '').join(' ');
            learnPremiumEligibility({ text: sent }, result);
        }
        return result;
    } catch (e) {
        // Plain retry keeps button colors; 'nostyle' is the last resort if
        // Telegram rejects `style` itself (builders treat it as plain).
        if (mode !== 'plain') {
            console.warn('[TG CONTROL] premium form rejected, retrying plain:', e.message);
            try { return await post(build('plain')); }
            catch (e2) { console.warn('[TG CONTROL] plain form rejected, retrying without button colors:', e2.message); return post(build('nostyle')); }
        }
        console.warn('[TG CONTROL] plain form rejected, retrying without button colors:', e.message);
        return post(build('nostyle'));
    }
}
const formCaption = (form, caption, mode) => {
    if (!caption) return;
    // Classic media caption PLAIN text (Msk 2026-12-19): rich HTML
    // (<b>/<hr>/table) caption-e gele reject/raw dekhate pare —
    // caption-e shudhu mul lekha + sohoj tarikh, kono tag na.
    form.append('caption', cleanNoticeText(plainTextFromHtml(caption)).slice(0, 1024));
};

function fmtUptime(sec) {
    sec = Math.floor(sec);
    const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600),
        m = Math.floor(sec % 3600 / 60), s = sec % 60;
    return [d && d + 'd', h && h + 'h', m && m + 'm', s + 's'].filter(Boolean).join(' ') || '0s';
}

const recentLogs = [];
function sanitizeLog(text, max = 300) {
    return String(text || '')
        .replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot[REDACTED]')
        .replace(/wa\.me\/(\d{7,})/g, (m, d) => 'wa.me/•••' + d.slice(-2))
        .replace(/\b(\d{7,})@s\.whatsapp\.net/g, (m, d) => '•••' + d.slice(-2) + '@s.whatsapp.net')
        .replace(/\+\d[\d\s-]{8,}\d/g, '[number]')
        .replace(/\b\d{10,}\b/g, '[number]')
        .replace(/(KEY|TOKEN|SECRET|PASSWORD)\S*=\S+/gi, '$1=[REDACTED]')
        .slice(0, max);
}
function pushLog(level, args) {
    try {
        const line = args.map(a => a instanceof Error ? a.message : (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
        // Sub scope-e log hole slot tag: sub-owner-er Logs screen-e
        // shudhu nijer bot-er line jabe (Chunk A), main-er na.
        let scopeTag = '';
        try { const sc = require('./botScope').currentScope(); if (sc.startsWith('sub:')) scopeTag = ` [${sc}]`; } catch {}
        recentLogs.push(`[${formatDhakaTime()}] ${level}:${scopeTag} ${sanitizeLog(line)}`);
        if (level === 'ERROR') { try { require('./healthAlert').noteError(); } catch {} }
        while (recentLogs.length > 20) recentLogs.shift();
    } catch {}
}
let logHooked = false;
function hookLogs() {
    if (logHooked) return; logHooked = true;
    for (const level of ['error', 'warn']) {
        const orig = console[level].bind(console);
        console[level] = (...args) => { pushLog(level.toUpperCase(), args); orig(...args); };
    }
}

const MAIN_CATS = [
    ['status', '📊 Status & Info', [['📊 Status','status'],['📋 Details','details'],['🏓 Ping','ping'],['🧾 Logs','logs'],['🩺 Health Check','health'],['🏆 Top Commands','topcmd']]],
    ['whatsapp', '💬 WhatsApp', [['👥 Groups','groups'],['📥 WhatsApp Inbox','inbox'],['📱 WA Control','wa'],['📢 Broadcast','broadcast'],['📣 Telegram Broadcast','tgbroadcast'],['📣 Channel → WhatsApp','chanwa'],['🎁 Giveaway','giveaway'],['📱 APK Downloader','apkdl'],['🚨 Report List','reports'],['🩺 Error Doctor','errdoctor'],['✨ Post Sajano','postsajano'],['🩺 Log Doctor','logdoctor'],['🖥️ Server Status','srvstatus'],['🧠 ভুল থেকে শেখে','learn'],['💳 Payment Verify','payments'],['📝 Customer Note','custnotes'],['👤 Shadow Admin','shadowadmin'],['🛒 Catalog / Order','shop'],['🛡️ Federation Ban','fedban'],['💬 Reply Options','replyopts'],['🚫 Ban List','banlist'],['📞 Anticall','anticall']]],
    ['control', '⚙️ Control', [['🔐 Mode','mode'],['⚙️ All Toggles','toggles'],['👑 Owner Commands','owner'],['🛠️ More Tools','tools'],['✨ Extra Control','x:menu']]],
    ['bots', '🤖 Bots & Backup', [['💾 Backup','backup'],['♻️ Restore','restore'],['🔑 Pairing / QR','pair'],['📱 Pairing Mode','pairmode'],['🤖 Sub-Bots','subbots'],['⏻ Main Bot ON/Silent/OFF','mainpower'],['🚪 Main Bot Logout','mainlogout'],['🔄 Restart','restart'],['⬆️ Update','update'],['📅 Daily Report','x:daily']]]
];
const WA_CATS = [
    ['chat', '💬 Chat & Group', [['👥 Group Controls','wagroups:0'],['💬 Chat Actions','inbox'],['✉️ Send Message','wa:sendpick:0']]],
    ['profile', '👤 Profile & Status', [['📸 Post Status','wa:status'],['👤 Profile Name','wa:profilename'],['📝 Profile About','wa:profileabout']]],
    ['presence', '🟢 Presence', [['🟢 Presence: Online','wa:presence:available'],['⚪ Presence: Offline','wa:presence:unavailable'],['⌨️ Typing...','wa:presence:composing'],['🎙️ Recording...','wa:presence:recording']]]
];
const TOOLS_CATS = [
    ['system', '🩺 System', [['🩺 Health Check','health'],['🧾 Error Logs (20)','logs20'],['🧹 Storage / Cleanup','storage'],['🔐 Session Info','sessioninfo'],['🧩 Env Check','envcheck'],['🧪 API Test','apitest'],['🗄️ Local Data','localdata']]],
    ['stats', '📊 Stats & Speed', [['📊 Command Stats','cmdstats'],['👥 Group Stats','groupstats'],['🚀 Speed Test','ping'],['⬆️ Version Check','versioncheck']]],
    ['backup', '💾 Backup & Announce', [['💾 Backup List','backuplist'],['📢 Announcement','broadcast']]],
    ['conn', '🔌 Connection', [['🔌 Reconnect WhatsApp','reconnect'],['🛠️ Maintenance','maintenance']]]
];
const OWNER_CATS = [
    ['people', '👑 Owner & Sudo', [['👑 Owner List','ownerlist'],['➕ Add Owner','addowner'],['➖ Remove Owner','delowner'],['🛡️ Sudo List','sudolist'],['➕ Add Sudo','addsudo'],['➖ Remove Sudo','delsudo'],['⏳ Temporary Admin','tempadmin']]],
    ['safety', '🔐 Safety', [['🔐 Lockdown / Unlockdown','lockdown'],['🚫 Block Number','block'],['✅ Unblock Number','unblock'],['⚠️ Clear Session','clearsession']]],
    ['group', '👥 Group & Cleanup', [['👥 Group Activate/Leave','gactpick'],['🧹 Clean Temp','cleantmp'],['🎭 Clear Takeover','cleartakeover'],['🩺 Sys Health','status']]],
    ['tgadmins', '👑 Bot Admin (Main+Sub)', [['👑 Bot Admin List','tgadmins'],['➕ Add Bot Admin','tgadminadd'],['➖ Remove Bot Admin','tgadmindel'],['👑 Main Bot Full Transfer','maintransfer']]],
    ['subadmins', '👤 Sub-Bot Admin (All Subs)', [['👤 Sub-Bot Admin List','subadmins'],['➕ Add Sub-Bot Admin','subadminadd'],['➖ Remove Sub-Bot Admin','subadmindelglobal'],['🏠 Sub-Bot Owner List','subowners']]]
];
const EXTRA_CATS = [
    ['chat', '💬 Chat & Media', [
        ['📸 Photo/Video Status', 'x:statusmedia'], ['🖼️ Profile Picture', 'x:profilepic'],
        ['📎 Send Media to Chat', 'x:pick:media:0'], ['📞 Calls', 'x:calls'],
        ['👥 Contact List', 'x:contacts:0'], ['📊 Poll', 'x:pick:poll:0'],
        ['📍 Location', 'x:pick:location:0'], ['🔍 Search Messages', 'x:search'],
        ['📌 Pin / ⭐ Star', 'x:pick:pinchat:0'], ['↪️ Forward Message', 'x:msgpick:forward'],
        ['✏️ Edit My Message', 'x:msgpick:edit'], ['👁️ View-Once Notices', 'x:viewonce'],
        ['🗄️ Archive / Read', 'x:pick:archive:0'], ['⏳ Disappearing Msg', 'x:pick:disappear:0'],
        ['📄 Export Chat (.txt)', 'x:pick:export:0'], ['👁️ Status Viewers', 'x:statusviewers'],
        ['💾 SaveStatus/SetPP', 'x:pick:savestatus:0'], ['📥 Message Notice', 'x:mediafwd'],
        ['🎙️ Voice Transcribe', 'x:transcribe']
    ]],
    ['group', '👥 Group Tools', [
        ['➕ Create Group', 'x:groupcreate'], ['🔗 Join Group by Link', 'x:groupjoin'],
        ['📣 Announce-Only', 'x:gpick:announce:0'], ['🙋 Join Requests', 'x:gpick:joinreq:0'],
        ['➕ Invite Member', 'x:gpick:invite:0'], ['📈 Group Analytics', 'x:gpick:analytics:0'],
        ['🚫 Spam/Bot Auto-Kick', 'x:gpick:spam:0'], ['👋 Welcome Editor', 'x:gpick:welcome:0'],
        ['🎛️ Per-Group Commands', 'x:gpick:gcmd:0'], ['📜 Rules Editor', 'x:gpick:rules:0'],
        ['👋 Goodbye Editor', 'x:gpick:goodbye:0'], ['🛡️ Raid Protection', 'x:gpick:raid:0'],
        ['🔗 Link Whitelist', 'x:whitelist'], ['🚪 Join/Leave Log', 'x:joinleave'],
        ['🗳️ Group Vote', 'x:vote'], ['👥 Group Tools+', 'x:grouptools'],
        ['👥 Group Activity Notices', 'x:groupnotices']
    ]],
    ['auto', '🤖 Automation', [
        ['⏰ Scheduled Message', 'x:sched'], ['🤖 Auto-Reply Rules', 'x:autoreply'],
        ['📅 Daily Report', 'x:daily'],
        ['⏰ Reminder Set', 'x:reminder'], ['🧠 AI Auto-Reply (per chat)', 'x:aiauto'],
        ['💤 AFK/DND', 'x:afk'], ['⏱️ Cooldown/Limit', 'x:cooldown'],
        ['🌙 Night Mode', 'x:night'], ['🕌 Prayer/Weather Notice', 'x:prayerweather'],
        ['🎂 Birthday Reminder', 'x:birthday'], ['🔔 Keyword/Mention Alert', 'x:alerts']
    ]],
    ['ai', '🎨 AI & Fun', [
        ['🧠 AI Summarize Chat', 'x:pick:summary:0'], ['🌐 Translate Message', 'x:msgpick:translate'],
        ['🏆 Level/XP + Economy', 'x:xp'], ['⬇️ Downloader', 'x:downloader'],
        ['🎨 Sticker Maker', 'x:stickermaker'], ['🖼️ Image AI', 'x:imageai'],
        ['📅 Weekly Leaderboard', 'x:weekly'], ['🎮 Fun Commands', 'x:fun'],
        ['🎨 AI Image / Edit', 'x:aiimage'], ['🎵 Lyrics/News/Anime', 'x:info'],
        ['🔊 TTS / 🌐 Translate+', 'x:ttsmenu'], ['🧰 Quiz/Note/Todo/Calc', 'x:util'],
        ['⌨️ Run Any Command', 'x:pick:runcmd:0']
    ]],
    ['system', '🩺 System & Health', [
        ['🌐 Language Switch', 'x:language'], ['🤖 Per-Sub-Bot Control', 'x:subcontrol'],
        ['🚨 Health Alert', 'x:healthalert'], ['🧠 RAM Alert', 'x:ramalert'],
        ['🛠️ Error Auto-Fix Notice', 'x:errorfix'], ['🩺 Health Check', 'health']
    ]],
    ['backup', '💾 Backup & Data', [
        ['💾 Backup Schedule/List', 'x:backupmenu']
    ]]
];
function categoryRows(cats, prefix) {
    return filterCatsForOwner(cats, tgSessionIsOwner)
        .map(([id, label, cmds], i) => [{ text: `${i + 1}. ${label} (${cmds.length})`, callback_data: `${prefix}${id}` }]);
}
function categoryKeyboard(cats, prefix, backText, backData) {
    const rows = categoryRows(cats, prefix);
    if (backData) rows.push([{ text: backText, callback_data: backData }]);
    return { inline_keyboard: rows };
}
function categoryCommandsKeyboard(cat, backText, backData) {
    const cmds = tgSessionIsOwner ? cat[2] : cat[2].filter(([, a]) => !isOwnerOnlyAction(a));
    const rows = [];
    for (let i = 0; i < cmds.length; i += 2) rows.push(cmds.slice(i, i + 2).map(([text, callback_data]) => ({ text, callback_data })));
    if (backData === 'menu') rows.push([{ text: '🏠 Main Menu', callback_data: 'menu' }]);
    else rows.push([{ text: backText, callback_data: backData }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
    return { inline_keyboard: rows };
}
function mainKeyboard() {
    const kb = categoryKeyboard(MAIN_CATS, 'mcat:', null, null);
    kb.inline_keyboard.push([{ text: '❓ Help — সব Command কিভাবে কাজ করে', callback_data: 'help' }]);
    return kb;
}
function confirmKeyboard(yesData, yesText) {
    return { inline_keyboard: [[
        { text: yesText, callback_data: yesData },
        { text: '❌ Cancel', callback_data: 'menu' }
    ]]};
}
// Broadcast preview: button chara pathano / customize button jog
// (Msk 2026-12-17) — link + copy button, save kora set-o beche neya jay.
function broadcastConfirmKb() {
    return { inline_keyboard: [
        [{ text: '✅ হ্যাঁ, পাঠাও', callback_data: 'broadcast_yes', style: 'success' }],
        [{ text: '🔘 Button যোগ করো', callback_data: 'custbtn:open', style: 'primary' }],
        [{ text: '❌ Cancel', callback_data: 'menu', style: 'danger' }]
    ]};
}

function readJsonFile(rel, fallback = {}) {
    try { return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8')) || fallback; } catch { return fallback; }
}
function writeJsonFile(rel, data) {
    const file = path.join(ROOT, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file);
}

// Per-bot scoped data file (Chunk A parity): sub context-e data
// data/sub-<slot>/, main-e data/ — sub-owner-er Reply Options/Ban
// List/Command Stats/Daily Report main ba onno sub-er data chhobe na.
const scopedDataRel = (name, slot = activeSubSlot) =>
    slot ? `data/sub-${slot}/${name}` : `data/${name}`;
// Nijer bot-er log line-i: [SUBBOT <slot>] / [sub:<slot>] tag wala
// line (pushLog scope tag dey); main/global line sub-owner dekhbe na.
const ownRecentLogs = (slot = activeSubSlot) => !slot ? recentLogs
    : recentLogs.filter(l => l.includes(`[SUBBOT ${slot}]`)
        || new RegExp(`\\[sub:${slot}\\]|\\bsub:${slot}(?!\\d)`).test(l));
// Daily Report config per-bot: main global telegramExtra, sub nijer
// data/sub-<slot>/dailyReport.json (scheduler sub-owner-ke pathay).
const getSubDailyReport = (slot) => ({
    enabled: false, hour: 21, lastDate: '',
    ...(readJsonFile(scopedDataRel('dailyReport.json', slot), {}) || {})
});
const setSubDailyReport = (slot, patch) => {
    const next = { ...getSubDailyReport(slot), ...(patch || {}) };
    writeJsonFile(scopedDataRel('dailyReport.json', slot), next);
    return next;
};

// Reply preset options (Msk 2026-12-13): defaults always shown on every
// reply/send screen; Msk can add his own options (Reply Options screen),
// stored in data/replyPresets.json so they survive restart/pull. Custom
// options show beside defaults, 2 per row, tap sends that text.
// Sub-owner-er custom option tar slot-er file-e (Chunk A).
const DEFAULT_REPLY_PRESETS = [
    { text: 'ধন্যবাদ 💗', label: '💗 ধন্যবাদ', style: 'success' },
    { text: 'ঠিক আছে 👍', label: '👍 ঠিক আছে', style: 'success' },
    { text: 'একটু পরে জানাচ্ছি।', label: '⏳ একটু পরে জানাচ্ছি', style: 'primary' },
    { text: '🛠️ Maintenance চলছে, একটু পরে try করো।', label: '🛠️ Maintenance', style: 'default' }
];
const MAX_CUSTOM_REPLY_PRESETS = 20;
function loadCustomReplyPresets(slot = activeSubSlot) {
    const raw = readJsonFile(scopedDataRel('replyPresets.json', slot), []);
    const list = Array.isArray(raw) ? raw : (Array.isArray(raw?.custom) ? raw.custom : []);
    return [...new Set(list.map(t => String(t || '').trim()).filter(Boolean))].slice(0, MAX_CUSTOM_REPLY_PRESETS);
}
function saveCustomReplyPresets(list, slot = activeSubSlot) {
    const clean = [...new Set((list || []).map(t => String(t || '').trim().slice(0, 200)).filter(Boolean))].slice(0, MAX_CUSTOM_REPLY_PRESETS);
    writeJsonFile(scopedDataRel('replyPresets.json', slot), clean);
    return clean;
}
const allReplyPresets = () => [
    ...DEFAULT_REPLY_PRESETS,
    ...loadCustomReplyPresets().map((text, i) => ({ text, label: '💬 ' + text.replace(/\s+/g, ' ').slice(0, 28), style: ['success', 'primary', 'default', 'primary'][i % 4], custom: true }))
];
const replyPresetText = (n) => (allReplyPresets()[Number(n)] || DEFAULT_REPLY_PRESETS[0]).text;
function replyPresetRows(prefix) {
    const items = allReplyPresets();
    const rows = [];
    for (let i = 0; i < items.length; i += 2) {
        rows.push(items.slice(i, i + 2).map((it, j) => ({
            text: it.label, callback_data: `${prefix}:${i + j}`, ...(it.style ? { style: it.style } : {})
        })));
    }
    return rows;
}
// Global on/off features: [key, label, file, defaultOn]
const GLOBAL_TOGGLES = [
    ['anticall', '📞 Anticall', 'data/anticall.json', false],
    ['antidelete', '🗑️ Antidelete', 'data/antidelete.json', true],
    ['antiedit', '✏️ Anti-Edit', 'data/antiedit.json', true],
    ['antieditgroup', '✏️ Anti-Edit Group Report', 'data/antiedit.json', false],
    ['autoread', '👀 Autoread', 'data/autoread.json', false],
    ['autotyping', '⌨️ Autotyping', 'data/autotyping.json', false],
    ['autostatus', '🟢 Autostatus', 'data/autoStatus.json', false],
    ['pmblocker', '🚫 PM Blocker', 'data/pmblocker.json', false]
];
function globalToggleState(key) {
    // Chatbot global toggle age Toggles screen-e chilo-i na — AI
    // reply bondho thakleo Telegram theke dekha/ON kora jeto na
    // (Msk 2026-12-14 18:24). State chatbot module thekei asbe,
    // dui store sync shoho.
    if (key === 'chatbot') { try { return require('../commands/chatbot').getChatbotGlobalEnabled(); } catch { return readJsonFile('data/chatbot_pro_config.json').globalEnabled !== false; } }
    if (key === 'owneralert') { try { return !!require('./dynamicOwners').isOwnerAlertEnabled(); } catch { return false; } }
    if (key === 'human') return !!readJsonFile('data/chatbot_pro_config.json').humanMode;
    if (key === 'guard') { try { return !!require('./systemControl').getAntiAbuseConfig().enabled; } catch { return false; } }
    if (key === 'callblock') { try { return require('./botScope').runWithScope('main', () => !!require('./callBlocker').getCallBlockState?.().enabled); } catch { return false; } }
    // Anticall card-e asol obostha: Anticall ba Call Blocker jekono
    // ekta on thaklei call katbe (Msk 2026-12-24).
    if (key === 'anticall') {
        const fileOn = (() => { const d = readJsonFile('data/anticall.json', null); return !!(d && d.enabled); })();
        return fileOn || globalToggleState('callblock');
    }
    const def = GLOBAL_TOGGLES.find(t => t[0] === key);
    if (!def) return false;
    const data = readJsonFile(def[2], null);
    return data && typeof data.enabled === 'boolean' ? data.enabled : def[3];
}
function setGlobalToggle(key, enabled) {
    if (key === 'chatbot') return require('../commands/chatbot').setChatbotGlobalEnabled(enabled);
    if (key === 'owneralert') return require('./dynamicOwners').setOwnerAlerts(enabled);
    if (key === 'human') { const d = readJsonFile('data/chatbot_pro_config.json'); d.humanMode = enabled; return writeJsonFile('data/chatbot_pro_config.json', d); }
    if (key === 'guard') return require('./systemControl').setAntiAbuseConfig({ enabled });
    if (key === 'callblock') return require('./botScope').runWithScope('main', () => require('./callBlocker').setCallBlocker(enabled));
    const def = GLOBAL_TOGGLES.find(t => t[0] === key);
    if (!def) throw new Error('Unknown toggle');
    const data = readJsonFile(def[2]);
    data.enabled = enabled;
    const out = writeJsonFile(def[2], data);
    // Anticall off mane sotti-i off: Call Blocker-o bondho.
    if (key === 'anticall' && !enabled) {
        try { require('./botScope').runWithScope('main', () => require('./callBlocker').setCallBlocker(false)); } catch {}
    }
    return out;
}
const EXTRA_TOGGLES = [
    ['chatbot', '🤖 Chatbot (AI Reply)'], ['inboxchatbot', '📥 Inbox Chatbot'], ['human', '🧑 Human Mode'], ['guard', '🛡️ Guard (Anti-Abuse)'],
    ['owneralert', '🔔 Owner Alert'], ['callblock', '📵 Call Blocker']
];
const TOGGLE_CATS = [
    ['call', '📞 Call & PM', ['anticall', 'callblock', 'pmblocker']],
    ['chat', '💬 Chat Features', ['chatbot', 'inboxchatbot', 'antidelete', 'antiedit', 'antieditgroup', 'autoread', 'autotyping', 'autostatus', 'human']],
    ['safety', '🛡️ Safety & Alert', ['guard', 'owneralert']]
];
function antieditCfgFile() { return activeSubSlot ? `data/sub-${activeSubSlot}/antiedit.json` : 'data/antiedit.json'; }
function toggleStateFor(key) {
    if (key === 'inboxchatbot') return withActiveBotScope(() => require('./features1215').inboxChatbotOn());
    if (key === 'callblock') {
        try { return withActiveBotScope(() => !!require('./callBlocker').getCallBlockState().enabled); } catch { return false; }
    }
    if (key === 'anticall' && activeSubSlot) {
        // Sub card-eo asol obostha: nijer toggle ba nijer Call Blocker.
        return require('./subBotSettings').toggleState(activeSubSlot, 'anticall') || toggleStateFor('callblock');
    }
    if (key === 'antiedit' || key === 'antieditgroup') {
        const d = readJsonFile(antieditCfgFile(), {});
        return key === 'antiedit' ? d.enabled !== false : d.group === true;
    }
    const global = globalToggleState(key);
    if (!activeSubSlot) return global;
    try { return require('./subBotSettings').toggleState(activeSubSlot, key); } catch { return !!require('./subBotSettings').TOGGLE_DEFAULTS[key]; }
}
function setToggleFor(key, enabled) {
    if (key === 'inboxchatbot') return withActiveBotScope(() => require('./features1215').setInboxChatbot(enabled));
    if (key === 'callblock') return withActiveBotScope(() => require('./callBlocker').setCallBlocker(enabled));
    if (key === 'antiedit' || key === 'antieditgroup') {
        const d = readJsonFile(antieditCfgFile(), {});
        if (key === 'antiedit') d.enabled = !!enabled; else d.group = !!enabled;
        if (typeof d.enabled !== 'boolean') d.enabled = true;
        if (typeof d.group !== 'boolean') d.group = false;
        writeJsonFile(antieditCfgFile(), d);
        if (activeSubSlot && key === 'antiedit') { try { require('./subBotSettings').setToggle(activeSubSlot, 'antiedit', enabled); } catch {} }
        return !!enabled;
    }
    if (activeSubSlot && require('./subBotSettings').PER_BOT_TOGGLES.includes(key)) {
        const out = require('./subBotSettings').setToggle(activeSubSlot, key, enabled);
        // Anticall off mane sotti-i off: oi sub-er Call Blocker-o bondho.
        if (key === 'anticall' && !enabled) {
            try { withActiveBotScope(() => require('./callBlocker').setCallBlocker(false)); } catch {}
        }
        return out;
    }
    if (activeSubSlot) throw new Error('Ei toggle shudhu Main Bot-er system setting — nijer Bot-er toggle gula upore ache.');
    return setGlobalToggle(key, enabled);
}
function togglesKeyboard(catId) {
    const labelOf = (key) => ([...GLOBAL_TOGGLES.map(t => [t[0], t[1]]), ...EXTRA_TOGGLES].find(t => t[0] === key) || [key, key])[1];
    const cats = activeSubSlot
        ? TOGGLE_CATS.map(([id, label, keys]) => [id, label, keys.filter(k => k === 'inboxchatbot' || k === 'callblock' || require('./subBotSettings').PER_BOT_TOGGLES.includes(k))]).filter(c => c[2].length)
        : TOGGLE_CATS;
    if (!catId) {
        const rows = cats.map(([id, label, keys], i) => [{ text: `${i + 1}. ${label} (${keys.length})`, callback_data: 'togcat:' + id }]);
        rows.push([{ text: '👥 Group Toggles (welcome/antilink/chatbot...)', callback_data: 'gtoggles' }]);
        rows.push([{ text: '⬅️ Main Menu', callback_data: 'menu' }]);
        return { inline_keyboard: rows };
    }
    const cat = cats.find(c => c[0] === catId) || cats[0];
    const rows = [];
    for (let i = 0; i < cat[2].length; i += 2) {
        rows.push(cat[2].slice(i, i + 2).map(key => ({
            text: `${labelOf(key)}: ${toggleStateFor(key) ? 'ON ✅' : 'OFF ❌'}`,
            callback_data: 'tg:' + key + ':' + cat[0]
        })));
    }
    rows.push([{ text: '⬅️ All Toggles', callback_data: 'toggles' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
    return { inline_keyboard: rows };
}
const GROUP_FEATURES = [
    ['welcome', '👋 Welcome'], ['goodbye', '👋 Goodbye'], ['antilink', '🔗 Antilink'],
    ['antitag', '🏷️ Antitag'], ['antibadword', '🤬 Antibadword'],
    ['chatbot', '🤖 Chatbot'], ['antibot', '🦾 Antibot'], ['antispam', '🛡️ Anti-Spam']
];
// Per-bot isolation: sub slot active thakle group feature data oi
// slot-er alada file-e, main-er sathe milbe na.
function withActiveBotScope(fn) {
    return require('./botScope').runWithScope(activeSubSlot ? 'sub:' + activeSubSlot : 'main', fn);
}
function groupFeatureState(jid, feature) {
    return withActiveBotScope(() => {
        if (feature === 'antibot') {
            const rel = activeSubSlot ? `data/sub-${activeSubSlot}/antibot.local.json` : 'data/antibot.local.json';
            return !!readJsonFile(rel)[jid]?.enabled;
        }
        try { return !!require('./groupFeatureControl').getGroupFeatureState(jid, feature); } catch { return false; }
    });
}
function setGroupFeatureState(jid, feature, enabled) {
    return withActiveBotScope(() => {
        if (feature === 'antibot') {
            const rel = activeSubSlot ? `data/sub-${activeSubSlot}/antibot.local.json` : 'data/antibot.local.json';
            const data = readJsonFile(rel);
            data[jid] = { ...(data[jid] || {}), enabled, action: data[jid]?.action || 'warn' };
            return writeJsonFile(rel, data);
        }
        return require('./groupFeatureControl').setGroupFeature(jid, feature, enabled);
    });
}

// Status-e Chatbot ON/OFF (Msk 2026-12-15): Group + Inbox alada line,
// main nijer, sub nijer slot-er state (main-er ta na).
function chatbotStatusLines(slot) {
    let groupOn = true, inboxOn = true;
    try {
        if (slot) groupOn = require('./subBotSettings').toggleState(slot, 'chatbot');
        else groupOn = require('../commands/chatbot').getChatbotGlobalEnabled();
    } catch { try { groupOn = readJsonFile('data/chatbot_pro_config.json').globalEnabled !== false; } catch {} }
    try {
        inboxOn = require('./botScope').runWithScope(slot ? 'sub:' + slot : 'main',
            () => require('./features1215').inboxChatbotOn());
    } catch {}
    return [`🤖 Chatbot (Group): ${groupOn ? 'ON 🟢' : 'OFF 🔴'}`,
        `📥 Inbox Chatbot: ${inboxOn ? 'ON 🟢' : 'OFF 🔴'}`];
}
async function buildStatusText(getSock, subBotsDep, showNumber = tgSessionIsOwner) {
    const sock = typeof getSock === 'function' ? getSock() : null;
    const mem = process.memoryUsage();
    let mode = 'public/public';
    try {
        const access = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'messageCount.json'), 'utf8')) || {};
        const fallback = access.isPublic === false ? 'private' : 'public';
        mode = `group:${access.groupMode || fallback} inbox:${access.inboxMode || fallback}`;
    } catch {}
    let commandCount = 0;
    try { commandCount = fs.readdirSync(path.join(ROOT, 'commands')).filter(f => f.endsWith('.js')).length; } catch {}
    let groups = 'unknown';
    if (sock?.groupFetchAllParticipating) {
        try {
            const all = await Promise.race([
                sock.groupFetchAllParticipating(),
                new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))
            ]);
            groups = String(Object.keys(all || {}).length);
        } catch { groups = 'unknown'; }
    }
    let lastBackup = 'unknown';
    try {
        const marker = JSON.parse(fs.readFileSync(path.join(STATE_DIR, 'last-backup.json'), 'utf8'));
        if (marker?.at) lastBackup = formatDhaka(marker.at) +
            (marker.fileName ? ` (${marker.fileName})` : '');
    } catch {}
    let localData = 'local files';
    try {
        const st = require('./persistent_data').getLocalDataStatus?.();
        localData = 'local files ✅ (backup Telegram-এ, local-এ নাই)';
    } catch {}
    const subList = (() => { try { return (subBotsDep || require('./subBots')).listSubBots(); } catch { return []; } })();
    const [groupMode, inboxMode] = mode.replace('group:','').replace('inbox:','').split(' ');
    return [
        '🤖 Mahiru Shiina — Status',
        '',
        '🔌 Connection',
        ...allBotNumberLines(sock, subList, showNumber),
        '',
        '🔐 Mode',
        `👥 Group Mode: ${groupMode === 'public' ? 'Public 🟢' : 'Private 🔴'}`,
        `📥 Inbox Mode: ${inboxMode === 'public' ? 'Public 🟢' : 'Private 🔴'}`,
        ...chatbotStatusLines(null),
        '',
        '🖥️ System',
        `⏱️ Uptime: ${fmtUptime(process.uptime())}`,
        (() => { try { return require('./hostingResources').getResourceLines().ram + ` (heap ${Math.round(mem.heapUsed / 1048576)} MB)`; } catch { return `🧠 RAM: ${Math.round(mem.rss / 1048576)} MB / 662 MB (0.65 GB) used, free ${Math.max(0, 662 - Math.round(mem.rss / 1048576))} MB`; } })(),
        (() => { try { return require('./hostingResources').getResourceLines().disk; } catch { return '💽 Disk: unknown / 1024 MB (1.00 GB)'; } })(),
        (() => { try { const ri = (subBotsDep || require('./subBots')).ramInfo(); return `🤖 Sub-Bot Slot: ${ri.current}টা use, ${ri.freeSlots}টা খালি, মোট ${ri.maxSubBots}টা (RAM অনুযায়ী)`; } catch { return '🤖 Sub-Bot Slot: unknown'; } })(),
        '',
        '📊 Bot Info',
        `⚙️ Version: ${settings.version || 'unknown'}`,
        `👥 Groups: ${groups}`,
        `🧩 Command files: ${commandCount}`,
        '',
        '💾 Backup & Data',
        `💾 Last backup: ${lastBackup}`,
        `🗄️ Data: ${localData}`,
        `🕒 Time: ${formatDhaka()}`,
    ].join('\n');
}

function buildSubStatusText(b, personLabel, showNumber = tgSessionIsOwner) {
    // Nijer mode-i (main/global na, inherit-o na — full isolation).
    let groupMode = 'public', inboxMode = 'public';
    try { const own = require('./subBotSettings').getMode(b.slot); groupMode = own.groupMode; inboxMode = own.inboxMode; } catch {}
    const mem = process.memoryUsage();
    return [
        `🤖 ${subLabel(b.slot)} — Status`,
        '',
        '🔌 Connection',
        subBotNumberLine(b, showNumber),
        ...(personLabel ? [`👤 Owner/Name: ${personLabel}`] : []),
        '',
        '🔐 Mode',
        `👥 Group Mode: ${groupMode === 'public' ? 'Public 🟢' : 'Private 🔴'}`,
        `📥 Inbox Mode: ${inboxMode === 'public' ? 'Public 🟢' : 'Private 🔴'}`,
        ...chatbotStatusLines(b.slot),
        // System (RAM/Disk/Uptime) shudhu Bot Owner dekhbe; sub-owner
        // nijer bot-er Details-e system data pabe na (Chunk A).
        ...(showNumber ? [
            '',
            '🖥️ System',
            `⏱️ Uptime: ${fmtUptime(process.uptime())}`,
            (() => { try { return require('./hostingResources').getResourceLines().ram; } catch { return `🧠 RAM: ${Math.round(mem.rss / 1048576)} MB used`; } })(),
            (() => { try { return require('./hostingResources').getResourceLines().disk; } catch { return '💽 Disk: unknown'; } })(),
        ] : []),
        '',
        '📊 Bot Info',
        `⚙️ Version: ${settings.version || 'unknown'}`,
        `🕒 Time: ${formatDhaka()}`
    ].join('\n');
}

// Short -> Expand (Msk 2026-12-13): /start shows 1-2 line summary only,
// Expand button edits in place to full status, Collapse returns to short.
// No filler/descriptive lines anywhere — only the main info.
async function buildShortStatusText(getSock, subBotsDep, showNumber = tgSessionIsOwner) {
    const sock = typeof getSock === 'function' ? getSock() : null;
    let groupMode = 'public', inboxMode = 'public';
    try {
        const access = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'messageCount.json'), 'utf8')) || {};
        const fallback = access.isPublic === false ? 'private' : 'public';
        groupMode = access.groupMode || fallback; inboxMode = access.inboxMode || fallback;
    } catch {}
    const ram = (() => { try { return require('./hostingResources').getResourceLines().ram; } catch { return `🧠 RAM: ${Math.round(process.memoryUsage().rss / 1048576)} MB`; } })();
    return ['🤖 Mahiru Shiina — Status', mainBotLine(sock, showNumber),
        `👥 Group: ${groupMode === 'public' ? 'Public 🟢' : 'Private 🔴'} · 📥 Inbox: ${inboxMode === 'public' ? 'Public 🟢' : 'Private 🔴'}`,
        ...chatbotStatusLines(null),
        ram].join('\n');
}
function buildShortSubStatusText(b, showNumber = tgSessionIsOwner) {
    return [`🤖 ${subLabel(b.slot)} — Status`,
        subBotNumberLine(b, showNumber),
        ...chatbotStatusLines(b.slot)].join('\n');
}
// NO Expand/Collapse inline buttons (Msk 2026-12-13): details row toggles.
// Text itself collapsed (Msk 2026-12-13): short 1-2 lines visible, the
// FULL previous arranged status sits inside a Telegram expandable
// blockquote — tap the text to expand/collapse in place. Expand button
// below is the fallback to the same full status screen. Only filler
// lines removed; every previous section/line preserved inside.
const expandableStatusText = (short, full) => full;
async function buildStartStatusText(getSock, subBotsDep, showNumber = tgSessionIsOwner) {
    return buildStatusText(getSock, subBotsDep, showNumber);
}
const buildStartSubStatusText = (b, personLabel, showNumber = tgSessionIsOwner) => buildSubStatusText(b, personLabel, showNumber);
function withTopRow(keyboard, row) {
    return { inline_keyboard: [row, ...((keyboard?.inline_keyboard) || [])] };
}
// Help registry (Msk 2026-12-14 16:44): bot-e ekhon inline
// button jvabe sajano ache thik sei tree — Main Menu category ->
// button -> tap korle je screen khule tar category/button.
// Same registries the menus use, so coverage check
// (scripts/check-bot-modes-help.js) proves none missing.
const helpCatNodes = (cats) => cats.map(c => ({ title: c[1], items: c[2] }));
const TOGGLE_LABELS = Object.fromEntries([...GLOBAL_TOGGLES.map(t => [t[0], t[1]]), ...EXTRA_TOGGLES]);
const HELP_INSIDE = {
    wa: () => helpCatNodes(WA_CATS),
    tools: () => helpCatNodes(TOOLS_CATS),
    owner: () => helpCatNodes(OWNER_CATS),
    'x:menu': () => helpCatNodes(EXTRA_CATS),
    toggles: () => [
        ...TOGGLE_CATS.map(([id, label, keys]) => ({
            title: label,
            items: keys.map(k => [`${TOGGLE_LABELS[k] || k}: ON/OFF`, `tg:${k}:${id}`]),
        })),
        { title: '👥 Group Toggles', items: [['👥 Group Toggles (welcome/antilink/chatbot...)', 'gtoggles']] },
    ],
    mode: () => [{ title: '🔐 Mode Screen', items: [['👥 Group Mode: Public/Private', 'mode_group'], ['📥 Inbox Mode: Public/Private', 'mode_inbox']] }],
    backup: () => [{ title: '💾 Backup Screen', items: [['💾 Normal Backup', 'backup_normal'], ['🔐 Full Backup (Session shoho)', 'backup_full']] }],
    mainpower: () => [{ title: '⏻ Main Bot Power Screen', items: [['🟢 ON (Normal)', 'mainpower:on'], ['🔇 Silent ON', 'mainpower:silent'], ['🔴 Full OFF', 'mainpower:off']] }],
    subbots: () => [{ title: '🤖 Sub-Bots Screen', items: [['1. 📋 Sub-Bot List & Status', 'subcat:list'], ['2. ➕ Add Sub-Bot (Pairing)', 'subadd'], ['3. 🗑️ Remove Sub-Bot', 'subcat:remove'], ['4. 👤 User Limit (Per User)', 'sublimitmenu'], ['5. 💾 আমার Bot Backup / Restore (user নিজের Bot)', 'mybackup'], ['6. 🚪 Sub-Bot Logout (user নিজের Bot / Owner যেকোনো)', 'sublogout']] }],
};
// TG Help-e shudhu Telegram command/button/details (Msk 2026-12-16):
// WhatsApp command category (commands/help MENU_CATEGORIES) ekhane na.
const helpTgCats = () => [
    {
        title: '🏠 Main Menu (/start)',
        items: [
            ...MAIN_CATS.map(([id, label, cmds]) => [
                `${label} (${cmds.length}ta button)`, 'mcat:' + id,
                [{ title: label, items: cmds.map(([l, a]) => HELP_INSIDE[a] ? [l, a, HELP_INSIDE[a]()] : [l, a]) }],
            ]),
            ['❓ Help — সব Command কিভাবে কাজ করে', 'help'],
        ],
    },
    { title: '⌨️ Slash Command (type করে)', items: [['/start','menu'],['/help','help'],['/status','status'],['/details','details'],['/backup','backup'],['/restore','restore'],['/ping','ping'],['/groups','groups'],['/logs','logs'],['/mode','mode'],['/restart','restart'],['/update','update'],['/inbox','inbox'],['/tools','tools'],['/health','health'],['/apitest','apitest'],['/broadcast','broadcast'],['/tgbroadcast','tgbroadcast'],['/chanwa','chanwa'],['/topcmd','topcmd'],['/banlist','banlist'],['/anticall','anticall'],['/toggles','toggles'],['/subbots','subbots'],['/owner','owner'],['/ownerlist','ownerlist'],['/sudolist','sudolist'],['/lockdown','lockdown'],['/pair','pair'],['/extra','x:menu'],['/daily','x:daily'],['/calls','x:calls'],['/contacts','x:contacts:0'],['/admins','tgadmins'],['/addadmin','tgadminadd'],['/removeadmin','tgadmindel'],['/cancel','menu']] },
];
const HELP_TEXT = [
    '🤖 Mahiru Telegram Control (Owner only)',
    '',
    '/status — WhatsApp bot status/details',
    '/details — same as /status',
    '/backup — Normal / Full backup button screen',
    '/help — এই list',
    'Button menu: /start',
    '',
    '♻️ Restore: Mahiru backup file (.json.gz) এই chat-এ Document হিসেবে পাঠাও, bot restore করে restart হবে. Restore-এর আগে safety backup নেওয়া হয়.'
].join('\n');

/**
 * Handle one Telegram update. deps injectable for tests:
 * { fetchImpl, getSock, restoreBuffer, createBackup, exitProcess }
 */
// Per-admin session isolation: pending input / broadcast / list indexes /
// sub-bot context are swapped per role so a sub-bot admin can never inherit
// (or hijack) the main admin's pending action, and vice versa. Polling
// handles updates sequentially, so swapping globals around one update is safe.
const tgSessions = new Map();
const TG_SESSION_VARS = ['pendingBroadcast','pendingInput','lastGroupList','lastOwnerList','lastSudoList','lastUserPick','lastChatIds','lastWaGroups','lastWaMembers','lastWaChatIds','lastXChats','lastXGroups','lastXMsgs','lastXContacts','activeSubSlot'];
async function handleTelegramUpdate(update, deps = {}) {
    const config = deps.config || tgConfig();
    // Channel post (bot channel-admin holei ase): mapping thakle AI sajiye
    // WhatsApp group-e auto post. Auth-er age — channel post-e sender nai.
    if (update?.channel_post || update?.edited_channel_post) {
        try {
            const cwMod = require('./channelToWhatsApp');
            const cwFn = update.edited_channel_post ? cwMod.processEditedChannelPost : cwMod.processChannelPost;
            // Per-bot alada data (Msk 2026-12-17): main mapping main
            // file-e shudhu main bot diye, prottek sub-er mapping tar
            // data/sub-<slot> file-e shudhu oi sub socket diye
            // (Msk 2026-12-24: sub fallback bondho — main na thakle
            // post atke notice, sub diye jabe na; ultotao na),
            // report sub-owner-er kache.
            // Admin tag: sub-e @MSKBro0 token sub-owner-er (paired
            // number-er) LID mention hobe, number kokhono na.
            const sb = deps.subBots || require('./subBots');
            const subList = (() => { try { return sb.listSubBots() || []; } catch { return []; } })()
                .filter(b => b.status !== 'empty' && b.mode !== 'off');
            const scopes = [{ slot: null }, ...subList.map(b => ({ slot: b.slot }))];
            const results = [];
            for (const { slot } of scopes) {
                const scope = slot ? 'sub:' + slot : 'main';
                const file = cwMod.fileForScope(scope);
                if (slot && !require('fs').existsSync(file)) continue;
                const subSock = slot ? sb.getSubBotSocket?.(slot) : null;
                // Sub disconnected holeo skip na: process-e giye
                // post atke sub-owner-ke notice jabe, main diye
                // post jabe na (Msk 2026-12-24).
                const notifyChat = slot
                    ? String((deps.subAdmins || getSubAdmins())[slot] || config.chatId)
                    : config.chatId;
                const r = await require('./botScope').runWithScope(scope, () => cwFn(update, {
                    file,
                    getSock: slot ? () => subSock : deps.getSock,
                    ...(slot ? { ownerJid: String(subSock?.user?.lid || '').replace(/:\d+(?=@)/, '') } : {}),
                    fetchImpl: deps.fetchImpl || fetch, token: config.token, tgApi,
                    notify: (t) => sendRichNotice(deps.fetchImpl || fetch, config.token, notifyChat, t)
                }));
                if (r) results.push({ scope, ...r });
            }
            const handled = results.find(r => r.handled);
            return handled ? { handled: true, results } : (results[0] || { handled: false, reason: 'no-mapping' });
        } catch (e) { console.warn('[CHANWA] channel post failed:', e.message); return { handled: false, reason: e.message }; }
    }
    const auth = (config.token && config.chatId) ? isAuthorizedTelegramUpdate(update, config, deps.subAdmins, deps.mainAdmins, deps.subBotAdmins) : { ok: false };
    // Any-admin Premium tracking: learn this admin's is_premium before any
    // reply is rendered, so this very menu already follows the global flag.
    try { learnAdminPremium(update, auth, config); } catch {}
    if (!auth.ok) return handleTelegramUpdateInner(update, deps); // logs + denies inside
    try {
        const m0 = update?.message || update?.callback_query?.message;
        if (m0 && String(m0.chat?.id) === String(auth.senderId)) recordTgUser(auth.senderId, update?.callback_query?.from || m0.from);
    } catch {}
    const key = 'user:' + auth.senderId; // each main/sub/guest user isolated
    const saved = tgSessions.get(key) || {};
    const live = { pendingBroadcast, pendingInput, lastGroupList, lastOwnerList, lastSudoList, lastUserPick, lastChatIds, lastWaGroups, lastWaMembers, lastWaChatIds, lastXChats, lastXGroups, lastXMsgs, lastXContacts, activeSubSlot, navStack, navCurrent };
    pendingBroadcast = saved.pendingBroadcast ?? null; pendingInput = saved.pendingInput ?? null;
    lastGroupList = saved.lastGroupList || []; lastOwnerList = saved.lastOwnerList || []; lastSudoList = saved.lastSudoList || [];
    lastUserPick = saved.lastUserPick || []; lastChatIds = saved.lastChatIds || []; lastWaGroups = saved.lastWaGroups || [];
    lastWaMembers = saved.lastWaMembers || []; lastWaChatIds = saved.lastWaChatIds || []; lastXChats = saved.lastXChats || [];
    lastXGroups = saved.lastXGroups || []; lastXMsgs = saved.lastXMsgs || []; lastXContacts = saved.lastXContacts || [];
    navStack = saved.navStack || []; navCurrent = saved.navCurrent || null;
    activeSubSlot = auth.role === 'sub' ? (auth.allSubs ? (saved.activeSubSlot ?? auth.slot ?? null) : ((auth.slots || []).includes(saved.activeSubSlot) ? saved.activeSubSlot : auth.slot)) : auth.role === 'guest' ? null : (saved.activeSubSlot ?? null);
    tgSessionRole = auth.role === 'main' ? 'main' : 'sub';
    try { return await handleTelegramUpdateInner(update, deps); }
    finally {
        tgSessions.set(key, { pendingBroadcast, pendingInput, lastGroupList, lastOwnerList, lastSudoList, lastUserPick, lastChatIds, lastWaGroups, lastWaMembers, lastWaChatIds, lastXChats, lastXGroups, lastXMsgs, lastXContacts, activeSubSlot, navStack, navCurrent });
        ({ pendingBroadcast, pendingInput, lastGroupList, lastOwnerList, lastSudoList, lastUserPick, lastChatIds, lastWaGroups, lastWaMembers, lastWaChatIds, lastXChats, lastXGroups, lastXMsgs, lastXContacts, activeSubSlot, navStack, navCurrent } = live);
        tgSessionRole = 'main';
    }
}
async function handleTelegramUpdateInner(update, deps = {}) {
    const fetchImpl = deps.fetchImpl || fetch;
    const config = deps.config || tgConfig();
    const { token, chatId } = config;
    const msg = update?.message || update?.edited_message || update?.callback_query?.message;
    if (!msg || !token || !chatId) return { handled: false, reason: 'no-message-or-config' };
    const auth = isAuthorizedTelegramUpdate(update, config, deps.subAdmins, deps.mainAdmins, deps.subBotAdmins);
    if (!auth.ok) { logUnauthorizedAttempt(auth, update); return { handled: false, reason: auth.reason }; }
    const role = auth.role || 'main';           // 'main' | 'sub' (owns sub-bot(s)) | 'guest' (limited welcome)
    let ownedSlots = role === 'sub' ? (auth.slots || [auth.slot]).filter(Boolean) : [];
    if (role === 'sub' && auth.allSubs) {
        try { ownedSlots = (deps.subBots || require('./subBots')).listSubBots().filter(b => b.status !== 'empty').map(b => b.slot); } catch {}
        if (activeSubSlot && !ownedSlots.includes(activeSubSlot)) ownedSlots = [...ownedSlots, activeSubSlot].sort((a,b)=>a-b);
    }
    const subSlot = role === 'sub' ? (ownedSlots.includes(activeSubSlot) ? activeSubSlot : ownedSlots[0]) : null;
    if (role === 'sub') activeSubSlot = subSlot;
    if (role === 'guest') activeSubSlot = null;
    const isOwner = role === 'main' && !!auth.isOwner;
    tgSessionIsOwner = isOwner;
    // Telegram Broadcast: Owner sobsomoy; Bot Admin (role main) +
    // Sub-Bot Admin (allSubs) + Sub-Bot Owner (role sub, Chunk A
    // parity) shudhu Admin Broadcast toggle ON thakle; guest kokhonoi
    // na. Toggle OFF = Owner-er kill switch, sub-owner-o bondho.
    const canTgBroadcast = () => isOwner || (adminBroadcastEnabled() && (role === 'main' || role === 'sub'));
    const replyChatId = role === 'main' && String(msg.chat.id) === String(chatId) ? chatId : String(msg.chat.id);
    // No free pairing slot (RAM limit): Add/Pair button is replaced by a
    // 'জায়গা খালি নাই' button showing slots used/total; pairing never starts.
    // This sender's own sub-bot count vs their per-user limit.
    // Main role unlimited here (RAM slot limit still applies below).
    const myUserLimit = () => {
        const mine = slotsForSubAdmin(auth.senderId, deps.subAdmins || getSubAdmins());
        let used = mine.length;
        try {
            const list = (deps.subBots || require('./subBots')).listSubBots();
            used = list.filter(b => mine.includes(b.slot) && b.status !== 'empty').length;
        } catch {}
        return subBotUserLimit.evaluateUserLimit({ settings: getSubBotUserLimitSettings(), userId: auth.senderId, used, isMain: role === 'main' });
    };
    const userLimitText = (ev) => `🚫 তোমার Bot limit শেষ — ${ev.used}/${ev.limit}ta use করেছো.\nLimit বাড়ালে আবার add করতে পারবা.`;
    // Self-pair (Msk 2026-12-14): assigned slot empty holeo normal user
    // dead-end dekhbe na — nijer Telegram ID diye nijei pair korbe.
    const myLiveSlots = () => {
        try { return (deps.subBots || require('./subBots')).listSubBots()
            .filter(b => ownedSlots.includes(b.slot) && b.status !== 'empty').map(b => b.slot); }
        catch { return ownedSlots.slice(); }
    };
    // Normal user pairing: nijer assign kora empty slot age, nahole karo
    // assign na kora khali slot. Onner assign kora slot kokhono na.
    // Pair hole Bot-ta ei Telegram ID-r-i hobe (setSubAdmin).
    const bindOwnSlot = (slot) => {
        setSubAdmin(slot, auth.senderId);
        if (deps.subAdmins && typeof deps.subAdmins === 'object') deps.subAdmins[slot] = String(auth.senderId);
    };
    const pairOwnBot = async (digits, opts = {}) => {
        const subBots = deps.subBots || require('./subBots');
        if (!subBots.pairSubBotWithNumber) {
            const r = await subBots.addSubBot(digits, opts);
            setSubAdmin(r.slot, auth.senderId);
            return r;
        }
        const ownersMap = deps.subAdmins || getSubAdmins();
        const list = subBots.listSubBots();
        const maxSlot = subBots.ramInfo().maxSubBots;
        let slot = ownedSlots.find(sl => { const b = list.find(x => x.slot === sl); return !b || b.status === 'empty'; });
        if (!slot) {
            for (let sl = 1; sl <= maxSlot; sl++) {
                const b = list.find(x => x.slot === sl);
                const assigned = ownersMap[sl] ?? ownersMap[String(sl)];
                if ((!b || b.status === 'empty') && (!assigned || String(assigned) === String(auth.senderId))) { slot = sl; break; }
            }
        }
        if (!slot) return null;
        // Pairing attempt-er agei bind: fail (401) holeo Bot-ta tar-i
        // thakbe, Resend/Edit locked hobe na (Msk 2026-12-14 19:18).
        bindOwnSlot(slot);
        const r = await subBots.pairSubBotWithNumber(slot, digits, opts);
        bindOwnSlot(r.slot); // creator owns this bot
        return r;
    };
    const addSubBotButton = (label) => { label = label || (role === 'main' ? '➕ Add Sub-Bot (Pairing)' : '➕ আমার Bot add করো');
        try {
            if (role !== 'main') {
                const ev = myUserLimit();
                if (!ev.canAdd) return { text: `🚫 Limit শেষ — ${ev.used}/${ev.limit} Bot`, callback_data: 'sublimit', style: 'danger' };
                const ri2 = (deps.subBots || require('./subBots')).ramInfo();
                if (ri2.canAdd < 1) return { text: '🚫 জায়গা খালি নাই', callback_data: 'noslot', style: 'danger' };
                return { text: `${label} (${ev.used}/${ev.limit})`, callback_data: 'subadd', style: 'success' };
            }
            const ri = (deps.subBots || require('./subBots')).ramInfo();
            if (ri.canAdd < 1) return { text: `🚫 জায়গা খালি নাই (No slot available) — ${ri.current}/${ri.maxSubBots} slot used`, callback_data: 'noslot' };
            return { text: `${label} (${ri.current}/${ri.maxSubBots} slot used)`, callback_data: 'subadd' };
        } catch { return { text: label, callback_data: 'subadd' }; }
    };
    const homeKb = () => role === 'guest'
        ? { inline_keyboard: [[{ text: '🏠 Menu', callback_data: 'guestmenu' }]] }
        : role === 'sub' && myLiveSlots().length
        ? { inline_keyboard: [[{ text: '🎛️ আমার Bot Menu', callback_data: 'subctx:' + (myLiveSlots()[0] ?? subSlot) + ':menu' }, { text: '🤖 আমার Bot List', callback_data: 'subbots' }]] }
        : role === 'sub'
        ? { inline_keyboard: [[{ text: '🏠 Menu', callback_data: 'guestmenu' }]] }
        : mainKeyboard();
    const tgAdminListText = () => {
        const owners = mainAdminIds(config) || [];
        const added = getMainAdmins();
        return `👑 Bot Admin (Main+Sub)\n\n👑 Original Owner: ${owners.length ? ownerTagLinkHtml() : '(TELEGRAM_ADMIN_ID set নাই)'}\n👑 Added Bot Admin (${added.length}):${added.length ? '\n' + added.map((id, i) => `${i + 1}. ${maskTelegramId(id)}`).join('\n') : ' কেউ নাই'}\n\nBot Admin main bot + সব Sub-Bot full control করতে পারবে, notice-ও পাবে. কিন্তু admin add/remove শুধু original owner-ই করতে পারবে; owner-ke remove করা যাবে না.`;
    };
    const tgAdminKeyboard = () => ({ inline_keyboard: [
        [{ text: '➕ Add Bot Admin', callback_data: 'tgadminadd' }, { text: '➖ Remove Bot Admin', callback_data: 'tgadmindel' }],
        [{ text: '⬅️ Owner Commands', callback_data: 'owner' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
    const denyAdminManage = async () => { await send('🔒 Telegram admin add/remove শুধু original owner করতে পারবে. Added admin main bot full control করতে পারলেও admin manage করতে পারবে না.', mainKeyboard()); return 'tgadmin-owner-only'; };
    const addMainAdminById = async (raw) => {
        if (!isOwner) return denyAdminManage();
        const tgId = String(raw || '').replace(/\D/g, '');
        if (!/^\d{5,15}$/.test(tgId)) { await send('❌ সঠিক Telegram user ID দাও (শুধু number, যেমন 123456789). Username দিয়ে হবে না.\nCommand: /addbotadmin 123456789', tgAdminKeyboard()); return 'tgadmin-invalid-id'; }
        if ((mainAdminIds(config) || []).includes(tgId)) { await send('⚠️ এই ID original owner-এর — take remove করা যাবে না, আলাদা add-ও লাগবে না.', tgAdminKeyboard()); return 'tgadmin-is-owner'; }
        const added = getMainAdmins();
        if (added.includes(tgId)) { await send(`ℹ️ ${maskTelegramId(tgId)} already Bot Admin আছে.`, tgAdminKeyboard()); return 'tgadmin-exists'; }
        setMainAdmins([...added, tgId]);
        let note = 'Take বলো এই bot-এ /start দিতে.';
        try { await sendRichNotice(fetchImpl, token, tgId, '👑 Tumi Mahiru Bot Admin হয়েছো. /start দিলে main bot + সব Sub-Bot full control করতে পারবা. Admin add/remove শুধু original owner করতে পারবে.'); note = 'Take Telegram-এ notice পাঠানো হয়েছে.'; }
        catch { note = 'Se এখনো bot start করে নাই বলে notice যায়নি — take বলো এই bot-এ /start দিতে.'; }
        await send(`✅ Bot Admin add হয়েছে: ${maskTelegramId(tgId)}\n${note}\n\n${tgAdminListText()}`, tgAdminKeyboard(), { rich: true });
        return 'tgadmin-added';
    };
    const removeMainAdminById = async (raw) => {
        if (!isOwner) return denyAdminManage();
        const tgId = String(raw || '').replace(/\D/g, '');
        if ((mainAdminIds(config) || []).includes(tgId)) { await send('🚫 Original owner-ke remove করা যাবে না.', tgAdminKeyboard()); return 'tgadmin-owner-protected'; }
        const added = getMainAdmins();
        if (!added.includes(tgId)) { await send(`❌ ${maskTelegramId(tgId) || 'এই ID'} added Bot Admin list-এ নাই.`, tgAdminKeyboard()); return 'tgadmin-not-found'; }
        setMainAdmins(added.filter(id => id !== tgId));
        try { await sendRichNotice(fetchImpl, token, tgId, '🔒 তোমার Mahiru Bot Admin access remove করা হয়েছে.'); } catch {}
        await send(`✅ Bot Admin remove হয়েছে: ${maskTelegramId(tgId)}\n\n${tgAdminListText()}`, tgAdminKeyboard(), { rich: true });
        return 'tgadmin-removed';
    };
    const subAdminListText = () => {
        const added = getSubBotAdmins();
        return `👤 Sub-Bot Admin (All Subs, main bot না)\n\nAdded (${added.length}):${added.length ? '\n' + added.map((id,i)=>`${i+1}. ${maskTelegramId(id)}`).join('\n') : ' কেউ নাই'}\n\nEra সব Sub-Bot control করতে পারবে, কিন্তু main bot / Bot Admin setting / backup / global setting পারবে না.\n👑 Bot Admin = main + সব sub. 👤 Sub-Bot Admin = সব sub, main না. 🏠 Sub-Bot Owner = শুধু নিজের pair করা sub.`;
    };
    const subAdminKeyboard = () => ({ inline_keyboard: [
        [{ text: '➕ Add Sub-Bot Admin', callback_data: 'subadminadd' }, { text: '➖ Remove Sub-Bot Admin', callback_data: 'subadmindelglobal' }],
        [{ text: '🏠 Sub-Bot Owner List', callback_data: 'subowners' }, { text: '👑 Bot Admin (Main+Sub)', callback_data: 'tgadmins' }],
        [{ text: '⬅️ Owner Commands', callback_data: 'owner' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
    const addSubBotAdminById = async (raw) => {
        if (!isOwner) return denyAdminManage();
        const tgId = String(raw || '').replace(/\D/g, '');
        if (!/^\d{5,15}$/.test(tgId)) { await send('❌ সঠিক Telegram user ID দাও. Command: /addsubadmin 123456789', subAdminKeyboard()); return 'subbotadmin-invalid-id'; }
        if ((mainAdminIds(config) || []).includes(tgId) || getMainAdmins().includes(tgId)) { await send('⚠️ এই ID Bot Admin (Main+Sub) — se emnitei main+সব sub control করতে পারে.', subAdminKeyboard()); return 'subbotadmin-is-main'; }
        const added = getSubBotAdmins();
        if (added.includes(tgId)) { await send(`ℹ️ ${maskTelegramId(tgId)} already Sub-Bot Admin আছে.`, subAdminKeyboard()); return 'subbotadmin-exists'; }
        setSubBotAdmins([...added, tgId]);
        try { await sendRichNotice(fetchImpl, token, tgId, '👤 Tumi Mahiru Sub-Bot Admin হয়েছো. /start দিলে সব Sub-Bot control করতে পারবা, main bot না.'); } catch {}
        await send(`✅ Sub-Bot Admin add হয়েছে: ${maskTelegramId(tgId)} (সব Sub-Bot, main bot না)\n\n${subAdminListText()}`, subAdminKeyboard(), { rich: true });
        return 'subbotadmin-added';
    };
    const removeSubBotAdminById = async (raw) => {
        if (!isOwner) return denyAdminManage();
        const tgId = String(raw || '').replace(/\D/g, '');
        const added = getSubBotAdmins();
        if (!added.includes(tgId)) { await send('❌ এই ID Sub-Bot Admin list-এ নাই.', subAdminKeyboard()); return 'subbotadmin-not-found'; }
        setSubBotAdmins(added.filter(id => id !== tgId));
        try { await sendRichNotice(fetchImpl, token, tgId, '🔒 তোমার Mahiru Sub-Bot Admin access remove করা হয়েছে.'); } catch {}
        await send(`✅ Sub-Bot Admin remove হয়েছে: ${maskTelegramId(tgId)}\n\n${subAdminListText()}`, subAdminKeyboard(), { rich: true });
        return 'subbotadmin-removed';
    };
    const origGetSock = deps.getSock;
    deps = { ...deps, getSock: () => {
        if (!activeSubSlot) return origGetSock?.();
        const sb = deps.subBots || require('./subBots');
        return sb.getSubBotSocket ? sb.getSubBotSocket(activeSubSlot) : origGetSock?.();
    } };

    let editMessageId = update?.callback_query?.message?.message_id || null;
    // Previous-choice tag: click kora button-er label ager screen
    // (navCurrent) theke; typed command-e tag nai, notun reply.
    const choiceLabel = (() => {
        const data = update?.callback_query?.data;
        if (!data || data === 'nav:back' || data === 'menu') return null;
        const btn = (navCurrent?.keyboard?.inline_keyboard || []).flat()
            .find(b => String(b?.callback_data || '') === String(data));
        return btn?.text ? String(btn.text).replace(/^\s*\d+[.)]\s*/, '').trim() : null;
    })();
    let choiceTagUsed = false;
    // Ephemeral Messages (Bot API 10.2-10.4, Msk 2026-12-13): in a shared
    // chat (group/supergroup/channel) a button tap must change the message
    // ONLY on the tapper's screen; everyone else keeps the original.
    // First tap: sendMessage + ephemeral_message_parameters
    // {receiver_user_id, callback_query_id, replace_callback_query_message}
    // shows the new screen in place of the original for that user only.
    // Later taps come from the ephemeral message itself
    // (message.ephemeral_message_id) and are edited with
    // editEphemeralMessageText. Revert deletes the ephemeral message,
    // restoring the original. Private chat keeps edit-in-place unchanged.
    // Any ephemeral rejection falls back to the old edit-in-place path.
    const cbq = update?.callback_query || null;
    const ephemeralCtx = (cbq && ['group', 'supergroup', 'channel'].includes(msg.chat?.type) && cbq.from?.id)
        ? { receiverUserId: cbq.from.id, callbackQueryId: cbq.id, ephemeralMessageId: cbq.message?.ephemeral_message_id || null }
        : null;
    let ephemeralSentId = ephemeralCtx?.ephemeralMessageId || null;
    let ephemeralFailed = false;
    // Pending->confirm same-message edit (Msk 2026-12-13 08:41): the
    // '⏳ WhatsApp-এ ফাইল পাঠানো হচ্ছে, confirm হলে জানাবো' message itself
    // EDITS into the ✅/❌ result. waPending records its message_id; the
    // next confirm/failure send() edits THAT message, no new message.
    let pendingConfirmEditId = null;
    // Media/document sends from a group tap (backup file, photo, export)
    // also go ephemeral-only-to-tapper where the Bot API allows it
    // (sendDocument/sendPhoto accept ephemeral_message_parameters);
    // rejection retries once as a normal shared send.
    const tgFormEph = async (method, build) => {
        if (!ephemeralCtx || ephemeralFailed) return tgForm(fetchImpl, token, method, build);
        try {
            return await tgForm(fetchImpl, token, method, (premium) => {
                const form = build(premium);
                form.append('ephemeral_message_parameters', JSON.stringify({
                    receiver_user_id: ephemeralCtx.receiverUserId,
                    callback_query_id: ephemeralCtx.callbackQueryId
                }));
                return form;
            });
        } catch (e) {
            ephemeralFailed = true;
            console.warn('[TG CONTROL] ephemeral media rejected, falling back to shared send:', e.message);
            return tgForm(fetchImpl, token, method, build);
        }
    };
    const withRevertButton = (kb) => {
        if (!kb?.inline_keyboard?.length) return kb;
        const rows = kb.inline_keyboard.filter(row => !(row || []).some(b => b?.callback_data === 'eph:revert'));
        return { ...kb, inline_keyboard: [...rows, [{ text: '↩️ Revert', callback_data: 'eph:revert' }]] };
    };
    const sendRaw = async (text, keyboard, richHtml = null) => {
        if (role !== 'main') {
            text = subBotUserLimit.guestSafeText(text);
            if (richHtml) richHtml = subBotUserLimit.guestSafeText(richHtml);
            if (keyboard?.inline_keyboard) keyboard = { ...keyboard, inline_keyboard: keyboard.inline_keyboard.map(row => (row || []).map(b => b?.text ? { ...b, text: subBotUserLimit.guestSafeText(b.text) } : b)) };
        }
        // Normal user Main/Sub distinction janbe na (Msk): tar header
        // 'Amar Bot control'; owner/admin screen-e Sub-Bot N thake.
        const ctxLabel = role === 'main' ? subLabel(activeSubSlot) : 'আমার Bot';
        if (activeSubSlot && !String(text).includes(ctxLabel)) {
            const nm = subPairState()[activeSubSlot]?.name;
            text = `🤖 ${ctxLabel}${nm ? ' (' + escCode(nm) + ')' : ''} control\n\n` + text;
        }
        if (richHtml && activeSubSlot && !String(richHtml).includes(ctxLabel)) {
            const nm = subPairState()[activeSubSlot]?.name;
            richHtml = `<p>🤖 ${ctxLabel}${nm ? ' (' + escCode(nm) + ')' : ''} control</p>` + richHtml;
        }
        // Rich reject hole plain fallback-eo porishkar lekha (Msk
        // 2026-12-20): update-complete card-e *Mahiru Shiina* asterisk
        // raw asto karon plain body clean hoto na.
        if (richHtml) text = cleanNoticeText(text);
        const isHtml = /<a href="https:\/\/wa\.me\//.test(String(text)) || String(text).includes('<code>') || String(text).includes('<blockquote') || /&(?:amp|lt|gt);/.test(String(text));
        const body = { chat_id: replyChatId, text, ...(isHtml ? { parse_mode: 'HTML', disable_web_page_preview: true } : {}), ...(keyboard ? { reply_markup: keyboard } : {}) };
        const attempt = async (b) => {
            if (ephemeralCtx && !ephemeralFailed) {
                const kb = withRevertButton(b.reply_markup);
                try {
                    if (ephemeralSentId) {
                        return await tgApi(fetchImpl, token, 'editEphemeralMessageText', {
                            chat_id: replyChatId,
                            receiver_user_id: ephemeralCtx.receiverUserId,
                            ephemeral_message_id: ephemeralSentId,
                            text: b.text,
                            ...(b.parse_mode ? { parse_mode: b.parse_mode, disable_web_page_preview: true } : {}),
                            ...(kb ? { reply_markup: kb } : {}),
                            __skipPremiumStages: true
                        });
                    }
                    const result = await tgApi(fetchImpl, token, 'sendMessage', {
                        ...b,
                        ...(kb ? { reply_markup: kb } : {}),
                        ephemeral_message_parameters: {
                            receiver_user_id: ephemeralCtx.receiverUserId,
                            callback_query_id: ephemeralCtx.callbackQueryId,
                            replace_callback_query_message: true
                        },
                        __skipPremiumStages: true
                    });
                    if (result?.ephemeral_message_id) ephemeralSentId = result.ephemeral_message_id;
                    return result;
                } catch (e) {
                    if (/message is not modified/i.test(e.message)) return null;
                    // HTML/copy-button errors are handled by sendRaw's outer
                    // retry with a fixed body; anything else means ephemeral
                    // is unavailable here -> old edit-in-place behaviour.
                    if (/parse|entities|tag/i.test(e.message)) throw e;
                    if (hasCopyButton(b.reply_markup) && /copy|button/i.test(e.message)) throw e;
                    ephemeralFailed = true;
                    console.warn('[TG CONTROL] ephemeral message rejected, falling back to edit-in-place:', e.message);
                }
            }
            if (editMessageId) {
                try { return await tgApi(fetchImpl, token, 'editMessageText', { ...b, message_id: editMessageId }); }
                catch (e) {
                    if (/message is not modified/i.test(e.message)) return null;
                    if (hasCopyButton(b.reply_markup) && /copy|button/i.test(e.message)) throw e;
                    console.warn('[TG CONTROL] editMessageText failed, sending new message:', e.message);
                }
            }
            return tgApi(fetchImpl, token, 'sendMessage', b);
        };
        // Rich first (heading/list/table). Any rejection -> plain attempt
        // below, same keyboard/footer, no duplicate message. Ephemeral
        // rich uses sendRichMessage + ephemeral_message_parameters on the
        // first tap and editEphemeralMessageText rich_message after that;
        // private/shared edit uses editMessageText rich_message.
        if (richHtml) {
            const tag = (!choiceTagUsed && choiceLabel && editMessageId) ? choiceTagHtml(choiceLabel) : '';
            choiceTagUsed = true;
            const richMessage = { html: (tag + String(richHtml) + richButtonsHtml(keyboard)).slice(0, 30000), skip_entity_detection: true };
            try {
                if (ephemeralCtx && !ephemeralFailed) {
                    const kb = withRevertButton(keyboard);
                    if (ephemeralSentId) {
                        return await tgApi(fetchImpl, token, 'editEphemeralMessageText', {
                            chat_id: replyChatId,
                            receiver_user_id: ephemeralCtx.receiverUserId,
                            ephemeral_message_id: ephemeralSentId,
                            rich_message: richMessage,
                            __skipPremiumStages: true
                        });
                    }
                    const result = await tgApi(fetchImpl, token, 'sendRichMessage', {
                        chat_id: replyChatId,
                        rich_message: richMessage,
                        ephemeral_message_parameters: {
                            receiver_user_id: ephemeralCtx.receiverUserId,
                            callback_query_id: ephemeralCtx.callbackQueryId,
                            replace_callback_query_message: true
                        },
                        __skipPremiumStages: true
                    });
                    if (result?.ephemeral_message_id) ephemeralSentId = result.ephemeral_message_id;
                    return result;
                }
                if (editMessageId) {
                    return await tgApi(fetchImpl, token, 'editMessageText', {
                        chat_id: replyChatId, message_id: editMessageId,
                        rich_message: richMessage
                    });
                }
                return await tgApi(fetchImpl, token, 'sendRichMessage', {
                    chat_id: replyChatId, rich_message: richMessage
                });
            } catch (e) {
                if (/message is not modified/i.test(e.message)) return null;
                console.warn('[TG CONTROL] rich message rejected, falling back to plain:', e.message);
            }
        }
        try { return await attempt(body); }
        catch (e) {
            if (isHtml && /parse|entities|tag/i.test(e.message)) {
                const plain = cleanNoticeText(String(text).replace(/<a href="[^"]*">([^<]*)<\/a>/g, '$1').replace(/<\/?(?:code|blockquote[^>]*|b|i)>/g, '')
                    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
                return attempt({ chat_id: replyChatId, text: plain, ...(keyboard ? { reply_markup: keyboard } : {}) });
            }
            if (!hasCopyButton(keyboard)) throw e;
            console.warn('[TG CONTROL] copy_text button unsupported, retrying without it:', e.message);
            const stripped = stripCopyButtons(keyboard);
            return attempt({ ...body, ...(stripped ? { reply_markup: stripped } : { reply_markup: undefined }) });
        }
    };
    // Navigation (Msk 2026-12-13): EVERY screen footer = [⬅️ Back] [🏠 Main Menu]
    // side by side, exactly one Main Menu. Back returns to the PREVIOUS
    // rendered screen (snapshot stack per user), not Main Menu. Snapshots
    // (not action re-runs) so Back never re-triggers a toggle/action.
    // Main Menu itself (category keyboard) gets no footer and resets stack.
    const isRootKeyboard = (kb) => {
        const rows = kb?.inline_keyboard;
        if (!Array.isArray(rows) || !rows.length) return false;
        const cbs = rows.flat().map(b => String(b?.callback_data || ''));
        return cbs.length > 0 && cbs.every(c => c.startsWith('mcat:') || c === 'help');
    };
    const withNavFooter = (keyboard) => {
        const rows = (keyboard.inline_keyboard || [])
            .map(row => (Array.isArray(row) ? row : []).filter(btn => {
                const cb = String(btn?.callback_data || '');
                const tx = String(btn?.text || '');
                if (/Expand|Collapse/.test(tx)) return false; // no expand/collapse buttons ever
                if (cb === 'menu' || cb === 'nav:back') return false; // re-added once below
                if (tx.startsWith('⬅️') && !tx.includes('Prev')) return false; // old contextual back
                if (tx.includes('Main Menu')) return false;
                return true;
            }))
            .filter(row => row.length);
        rows.push([{ text: '⬅️ Back', callback_data: 'nav:back' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
        return { ...keyboard, inline_keyboard: rows };
    };
    // Screen identity for Back history (Msk 2026-12-13 08:06: toggle
    // OFF -> Back showed ON again, 2-3 Back clicks to actually return).
    // Cause: every re-render of the SAME screen (toggle/refresh, only
    // ON/OFF state changed) pushed the old state onto navStack, so Back
    // popped through old states of the same screen. Fix: identity =
    // normalized button callbacks (state suffixes on/off and serial
    // indexes stripped); same identity = same screen -> REPLACE current
    // entry, never push. Back = previous DISTINCT screen, one click.
    const screenSig = (kb, slot) => {
        const cbs = (kb?.inline_keyboard || []).flat()
            .map(b => String(b?.callback_data || ''))
            .filter(cb => cb && cb !== 'menu' && cb !== 'nav:back')
            .map(cb => cb
                .replace(/[:_](on|off|enable|disable)$/i, '')
                .replace(/:\d+(?=:|$)/g, ':#'));
        return (slot ?? '') + '|' + cbs.join(',');
    };
    const send = async (text, keyboard, opts = {}) => {
        // Fresh = alada NOTUN message, edit-in-place na (backup key:
        // pore ✅ confirm edit-e key muche jeto, Msk 2026-12-15).
        // Edit/ephemeral id restore hoy, tai porer screen ager
        // message-ei edit hoy, key message-e haat pore na.
        if (opts.fresh) {
            const prevEdit = editMessageId, prevEph = ephemeralSentId;
            editMessageId = null; ephemeralSentId = null;
            try { return await send(text, keyboard, { ...opts, fresh: false, rich: opts.rich ?? false }); }
            finally { editMessageId = prevEdit; ephemeralSentId = prevEph; }
        }
        if (pendingConfirmEditId) {
            const targetId = pendingConfirmEditId;
            pendingConfirmEditId = null;
            if (/^(✅|❌|🎉|⚠️)/.test(String(text).trim())) editMessageId = targetId;
        }
        // Flow-card + rich style everywhere (Msk video/screenshot 2026-12-13):
        // Step X of N + chips header via opts.flow; rich card (heading/bold/
        // bullets/links/footer) default on keyboard screens, plain fallback
        // in sendRaw. Pairing/code screens stay plain (opts.rich===false).
        if (opts.flow) text = flowCard.applyFlow(text, opts.flow);
        text = stripFiller(text);
        if (!opts.noToggleList) text = withToggleStateList(text, keyboard);
        // Long screens: heading + native details/summary row (button-like,
        // not a button); click expands full arranged body, click collapses.
        // Small text: no details. Plain fallback keeps full text.
        const richHtml = opts.richHtml || (opts.rich === false ? null
            : richFromText(text, { open: !!opts.richOpen, noDetails: !!opts.noCollapse }));
        if (!keyboard?.inline_keyboard?.length) return sendRaw(text, keyboard, richHtml);
        // Prompt screen = pendingInput flow-er majher dhap (Msk
        // 2026-12-17 back audit, sob command): complete screen-er
        // Back ekbare ager list-e jabe, prompt-e na, main list-eo
        // na. Tai prompt kokhono history-te thakbe na — notun
        // command/flow add korleo ei niyom auto cholbe.
        const isPromptSnap = !!pendingInput;
        const explicitBack = (keyboard.inline_keyboard || []).flat()
            .find(b => String(b?.text || '').startsWith('⬅️') && b?.callback_data
                && !['menu', 'nav:back'].includes(String(b.callback_data)))?.callback_data || null;
        // Parent list inference (Msk 2026-12-17 live: Shadow Admin /
        // Payment Verify Back soja main menu): list screen-gular
        // nijer Back callback 'menu' chilo, ar restart/old message
        // theke dhukle history thake na bole Back main-e felto.
        // Screen-er button callback theke entry action ber kore
        // je category list-e oi button ache, setai parent — notun
        // screen category-te add korlei auto parent pabe.
        const parentTarget = (() => {
            if (explicitBack) return null;
            const cbs = (keyboard.inline_keyboard || []).flat()
                .map(b => String(b?.callback_data || '')).filter(Boolean);
            if (cbs.some(c => c.startsWith('mcat:'))) return null; // main/status screen parent na
            if (!activeSubSlot && !cbs.includes('menu')) return null;
            const alias = { shadow: 'shadowadmin', pay: 'payments', rpt: 'reports',
                replyoptadd: 'replyopts', replyoptdel: 'replyopts',
                anticall_on: 'anticall', anticall_off: 'anticall', logs20: 'logs' };
            const entries = new Set();
            for (const cb of cbs) {
                entries.add(cb);
                const pre = cb.split(':')[0];
                if (alias[pre]) entries.add(alias[pre]);
                if (/^x:daily(toggle|time|now)/.test(cb)) entries.add('x:daily');
                entries.add(pre);
            }
            // Sub screen-er parent sub category list-i (Chunk A):
            // cold start/old message theke dhukleo Back main list-e
            // na giye ager sub list-e firbe. Home/cat list nije parent na.
            if (activeSubSlot) {
                if (cbs.some(c => /^subctx:\d+:cat-/.test(c))
                    || cbs.includes('subctx:' + activeSubSlot + ':menu')) return null;
                for (const [id, , cmds] of subHomeCats(activeSubSlot, role === 'sub')) {
                    if (cmds.some(([, a]) => entries.has(a)) && cbs.length <= 14)
                        return 'subctx:' + activeSubSlot + ':cat-' + id;
                }
                return null;
            }
            const catSets = [['mcat:', MAIN_CATS], ['wacat:', WA_CATS], ['toolcat:', TOOLS_CATS], ['owncat:', OWNER_CATS]];
            for (const [prefix, cats] of catSets) {
                for (const [id, , cmds] of cats) {
                    const hits = cmds.filter(([, a]) => entries.has(a));
                    // Category list screen nijei (onek entry ekshathe)
                    // parent na — or Back main-i thakbe.
                    if (hits.length === 1 && cbs.length <= 12) return prefix + id;
                    if (hits.length > 1) return null;
                }
            }
            return null;
        })();
        if (isRootKeyboard(keyboard)) {
            // Complete/error screen mainKeyboard diye pathaileo main
            // list-e felbe na: Back+Main footer screen hobe, history
            // thakbe. Asol menu/status screen root-i thakbe.
            if (/^(✅|❌|🎉|⚠️|🛒|🛍️)/.test(String(text).trim()) && navCurrent && !isRootKeyboard(navCurrent.keyboard)) {
                keyboard = { inline_keyboard: [] };
            } else {
                navStack = [];
                navCurrent = { text: String(text), keyboard, activeSubSlot, richHtml, sig: screenSig(keyboard, activeSubSlot) };
                return sendRaw(text, keyboard, richHtml);
            }
        }
        const kb = opts.noNavFooter ? keyboard : withNavFooter(keyboard);
        const snap = { text: String(text), keyboard: kb, activeSubSlot, richHtml, sig: screenSig(kb, activeSubSlot),
            isPrompt: isPromptSnap, backTarget: explicitBack ? String(explicitBack) : null, parentTarget };
        if (!opts.fromBack && !snap.isPrompt && navCurrent?.isPrompt) {
            navStack = navStack.filter(x => !x.isPrompt);
            navCurrent = navStack.pop() || null;
        }
        if (!opts.fromBack && !(snap.isPrompt && navCurrent?.isPrompt)
            && navCurrent && navCurrent.sig !== snap.sig) {
            // Dedupe: never stack consecutive copies of the same screen.
            if (navStack.length && navStack[navStack.length - 1].sig === navCurrent.sig) {
                navStack[navStack.length - 1] = navCurrent;
            } else {
                navStack.push(navCurrent);
                if (navStack.length > 30) navStack.shift();
            }
        }
        navCurrent = snap; // same-screen refresh replaces, state stays current
        return sendRaw(text, kb, richHtml);
    };
    // Pairing generate-message edit (Msk 2026-12-14 18:49): the
    // 'pairing code generate হচ্ছে...' message ITSELF edits into the
    // code (or the clear 401 error) — never a separate code/LOGGED OUT
    // card below it. Capture its id, point later send()s at it, and
    // track it against the slot before the socket can 401.
    const pairingGenerate = async (text, number) => {
        const gen = await send(text);
        const genId = gen?.message_id || editMessageId || null;
        if (genId) editMessageId = genId;
        let slot = null;
        return { genId, get slot() { return slot; },
            onPairingStart: (sl) => { slot = sl;
                if (genId) saveSubPair(sl, { messageId: genId, number: number || '', name: '', chatId: String(replyChatId), pairing: true }); } };
    };
    // Update/Restart confirm edit: ei message-er id persist, boot-e
    // ekই message edit hoye Restart somponno Bot Connected (Msk).
    const rememberRestart = async (kind, sent) => {
        const mid = sent?.message_id || editMessageId || null;
        if (mid) editMessageId = mid;
        try { require('./restartNotice').saveRestartNotice({ chatId: replyChatId, messageId: mid, kind, channel: 'telegram' }); } catch {}
        return mid;
    };
    const pairingRetryKb = (slot) => slot
        ? subPairKeyboard(slot, null, 0)
        : { inline_keyboard: [[{ text: '🔁 আবার Pair করো', callback_data: 'subadd', style: 'success' }],
            [{ text: '🏠 Main Menu', callback_data: role === 'main' ? 'menu' : 'guestmenu' }]] };
    // Automatic backup file dine ekbar (Msk 2026-12-14 20:39-20:41):
    // re-pair / pairing-mode change / restore safety — auto hole gate,
    // manual Backup button-e gate nai, sobsomoy jabe.
    // Boro file fail na kore part-e pathao (Msk 2026-12-25): backup
    // 18 MB part (restore-e bot download korte parbe), onno file
    // 49 MB porjonto ek file, tar beshi part. Caption-e part number.
    const sendDocumentParts = async (buffer, fileName, caption, mimetype, { backup = false, ephemeral = null } = {}) => {
        const fp = require('./fileParts');
        // Boro backup/file MTProto diye ek file-e (Msk 2026-12-25);
        // ephemeral reply hole Bot API poth-i thakbe. Fail hole part.
        const mtLimit = backup ? fp.BACKUP_PART_BYTES : fp.SEND_PART_BYTES;
        if (!ephemeral && buffer.length > mtLimit) {
            const mt = await require('./mtprotoSend').sendDocumentMtproto(
                { token, chatId: replyChatId, buffer, fileName, caption });
            if (mt.ok) return 1;
            console.warn('[TG CONTROL] MTProto fail, part fallback:', mt.error);
        }
        const parts = fp.splitBuffer(buffer, fileName,
            { maxPartBytes: backup ? fp.BACKUP_PART_BYTES : fp.SEND_PART_BYTES });
        for (const part of parts) {
            const cap = parts.length > 1
                ? caption + '\n📦 Part ' + part.index + '/' + part.total +
                  (backup ? '\nRestore-এর সময় সব part একসাথে পাঠাও, bot নিজে জোড়া দেবে।'
                          : '\nসব part পাঠালে bot নিজে জোড়া দিয়ে আসল file বানাবে।')
                : caption;
            try {
                await sendRichMedia(fetchImpl, token, replyChatId, { buffer: part.buffer, type: 'document',
                    caption: cap, fileName: part.fileName, mimetype, ephemeral });
            } catch (e) {
                console.warn('[TG CONTROL] rich document rejected, classic fallback:', e.message);
                await tgFormEph('sendDocument', (premium) => {
                    const form = new FormData();
                    form.append('chat_id', replyChatId);
                    formCaption(form, cap, premium);
                    form.append('document', new Blob([part.buffer], { type: mimetype }), part.fileName);
                    return form;
                });
            }
        }
        return parts.length;
    };
    const doBackup = async (auto = null) => {
        const gate = require('./autoBackupGate');
        const scope = auto?.scope || 'main';
        if (auto && gate.autoBackupAlreadySentToday(scope)) return { skipped: true };
        await send(centralLoadingText('Backup', 20, '💾', 'তৈরি হচ্ছে...'));
        const create = deps.createBackup || require('../commands/backup').createTelegramBackup;
        const { buffer, fileName } = await create();
        const partCount = await sendDocumentParts(buffer, fileName,
            require('./backupCard').backupCaption('🛡️ Mahiru Backup', buffer), 'application/gzip',
            { backup: true, ephemeral: (ephemeralCtx && !ephemeralFailed) ? { receiver_user_id: ephemeralCtx.receiverUserId, callback_query_id: ephemeralCtx.callbackQueryId } : null });
        if (auto) gate.markAutoBackupSent(scope, auto.source || 'auto');
        return { skipped: false, partCount };
    };
    // Two-system backup (Msk 2026-12-14): Normal = existing data backup
    // (daily/scheduled auto backup is ALWAYS Normal). Full = session+data,
    // encrypted, manual + original-owner only, key via WhatsApp owner inbox.
    const backupScreen = async () => {
        const rows = [[{ text: '💾 Normal Backup', callback_data: 'backup_normal', style: 'primary' }]];
        if (isOwner) rows.push([{ text: '🔐 Full Backup (Session সহ)', callback_data: 'backup_full', style: 'success' }]);
        rows.push([{ text: '♻️ Restore', callback_data: 'restore' }]);
        await send('💾 Backup\n\n• Normal Backup: data + settings (session ছাড়া) — প্রতিদিনের auto backup-ও এই Normal-ই হয়\n' +
            (isOwner ? '• Full Backup: session + সব data, encrypted — শুধু তুমি নিজে নিতে পারবে, key WhatsApp inbox-এ যাবে, না গেলে এই chat-এই আসবে\n' : '') +
            '• Restore: backup file দিয়ে ফিরিয়ে আনো',
            { inline_keyboard: rows },
            { flow: { step: 1, total: 2, title: 'Backup type select করো', chips: { Type: 'Normal / Full' } } });
        return 'backup-menu';
    };
    // Normal user nijer Bot backup (Msk 2026-12-14): shudhu nijer
    // bot scoped encrypted file; key nijer WhatsApp inbox-e (connect
    // thakle), na hole ei private chat-e code hishebe.
    const doUserBotBackup = async (slot, includeSession) => {
        await send(centralLoadingText('আমার Bot Backup', 20, '💾', 'তৈরি হচ্ছে...'));
        const create = deps.createUserBotBackup || require('./userBotBackup').createUserBotBackup;
        const assignedOwner = (deps.subAdmins || getSubAdmins())[slot];
        const r = await create({ slot, ownerTgId: assignedOwner || auth.senderId, includeSession });
        const caption = require('./backupCard').backupCaption('💾 আমার Bot Backup', r.buffer,
            '📦 ফাইল: ' + require('./backupCard').fmtCount(r.fileCount) + 'টি | Encrypted — key আলাদা message-এ যাবে, দুটোই যত্নে রাখো');
        await sendDocumentParts(r.buffer, r.fileName, caption, 'application/octet-stream', { backup: true });
        const keyText = '🔐 *আমার Bot Backup Key*\n\nRestore-এর সময় এই key লাগবে:\n```\n' + r.key + '\n```\n⚠️ Key কারো সঙ্গে share করো না। Backup file আর key — দুটোই লাগবে, দুটোই যত্নে রাখো।';
        let keyVia = 'telegram';
        try {
            const subBots = deps.subBots || require('./subBots');
            const sock = subBots.getSubBotSocket?.(slot);
            const me = sock?.user?.id;
            // Shudhu sotti authenticated/open socket-e WhatsApp key;
            // stale/disconnected socket-e pathiye sofol dhora hobe na,
            // key Telegram-ei asbe (Full OFF obosthay Msk-er case).
            if (sock?.sendMessage && me && require('./waAuth').isWaAuthenticated(sock)) { await require('./waPairSystem').sendButtons(sock, me, keyText, [{ text: '📋 Copy Key', copyCode: String(r.key) }]); keyVia = 'whatsapp'; }
        } catch {}
        // Key ALADA notun message-e (fresh), edit-in-place na — na hole
        // porer ✅ Backup confirm ekই message edit kore key muche dey.
        if (keyVia !== 'whatsapp') await send(keyText, { inline_keyboard: [[copyButton('Key', r.key)]] }, { fresh: true, rich: false });
        return { ...r, keyVia };
    };
    const doFullBackup = async () => {
        const sock = deps.getSock?.();
        await send(centralLoadingText('Full Backup', 20, '🔐', 'তৈরি হচ্ছে (encrypted)...'));
        const create = deps.createFullBackup || require('./fullBackup').createFullBackup;
        const { buffer, key, fileName, fileCount } = await create();
        const caption = require('./backupCard').backupCaption('🔐 Mahiru Full Backup', buffer,
            '📦 ফাইল: ' + require('./backupCard').fmtCount(fileCount) + 'টি | Encrypted — key আলাদা message-এ যাবে, দুটোই যত্নে রাখো');
        await sendDocumentParts(buffer, fileName, caption, 'application/octet-stream', { backup: true });
        // Key ONLY via WhatsApp owner inbox (separate channel, .transfer pattern).
        const keyText = '🔐 *Mahiru Full Backup Key*\n\n' +
            'Telegram-এ encrypted Full Backup file পাঠানো হয়েছে। Restore-এর সময় এই key লাগবে:\n' +
            '```\n' + key + '\n```\n' +
            '⚠️ Key কারো সঙ্গে share করো না। Backup file আর key — দুটোই লাগবে, দুটোই যত্নে রাখো।';
        const sendKey = deps.sendFullBackupKey || (async (text) => {
            const on = require('./ownerNotify');
            const targets = [...new Set([on.getBotInbox(sock), on.getOwnerInbox()].filter(Boolean))];
            const sent = [];
            for (const t of targets) {
                try { await require('./waPairSystem').sendButtons(sock, t, text, [{ text: '📋 Copy Key', copyCode: String(key) }]); sent.push(t); } catch {}
            }
            return { sent };
        });
        // Key age WhatsApp owner inbox-e; main session na thakle ba
        // pathano fail hole key hariye jabe na — control bot-ei alada
        // fresh card-e Copy button-soho asbe (Msk 2026-12-26).
        let delivered = null;
        try { delivered = sock?.sendMessage ? await sendKey(keyText) : null; } catch {}
        let keyVia = 'whatsapp';
        if (!delivered?.sent?.length) {
            await send(keyText, { inline_keyboard: [[copyButton('Key', key)]] }, { fresh: true, rich: false });
            keyVia = 'telegram';
        }
        return { fileName, fileCount, keyVia };
    };
    const modeFile = path.join(ROOT, 'data', 'messageCount.json');
    const getModes = () => {
        let data = {};
        // Sub context-e nijer data/sub-<slot>/messageCount.json-i
        // pora hoy (main-er count/mode file na); mode niche
        // subBotSettings thekei ashe.
        try { data = JSON.parse(fs.readFileSync(path.join(ROOT, scopedDataRel('messageCount.json')), 'utf8')) || {}; } catch {}
        const fallback = data.isPublic === false ? 'private' : 'public';
        const global = { groupMode: data.groupMode || fallback, inboxMode: data.inboxMode || fallback };
        // Sub context: shudhu nijer bot-er mode/default (main theke
        // inherit na — full isolation), main-er mode file-e haat na.
        if (activeSubSlot) {
            const own = require('./subBotSettings').getMode(activeSubSlot);
            return { data, groupMode: own.groupMode, inboxMode: own.inboxMode };
        }
        return { data, ...global };
    };
    const writeModes = (data) => {
        if (activeSubSlot) {
            require('./subBotSettings').setMode(activeSubSlot, { groupMode: data.groupMode, inboxMode: data.inboxMode });
            return;
        }
        fs.mkdirSync(path.dirname(modeFile), { recursive: true });
        const tmp = modeFile + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
        fs.renameSync(tmp, modeFile);
    };
    const setMode = (mode) => {
        const { data } = getModes();
        data.groupMode = mode; data.inboxMode = mode; data.isPublic = mode === 'public';
        writeModes(data);
    };
    const toggleMode = (target) => {
        const { data, groupMode, inboxMode } = getModes();
        data.groupMode = groupMode; data.inboxMode = inboxMode;
        if (target === 'group') data.groupMode = groupMode === 'public' ? 'private' : 'public';
        else data.inboxMode = inboxMode === 'public' ? 'private' : 'public';
        data.isPublic = data.groupMode === 'public' && data.inboxMode === 'public';
        writeModes(data);
        // Inbox public mane AI reply cholbe (Msk 2026-12-14): chatbot
        // global off (botConfig/memoryEngine desync) thakle ekhane-i
        // sync kore ON kore dao. Per-chat disable/takeover/pmblocker
        // explicit setting — ogulo chhowa hobe na.
        if (!activeSubSlot && target !== 'group' && data.inboxMode === 'public') {
            try { require('../commands/chatbot').setChatbotGlobalEnabled(true); } catch {}
        }
        return { groupMode: data.groupMode, inboxMode: data.inboxMode };
    };
    const modeLabel = (m) => m === 'public' ? 'Public 🟢' : 'Private 🔴';
    const modeKeyboard = (modes = getModes()) => ({ inline_keyboard: [
        [{ text: `👥 Group Mode: ${modeLabel(modes.groupMode)}`, callback_data: 'mode_group', style: 'primary' }],
        [{ text: `📥 Inbox Mode: ${modeLabel(modes.inboxMode)}`, callback_data: 'mode_inbox', style: 'success' }],
        [{ text: '⬅️ Back', callback_data: 'menu' }]] });
    const modeText = (modes = getModes()) =>
        `🔐 Mahiru Mode\n\n👥 Group Mode: ${modeLabel(modes.groupMode)}\n📥 Inbox Mode: ${modeLabel(modes.inboxMode)}\n\nButton tap করলে ওই mode-তাই toggle হবে (Public 🟢 ↔ Private 🔴).`;
    // Display rule: name + WhatsApp link only — never raw number / LID.
    const escHtml = (t) => String(t || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const phoneDigits = (v) => { const d = String(v || '').split('@')[0].split(':')[0].replace(/\D/g, ''); return d.length >= 10 && d.length <= 15 ? d : ''; };
    const lidJid = (v) => { const r = String(v || '').trim().toLowerCase(); if (!r.includes('@lid')) return ''; const d = r.split('@')[0].split(':')[0].replace(/\D/g, ''); return d.length >= 8 ? d + '@lid' : ''; };
    // Inbox/lead person tag: visible @name only, tap opens their
    // WhatsApp (wa.me hidden behind the tag, no raw number/link shown).
    const personText = (name, phone) => {
        // Bot Owner: shudhu @MSKBro0 tag, number/wa.me kokhono na.
        // Normal user/admin-er screen-eo wa.me link na (href-e number
        // thake) — shudhu naam/tag. Owner-er nijer screen-e ager moto.
        if (isBotOwnerPerson({ name, phone })) return ownerTagLinkHtml();
        const clean = String(name || '').trim().replace(/^@+/, '');
        const label = '@' + escHtml(clean || 'WhatsApp User');
        if (!isOwner) return label;
        const d = phoneDigits(phone);
        return d ? `<a href="https://wa.me/${d}">${label}</a>` : label;
    };
    // Owner/Sudo/Admin display: @username/name tag only, never wa.me link.
    // The Bot Owner's tag is clickable: visible @MSKBro0 -> t.me profile.
    const ownerTagText = (name, person = null) => {
        if (isBotOwnerPerson({ ...(person || {}), name: (person && person.name) || name })) return ownerTagLinkHtml();
        const clean = String(name || '').trim().replace(/^@+/, '');
        return clean ? '@' + escHtml(clean) : 'WhatsApp User';
    };
    const ownerTagPlain = (name, person = null) => isBotOwnerPerson({ ...(person || {}), name: (person && person.name) || name })
        ? '@' + OWNER_TG_USERNAME
        : (String(name || '').trim() ? '@' + String(name).trim().replace(/^@+/, '') : 'WhatsApp User');
    // Resolve {phone, lid, name} for an identity using sock contacts/participants + LID mapping.
    const resolvePerson = async (ident = {}) => {
        let phone = phoneDigits(ident.phone || (String(ident.jid || '').includes('@lid') ? '' : ident.jid));
        let lid = lidJid(ident.lid || ident.jid);
        let name = String(ident.name || '').trim();
        const sock = deps.getSock?.();
        if (lid && !phone) {
            try { phone = phoneDigits(await require('./displayName').phoneFromLid?.(sock, lid)); } catch {}
            if (!phone) { try { const r = sock?.signalRepository?.lidMapping?.getPNForLID; if (r) phone = phoneDigits(await r.call(sock.signalRepository.lidMapping, lid)); } catch {} }
        }
        if (phone && !lid) {
            try { const r = sock?.signalRepository?.lidMapping?.getLIDForPN; if (r) lid = lidJid(await r.call(sock.signalRepository.lidMapping, phone + '@s.whatsapp.net')); } catch {}
        }
        if (!name && sock) {
            const contacts = { ...(sock.store?.contacts || {}), ...(sock.contacts || {}) };
            for (const key of [lid, phone && phone + '@s.whatsapp.net'].filter(Boolean)) {
                const c = contacts[key];
                if (c?.name || c?.notify || c?.verifiedName) { name = c.name || c.notify || c.verifiedName; break; }
            }
        }
        if (!name) {
            const known = await knownUsers().catch(() => []);
            const hit = known.find(u => (phone && u.phone === phone) || (lid && u.lid === lid));
            if (hit?.name) name = hit.name;
            if (hit && !phone) phone = hit.phone || '';
            if (hit && !lid) lid = hit.lid || '';
        }
        return { phone: phone || '', lid: lid || '', name: name || '' };
    };
    // Real chat names everywhere (Msk 2026-12-13): a generic 'Group' /
    // 'WhatsApp User' label must never win over the real group subject /
    // contact name. Resolution order: known label -> persisted cache
    // (data/chatNames.json) -> Baileys groupMetadata / contacts. Resolved
    // names are cached + written back to the inbox entry, so a name that
    // resolves later updates the list automatically, no manual refresh.
    const GENERIC_LABEL = /^(group|whatsapp user|নতুন group|user)$/i;
    const realLabel = (n) => { const t = String(n || '').trim(); return t && !GENERIC_LABEL.test(t) ? t : ''; };
    // Chat name cache per-bot file: main data/chatNames.json, sub
    // data/sub-<slot>/chatNames.json (slot bodlale cache-o bodlay).
    const chatNameCaches = new Map();
    const chatNameCacheFor = () => {
        const key = activeSubSlot || 'main';
        if (!chatNameCaches.has(key)) chatNameCaches.set(key, readJsonFile(scopedDataRel('chatNames.json'), {}));
        return chatNameCaches.get(key);
    };
    const cacheChatName = (jid, name) => {
        const clean = realLabel(name);
        const chatNameCache = chatNameCacheFor();
        if (!jid || !clean || chatNameCache[jid] === clean) return clean;
        chatNameCache[jid] = clean;
        try { writeJsonFile(scopedDataRel('chatNames.json'), chatNameCache); } catch {}
        try { scopedInbox().updateChatName(jid, String(jid).endsWith('@g.us') ? { groupName: clean } : { name: clean }); } catch {}
        return clean;
    };
    const resolveGroupSubject = async (jid, known) => {
        const hit = realLabel(known) || realLabel(chatNameCacheFor()[jid]);
        if (hit) return cacheChatName(jid, hit) || hit;
        const sock = deps.getSock?.();
        if (sock?.groupMetadata) {
            try {
                const meta = await Promise.race([sock.groupMetadata(jid),
                    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000))]);
                const subject = realLabel(meta?.subject || meta?.name);
                if (subject) return cacheChatName(jid, subject) || subject;
            } catch {}
        }
        return '';
    };
    // Upgrade picker items [{chatId,isGroup,label,phone,lid}] in place.
    const upgradeChatLabels = async (list) => {
        await Promise.all((list || []).map(async (c) => {
            if (realLabel(c.label)) { cacheChatName(c.chatId, c.label); return; }
            if (c.isGroup) {
                const subject = await resolveGroupSubject(c.chatId, c.label);
                if (subject) c.label = subject;
            } else {
                const cached = realLabel(chatNameCacheFor()[c.chatId]);
                if (cached) { c.label = cached; return; }
                try {
                    const pr = await resolvePerson({ phone: c.phone, lid: c.lid || c.chatId, name: '' });
                    if (realLabel(pr.name)) c.label = cacheChatName(c.chatId, pr.name) || pr.name;
                } catch {}
            }
        }));
        return list;
    };
    const cancelBack = (back='owner') => ({ inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'menu' }, { text: '⬅️ Back', callback_data: back }]] });
    // Known WhatsApp users: contacts store + inbox chats + group participants.
    // Merged/deduped by phone+LID; name from contact/notify/pushName wherever available.
    const cleanName = (n) => { const t = String(n || '').trim(); return (!t || /^\+?[\d\s-]+$/.test(t) || /^whatsapp user/i.test(t)) ? '' : t; };
    const knownUsers = async () => {
        const sock = deps.getSock?.(); const byKey = new Map();
        const selfPhone = phoneDigits(sock?.user?.id), selfLid = lidJid(sock?.user?.lid || sock?.user?.id);
        const add = (phone, lid, name, group) => {
            phone = phoneDigits(phone); lid = lidJid(lid); name = cleanName(name);
            if ((!phone && !lid) || (phone && phone === selfPhone) || (lid && lid === selfLid)) return;
            let cur = (phone && byKey.get('p:' + phone)) || (lid && byKey.get('l:' + lid)) || null;
            if (!cur) { cur = { phone: '', lid: '', digits: '', name: '', groups: [] }; }
            if (phone) { cur.phone = phone; cur.digits = phone; byKey.set('p:' + phone, cur); }
            if (lid) { cur.lid = lid; byKey.set('l:' + lid, cur); }
            if (name && !cur.name) cur.name = name;
            if (group && !cur.groups.includes(group) && cur.groups.length < 3) cur.groups.push(group);
        };
        try {
            const contacts = { ...(sock?.store?.contacts || {}), ...(sock?.contacts || {}) };
            for (const [jid, c] of Object.entries(contacts)) {
                add(c?.phoneNumber || (String(jid).includes('@lid') ? '' : jid), c?.lid || jid,
                    c?.name || c?.notify || c?.verifiedName || c?.pushName || c?.username);
            }
        } catch {}
        try {
            const inbox = scopedInbox();
            for (const c of inbox.listChats('dm')) add(c.phone || c.chatId, c.chatId, c.name);
            for (const c of inbox.listChats('all')) for (const m of (c.messages || [])) {
                if (!m.fromMe && m.senderName) add('', m.participant || '', m.senderName, c.isGroup ? c.groupName : '');
            }
        } catch {}
        try {
            if (sock?.groupFetchAllParticipating) {
                const all = await Promise.race([sock.groupFetchAllParticipating(), new Promise((_,rej)=>setTimeout(()=>rej(new Error('timeout')),8000))]);
                for (const g of Object.values(all || {})) {
                    for (const pt of (g?.participants || [])) {
                        add(pt?.phoneNumber || pt?.phone_number || (String(pt?.id || '').includes('@lid') ? '' : pt?.id),
                            pt?.lid || pt?.id,
                            pt?.notify || pt?.name || pt?.verifiedName || pt?.pushName || pt?.username,
                            g?.subject || '');
                    }
                }
            }
        } catch {}
        const uniq = [...new Set(byKey.values())];
        uniq.sort((a, b) => (b.name ? 1 : 0) - (a.name ? 1 : 0) || a.name.localeCompare(b.name));
        return uniq;
    };
    let lastUserPickAll = [];
    const userPicker = async (kind, title, opts = {}) => {
        if (opts.refresh !== false || !lastUserPickAll.length) lastUserPickAll = await knownUsers();
        const query = String(opts.query || '').trim().toLowerCase();
        const named = lastUserPickAll.filter(u => u.name);
        const unknown = lastUserPickAll.filter(u => !u.name);
        let pool = opts.showUnknown ? unknown : named;
        if (query) pool = lastUserPickAll.filter(u => u.name.toLowerCase().includes(query));
        lastUserPick = pool;
        const PAGE = 10, pages = Math.max(1, Math.ceil(pool.length / PAGE));
        const page = Math.min(Math.max(0, opts.page || 0), pages - 1);
        const slice = pool.slice(page * PAGE, page * PAGE + PAGE);
        const rows = [];
        slice.forEach((u, i) => {
            const idx = page * PAGE + i;
            const label = u.name || `নাম জানা নাই${u.groups?.[0] ? ' — ' + u.groups[0] + ' group member' : ' — group member'}`;
            rows.push([{ text: `${idx + 1}. 👤 ${label}`.slice(0, 60), callback_data: `pick:${kind}:${idx}` }]);
        });
        const nav = [];
        if (page > 0) nav.push({ text: '⬅️ Prev', callback_data: `pickpage:${kind}:${page - 1}:${opts.showUnknown ? 1 : 0}` });
        if (page + 1 < pages) nav.push({ text: 'Next ➡️', callback_data: `pickpage:${kind}:${page + 1}:${opts.showUnknown ? 1 : 0}` });
        if (nav.length) rows.push(nav);
        if (!query && unknown.length && !opts.showUnknown) rows.push([{ text: `👤 নাম জানা নাই এমন group member (${unknown.length}ta) দেখো`, callback_data: `pickpage:${kind}:0:1` }]);
        if (opts.showUnknown) rows.push([{ text: '👤 নাম জানা member-দের list-এ firot', callback_data: `pickpage:${kind}:0:0` }]);
        rows.push([{ text: '✍️ নতুন Number Type করো (সবচেয়ে shohoj)', callback_data: 'typenum:' + kind }]);
        rows.push([{ text: '🔍 Name দিয়ে Search', callback_data: 'picksearch:' + kind }]);
        rows.push([{ text: '❌ Cancel', callback_data: 'menu' }, { text: '⬅️ Back', callback_data: kind === 'subbot-number' ? 'subbots' : 'owner' }]);
        await send(title + ` (${pool.length}ta)` + (slice.length ? '' : '\nএই list-এ কেউ নাই.'), { inline_keyboard: rows });
        return 'user-picker';
    };
    // Typed input: WhatsApp number OR LID (…@lid / lid:… / bare LID resolved via mapping)
    const parseTypedIdentity = async (raw) => {
        const text = String(raw || '').trim();
        if (/@lid/i.test(text) || /^lid[:\s]/i.test(text)) {
            const lid = lidJid(text.includes('@') ? text : text.replace(/^lid[:\s]*/i, '') + '@lid');
            return lid ? resolvePerson({ lid }) : null;
        }
        const digits = normalizeWhatsAppNumber(text) || text.replace(/\D/g, ''); // BD local -> 880
        if (digits.length < 10 || digits.length > 15) return null;
        // Bare digits: a resolvable LID mapping + invalid phone shape => LID.
        let phoneValid = true;
        try { phoneValid = require('awesome-phonenumber')('+' + digits).isValid(); } catch {}
        if (!phoneValid || digits.length >= 14) {
            const asLid = await resolvePerson({ lid: digits + '@lid' }).catch(() => null);
            if (asLid?.phone && asLid.phone !== digits) return asLid;
            if (!phoneValid && digits.length >= 14) return { phone: '', lid: digits + '@lid', name: '' };
        }
        return resolvePerson({ phone: digits });
    };
    const applyNumberAction = async (kind, ident) => {
        try {
            const person = await resolvePerson(typeof ident === 'string' ? { phone: ident } : (ident || {}));
            const { phone, lid, name } = person;
            if (!phone && !lid) { await send('❌ সঠিক WhatsApp number ba LID দাও.', mainKeyboard()); return kind+'-invalid'; }
            if (kind === 'addowner') { const r = require('./dynamicOwners').grantDynamicOwner({ phone, lid, name }); await send(r?.ok===false?`❌ ${r.error||'Failed'}`:`✅ Dynamic Owner add হয়েছে: ${ownerTagText(name)}`, mainKeyboard()); }
            else if (kind === 'delowner') { const r = require('./dynamicOwners').revokeDynamicOwner(lid || phone); await send(r?.ok===false?`❌ ${r.error||'Failed'}`:'✅ Dynamic Owner remove হয়েছে.', mainKeyboard()); }
            else if (kind === 'addsudo' || kind === 'delsudo') {
                // Store BOTH forms so recognition works whether sender arrives as PN or LID.
                const jids = [phone && phone + '@s.whatsapp.net', lid].filter(Boolean);
                let ok = false;
                for (const jid of jids) ok = (kind==='addsudo' ? await require('./index').addSudo(jid) : await require('./index').removeSudo(jid)) || ok;
                await send(ok?`✅ Sudo ${kind==='addsudo'?'add':'remove'} হয়েছে${kind==='addsudo' ? ': ' + ownerTagText(name) : '.'}`:'❌ Sudo change করা যায়নি.', mainKeyboard());
            }
            else if (kind === 'block' || kind === 'unblock') { const sock=deps.getSock?.(); if(!sock?.updateBlockStatus) throw new Error('WhatsApp connected না'); await sock.updateBlockStatus(phone ? phone + '@s.whatsapp.net' : lid, kind); await send(`✅ ${personText(name, phone)} ${kind} করা হয়েছে.`, mainKeyboard()); }
            else if (kind === 'pair-number') { if (!phone) { await send('❌ Pairing-এর জন্য WhatsApp number লাগবে, LID দিয়ে হবে না.', mainKeyboard()); return 'pair-no-number'; } return requestPairingForNumber(phone, { explicitNumber: true }); }
            else if (kind === 'subbot-number') {
                if (!phone) { await send('❌ Pairing-এর জন্য WhatsApp number লাগবে, LID দিয়ে হবে না.', homeKb()); return 'subbot-no-number'; }
                if (role !== 'main' && !myUserLimit().canAdd) { await send(userLimitText(myUserLimit()), homeKb()); return 'subbot-user-limit'; }
                const subBots = deps.subBots || require('./subBots');
                const gen = await pairingGenerate(centralLoadingText(role === 'main' ? 'Sub-bot Pairing Code' : 'তোমার Bot-এর Pairing Code', 20, '🔑', 'generate হচ্ছে...'), phone);
                const r = role === 'main' ? await subBots.addSubBot(phone, gen) : await pairOwnBot(phone, gen);
                if (!r) { await send('🚫 জায়গা খালি নাই — এখন নতুন Bot pair করা যাচ্ছে না. কিছুক্ষণ পরে আবার try করো.', homeKb()); return 'no-slot'; }
                rememberSubPairMessage(r.slot, await send(`🔑 ${role === 'main' ? subLabel(r.slot) : 'তোমার Bot'} Pairing Code (code-এ tap করলেই copy হবে):\n${pairingCodeText(r.code)}\n${pairingNumberLine(phone)}${r.warning?'\n'+escCode(r.warning):''}\n\nওই WhatsApp &gt; Linked Devices &gt; Link a Device &gt; code-ta দাও.\n⏳ Code-টা ২-৩ minute-এর মধ্যে দাও — expire হলে Resend চাপ দাও, পুরানো code আর কাজ করবে না.\nConnected হলে এই message-তাই edit হয়ে 🏠 home screen-এ চলে যাবে.`,
                    subPairKeyboard(r.slot, r.code, RESEND_COOLDOWN_MS / 1000)), phone, name, replyChatId, r.code);
            }
            return kind+'-ok';
        } catch(e) { await send(`❌ ${kind} failed: ${e.message}`, mainKeyboard()); return kind+'-failed'; }
    };
    const pairButtons = (code) => pairCodeKeyboard(code, code ? resendRemainingSec('main') : 0);
    const requestPairingForNumber = async (rawNumber, opts = {}) => {
        const number = normalizeWhatsAppNumber(rawNumber);
        if (!number || !isValidWhatsAppNumber(number)) {
            await send(numberFormatHelp(rawNumber), pairButtons());
            return 'pair-invalid-number';
        }
        try {
            const gate = require('./pairingGate');
            if (opts.explicitNumber) gate.authorizePairing('main', number);
            else gate.assertPairingAllowed('main', number);
        } catch (e) { await send('⏸️ ' + e.message, { inline_keyboard: [[{ text: '🔑 Pair করো', callback_data: 'pair', style: 'success' }]] }); return 'pair-gate-blocked'; }
        setPairingInfo({ number });
        if (pairingInfo.requesting) {
            const waitMsg = await send(centralLoadingText('Pairing Code', 20, '🔑', 'generate হচ্ছে, একটু wait করো...'), pairButtons(pairingInfo.code));
            if (waitMsg?.message_id) { editMessageId = waitMsg.message_id; setPairingInfo({ codeMessageId: waitMsg.message_id }); }
            return 'pair-in-flight';
        }
        setPairingInfo({ requesting: true });
        const genMsg = await send(centralLoadingText('Pairing Code', 20, '🔑', 'generate হচ্ছে, একটু wait করো — code এই message-এই edit হয়ে আসবে...'), pairButtons());
        if (genMsg?.message_id) { editMessageId = genMsg.message_id; setPairingInfo({ codeMessageId: genMsg.message_id, sentCode: null }); }
        // Sub-bot parity (2026-12-13): sub pairing works from a FRESH
        // auth dir + fresh socket; main reused stale creds.me/pairingCode
        // over a dead session -> 1006 / couldn't-link. Archive stale
        // unregistered main session (rename only) and pair fresh.
        // Registered session is never touched; hold gate inside repair.
        try {
            const guardF = require('./sessionGuard');
            const sessionDirF = path.join(ROOT, 'session');
            const credsF = guardF.readCreds(sessionDirF);
            const decisionF = require('./mainPairingFresh').needsFreshMainPairingSession({
                sessionClass: guardF.classifySession(sessionDirF),
                creds: credsF,
                // Proven 401 logout of THIS registered session (persisted
                // count): archive it and pair fresh. 403 alone keeps the
                // session (count stays 0), so restriction != logout.
                loggedOut401: guardF.consecutive401For(credsF) > 0 });
            const repairHookF = deps.repairMainBot || global.__mahiruRepairMainBot;
            if (decisionF.fresh && typeof repairHookF === 'function') {
                console.log('[PAIRING] Fresh main pairing session: ' + decisionF.reason);
                await repairHookF(require('./pairingMode').getPairingMode());
                gate.authorizePairing('main', number); // repair clears gate; owner already typed number
                setPairingInfo({ number, requesting: true });
            }
        } catch (freshErr) { console.error('[PAIRING] fresh-session step failed:', freshErr?.message || freshErr); }
        const sock = await waitForPairingSocket({
            getSock: deps.getSock, ensurePairingSocket: deps.ensurePairingSocket });
        if (!sock?.requestPairingCode) {
            setPairingInfo({ requesting: false });
            await send('❌ WhatsApp socket এখনো ready হয়নি. 🔁 Resend চাপ দাও, আবার try হবে — restart লাগবে না.', pairButtons());
            return 'pair-no-sock';
        }
        if (isWaAuthenticated(sock)) { setPairingInfo({ requesting: false }); await send(`✅ WhatsApp already connected, pairing লাগবে না.\n${botLineForViewer('Main Bot', sock)}`, mainKeyboard()); return 'pair-connected'; }
        // Single-flight + bounded wait: duplicate Resend taps used to stack
        // companion_hello IQs, and a not-yet-open socket hung the full 30s
        // tgApi/query timeout before showing "timeout" (Msk 2026-12-13).
        try {
            // Sub-bot waitConnecting settle: companion_hello right at
            // socket-open races WhatsApp and closes 1006; sub waits 2.5s.
            await new Promise(r => setTimeout(r, 2500));
            // Persist mode this pairing uses (implicit default otherwise
            // flips identity on resume -> 401 login fail).
            try { const pm = require('./pairingMode'); pm.setPairingMode(pm.getPairingMode()); } catch {}
            const readyState = sock.ws?.readyState;
            if (readyState !== undefined && readyState !== 1) {
                throw new Error('WhatsApp connection এখনো ready না, 10 second por Resend চাপ দাও.');
            }
            console.log('[PAIRING] Main pairing code request WhatsApp-e pathano hocche (fresh socket, number log-e na).');
            let code = await Promise.race([
                sock.requestPairingCode(number),
                new Promise((_, reject) => setTimeout(
                    () => reject(new Error('WhatsApp pairing code dilo না (15s timeout). আবার Resend চাপ দাও.')), 15000))
            ]);
            code = String(code || '').replace(/-/g, ''); // raw 8-char, tap-copy exact
            // ONE text-code message, edited in place on Resend (never QR,
            // never a stream of new code messages).
            require('./pairingGate').markCodeSent('main'); const delivered = await sendPairingToTelegram({ code, registered: false, number, force: true });
            if (!delivered) {
                await send(`🔑 Pairing Code (code-এ tap করলেই copy হবে):\n${pairingCodeText(code)}\n${pairingNumberLine(number)}\n\nWhatsApp &gt; Settings &gt; Linked Devices &gt; Link a Device &gt; "Link with phone number" &gt; code-ta দাও.\n⚠️ Code কারো সাথে share করো না, expire হলে Resend চাপ দাও, পুরানো code ar কাজ করবে না.`, pairButtons(code));
            }
            return 'pair-code-sent';
        } catch (e) {
            await send(pairingFailureText(e, number), pairButtons());
            return 'pair-failed';
        } finally { setPairingInfo({ requesting: false }); }
    };
    // ===== Extra Control (x:) — media/status/profile, schedule, auto-reply,
    // calls, contacts, group create/join, poll/location, search, pin/star,
    // daily report, forward/edit, view-once, archive/read, disappearing,
    // announce-only, join requests, invite, export, AI summary, translate.
    const extra = deps.telegramExtra || require('./telegramExtra');
    const xBack = [{ text: '✨ Extra Control', callback_data: 'x:menu', style: 'default' }, { text: '🏠 Main Menu', callback_data: 'menu' }];
    const xKb = (rows) => ({ inline_keyboard: [...rows, xBack] });
    const xSock = () => deps.getSock?.();
    const botKey = () => activeSubSlot ? 'sub:' + activeSubSlot : 'main';
    const scopedInbox = () => { const ib = deps.telegramInbox || require('./telegramInbox'); return ib.scoped ? ib.scoped(botKey()) : ib; };
    const xInbox = () => scopedInbox();
    const xChats = async () => {
        const map = new Map();
        for (const c of xInbox().listChats('all')) map.set(c.chatId, { chatId: c.chatId, isGroup: c.isGroup, label: c.isGroup ? (c.groupName || 'Group') : (c.name || 'WhatsApp User'), phone: c.phone || '', lid: c.lid || '', lastTime: c.lastTime || 0 });
        const sock = xSock();
        if (sock?.groupFetchAllParticipating) {
            try {
                const all = await Promise.race([sock.groupFetchAllParticipating(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]) || {};
                for (const [jid, g] of Object.entries(all)) {
                    const subject = realLabel(g?.subject);
                    if (!map.has(jid)) map.set(jid, { chatId: jid, isGroup: true, label: subject || 'Group', phone: '', lid: '', lastTime: 0 });
                    else if (subject) map.get(jid).label = subject; // real name beats generic inbox label
                }
            } catch {}
        }
        const list = [...map.values()].sort((a, b) => b.lastTime - a.lastTime);
        await upgradeChatLabels(list);
        return list;
    };
    const xChatPicker = async (purpose, page = 0, title) => {
        const all = await xChats();
        lastXChats = all;
        const PAGE = 10, slice = all.slice(page * PAGE, page * PAGE + PAGE);
        const rows = slice.map((c, i) => [{ text: `${page * PAGE + i + 1}. ${c.isGroup ? '👥' : '👤'} ${c.label}`.slice(0, 60), callback_data: `x:chat:${purpose}:${page * PAGE + i}` }]);
        const nav = [];
        if (page > 0) nav.push({ text: '⬅️ Prev', callback_data: `x:pick:${purpose}:${page - 1}` });
        if ((page + 1) * PAGE < all.length) nav.push({ text: 'Next ➡️', callback_data: `x:pick:${purpose}:${page + 1}` });
        if (nav.length) rows.push(nav);
        await send(title || `✨ কোন chat select করবা? (${all.length}ta, auto list)`, xKb(rows));
        return 'x-chat-picker';
    };
    const xGroupPicker = async (purpose, page = 0, title) => {
        const sock = xSock();
        let groups = [];
        if (sock?.groupFetchAllParticipating) {
            try {
                const all = await Promise.race([sock.groupFetchAllParticipating(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]) || {};
                groups = Object.entries(all).map(([jid, g]) => ({ jid, subject: g?.subject || 'Group', participants: g?.participants || [], announce: Boolean(g?.announce) }))
                    .sort((a, b) => a.subject.localeCompare(b.subject));
            } catch {}
        }
        lastXGroups = groups;
        const PAGE = 10, slice = groups.slice(page * PAGE, page * PAGE + PAGE);
        await Promise.all(slice.map(async g => { if (!realLabel(g.subject)) { const sub = await resolveGroupSubject(g.jid, g.subject); if (sub) g.subject = sub; } }));
        const rows = slice.map((g, i) => [{ text: `${page * PAGE + i + 1}. 👥 ${g.subject} (${g.participants.length})`.slice(0, 60), callback_data: `x:group:${purpose}:${page * PAGE + i}` }]);
        const nav = [];
        if (page > 0) nav.push({ text: '⬅️ Prev', callback_data: `x:gpick:${purpose}:${page - 1}` });
        if ((page + 1) * PAGE < groups.length) nav.push({ text: 'Next ➡️', callback_data: `x:gpick:${purpose}:${page + 1}` });
        if (nav.length) rows.push(nav);
        await send(title || `👥 কোন group select করবা? (${groups.length}ta)`, xKb(rows));
        return 'x-group-picker';
    };
    const xRecentMsgs = (ownOnly = false) => {
        const out = [];
        for (const chat of xInbox().listChats('all')) {
            for (const m of chat.messages || []) {
                if (ownOnly && !m.fromMe) continue;
                out.push({ chat, msg: m });
            }
        }
        return out.sort((a, b) => b.msg.time - a.msg.time).slice(0, 15);
    };
    const xMsgPicker = async (purpose, title, ownOnly = false) => {
        lastXMsgs = xRecentMsgs(ownOnly);
        const rows = lastXMsgs.map((it, i) => [{ text: `${i + 1}. ${it.msg.fromMe ? '🟢' : '👤'} ${it.msg.senderName || it.chat.name || it.chat.groupName || 'User'}: ${String(it.msg.text || '(media)').replace(/\s+/g, ' ').slice(0, 35)}`.slice(0, 60), callback_data: `x:msg:${purpose}:${i}` }]);
        await send(title + (lastXMsgs.length ? '' : '\nStored message নাই এখনো.'), xKb(rows));
        return 'x-msg-picker';
    };
    const xDownload = async (fileId) => downloadTgFileBuffer(fetchImpl, token, fileId);
    // Verified WhatsApp send (Msk 2026-12-13 07:35: Telegram showed
    // 'sent' but WhatsApp never received the document+caption).
    // Confirmation must only follow a Baileys send that resolves WITH a
    // message key; a resolve without a key, a throw, or a hang is a
    // failure the owner must see, never a false success.
    // Ack rule (Msk 2026-12-13 08:04): Telegram confirm ONLY after
    // WhatsApp confirms (sendMessage resolves WITH message key =
    // server-accepted). Before that: pending state, never ✅.
    // Timeout/no-key = Bangla 'confirm পাওয়া যায়নি', never fake success.
    const waSendVerified = (sock, chatId, content, opts) =>
        sendWithAck(sock, chatId, content, opts, { timeoutMs: deps.waAckTimeoutMs ?? undefined });
    const waPending = async (label = 'Message') => {
        try {
            const r = await send(centralLoadingText('WhatsApp ' + label, 50, '📤', 'পাঠানো হচ্ছে, confirm হলে জানাবো...'));
            pendingConfirmEditId = r?.message_id || editMessageId || null;
        } catch {}
    };
    // Pending -> ack -> caller shows ✅. Use for every single send path.
    const waSendConfirmed = async (sock, chatId, content, opts, label) => {
        await waPending(label);
        return waSendVerified(sock, chatId, content, opts);
    };

    // Auto-compress large Telegram->WhatsApp media (Msk 2026-12-13 07:40:
    // "বটে কম্প্রেস করে ছোট করে নিবে"). Honest limit: Telegram Bot API
    // getFile cannot download files over 20 MB at all, so compression can
    // never rescue those — they keep the clear Bangla too-big message.
    // For downloadable-but-large media we shrink before the WhatsApp send
    // only when it genuinely helps; on any failure / no real shrink the
    // original is sent untouched. Temp files + 1 ffmpeg at a time keep
    // bot-hosting (256 MB RAM) safe; tmp is always cleaned up.
    const fmtMB = (n) => (n / 1024 / 1024).toFixed(1) + ' MB';
    let compressChain = Promise.resolve();
    const compressMedia = (type, buffer, meta = {}) => {
        const run = async () => {
            const orig = buffer.length;
            const none = { buffer, compressed: false, originalSize: orig, newSize: orig };
            try {
                const mime = String(meta.mimetype || '');
                const kind = type === 'document'
                    ? (mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : mime.startsWith('image/') ? 'image' : 'document')
                    : type;
                // Document = real file: compress only same-type media
                // documents (mp4/jpeg/mp3), name/type/caption preserved.
                if (type === 'document' && !/^(video\/mp4|image\/jpe?g|audio\/(mpeg|mp3))$/i.test(mime)) return none;
                const TH = { video: 8, animation: 8, image: 2, audio: 4, voice: 2, document: 4 }[kind];
                if (!TH || orig <= TH * 1024 * 1024) return none;
                const { execFile } = require('child_process');
                const tmpDir = path.join(ROOT, 'tmp');
                fs.mkdirSync(tmpDir, { recursive: true });
                const stamp = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
                const tmpIn = path.join(tmpDir, 'tg-comp-' + stamp + '.in');
                const tmpOut = path.join(tmpDir, 'tg-comp-' + stamp + '.out');
                const ff = (args, timeout = 120000) => new Promise((res, rej) =>
                    execFile('ffmpeg', args, { timeout, windowsHide: true, maxBuffer: 1024 * 1024 }, (e) => e ? rej(e) : res()));
                try {
                    let out = null, outMime = meta.mimetype, outName = meta.fileName;
                    if (kind === 'image') {
                        try {
                            const sharp = require('sharp');
                            out = await sharp(buffer).rotate()
                                .resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true })
                                .jpeg({ quality: 80, mozjpeg: true }).toBuffer();
                            outMime = 'image/jpeg';
                            if (type === 'document' && !/image\/jpe?g/i.test(mime)) return none;
                        } catch { out = null; }
                        if (!out) { // sharp missing/failed -> ffmpeg fallback
                            fs.writeFileSync(tmpIn, buffer);
                            await ff(['-y', '-i', tmpIn, '-vf', "scale='min(1920,iw)':'min(1920,ih)':force_original_aspect_ratio=decrease", '-q:v', '5', '-f', 'image2', tmpOut], 60000);
                            out = fs.readFileSync(tmpOut);
                            outMime = 'image/jpeg';
                        }
                        if (type === 'document' && !/image\/jpe?g/i.test(mime)) return none;
                    } else if (kind === 'document') {
                        // Real file must stay the real file (Msk: original
                        // filename/type preserved): never zip/rename a
                        // generic document. Only media documents above
                        // (video/image/audio mimetype) compress, same type.
                        return none;
                    } else {
                        fs.writeFileSync(tmpIn, buffer);
                        if (kind === 'video' || kind === 'animation') {
                            await ff(['-y', '-i', tmpIn, '-vf', "scale='min(1920,iw)':'min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
                                '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-threads', '2',
                                '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', '-f', 'mp4', tmpOut]);
                            outMime = 'video/mp4';
                            if (type === 'document' && !/video\/mp4/i.test(mime)) return none;
                        } else if (kind === 'voice') {
                            await ff(['-y', '-i', tmpIn, '-vn', '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '32k', '-application', 'voip', '-f', 'ogg', tmpOut], 90000);
                            outMime = 'audio/ogg; codecs=opus';
                        } else { // audio
                            await ff(['-y', '-i', tmpIn, '-vn', '-c:a', 'libmp3lame', '-b:a', '128k', '-f', 'mp3', tmpOut], 90000);
                            outMime = 'audio/mpeg';
                            if (type === 'document' && !/audio\/(mpeg|mp3)/i.test(mime)) return none;
                        }
                        out = fs.readFileSync(tmpOut);
                    }
                    if (!out || out.length >= orig * 0.95) return none; // no real shrink -> original
                    return { buffer: out, compressed: true, originalSize: orig, newSize: out.length, mimetype: outMime, fileName: outName };
                } finally {
                    try { fs.unlinkSync(tmpIn); } catch {}
                    try { fs.unlinkSync(tmpOut); } catch {}
                }
            } catch (e) {
                console.warn('[TG CONTROL] compress failed, sending original:', type, e.message);
                return none;
            }
        };
        const next = compressChain.then(run, run);
        compressChain = next.catch(() => {});
        return next;
    };
    const compressNote = (c) => c?.compressed ? `\n🗜️ Compress করা হয়েছে: ${fmtMB(c.originalSize)} → ${fmtMB(c.newSize)}` : '';
    const xSendDocument = async (buffer, filename, caption) => {
        const fp = require('./fileParts');
        if (!ephemeralCtx && buffer.length > fp.SEND_PART_BYTES) {
            const mt = await require('./mtprotoSend').sendDocumentMtproto(
                { token, chatId: replyChatId, buffer, fileName: filename, caption });
            if (mt.ok) return true;
            console.warn('[TG CONTROL] MTProto fail, part fallback:', mt.error);
        }
        for (const part of fp.splitBuffer(buffer, filename, { maxPartBytes: fp.SEND_PART_BYTES })) {
            const cap = part.total > 1 ? caption + '\n📦 Part ' + part.index + '/' + part.total : caption;
            try { await sendRichMedia(fetchImpl, token, replyChatId, { buffer: part.buffer, type: 'document', caption: cap, fileName: part.fileName, mimetype: 'text/plain',
                ephemeral: (ephemeralCtx && !ephemeralFailed) ? { receiver_user_id: ephemeralCtx.receiverUserId, callback_query_id: ephemeralCtx.callbackQueryId } : null }); continue; }
            catch (e) { console.warn('[TG CONTROL] rich document rejected, classic fallback:', e.message); }
            await tgFormEph('sendDocument', (premium) => {
                const form = new FormData();
                form.append('chat_id', replyChatId);
                formCaption(form, cap, premium);
                form.append('document', new Blob([part.buffer], { type: 'text/plain' }), part.fileName);
                return form;
            });
        }
        return true;
    };
    const xStatusJids = async () => {
        const jids = new Set();
        for (const c of xInbox().listChats('dm')) if (c.phone) jids.add(c.phone + '@s.whatsapp.net');
        for (const u of await knownUsers().catch(() => [])) if (u.phone) jids.add(u.phone + '@s.whatsapp.net');
        return [...jids].slice(0, 256);
    };
    const xPrompt = async (kind, text, extraPending = {}) => {
        pendingInput = { kind, ...extraPending };
        await send(text, { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'x:menu' }]] });
        return 'x-prompt';
    };
    const buildDailyReport = async () => {
        const sock = xSock();
        const chats = xInbox().listChats('all');
        const today = extra.dhakaDate();
        let msgsToday = 0, unread = 0;
        for (const c of chats) {
            unread += c.unread || 0;
            for (const m of c.messages || []) if (extra.dhakaDate(new Date(m.time)) === today) msgsToday++;
        }
        let groups = '?';
        if (sock?.groupFetchAllParticipating) {
            try { groups = Object.keys(await Promise.race([sock.groupFetchAllParticipating(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]) || {}).length; } catch {}
        }
        let top = 'unknown';
        try {
            // Sub: nijer slot-er commandUsage-i, main/global stats na.
            const stats = activeSubSlot
                ? (readJsonFile(scopedDataRel('commandUsage.json'), {}).counts || {})
                : readJsonFile('data/commandStats.json', {});
            const entries = Object.entries(stats?.commands || stats || {}).filter(([, v]) => typeof v === 'number').sort((a, b) => b[1] - a[1]).slice(0, 5);
            if (entries.length) top = entries.map(([k, v]) => `.${k} (${v})`).join(', ');
            else if (activeSubSlot) top = 'নাই';
        } catch {}
        const ownLogs = ownRecentLogs();
        return [
            `📅 Mahiru Daily Report — ${today}`,
            botLineForViewer(activeSubSlot ? subLabel(activeSubSlot) : 'Main Bot', sock),
            ...(activeSubSlot ? [] : [`⏱️ Uptime: ${fmtUptime(process.uptime())}`]),
            `👥 Groups: ${groups} | 💬 Chats stored: ${chats.length}`,
            `📩 Messages today (stored): ${msgsToday} | 🔴 Unread: ${unread}`,
            `🏆 Top commands: ${top}`,
            ...(activeSubSlot ? [] : [`⏰ Scheduled pending: ${extra.listSchedules().length}`]),
            `🧾 Recent errors: ${ownLogs.length ? ownLogs.slice(-3).join(' | ') : 'নাই ✅'}`
        ].join('\n');
    };


    const xSendPhoto = async (buffer, caption) => {
        try { await sendRichMedia(fetchImpl, token, replyChatId, { buffer, type: 'image', caption, fileName: 'mahiru.jpg', mimetype: 'image/jpeg',
            ephemeral: (ephemeralCtx && !ephemeralFailed) ? { receiver_user_id: ephemeralCtx.receiverUserId, callback_query_id: ephemeralCtx.callbackQueryId } : null }); return true; }
        catch (e) { console.warn('[TG CONTROL] rich photo rejected, classic fallback:', e.message); }
        await tgFormEph('sendPhoto', (premium) => {
            const form = new FormData();
            form.append('chat_id', replyChatId);
            formCaption(form, caption, premium);
            form.append('photo', new Blob([buffer], { type: 'image/jpeg' }), 'mahiru.jpg');
            return form;
        });
        return true;
    };
    const buildPrayerWeatherText = async () => {
        const lines = ['🕌 Prayer Times + Weather — Dhaka'];
        try {
            const r = await fetchImpl('https://api.aladhan.com/v1/timingsByCity?city=Dhaka&country=Bangladesh&method=1', { signal: AbortSignal.timeout(15000) });
            const d = await r.json();
            const t = d?.data?.timings || {};
            lines.push(`🌅 Fajr: ${t.Fajr || '?'} | ☀️ Dhuhr: ${t.Dhuhr || '?'} | 🌤️ Asr: ${t.Asr || '?'}`);
            lines.push(`🌇 Maghrib: ${t.Maghrib || '?'} | 🌙 Isha: ${t.Isha || '?'}`);
        } catch { lines.push('Prayer time আনা যায়নি.'); }
        try {
            const r = await fetchImpl('https://wttr.in/Dhaka?format=j1', { signal: AbortSignal.timeout(15000) });
            const d = await r.json();
            const c = d?.current_condition?.[0] || {};
            lines.push(`🌡️ Weather: ${c.temp_C || '?'}°C, ${c.weatherDesc?.[0]?.value || ''}, humidity ${c.humidity || '?'}%`);
        } catch { lines.push('Weather আনা যায়নি.'); }
        return lines.join('\n');
    };
    // Run a real WhatsApp command (as owner/fromMe) in a chat — full 108-command coverage.
    const runWaCommand = async (targetChatId, cmdText, mentionJid) => {
        const sock = xSock();
        if (!sock) throw new Error('WhatsApp connected না');
        const main = deps.mainModule || require('../main');
        const fake = {
            key: { remoteJid: targetChatId, fromMe: true, id: 'TGCMD' + Date.now(), participant: sock.user?.id || '' },
            message: mentionJid
                ? { extendedTextMessage: { text: cmdText, contextInfo: { mentionedJid: [mentionJid] } } }
                : { conversation: cmdText },
            pushName: 'MSK',
            messageTimestamp: Math.floor(Date.now() / 1000)
        };
        await waPending('command');
        await main.handleMessages(sock, { messages: [fake], type: 'notify' }, false);
        return true;
    };
    const FUN_COMMANDS = [
        ['😂 Joke', '.joke'], ['🎭 Meme', '.meme'], ['💬 Quote', '.quote'], ['🤔 Truth', '.truth'],
        ['😈 Dare', '.dare'], ['🧠 Trivia', '.trivia'], ['🎯 Hangman', '.hangman'], ['⭕ TicTacToe', '.tictactoe'],
        ['🎱 8Ball', '.8ball'], ['💡 Fact', '.fact'], ['💘 Ship', '.ship'], ['😍 Compliment', '.compliment'],
        ['🤪 Insult', '.insult'], ['🌹 Shayari', '.shayari'], ['💤 Goodnight', '.goodnight'], ['🎲 Character', '.character'], ['💘 Flirt', '.flirt'],
        ['🎲 Truth or Dare', '.truthdare'], ['🔥 Roast', '.roast'], ['🧠 Quiz', '.quiz'],
        ['🤔 Would You Rather', '.wyr'], ['🔢 Guess Game', '.guessgame'], ['🎰 Slot/Spin', '.slot'],
        ['🔮 Daily Fortune', '.fortune'], ['💘 Pickup Line', '.pickup'], ['😀 EmojiMix/Sticker', '.emojimix'],
        ['🎙️ Voice Note Fun', '.voicefun'], ['🎂 Birthday', '.birthday'], ['🏆 Leaderboard', '.leaderboard']
    ];
    // 🎌 Animu (existing 🎌 Anime button in Lyrics/News/Anime): each type
    // its OWN inline button, no typing/usage text. Tap type -> send to the
    // selected WhatsApp chat, or chat picker first when none is selected.
    const ANIMU_TYPES = [
        ['🍽️ Nom', 'nom'], ['👉 Poke', 'poke'], ['😭 Cry', 'cry'], ['💋 Kiss', 'kiss'],
        ['🫳 Pat', 'pat'], ['🤗 Hug', 'hug'], ['😉 Wink', 'wink'], ['🤦 Face-Palm', 'face-palm'],
        ['😤 Baka', 'baka'], ['🦷 Bite', 'bite'], ['😳 Blush', 'blush'], ['🥱 Bored', 'bored'],
        ['🥰 Cuddle', 'cuddle'], ['💃 Dance', 'dance'], ['🍰 Feed', 'feed'], ['😊 Happy', 'happy'],
        ['🙌 HighFive', 'highfive'], ['😂 Laugh', 'laugh'], ['👀 Lurk', 'lurk'], ['🙂 Nod', 'nod'],
        ['🙅 Nope', 'nope'], ['😾 Pout', 'pout'], ['🏃 Run', 'run'], ['🔫 Shoot', 'shoot'],
        ['🤷 Shrug', 'shrug'], ['👋 Slap', 'slap'], ['😴 Sleep', 'sleep'], ['☺️ Smile', 'smile'],
        ['😏 Smug', 'smug'], ['👁️ Stare', 'stare'], ['🤔 Think', 'think'], ['👍 ThumbsUp', 'thumbsup'],
        ['🤭 Tickle', 'tickle'], ['👋 Wave', 'wave'], ['🥱 Yawn', 'yawn'], ['🚀 Yeet', 'yeet'],
        ['🤝 Handshake', 'handshake'], ['🦵 Kick', 'kick'], ['👊 Punch', 'punch'], ['💬 Quote', 'quote']
    ];
    const ANIMU_PER_PAGE = 12;
    const animuTypeScreen = async (page = 0) => {
        const ctx = pendingInput?.kind === 'x-animu' && pendingInput.chatId ? pendingInput : null;
        const pages = Math.ceil(ANIMU_TYPES.length / ANIMU_PER_PAGE);
        const pg = Math.min(Math.max(0, page | 0), pages - 1);
        const rows = [];
        const slice = ANIMU_TYPES.slice(pg * ANIMU_PER_PAGE, pg * ANIMU_PER_PAGE + ANIMU_PER_PAGE);
        for (let i = 0; i < slice.length; i += 2) {
            rows.push(slice.slice(i, i + 2).map(([label, type]) => ({ text: label, callback_data: 'x:animu:' + type })));
        }
        const nav = [];
        if (pg > 0) nav.push({ text: '⬅️ Prev', callback_data: 'x:animupage:' + (pg - 1) });
        nav.push({ text: `📄 ${pg + 1}/${pages}`, callback_data: 'x:animupage:' + pg });
        if (pg < pages - 1) nav.push({ text: 'Next ➡️', callback_data: 'x:animupage:' + (pg + 1) });
        rows.push(nav);
        rows.push([{ text: '⬅️ Back', callback_data: 'x:info' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
        await send(ctx
            ? `🎌 Animu (${ANIMU_TYPES.length}ta type, page ${pg + 1}/${pages}) — type select করো, ${escHtml(ctx.label || 'chat')}-e পাঠানো হবে:`
            : `🎌 Animu type select করো, তারপর chat select করলে ওই chat-এ পাঠানো হবে:`, { inline_keyboard: rows },
            { flow: { step: ctx ? 2 : 1, total: 2, title: 'Animu type select করো', chips: { Page: `${pg + 1}/${pages}`, Chat: ctx?.label || 'pore select' } } });
        return 'x-animu-menu';
    };
    const sendAnimuToChat = async (chatId, label, type, target) => {
        const sock = xSock();
        if (!sock) { await send('⏳ WhatsApp এখনো connected হয়নি। একটু পরে আবার type tap করো।', xKb([[{ text: '🎌 Animu', callback_data: 'x:animuscreen' }]])); return 'x-animu-waiting-wa'; }
        pendingInput = { kind: 'x-animu', chatId, label };
        await waPending(`Animu ${type}`);
        let ok = false;
        try {
            const { animeCommand } = deps.animeCommandModule || require('../commands/anime');
            const fake = {
                key: { remoteJid: chatId, fromMe: true, id: 'TGANIMU' + Date.now(), participant: sock.user?.id || '' },
                message: target?.jid
                    ? { extendedTextMessage: { text: '.animu ' + type, contextInfo: { mentionedJid: [target.jid] } } }
                    : { conversation: '.animu ' + type },
                pushName: 'MSK',
                messageTimestamp: Math.floor(Date.now() / 1000)
            };
            ok = await animeCommand(sock, chatId, fake, [type]);
        } catch (e) { console.error('[TG CONTROL] animu send failed:', e.message); }
        if (!ok) {
            await send(`❌ Animu ${type} confirm হয়নি — WhatsApp-এ check করো।\nআবার type tap করে try করো, chat context ধরে রাখছি।`, { inline_keyboard: [
                [{ text: '🎌 Animu Types', callback_data: 'x:animuscreen' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
            return 'x-animu-failed';
        }
        await send(`✅ WhatsApp confirm দিছে — 🎌 Animu ${type} পাঠানো হয়েছে: ${escHtml(label || 'chat')}`, { inline_keyboard: [
            [{ text: '🎌 Aro Animu', callback_data: 'x:animuscreen' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
        return 'x-animu-ok';
    };
    // 🎯 Hangman (existing 🎯 Hangman button in Fun Commands): Start/Hint/Stop
    // + A-Z letter buttons. Same game state as WhatsApp .hangman/.guess.
    const hangmanMod = () => deps.hangmanModule || require('../commands/hangman');
    const hangCtx = () => pendingInput?.kind === 'x-hangman' && pendingInput.chatId ? pendingInput : null;
    const hangmanScreen = async (note) => {
        const ctx = hangCtx();
        const game = ctx ? hangmanMod().getGame(ctx.chatId) : null;
        const rows = [];
        if (!ctx) {
            rows.push([{ text: '▶️ Start Game', callback_data: 'x:hang:start', style: 'success' }]);
        } else if (!game) {
            rows.push([{ text: '▶️ Start Game', callback_data: 'x:hang:start', style: 'success' },
                       { text: '🔄 Chat Change', callback_data: 'x:hang:pick', style: 'default' }]);
        } else {
            rows.push([{ text: '💡 Hint', callback_data: 'x:hang:hint', style: 'primary' },
                       { text: '🛑 Stop', callback_data: 'x:hang:stop', style: 'danger' }]);
            const letters = 'abcdefghijklmnopqrstuvwxyz'.split('');
            for (let i = 0; i < letters.length; i += 6) {
                rows.push(letters.slice(i, i + 6).map(c => ({
                    text: game.guessed.includes(c) ? (game.word.includes(c) ? '✅' + c.toUpperCase() : '❌' + c.toUpperCase()) : c.toUpperCase(),
                    callback_data: 'x:hang:letter:' + c
                })));
            }
            rows.push([{ text: '🔄 Chat Change', callback_data: 'x:hang:pick', style: 'default' }]);
        }
        rows.push([{ text: '⬅️ Back', callback_data: 'x:fun' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
        const head = note ? note + '\n\n' : '';
        const body = !ctx
            ? '🎯 Hangman — ▶️ Start চাপলে chat select করতে হবে, ওই chat-এ game শুরু হবে:'
            : game
                ? `🎯 Hangman — ${escHtml(ctx.label || 'chat')}\n` + escHtml(hangmanMod().formatGame(game, ''))
                : `🎯 Hangman — ${escHtml(ctx.label || 'chat')}-e এখন game চলছে না. ▶️ Start চাপলে নতুন game শুরু হবে:`;
        await send(head + body, { inline_keyboard: rows });
        return 'x-hangman-menu';
    };
    const hangmanAct = async (fn, label, target) => {
        const ctx = hangCtx();
        const sock = xSock();
        if (!ctx) { pendingInput = { kind: 'x-hangman-pick' }; return xChatPicker('hangmanrun', 0, '🎯 Hangman — কোন chat-এ game শুরু করবা?'); }
        if (!sock) { await send('⏳ WhatsApp এখনো connected হয়নি। একটু পরে আবার tap করো।', xKb([[{ text: '🎯 Hangman', callback_data: 'x:hangman' }]])); return 'x-hangman-waiting-wa'; }
        await waPending('Hangman ' + label);
        let result = null;
        try {
            result = await fn(hangmanMod(), sock, ctx.chatId, {
                senderJid: target?.jid || undefined,
                sendFn: (sk, cid, content) => waSendVerified(sk, cid, content)
            });
        } catch (e) { console.error('[TG CONTROL] hangman failed:', e.message); }
        if (!result) {
            await send('❌ Hangman confirm হয়নি — WhatsApp-এ check করো।\nআবার tap করে try করো, chat context ধরে রাখছি।', { inline_keyboard: [
                [{ text: '🎯 Hangman', callback_data: 'x:hangman' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
            return 'x-hangman-failed';
        }
        return hangmanScreen(`✅ WhatsApp confirm দিছে — Hangman ${label}: ${escHtml(ctx.label || 'chat')}`);
    };
    // 🌹 Shayari language buttons (Msk: Devanagari pora jay na).
    const shayariScreen = async (note) => {
        const ctx = pendingInput?.kind === 'x-shayari' && pendingInput.chatId ? pendingInput : null;
        const rows = [
            [{ text: '🇧🇩 বাংলা শায়রি', callback_data: 'x:shayari:bangla', style: 'success' }],
            [{ text: '💬 Banglish Shayari', callback_data: 'x:shayari:banglish', style: 'primary' }],
            [{ text: '🎭 Hinglish Shayari', callback_data: 'x:shayari:hinglish', style: 'default' }],
            [{ text: '⬅️ Back', callback_data: 'x:fun' }, { text: '🏠 Main Menu', callback_data: 'menu' }]
        ];
        await send((note ? note + '\n\n' : '') + '🌹 Shayari — ভাষা select করো' +
            (ctx ? `, ${escHtml(ctx.label || 'chat')}-এ পাঠানো হবে:` : ', তারপর chat select করলে ওই chat-এ পাঠানো হবে:'),
            { inline_keyboard: rows });
        return 'x-shayari-menu';
    };
    const sendShayariToChat = async (chatId, label, mode, target) => {
        const sock = xSock();
        if (!sock) { await send('⏳ WhatsApp এখনো connected হয়নি। একটু পরে আবার tap করো।', xKb([[{ text: '🌹 Shayari', callback_data: 'x:shayariscreen' }]])); return 'x-shayari-waiting-wa'; }
        pendingInput = { kind: 'x-shayari', chatId, label };
        await waPending('Shayari');
        let ok = false;
        try {
            const { shayariCommand } = deps.shayariModule || require('../commands/shayari');
            ok = await shayariCommand(sock, chatId, null, [mode], {
                targetJid: target?.jid, targetTag: target?.tag,
                sendFn: (sk, cid, content) => waSendVerified(sk, cid, content)
            });
        } catch (e) { console.error('[TG CONTROL] shayari failed:', e.message); }
        if (!ok) {
            await send('❌ Shayari confirm হয়নি — WhatsApp-এ check করো।\nআবার tap করে try করো, chat context ধরে রাখছি।', { inline_keyboard: [
                [{ text: '🌹 Shayari', callback_data: 'x:shayariscreen' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
            return 'x-shayari-failed';
        }
        return shayariScreen(`✅ WhatsApp confirm দিছে — 🌹 Shayari (${mode}) পাঠানো হয়েছে: ${escHtml(label || 'chat')}`);
    };
    // 😂 Joke — Bangla only (Msk 2026-12-13), ack-confirmed send.
    const jokeScreen = async (note) => {
        const ctx = pendingInput?.kind === 'x-joke' && pendingInput.chatId ? pendingInput : null;
        await send((note ? note + '\n\n' : '') + '😂 Joke — ভাষা select করো' +
            (ctx ? `, ${escHtml(ctx.label || 'chat')}-এ পাঠানো হবে:` : ', তারপর chat select করলে ওই chat-এ পাঠানো হবে:'),
            { inline_keyboard: [
                [{ text: '🇧🇩 বাংলা Joke', callback_data: 'x:joke:bangla', style: 'success' }],
                [{ text: '😂 Banglish Joke', callback_data: 'x:joke:banglish', style: 'primary' }],
                [{ text: '⬅️ Back', callback_data: 'x:fun' }, { text: '🏠 Main Menu', callback_data: 'menu' }]
            ] });
        return 'x-joke-menu';
    };
    const sendJokeToChat = async (chatId, label, mode = 'bangla', target) => {
        const sock = xSock();
        if (!sock) { await send('⏳ WhatsApp এখনো connected হয়নি। একটু পরে আবার tap করো।', xKb([[{ text: '😂 Joke', callback_data: 'x:joke' }]])); return 'x-joke-waiting-wa'; }
        pendingInput = { kind: 'x-joke', chatId, label, jokeMode: mode };
        await waPending('Joke');
        let ok = false;
        try {
            const jokeCommand = deps.jokeModule || require('../commands/joke');
            ok = await jokeCommand(sock, chatId, null, {
                mode, targetJid: target?.jid, targetTag: target?.tag,
                sendFn: (sk, cid, content) => waSendVerified(sk, cid, content)
            });
        } catch (e) { console.error('[TG CONTROL] joke failed:', e.message); }
        if (!ok) {
            await send('❌ Joke confirm হয়নি — WhatsApp-এ check করো।\nআবার tap করে try করো, chat context ধরে রাখছি।', { inline_keyboard: [
                [{ text: '😂 আবার Joke', callback_data: 'x:joke', style: 'success' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
            return 'x-joke-failed';
        }
        await send(`✅ WhatsApp confirm দিছে — 😂 ${mode === 'banglish' ? 'Banglish' : 'বাংলা'} Joke পাঠানো হয়েছে: ${escHtml(label || 'chat')}`, { inline_keyboard: [
            [{ text: '😂 আবার Joke', callback_data: 'x:joke', style: 'success' },
             { text: '🔄 Chat Change', callback_data: 'x:jokepick', style: 'default' }],
            [{ text: '⬅️ Back', callback_data: 'x:fun' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
        return 'x-joke-ok';
    };
    // 😍 Compliment / 💡 Fact — Bangla + Banglish buttons (like Joke).
    const funLangScreen = async (cmd, note) => {
        const meta = { compliment: ['😍 Compliment', 'x:compliment'], fact: ['💡 Fact', 'x:fact'] }[cmd];
        const ctx = pendingInput?.kind === 'x-' + cmd && pendingInput.chatId ? pendingInput : null;
        await send((note ? note + '\n\n' : '') + meta[0] + ' — ভাষা select করো' +
            (ctx ? `, ${escHtml(ctx.label || 'chat')}-এ পাঠানো হবে:` : ', তারপর chat select করলে ওই chat-এ পাঠানো হবে:'),
            { inline_keyboard: [
                [{ text: '🇧🇩 বাংলা', callback_data: meta[1] + ':bangla', style: 'success' }],
                [{ text: '💬 Banglish', callback_data: meta[1] + ':banglish', style: 'primary' }],
                [{ text: '⬅️ Back', callback_data: 'x:fun' }, { text: '🏠 Main Menu', callback_data: 'menu' }]
            ] });
        return 'x-' + cmd + '-menu';
    };
    const sendFunLangToChat = async (cmd, chatId, label, mode, target) => {
        const sock = xSock();
        const title = cmd === 'compliment' ? '😍 Compliment' : '💡 Fact';
        if (!sock) { await send('⏳ WhatsApp এখনো connected হয়নি। একটু পরে আবার tap করো।', xKb([[{ text: title, callback_data: 'x:' + cmd + 'screen' }]])); return 'x-' + cmd + '-waiting-wa'; }
        pendingInput = { kind: 'x-' + cmd, chatId, label, mode };
        await waPending(title);
        let ok = false;
        try {
            const opts = { mode, targetJid: target?.jid, targetTag: target?.tag, allowNoTarget: true,
                sendFn: (sk, cid, content) => waSendVerified(sk, cid, content) };
            if (cmd === 'compliment') {
                const { complimentCommand } = deps.complimentModule || require('../commands/compliment');
                ok = await complimentCommand(sock, chatId, null, opts);
            } else {
                const factCommand = deps.factModule || require('../commands/fact');
                ok = await factCommand(sock, chatId, null, opts);
            }
        } catch (e) { console.error('[TG CONTROL] ' + cmd + ' failed:', e.message); }
        if (!ok) {
            await send(`❌ ${title} confirm হয়নি — WhatsApp-এ check করো।\nআবার tap করে try করো, chat context ধরে রাখছি।`, { inline_keyboard: [
                [{ text: title, callback_data: 'x:' + cmd + 'screen' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
            return 'x-' + cmd + '-failed';
        }
        await send(`✅ WhatsApp confirm দিছে — ${title} পাঠানো হয়েছে: ${escHtml(label || 'chat')}`, { inline_keyboard: [
            [{ text: title + ' আবার', callback_data: 'x:' + cmd + ':bangla', style: 'success' },
             { text: '🔄 Chat Change', callback_data: 'x:' + cmd + 'pick', style: 'default' }],
            [{ text: '⬅️ Back', callback_data: 'x:fun' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
        return 'x-' + cmd + '-ok';
    };
    // 👤 Member mention picker for ALL fun/social commands (Msk 2026-12-13):
    // after chat select (group), pick a member to @tag or Skip.
    const dispatchFun = async (flow, target) => {
        const { cmd, mode, chatId, label } = flow;
        if (cmd === 'shayari') return sendShayariToChat(chatId, label, mode, target);
        if (cmd === 'joke') return sendJokeToChat(chatId, label, mode, target);
        if (cmd === 'compliment' || cmd === 'fact') return sendFunLangToChat(cmd, chatId, label, mode, target);
        if (cmd === 'animu') return sendAnimuToChat(chatId, label, mode, target);
        if (cmd === 'hangman') {
            pendingInput = { kind: 'x-hangman', chatId, label };
            return hangmanAct((hm, sock, cid, opts) => hm.startHangman(sock, cid, opts), 'start', target);
        }
        if (cmd === '.ship' && flow.firstTarget) {
            const sock = xSock();
            await waPending('Ship');
            const shipCommand = require('../commands/ship');
            await shipCommand(sock, chatId, null, {
                targetJid: flow.firstTarget.jid, targetTag: flow.firstTarget.tag,
                secondJid: target?.jid, secondTag: target?.tag,
                sendFn: (sk, cid, content) => waSendVerified(sk, cid, content)
            });
            await send(`✅ WhatsApp confirm দিছে — 💘 Ship পাঠানো হয়েছে: ${escHtml(label)}`,
                xKb([[{ text: '🎮 Fun Commands', callback_data: 'x:fun' }]]));
            return 'x-ship-ok';
        }
        if (cmd === 'birthdayadd') {
            pendingInput = { kind: 'x-bddate', chatId, label, targetJid: target?.jid || '', targetName: target?.name || '' };
            await send(`🎂 ${escHtml(target?.name || 'Member')}-এর birthday date লিখো (MM-DD), যেমন: 05-20`, xKb([]));
            return 'x-bddate-prompt';
        }
        // Generic fun commands: quote/truth/dare/meme/8ball/ship/insult/goodnight/character/trivia/tictactoe...
        await runWaCommand(chatId, cmd, target?.jid);
        await send(`✅ ${escHtml(cmd)} run হয়েছে: ${escHtml(label)}${target ? ' — mention: ' + escHtml(target.name || '') : ''}`,
            xKb([[{ text: '🎮 Fun Commands', callback_data: 'x:fun' }]]));
        return 'x-funrun-ok';
    };
    const funMentionOrSend = async (flow) => {
        const sock = xSock();
        if (!String(flow.chatId).endsWith('@g.us') || !sock?.groupMetadata) return dispatchFun(flow, null);
        let participants = [];
        try { participants = (await sock.groupMetadata(flow.chatId))?.participants || []; } catch {}
        const selfIds = [sock.user?.id, sock.user?.lid].filter(Boolean).map(x => String(x).split(':')[0]);
        participants = participants.filter(pt => pt?.id && !selfIds.includes(String(pt.id).split(':')[0]));
        if (!participants.length) return dispatchFun(flow, null);
        const members = [];
        for (const pt of participants) {
            let name = pt.notify || pt.name || '';
            try {
                const pr = await resolvePerson({ phone: phoneDigits(pt.phoneNumber || (String(pt.id).includes('@lid') ? '' : pt.id)), lid: lidJid(pt.lid || pt.id), name });
                if (pr?.name) name = pr.name;
            } catch {}
            members.push({ jid: pt.id, name: name || 'WhatsApp User' });
        }
        pendingInput = { kind: 'x-funmention', flow, members };
        return mentionPickerScreen(0);
    };
    const mentionPickerScreen = async (page = 0) => {
        const st = pendingInput?.kind === 'x-funmention' ? pendingInput : null;
        if (!st) { await send('❌ Mention select expire হয়েছে, আবার try করো।', xKb([[{ text: '🎮 Fun Commands', callback_data: 'x:fun' }]])); return 'x-expired'; }
        const PAGE = 10, pages = Math.max(1, Math.ceil(st.members.length / PAGE));
        const pg = Math.min(Math.max(0, page | 0), pages - 1);
        const slice = st.members.slice(pg * PAGE, pg * PAGE + PAGE);
        const rows = [[{ text: '🚫 কাউকে না / Skip', callback_data: 'x:mention:skip', style: 'default' }]];
        for (let i = 0; i < slice.length; i += 2) {
            rows.push(slice.slice(i, i + 2).map((m, j) => ({
                text: `${pg * PAGE + i + j + 1}. 👤 ${m.name}`.slice(0, 40),
                callback_data: 'x:mention:' + (pg * PAGE + i + j)
            })));
        }
        const nav = [];
        if (pg > 0) nav.push({ text: '⬅️ Prev', callback_data: 'x:mentionpage:' + (pg - 1) });
        nav.push({ text: `📄 ${pg + 1}/${pages}`, callback_data: 'x:mentionpage:' + pg });
        if (pg < pages - 1) nav.push({ text: 'Next ➡️', callback_data: 'x:mentionpage:' + (pg + 1) });
        rows.push(nav);
        rows.push([{ text: '⬅️ Back', callback_data: 'x:fun' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
        await send(`👤 কাকে mention করবা?\nMember select করলে তাকে @tag করা হবে, না চাইলে Skip:`,
            { inline_keyboard: rows }, { flow: { step: 2, total: 2, title: 'Member select করো', chips: { Chat: st.flow.label || 'chat', Command: st.flow.cmd || '' } } });
        return 'x-mention-picker';
    };
    const UTIL_COMMANDS = [
        ['🧮 Calculator', 'x-calculator', '🧮 Math লিখো, যেমন: 25*4+10'],
        ['📝 Note', 'x-note', '📝 Note লিখো (save হবে, list-এ দেখা যাবে):'],
        ['✅ Todo', 'x-todo', '✅ Todo লিখো:'],
        ['❓ Quiz', 'x-quiz', null],
        ['🔳 QR Code', 'x-qr', '🔳 QR bananor text/link লিখো:'],
        ['🔗 URL Shortener', 'x-shorten', '🔗 Short করার link লিখো:'],
        ['🔄 Converter', 'x-convert', '🔄 Convert লিখো, যেমন: 100 usd to bdt / 5 km to mile / 37 c to f']
    ];

    const handleExtra = async (action) => {
        const sock = xSock();
        const parts = action.split(':');
        try {
            if (action === 'x:menu' || action.startsWith('x:cat:')) {
                const rep = extra.getDailyReport();
                const CATS = activeSubSlot
                    ? EXTRA_CATS.map(([id, label, cmds]) => [id, label, cmds.filter(([, a]) => !SUB_OWNER_X_DENIED.some(d => a === d || a.startsWith(d)))])
                        .filter(c => c[2].length && c[0] !== 'system' && c[0] !== 'backup')
                    : EXTRA_CATS;
                if (action === 'x:menu') {
                    const rows = CATS.map(([id, label, cmds], i) => [{ text: `${i + 1}. ${label} (${cmds.length})`, callback_data: `x:cat:${id}` }]);
                    rows.push([{ text: '🏠 Main Menu', callback_data: 'menu' }]);
                    await send('✨ Extra Control', { inline_keyboard: rows });
                    return 'x-menu';
                }
                const cat = CATS.find(c => c[0] === parts[2]);
                if (!cat) return handleExtra('x:menu');
                const rows = [];
                for (let i = 0; i < cat[2].length; i += 2) {
                    rows.push(cat[2].slice(i, i + 2).map(([text, callback_data]) => ({ text, callback_data })));
                }
                rows.push([{ text: '⬅️ Extra Control', callback_data: 'x:menu' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
                await send(`✨ ${cat[1]}`, { inline_keyboard: rows });
                return 'x-cat-' + cat[0];
            }
            if (action === 'x:statusmedia') return xPrompt('x-media-status', '📸 Photo ba video পাঠাও (caption দিলে status caption হবে):');
            if (action === 'x:profilepic') return xPrompt('x-media-profilepic', '🖼️ Profile picture হিসেবে photo পাঠাও:');
            if (action.startsWith('x:pick:')) return xChatPicker(parts[2], Number(parts[3]) || 0);
            if (action.startsWith('x:gpick:')) return xGroupPicker(parts[2], Number(parts[3]) || 0);
            if (action.startsWith('x:msgpick:')) {
                const purpose = parts[2];
                return xMsgPicker(purpose, purpose === 'edit' ? '✏️ কোন নিজের message edit করবা?' : purpose === 'forward' ? '↪️ কোন message forward করবা?' : '🌐 কোন message translate করবা?', purpose === 'edit');
            }
            if (action.startsWith('x:chat:')) {
                const purpose = parts[2];
                const chat = lastXChats[Number(parts[3])];
                if (!chat) { await send('❌ Chat expire হয়েছে, আবার pick করো.', xKb([])); return 'x-expired'; }
                if (purpose === 'media') return xPrompt('x-media-chat', `📎 ${escHtml(chat.label)}-e pathanor জন্য photo/video/file/voice/sticker পাঠাও:`, { chatId: chat.chatId, label: chat.label });
                if (purpose === 'poll') return xPrompt('x-poll', '📊 Poll লিখো এই format-এ:\nQuestion | Option1 | Option2 | Option3', { chatId: chat.chatId });
                if (purpose === 'location') return xPrompt('x-location', '📍 Location লিখো: latitude,longitude\nযেমন: 23.8103,90.4125', { chatId: chat.chatId });
                if (purpose === 'sched') {
                    pendingInput = { kind: 'x-sched-delay', chatId: chat.chatId, label: chat.label };
                    await send(`⏰ ${escHtml(chat.label)}-e scheduled message — কখন পাঠাবে?`, xKb([
                        [{ text: '5 minute pore', callback_data: 'x:scheddelay:5' }, { text: '1 hour pore', callback_data: 'x:scheddelay:60' }],
                        [{ text: '6 hour pore', callback_data: 'x:scheddelay:360' }, { text: '24 hour pore', callback_data: 'x:scheddelay:1440' }],
                        [{ text: '✍️ Date/Time type (YYYY-MM-DD hh:mm AM/PM)', callback_data: 'x:scheddelay:custom' }]
                    ]));
                    return 'x-sched-delay';
                }
                if (purpose === 'forwardto') {
                    const item = pendingInput?.forwardItem;
                    if (!item || !sock) { await send('❌ Forward expire হয়েছে.', xKb([])); return 'x-expired'; }
                    try {
                        await waSendConfirmed(sock, chat.chatId, { text: item.msg.text || '(media message — text forward করা গেলো না)' }, undefined, 'forward message');
                    } catch (e) {
                        await send(`❌ Forward confirm হয়নি: ${e.message}\nআবার try করো, context ধরে রাখছি।`, xKb([]));
                        return 'x-forward-failed';
                    }
                    pendingInput = null;
                    await send(`✅ WhatsApp confirm দিছে — Forward হয়েছে: ${escHtml(chat.label)}`, xKb([]));
                    return 'x-forward-ok';
                }
                if (purpose === 'pinchat') {
                    const stored = xInbox().getChat(chat.chatId);
                    const msgs = (stored?.messages || []).slice(-10);
                    lastXMsgs = msgs.map(m => ({ chat: stored, msg: m }));
                    const rows = [];
                    msgs.forEach((m, i) => { rows.push([{ text: `${i + 1}. 📌 ${String(m.text || '(media)').slice(0, 35)}`.slice(0, 60), callback_data: `x:pin:${i}` }]);
                        rows.push([{ text: `⭐ Star ${i + 1}`, callback_data: `x:star:${i}` }]); });
                    await send(`📌 ${escHtml(chat.label)} — pin/star করার message select করো:`, xKb(rows));
                    return 'x-pin-picker';
                }
                if (purpose === 'archive') {
                    await send(`🗄️ ${escHtml(chat.label)}`, xKb([
                        [{ text: '🗄️ Archive', callback_data: `x:archive:${parts[3]}:on` }, { text: '📂 Unarchive', callback_data: `x:archive:${parts[3]}:off` }],
                        [{ text: '✅ Mark Read', callback_data: `x:read:${parts[3]}:on` }, { text: '🔴 Mark Unread', callback_data: `x:read:${parts[3]}:off` }]
                    ]));
                    return 'x-archive-menu';
                }
                if (purpose === 'disappear') {
                    await send(`⏳ ${escHtml(chat.label)} — disappearing messages:`, xKb([
                        [{ text: 'OFF', callback_data: `x:disappear:${parts[3]}:0` }, { text: '24 Hours', callback_data: `x:disappear:${parts[3]}:86400` }],
                        [{ text: '7 Days', callback_data: `x:disappear:${parts[3]}:604800` }, { text: '90 Days', callback_data: `x:disappear:${parts[3]}:7776000` }]
                    ]));
                    return 'x-disappear-menu';
                }
                if (purpose === 'export') {
                    const stored = xInbox().getChat(chat.chatId);
                    if (!stored) { await send('❌ এই chat-এর stored message নাই, export হবে না.', xKb([])); return 'x-export-empty'; }
                    await xSendDocument(Buffer.from(extra.exportChatText(stored), 'utf8'), 'mahiru-chat-export.txt', `📄 ${chat.label} chat export`);
                    await send('✅ Export file উপরে পাঠানো হয়েছে.', xKb([]));
                    return 'x-export-ok';
                }
                if (purpose === 'summary') {
                    const stored = xInbox().getChat(chat.chatId);
                    if (!stored) { await send('❌ এই chat-এর stored message নাই.', xKb([])); return 'x-summary-empty'; }
                    let summary = null;
                    try {
                        const ai = deps.mahiruAI || require('./mahiruAI');
                        const transcript = (stored.messages || []).slice(-30).map(m => `${m.fromMe ? 'Me' : (m.senderName || 'User')}: ${m.text}`).join('\n');
                        const r = await Promise.race([
                            ai.chatWithMahiruAI(`এই WhatsApp chat-ta Bangla/Banglish-এ short summary করো (main point gula):\n${transcript}`),
                            new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 20000))]);
                        summary = String(r?.text || r?.reply || r || '').trim();
                    } catch {}
                    await send(summary ? `🧠 AI Summary — ${escHtml(chat.label)}\n\n${escHtml(summary.slice(0, 3000))}` : extra.extractiveSummary(stored), xKb([]));
                    return 'x-summary-ok';
                }
                if (purpose === 'aiauto') {
                    const on = extra.getAiAutoReply(chat.chatId);
                    await send(`🧠 AI Auto-Reply — ${escHtml(chat.label)}: ${on ? 'ON ✅' : 'OFF ❌'}\nON থাকলে এই chat-এর message-এ AI auto reply দিবে (command bade, 1 minute-এ 1bar).`, xKb([
                        [{ text: on ? '❌ AI Auto-Reply OFF' : '✅ AI Auto-Reply ON', callback_data: `x:aiauto:${parts[3]}:${on ? 'off' : 'on'}` }]
                    ]));
                    return 'x-aiauto-menu';
                }
                if (purpose === 'vote') return xPrompt('x-vote', '🗳️ Group Vote লিখো এই format-এ:\nQuestion | Option1 | Option2', { chatId: chat.chatId });
                if (purpose === 'runcmd') return xPrompt('x-runcmd', `⌨️ ${escHtml(chat.label)}-e কোন command run করবা লিখো (dot shoho, যেমন .menu / .joke / .animu hug / .video link):`, { chatId: chat.chatId, label: chat.label });
                if (purpose === 'savestatus') {
                    await send(`💾 ${escHtml(chat.label)}`, xKb([
                        [{ text: '💾 Save Status (.savestatus)', callback_data: `x:rundirect:${parts[3]}:savestatus` }],
                        [{ text: '🖼️ Set Group PP (.setpp — photo reply লাগবে WhatsApp-এ)', callback_data: `x:rundirect:${parts[3]}:setpp` }]
                    ]));
                    return 'x-savestatus-menu';
                }
                if (purpose === 'funrun') {
                    const cmd = pendingInput?.funCmd;
                    if (!cmd) { await send('❌ Command expire হয়েছে.', xKb([])); return 'x-expired'; }
                    return funMentionOrSend({ cmd, chatId: chat.chatId, label: chat.label });
                }
                if (purpose === 'complimentrun' || purpose === 'factrun') {
                    const cmd = purpose === 'complimentrun' ? 'compliment' : 'fact';
                    return funMentionOrSend({ cmd, mode: pendingInput?.mode || 'bangla', chatId: chat.chatId, label: chat.label });
                }
                if (purpose === 'jokerun') return funMentionOrSend({ cmd: 'joke', mode: pendingInput?.jokeMode || 'bangla', chatId: chat.chatId, label: chat.label });
                if (purpose === 'shayarirun') {
                    return funMentionOrSend({ cmd: 'shayari', mode: pendingInput?.shayariMode || 'bangla', chatId: chat.chatId, label: chat.label });
                }
                if (purpose === 'hangmanrun') {
                    return funMentionOrSend({ cmd: 'hangman', chatId: chat.chatId, label: chat.label });
                }
                if (purpose === 'animurun') {
                    const type = pendingInput?.animuType;
                    if (!type) { await send('❌ Animu type expire হয়েছে, আবার select করো.', xKb([[{ text: '🎌 Animu', callback_data: 'x:animuscreen' }]])); return 'x-expired'; }
                    return funMentionOrSend({ cmd: 'animu', mode: type, chatId: chat.chatId, label: chat.label });
                }
                if (purpose === 'todrun') return funMentionOrSend({ cmd: pendingInput?.todCmd || '.truth', chatId: chat.chatId, label: chat.label });
                if (purpose === 'wyrrun') {
                    const sock2 = xSock();
                    if (!sock2) { await send('⏳ WhatsApp connected হয়নি।', xKb([])); return 'x-wyr-waiting'; }
                    await waPending('Would You Rather');
                    const fun15 = require('../commands/fun15');
                    const game = await fun15.startWyr(sock2, chat.chatId, { sendFn: (sk, cid, c) => waSendVerified(sk, cid, c) });
                    pendingInput = { kind: 'x-wyr', chatId: chat.chatId, label: chat.label };
                    await send(`✅ WhatsApp confirm দিছে — 🤔 Would You Rather: ${escHtml(chat.label)}\n1️⃣ ${escHtml(game.pair[0])}\n2️⃣ ${escHtml(game.pair[1])}\nনিজে vote দিতে চাইলে button tap করো (WhatsApp-এ .wyr 1/2 দিয়েও vote হবে):`,
                        { inline_keyboard: [
                            [{ text: '1️⃣ ' + game.pair[0].slice(0, 30), callback_data: 'x:wyrvote:1', style: 'primary' }],
                            [{ text: '2️⃣ ' + game.pair[1].slice(0, 30), callback_data: 'x:wyrvote:2', style: 'success' }],
                            [{ text: '⬅️ Back', callback_data: 'x:fun' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                    return 'x-wyr-ok';
                }
                if (purpose === 'guessrun') {
                    const sock2 = xSock();
                    if (!sock2) { await send('⏳ WhatsApp connected হয়নি।', xKb([])); return 'x-guess-waiting'; }
                    const type = pendingInput?.guessType || 'number';
                    await waPending('Guess Game');
                    const fun15 = require('../commands/fun15');
                    await fun15.startGuess(sock2, chat.chatId, type, {
                        rand: type === 'number' ? () => Math.random() * 0.2 : undefined,
                        sendFn: (sk, cid, c) => waSendVerified(sk, cid, c) });
                    pendingInput = { kind: 'x-guess', chatId: chat.chatId, label: chat.label, guessType: type };
                    if (type === 'word') return xPrompt('x-guessword', `✅ WhatsApp confirm দিছে — 🔤 Word guess লিখো (${escHtml(chat.label)}-এর game):`, { chatId: chat.chatId, label: chat.label });
                    const rows = [];
                    for (let i = 1; i <= 20; i += 5) rows.push([0,1,2,3,4].map(j => ({ text: String(i + j), callback_data: 'x:guessnum:' + (i + j) })));
                    rows.push([{ text: '⬅️ Back', callback_data: 'x:fun' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
                    await send(`✅ WhatsApp confirm দিছে — 🔢 Guess Number (1-20): ${escHtml(chat.label)}\nNumber button tap করে guess করো:`, { inline_keyboard: rows });
                    return 'x-guess-ok';
                }
                if (purpose === 'voicefunrun') return xPrompt('x-voicefun', `🎙️ ${escHtml(chat.label)}-এ voice note হিসেবে পাঠানোর মজার text লিখো:`, { chatId: chat.chatId, label: chat.label });
                if (purpose === 'tttrun') {
                    await runWaCommand(chat.chatId, '.ttt');
                    pendingInput = { kind: 'x-ttt', chatId: chat.chatId, label: chat.label };
                    const rows = [1,4,7].map(r => [0,1,2].map(j => ({ text: String(r + j), callback_data: 'x:tttmove:' + (r + j) })));
                    rows.push([{ text: '⬅️ Back', callback_data: 'x:fun' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
                    await send(`✅ TicTacToe শুরু: ${escHtml(chat.label)}\nঅন্য player WhatsApp-এ .ttt লিখে join করবে। তোমার চালের সময় number button tap করো:`, { inline_keyboard: rows });
                    return 'x-ttt-ok';
                }
                if (purpose === 'bdmemberrun') return funMentionOrSend({ cmd: 'birthdayadd', chatId: chat.chatId, label: chat.label });
                if (purpose === 'tts') return xPrompt('x-tts', `🔊 ${escHtml(chat.label)}-e voice হিসেবে pathanor text লিখো:`, { chatId: chat.chatId, label: chat.label });
                if (purpose === 'stickersend') {
                    const buf = pendingInput?.stickerBuffer;
                    if (!buf || !sock) { pendingInput = null; await send('❌ Sticker expire হয়েছে.', xKb([])); return 'x-expired'; }
                    try { await waSendConfirmed(sock, chat.chatId, { sticker: buf }, undefined, 'sticker'); }
                    catch (e) { await send(`❌ Sticker confirm হয়নি: ${e.message}\nআবার chat select করে try করো, sticker ধরে রাখছি।`, xKb([])); return 'x-stickersend-failed'; }
                    pendingInput = null;
                    await send(`✅ WhatsApp confirm দিছে — Sticker পাঠানো হয়েছে: ${escHtml(chat.label)}`, xKb([]));
                    return 'x-stickersend-ok';
                }
                if (purpose === 'mediasend') {
                    const held = pendingInput?.heldMedia;
                    if (!held) { pendingInput = null; await send('❌ Media expire হয়েছে, আবার পাঠাও.', xKb([])); return 'x-expired'; }
                    if (!sock) { await send('⏳ WhatsApp এখনো connected হয়নি। একটু পরে আবার chat select করো, media ধরে রাখছি।', xKb([])); return 'x-mediasend-waiting-wa'; }
                    let comp = null;
                    try {
                        const raw = await xDownload(held.fileId);
                        comp = await compressMedia(held.type, raw, { mimetype: held.mimetype, fileName: held.fileName });
                        const buffer = comp.buffer;
                        const content = held.type === 'image' ? { image: buffer, ...(held.caption ? { caption: held.caption } : {}) }
                            : held.type === 'video' ? { video: buffer, ...(held.caption ? { caption: held.caption } : {}) }
                            : held.type === 'voice' ? { audio: buffer, ptt: true, mimetype: 'audio/ogg; codecs=opus' }
                            : held.type === 'audio' ? { audio: buffer, mimetype: comp.mimetype || held.mimetype || 'audio/mpeg' }
                            : held.type === 'sticker' ? { sticker: buffer }
                            : { document: buffer, fileName: comp.fileName || held.fileName || 'file', mimetype: comp.mimetype || held.mimetype || 'application/octet-stream', ...(held.caption ? { caption: held.caption } : {}) };
                        await waPending('media');
                        await waSendVerified(sock, chat.chatId, content);
                        if (held.caption && ['voice', 'audio', 'sticker'].includes(held.type)) {
                            await waSendVerified(sock, chat.chatId, { text: held.caption });
                        }
                    } catch (e) {
                        console.warn('[TG CONTROL] held media send failed:', held.type, e.message);
                        await send(`❌ পাঠানো যায়নি: ${e.message}\nMedia ধরে রাখছি, আবার chat select করে try করো।`, xKb([]));
                        return 'x-mediasend-failed';
                    }
                    pendingInput = null;
                    await send(`✅ WhatsApp confirm দিছে — Media পাঠানো হয়েছে: ${escHtml(chat.label)}${compressNote(comp)}`, xKb([]));
                    return 'x-mediasend-ok';
                }
                return 'x-unknown-chat-purpose';
            }
            if (action.startsWith('x:group:')) {
                const purpose = parts[2];
                const g = lastXGroups[Number(parts[3])];
                if (!g || !sock) { await send('❌ Group expire / WhatsApp connected না.', xKb([])); return 'x-expired'; }
                if (purpose === 'announce') {
                    const meta = await sock.groupMetadata(g.jid).catch(() => g);
                    const on = Boolean(meta.announce);
                    await send(`📣 ${escHtml(g.subject)}\nAnnounce-only (শুধু admin message): ${on ? 'ON ✅' : 'OFF ❌'}`, xKb([
                        [{ text: on ? '🔊 Announce-Only OFF করো' : '📣 Announce-Only ON করো', callback_data: `x:announce:${parts[3]}:${on ? 'off' : 'on'}` }]
                    ]));
                    return 'x-announce-menu';
                }
                if (purpose === 'joinreq') {
                    let reqs = [];
                    try { reqs = await sock.groupRequestParticipantsList(g.jid) || []; } catch (e) { await send(`❌ Join request list আনা যায়নি: ${e.message}\nBot admin + group-এ join approval ON থাকতে হবে.`, xKb([])); return 'x-joinreq-failed'; }
                    lastXContacts = reqs.map(r => ({ jid: r.jid || r.id || r, name: r.notify || r.name || '' }));
                    const rows = [];
                    for (let i = 0; i < lastXContacts.length; i++) {
                        const pr = await resolvePerson({ jid: lastXContacts[i].jid, name: lastXContacts[i].name });
                        rows.push([{ text: `${i + 1}. 👤 ${pr.name || 'WhatsApp User'}`.slice(0, 60), callback_data: `x:joinreq:${parts[3]}:${i}:approve` }]);
                        rows.push([{ text: `❌ Reject ${i + 1}`, callback_data: `x:joinreq:${parts[3]}:${i}:reject` }]);
                    }
                    await send(`🙋 ${escHtml(g.subject)} — join requests: ${reqs.length}ta`, xKb(rows), { rich: true });
                    return 'x-joinreq-list';
                }
                if (purpose === 'invite') return xPrompt('x-invite', `➕ ${escHtml(g.subject)}-e invite করার number লিখো (01... ba country code shoho):`, { chatId: g.jid, label: g.subject });
                if (purpose === 'analytics') {
                    const stored = xInbox().getChat(g.jid);
                    const msgs = stored?.messages || [];
                    const today = extra.dhakaDate();
                    const todayMsgs = msgs.filter(m => extra.dhakaDate(new Date(m.time)) === today);
                    const senders = {};
                    for (const m of msgs) { const w = m.fromMe ? 'Me' : (m.senderName || 'WhatsApp User'); senders[w] = (senders[w] || 0) + 1; }
                    const top = Object.entries(senders).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([n,c])=>`${escHtml(n)} (${c})`).join(', ') || 'নাই';
                    const admins = (g.participants||[]).filter(pt=>pt.admin).length;
                    await send(`📈 Group Analytics — ${escHtml(g.subject)}\n👥 Members: ${g.participants.length} (Admin: ${admins})\n📩 Stored messages: ${msgs.length} | Aaj: ${todayMsgs.length}\n🔴 Unread: ${stored?.unread || 0}\n🏆 Top sender: ${top}\n📣 Announce-only: ${g.announce ? 'ON' : 'OFF'}`, xKb([[{ text: '👥 Group', callback_data: 'wagroups:0' }]]), { rich: true });
                    return 'x-analytics';
                }
                if (purpose === 'spam') {
                    const data = readJsonFile('data/antibot.local.json', {});
                    const cur = data[g.jid] || {};
                    await send(`🚫 Spam/Bot Auto-Kick — ${escHtml(g.subject)}\nStatus: ${cur.enabled ? 'ON ✅' : 'OFF ❌'} | Action: ${escHtml(cur.action || 'warn')}`, xKb([
                        [{ text: cur.enabled ? '❌ Auto-Kick OFF' : '✅ Auto-Kick ON (kick)', callback_data: `x:spam:${parts[3]}:${cur.enabled ? 'off' : 'on'}` }],
                        [{ text: '⚠️ Action: Warn', callback_data: `x:spam:${parts[3]}:warn` }, { text: '👢 Action: Kick', callback_data: `x:spam:${parts[3]}:kick` }]
                    ]));
                    return 'x-spam-menu';
                }
                if (purpose === 'welcome') {
                    const idx = require('./index');
                    const on = await idx.isWelcomeOn(g.jid).catch(() => true);
                    const current = await idx.getWelcome(g.jid).catch(() => '');
                    await send(`👋 Welcome Editor — ${escHtml(g.subject)}\nStatus: ${on ? 'ON ✅' : 'OFF ❌'}\n\nCurrent:\n${escHtml(String(current).slice(0, 800))}`, xKb([
                        [{ text: on ? '❌ Welcome OFF' : '✅ Welcome ON', callback_data: `x:welcome:${parts[3]}:${on ? 'off' : 'on'}` },
                         { text: '✏️ Welcome Text Edit', callback_data: `x:welcome:${parts[3]}:edit` }],
                        [{ text: '♻️ Default Welcome', callback_data: `x:welcome:${parts[3]}:reset` }]
                    ]));
                    return 'x-welcome-menu';
                }
                if (purpose === 'gcmd') {
                    const cmds = ['menu','video','song','sticker','chatbot','antilink','welcome','rules','tagall','gpt'];
                    const off = extra.getGroupCommands(g.jid);
                    const rows = [];
                    cmds.forEach((c, i) => rows.push([{ text: `${i + 1}. .${c}: ${off[c] === false ? 'OFF ❌' : 'ON ✅'}`, callback_data: `x:gcmd:${parts[3]}:${c}` }]));
                    await send(`🎛️ Per-Group Commands — ${escHtml(g.subject)}\nButton tap করলে ওই group-এ command ON/OFF হবে:`, xKb(rows));
                    return 'x-gcmd-menu';
                }
                if (purpose === 'raid') {
                    const on = extra.getRaid(g.jid);
                    await send(`🛡️ Raid Protection — ${escHtml(g.subject)}: ${on ? 'ON ✅' : 'OFF ❌'}\n1 minute-এ 5+ join হলে announce-only ON + Telegram alert যাবে.`, xKb([
                        [{ text: on ? '❌ Raid Protection OFF' : '✅ Raid Protection ON', callback_data: `x:raid:${parts[3]}:${on ? 'off' : 'on'}` }]
                    ]));
                    return 'x-raid-menu';
                }
                if (purpose === 'rules') {
                    let current = '';
                    try { current = require('../commands/rules').getGroupRules(g.jid); } catch {}
                    await send(`📜 Rules Editor — ${escHtml(g.subject)}\n\n${escHtml(String(current).slice(0, 1200))}`, xKb([
                        [{ text: '✏️ Rules Edit', callback_data: `x:rules:${parts[3]}:edit` }, { text: '♻️ Default Rules', callback_data: `x:rules:${parts[3]}:reset` }]
                    ]));
                    return 'x-rules-menu';
                }
                if (purpose === 'goodbye') {
                    const idx = require('./index');
                    const on = await idx.isGoodByeOn(g.jid).catch(() => true);
                    const current = await idx.getGoodbye(g.jid).catch(() => '');
                    await send(`👋 Goodbye Editor — ${escHtml(g.subject)}\nStatus: ${on ? 'ON ✅' : 'OFF ❌'}\n\nCurrent:\n${escHtml(String(current || '(default)').slice(0, 800))}`, xKb([
                        [{ text: on ? '❌ Goodbye OFF' : '✅ Goodbye ON', callback_data: `x:goodbye:${parts[3]}:${on ? 'off' : 'on'}` },
                         { text: '✏️ Goodbye Text Edit', callback_data: `x:goodbye:${parts[3]}:edit` }],
                        [{ text: '♻️ Default Goodbye', callback_data: `x:goodbye:${parts[3]}:reset` }]
                    ]));
                    return 'x-goodbye-menu';
                }
                if (['hidetag','tagnotadmin','staff','topmembers'].includes(purpose)) {
                    const cmdMap = { hidetag: '.hidetag', tagnotadmin: '.tagnotadmin', staff: '.staff', topmembers: '.topmembers' };
                    if (purpose === 'hidetag') return xPrompt('x-hidetag', `🙈 ${escHtml(g.subject)}-e hidetag message লিখো:`, { chatId: g.jid, label: g.subject });
                    await runWaCommand(g.jid, cmdMap[purpose]);
                    await send(`✅ ${cmdMap[purpose]} run হয়েছে: ${escHtml(g.subject)}`, xKb([]));
                    return 'x-grouptool-ok';
                }
                return 'x-unknown-group-purpose';
            }
            if (action.startsWith('x:msg:')) {
                const purpose = parts[2];
                const item = lastXMsgs[Number(parts[3])];
                if (!item) { await send('❌ Message expire হয়েছে.', xKb([])); return 'x-expired'; }
                if (purpose === 'forward') {
                    pendingInput = { kind: 'x-forward-pick', forwardItem: item };
                    return xChatPicker('forwardto', 0, '↪️ কোন chat-এ forward করবা?');
                }
                if (purpose === 'edit') return xPrompt('x-edit', `✏️ নতুন text লিখো (ager: ${escHtml(String(item.msg.text || '').slice(0, 100))}):`, { chatId: item.chat.chatId, msgId: item.msg.msgId });
                if (purpose === 'translate') {
                    pendingInput = { kind: 'x-translate-pick', translateItem: item };
                    await send(`🌐 Translate: ${escHtml(String(item.msg.text || '').slice(0, 200))}`, xKb([
                        [{ text: '🇧🇩 Bangla', callback_data: 'x:translate:bn' }, { text: '🇬🇧 English', callback_data: 'x:translate:en' }],
                        [{ text: '🇮🇳 Hindi', callback_data: 'x:translate:hi' }, { text: '🇸🇦 Arabic', callback_data: 'x:translate:ar' }]
                    ]));
                    return 'x-translate-menu';
                }
                return 'x-unknown-msg-purpose';
            }
            if (action.startsWith('x:translate:')) {
                const item = pendingInput?.translateItem;
                pendingInput = null;
                if (!item) { await send('❌ Translate expire হয়েছে.', xKb([])); return 'x-expired'; }
                const lang = parts[2];
                const res = await fetchImpl(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${lang}&dt=t&q=${encodeURIComponent(item.msg.text || '')}`, { signal: AbortSignal.timeout(15000) });
                const data = await res.json().catch(() => null);
                const translated = data?.[0]?.map(s => s?.[0] || '').join('') || '';
                await send(translated ? `🌐 Translation (${lang}):\n${escHtml(translated)}` : '❌ Translate করা যায়নি.', xKb([]));
                return 'x-translate-ok';
            }
            if (action.startsWith('x:pin:') || action.startsWith('x:star:')) {
                const item = lastXMsgs[Number(parts[2])];
                if (!item || !sock) { await send('❌ Message expire / WhatsApp connected না.', xKb([])); return 'x-expired'; }
                const key = { remoteJid: item.chat.chatId, id: item.msg.msgId, fromMe: Boolean(item.msg.fromMe), ...(item.msg.participant ? { participant: item.msg.participant } : {}) };
                if (action.startsWith('x:pin:')) await sock.sendMessage(item.chat.chatId, { pin: { type: 1, time: 604800 } }, { quoted: { key, message: { conversation: item.msg.text || '' } } });
                else await sock.chatModify({ star: { messages: [{ id: item.msg.msgId, fromMe: Boolean(item.msg.fromMe) }], star: true } }, item.chat.chatId);
                await send(action.startsWith('x:pin:') ? '📌 Pin হয়েছে (7 din).' : '⭐ Star হয়েছে.', xKb([]));
                return 'x-pin-star-ok';
            }
            if (action.startsWith('x:archive:') || action.startsWith('x:read:')) {
                const chat = lastXChats[Number(parts[2])];
                if (!chat || !sock) { await send('❌ Chat expire / WhatsApp connected না.', xKb([])); return 'x-expired'; }
                const on = parts[3] === 'on';
                if (action.startsWith('x:archive:')) await sock.chatModify({ archive: on, lastMessages: [] }, chat.chatId);
                else await sock.chatModify({ markRead: on, lastMessages: [] }, chat.chatId);
                if (on && action.startsWith('x:read:')) xInbox().markRead(chat.chatId);
                await send(`✅ ${action.startsWith('x:archive:') ? (on ? 'Archive' : 'Unarchive') : (on ? 'Mark Read' : 'Mark Unread')} হয়েছে: ${escHtml(chat.label)}`, xKb([]));
                return 'x-archive-read-ok';
            }
            if (action.startsWith('x:disappear:')) {
                const chat = lastXChats[Number(parts[2])];
                if (!chat || !sock) { await send('❌ Chat expire / WhatsApp connected না.', xKb([])); return 'x-expired'; }
                const sec = Number(parts[3]) || 0;
                await sock.sendMessage(chat.chatId, { disappearingMessagesInChat: sec || false });
                await send(`⏳ Disappearing messages ${sec ? sec / 3600 + ' hour' : 'OFF'} — ${escHtml(chat.label)}`, xKb([]));
                return 'x-disappear-ok';
            }
            if (action.startsWith('x:announce:')) {
                const g = lastXGroups[Number(parts[2])];
                if (!g || !sock) { await send('❌ Group expire / WhatsApp connected না.', xKb([])); return 'x-expired'; }
                await sock.groupSettingUpdate(g.jid, parts[3] === 'on' ? 'announcement' : 'not_announcement');
                await send(`📣 Announce-only ${parts[3].toUpperCase()} — ${escHtml(g.subject)}`, xKb([]));
                return 'x-announce-ok';
            }
            if (action.startsWith('x:joinreq:')) {
                const g = lastXGroups[Number(parts[2])];
                const req = lastXContacts[Number(parts[3])];
                if (!g || !req || !sock) { await send('❌ Request expire হয়েছে.', xKb([])); return 'x-expired'; }
                await sock.groupRequestParticipantsUpdate(g.jid, [req.jid], parts[4]);
                await send(`✅ Join request ${parts[4]} হয়েছে.`, xKb([]));
                return 'x-joinreq-ok';
            }
            if (action === 'x:sched') {
                const list = extra.listSchedules();
                const rows = list.map((s, i) => [{ text: `${i + 1}. ❌ Cancel: ${formatDhaka(s.at)} → ${s.label}: ${s.text.slice(0, 25)}`.slice(0, 60), callback_data: 'x:schedcancel:' + s.id }]);
                rows.push([{ text: '➕ নতুন Scheduled Message', callback_data: 'x:pick:sched:0' }]);
                await send(`⏰ Scheduled messages: ${list.length}ta`, xKb(rows), { rich: true });
                return 'x-sched-list';
            }
            if (action.startsWith('x:schedcancel:')) {
                extra.cancelSchedule(parts[2]);
                await send('❌ Scheduled message cancel হয়েছে.', xKb([[{ text: '⏰ Scheduled List', callback_data: 'x:sched' }]]));
                return 'x-sched-cancelled';
            }
            if (action.startsWith('x:scheddelay:')) {
                const pend = pendingInput;
                if (!pend?.chatId) { await send('❌ Schedule expire হয়েছে.', xKb([])); return 'x-expired'; }
                if (parts[2] === 'custom') return xPrompt('x-sched-custom', '✍️ Date/time + message লিখো:\nYYYY-MM-DD hh:mm AM/PM | message', { chatId: pend.chatId, label: pend.label });
                return xPrompt('x-sched-text', '✍️ Scheduled message-ta লিখো:', { chatId: pend.chatId, label: pend.label, delayMin: Number(parts[2]) || 5 });
            }
            if (action === 'x:autoreply') {
                const rules = extra.listAutoReplies();
                const rows = [];
                rules.forEach((r, i) => { rows.push([{ text: `${i + 1}. ${r.enabled ? '✅' : '❌'} "${r.keyword}" → ${r.reply.slice(0, 25)}`.slice(0, 60), callback_data: 'x:artoggle:' + r.id }]);
                    rows.push([{ text: `🗑️ Delete ${i + 1}`, callback_data: 'x:ardelete:' + r.id }]); });
                rows.push([{ text: '➕ নতুন Auto-Reply Rule', callback_data: 'x:aradd' }]);
                await send(`🤖 Auto-Reply rules: ${rules.length}ta\nKeyword millei reply যাবে (proti chat-এ 1 minute-এ 1bar). "*" দিলে সব message-এ.`, xKb(rows), { rich: true });
                return 'x-autoreply-list';
            }
            if (action === 'x:aradd') return xPrompt('x-autoreply', '🤖 Rule লিখো এই format-এ:\nkeyword | reply text\nযেমন: price | Dam জানতে inbox করো');
            if (action.startsWith('x:artoggle:')) { extra.toggleAutoReply(parts[2]); return handleExtra('x:autoreply'); }
            if (action.startsWith('x:ardelete:')) { extra.deleteAutoReply(parts[2]); return handleExtra('x:autoreply'); }
            if (action === 'x:calls') {
                const calls = extra.listCalls();
                const rows = [];
                const lines = [];
                for (let i = 0; i < Math.min(calls.length, 10); i++) {
                    const c = calls[i];
                    const pr = await resolvePerson({ jid: c.from, name: c.name });
                    rows.push([{ text: `${i + 1}. ${c.isVideo ? '🎥' : '📞'} ${pr.name || 'WhatsApp User'} — ${c.status}`.slice(0, 60), callback_data: 'x:calls' }]);
                    if (c.status === 'offer') rows.push([{ text: `📵 Reject Call ${i + 1}`, callback_data: 'x:callreject:' + i }]);
                }
                rows.push([{ text: '📞 Anticall Settings', callback_data: 'anticall' }]);
                await send('📞 Call History (' + Math.min(calls.length, 10) + 'ta)', xKb(rows), { rich: true });
                return 'x-calls';
            }
            if (action.startsWith('x:callreject:')) {
                const c = extra.listCalls()[Number(parts[2])];
                if (!c || !sock?.rejectCall) { await send('❌ Call expire / WhatsApp connected না.', xKb([])); return 'x-expired'; }
                await sock.rejectCall(c.id, c.from);
                extra.recordCall({ ...c, status: 'rejected' });
                await send('📵 Call reject হয়েছে.', xKb([]));
                return 'x-call-rejected';
            }
            if (action.startsWith('x:contacts:')) {
                const page = Number(parts[2]) || 0;
                const map = new Map();
                for (const c of xInbox().listChats('dm')) {
                    const key = c.phone || c.lid || c.chatId;
                    if (key) map.set(key, { name: c.name || '', phone: c.phone || '', lid: c.lid || '', chatId: c.chatId });
                }
                for (const u of await knownUsers().catch(() => [])) {
                    const key = u.phone || u.lid;
                    if (key && !map.has(key)) map.set(key, { name: u.name || '', phone: u.phone || '', lid: u.lid || '', chatId: u.phone ? u.phone + '@s.whatsapp.net' : u.lid });
                }
                lastXContacts = [...map.values()];
                const PAGE = 10, slice = lastXContacts.slice(page * PAGE, page * PAGE + PAGE);
                const lines = [];
                const rows = [];
                for (let i = 0; i < slice.length; i++) {
                    const pr = await resolvePerson(slice[i]);
                    rows.push([{ text: `${page * PAGE + i + 1}. 👤 ${pr.name || 'WhatsApp User'}`.slice(0, 60), callback_data: `x:contactmsg:${page * PAGE + i}` }]);
                }
                const nav = [];
                if (page > 0) nav.push({ text: '⬅️ Prev', callback_data: 'x:contacts:' + (page - 1) });
                if ((page + 1) * PAGE < lastXContacts.length) nav.push({ text: 'Next ➡️', callback_data: 'x:contacts:' + (page + 1) });
                if (nav.length) rows.push(nav);
                await send(`👥 Contacts (${lastXContacts.length}ta)`, xKb(rows), { rich: true });
                return 'x-contacts';
            }
            if (action.startsWith('x:contactmsg:')) {
                const c = lastXContacts[Number(parts[2])];
                if (!c) { await send('❌ Contact expire হয়েছে.', xKb([])); return 'x-expired'; }
                return xPrompt('wa-send', '💬 Message লিখো, অথবা voice/image/video/file পাঠাও (caption দিলে caption-ও একসাথে যাবে):', { chatId: c.chatId });
            }
            if (action === 'x:groupcreate') return xPrompt('x-groupcreate', '➕ নতুন group-এর name লিখো:');
            if (action === 'x:groupjoin') return xPrompt('x-groupjoin', '🔗 Group invite link ba code পাঠাও:');
            if (action === 'x:search') return xPrompt('x-search', '🔍 Search word লিখো (stored message থেকে khujbe):');
            if (action === 'x:daily') {
                const rep = activeSubSlot ? getSubDailyReport(activeSubSlot) : extra.getDailyReport();
                await send(`📅 Daily Report: ${rep.enabled ? 'ON ✅ (' + ((rep.hour + 11) % 12 + 1) + ':00 ' + (rep.hour < 12 ? 'AM' : 'PM') + ' Dhaka)' : 'OFF ❌'}`, xKb([
                    [{ text: rep.enabled ? '❌ Daily Report OFF' : '✅ Daily Report ON', callback_data: 'x:dailytoggle' }],
                    [{ text: '🕘 Time: 9 AM', callback_data: 'x:dailytime:9' }, { text: '🕘 Time: 9 PM', callback_data: 'x:dailytime:21' }],
                    [{ text: '📤 এখনই Report পাঠাও', callback_data: 'x:dailynow' }]
                ]));
                return 'x-daily-menu';
            }
            if (action === 'x:dailytoggle') {
                if (activeSubSlot) { const r = getSubDailyReport(activeSubSlot); setSubDailyReport(activeSubSlot, { enabled: !r.enabled }); }
                else { const r = extra.getDailyReport(); extra.setDailyReport({ enabled: !r.enabled }); }
                return handleExtra('x:daily');
            }
            if (action.startsWith('x:dailytime:')) {
                if (activeSubSlot) setSubDailyReport(activeSubSlot, { hour: Number(parts[2]) || 21, enabled: true });
                else extra.setDailyReport({ hour: Number(parts[2]) || 21, enabled: true });
                return handleExtra('x:daily');
            }
            if (action === 'x:dailynow') { await send(await buildDailyReport(), xKb([]), { rich: true }); return 'x-daily-now'; }
            if (action === 'x:viewonce') {
                const notices = xRecentMsgs().filter(it => it.msg.viewOnce);
                const lines = [];
                const rows = [];
                for (let i = 0; i < Math.min(notices.length, 10); i++) {
                    const it = notices[i];
                    const pr = await resolvePerson({ phone: it.msg.senderPhone, lid: it.msg.senderLid, name: it.msg.senderName });
                    rows.push([{ text: `${i + 1}. 👁️ ${pr.name || 'WhatsApp User'} — ${it.chat.groupName || it.chat.name || 'Chat'}`.slice(0, 60), callback_data: 'x:viewonce' }]);
                }
                rows.push([{ text: extra.getViewOnceNotice() ? '❌ Notice OFF' : '✅ Notice ON', callback_data: 'x:votoggle' }]);
                await send(`👁️ View-Once (${Math.min(notices.length, 10)}ta) — notice ${extra.getViewOnceNotice() ? 'ON ✅' : 'OFF ❌'}`, xKb(rows), { rich: true });
                return 'x-viewonce';
            }
            if (action === 'x:votoggle') { extra.setViewOnceNotice(!extra.getViewOnceNotice()); return handleExtra('x:viewonce'); }
            if (action.startsWith('x:spam:')) {
                const g = lastXGroups[Number(parts[2])];
                if (!g) { await send('❌ Group expire হয়েছে.', xKb([])); return 'x-expired'; }
                const data = readJsonFile('data/antibot.local.json', {});
                const cur = data[g.jid] || {};
                if (parts[3] === 'on') data[g.jid] = { ...cur, enabled: true, action: 'kick' };
                else if (parts[3] === 'off') data[g.jid] = { ...cur, enabled: false };
                else data[g.jid] = { ...cur, enabled: true, action: parts[3] };
                writeJsonFile('data/antibot.local.json', data);
                await send(`🚫 Spam/Bot rule update হয়েছে: ${escHtml(g.subject)}`, xKb([[{ text: '🚫 Spam Rules', callback_data: 'x:gpick:spam:0' }]]));
                return 'x-spam-ok';
            }
            if (action.startsWith('x:welcome:')) {
                const g = lastXGroups[Number(parts[2])];
                if (!g) { await send('❌ Group expire হয়েছে.', xKb([])); return 'x-expired'; }
                const idx = require('./index');
                if (parts[3] === 'edit') return xPrompt('x-welcome-set', '👋 নতুন welcome text লিখো. Variables: {user} {name} {group} {description}', { chatId: g.jid, label: g.subject });
                if (parts[3] === 'on') await idx.addWelcome(g.jid, true);
                else if (parts[3] === 'off') await idx.delWelcome(g.jid);
                else if (parts[3] === 'reset') await idx.addWelcome(g.jid, true, '🎉 Welcome to the {Group}! 💗\n\n🌸 স্বাগতম {user}!\n\n🌸 সবাইকে সম্মান করবে।\n🚫 কোনো Spam বা অশালীন আচরণ করা যাবে না।\n⚠️ Group-এর Rules মেনে চলবে।\n\n🥰 Stay Active & Enjoy! ❤️');
                await send(`👋 Welcome update হয়েছে: ${escHtml(g.subject)}`, xKb([[{ text: '👋 Welcome Editor', callback_data: 'x:gpick:welcome:0' }]]));
                return 'x-welcome-ok';
            }
            if (action.startsWith('x:gcmd:')) {
                const g = lastXGroups[Number(parts[2])];
                if (!g) { await send('❌ Group expire হয়েছে.', xKb([])); return 'x-expired'; }
                const cmd = parts[3];
                const isOff = extra.isGroupCommandOff(g.jid, cmd);
                extra.setGroupCommand(g.jid, cmd, isOff);
                await send(`🎛️ .${escHtml(cmd)} এখন ${isOff ? 'ON ✅' : 'OFF ❌'} — ${escHtml(g.subject)}`, xKb([[{ text: '🎛️ Per-Group Commands', callback_data: 'x:gpick:gcmd:0' }]]));
                return 'x-gcmd-ok';
            }
            if (action === 'x:alerts') {
                const a = extra.getAlerts();
                const rows = a.keywords.map((k, i) => [{ text: `${i + 1}. 🔔 ${k}`.slice(0, 60), callback_data: 'x:kwdel:' + encodeURIComponent(k) }]);
                rows.push([{ text: '➕ Keyword Add', callback_data: 'x:kwadd' }]);
                rows.push([{ text: `🔔 Mention Alert: ${a.mention ? 'ON ✅' : 'OFF ❌'}`, callback_data: 'x:alerttoggle:mention' },
                           { text: `🗑️ Anti-Delete Forward: ${a.antideleteForward ? 'ON ✅' : 'OFF ❌'}`, callback_data: 'x:alerttoggle:antideleteForward' }]);
                await send(`🔔 Alerts\nKeyword millei Telegram-এ alert আসবে. Mention alert: কেউ তোমাকে/bot-ke mention করলে. Anti-delete: deleted message Telegram-এ forward হবে.`, xKb(rows));
                return 'x-alerts';
            }
            if (action === 'x:kwadd') return xPrompt('x-keyword', '🔔 Alert keyword লিখো:');
            if (action.startsWith('x:kwdel:')) { extra.removeKeyword(decodeURIComponent(parts.slice(2).join(':'))); return handleExtra('x:alerts'); }
            if (action.startsWith('x:alerttoggle:')) {
                const a = extra.getAlerts();
                extra.setAlerts({ [parts[2]]: !a[parts[2]] });
                return handleExtra('x:alerts');
            }
            if (action === 'x:backupmenu') {
                const cfg = extra.getBackupSchedule();
                const dirs = [path.join(ROOT, '.mahiru-backup'), path.join(ROOT, 'data', 'backups')];
                const files = [];
                for (const dir of dirs) {
                    try {
                        for (const f of fs.readdirSync(dir)) {
                            if (!/\.json\.gz$/i.test(f)) continue;
                            const full = path.join(dir, f);
                            files.push({ name: f, full, mtime: fs.statSync(full).mtimeMs, size: fs.statSync(full).size });
                        }
                    } catch {}
                }
                files.sort((a, b) => b.mtime - a.mtime);
                lastXContacts = files.slice(0, 10);
                const rows = lastXContacts.map((f, i) => [{ text: `${i + 1}. ♻️ ${f.name.slice(0, 35)} (${Math.round(f.size / 1024)} KB)`.slice(0, 60), callback_data: 'x:restorefile:' + i }]);
                rows.push([{ text: cfg.enabled ? '❌ Backup Schedule OFF' : '✅ Backup Schedule ON', callback_data: 'x:backuptoggle' },
                           { text: '💾 এখনই Backup', callback_data: 'backup' }]);
                rows.push([{ text: '🕛 Time: 12 AM', callback_data: 'x:backuptime:0' }, { text: '🕘 Time: 9 PM', callback_data: 'x:backuptime:21' }]);
                await send(`💾 Backup Schedule: ${cfg.enabled ? 'ON ✅ (' + ((cfg.hour + 11) % 12 + 1) + ':00 ' + (cfg.hour < 12 ? 'AM' : 'PM') + ' Dhaka, Telegram-এ আসবে)' : 'OFF ❌'}\nAuto backup = Normal Backup. Local backup রাখা হয় না — Telegram-এ পাঠানো .json.gz file দিয়ে Restore করো`, xKb(rows), { rich: true });
                return 'x-backup-menu';
            }
            if (action === 'x:backuptoggle') { const c = extra.getBackupSchedule(); extra.setBackupSchedule({ enabled: !c.enabled }); return handleExtra('x:backupmenu'); }
            if (action.startsWith('x:backuptime:')) { extra.setBackupSchedule({ hour: Number(parts[2]) || 0, enabled: true }); return handleExtra('x:backupmenu'); }
            if (action.startsWith('x:restorefile:')) {
                const f = lastXContacts[Number(parts[2])];
                if (!f) { await send('❌ Backup file expire হয়েছে.', xKb([])); return 'x-expired'; }
                if (parts[3] !== 'yes') {
                    await send(`⚠️ Sure? ${escHtml(f.name)} restore করলে bot restart হবে.`, { inline_keyboard: [[
                        { text: '✅ হ্যাঁ, Restore করো', callback_data: `x:restorefile:${parts[2]}:yes` },
                        { text: '❌ Cancel', callback_data: 'x:backupmenu' }]] });
                    return 'x-restore-confirm';
                }
                const restore = deps.restoreBuffer || require('../commands/backup').restoreBackupBuffer;
                const result = restore(fs.readFileSync(f.full));
                await rememberRestart('restart', await send(`✅ Restore successful! Backup date: ${fmtBackupDate(result?.createdAt)}\nBot restart হচ্ছে...`, xKb([])));
                const exit = restartExit(deps, 'telegram-restore');
                exit(0);
                return 'x-restore-ok';
            }
            if (action === 'x:subcontrol') {
                const subBots = deps.subBots || require('./subBots');
                const list = subBots.listSubBots();
                const rows = [];
                const lines = [];
                let n = 0;
                for (const b of list) {
                    if (b.status === 'empty' || b.hidden) continue;
                    n++;
                    rows.push([{ text: `${n}. 🤖 ${subLabel(b.slot)} — ${subStatusLabel(b)}`.slice(0, 60), callback_data: 'x:subslot:' + b.slot }]);
                }
                rows.push([{ text: '🤖 Sub-Bots Menu', callback_data: 'subbots' }]);
                await send([`🤖 Per-Sub-Bot Control (${n}ta)`, ...list.filter(b => b.status !== 'empty').map(b => subBotNumberLine(b))].join('\n'), xKb(rows), { richHtml: richListHtml(`🤖 Per-Sub-Bot Control (${n}ta)`, [{ items: rows.slice(0, n).map(r => r[0].text) }]) });
                return 'x-subcontrol';
            }
            if (action.startsWith('x:subslot:')) {
                const slot = Number(parts[2]);
                const subBots = deps.subBots || require('./subBots');
                const b = subBots.listSubBots().find(x => x.slot === slot);
                if (!b) { await send('❌ Sub-bot expire হয়েছে.', xKb([])); return 'x-expired'; }
                await send(`🤖 ${subLabel(slot)}\nStatus: ${escHtml(subStatusLabel(b))}\n${subBotNumberLine(b)}`, xKb([
                    [{ text: '🔁 Resend Pairing Code', callback_data: 'subresend:' + slot }, { text: '✏️ Edit Number', callback_data: 'subedit:' + slot }],
                    [{ text: '🗑️ Remove Sub-Bot', callback_data: 'subremove:' + slot }, { text: '⬅️ Sub-Bot List', callback_data: 'x:subcontrol' }]
                ]));
                return 'x-subslot';
            }
            if (action === 'x:transcribe') return xPrompt('x-media-transcribe', '🎙️ Voice/audio পাঠাও, transcribe করে দিবো:');
            if (action === 'x:aiauto') {
                const on = extra.listAiAutoReply();
                await send(`🧠 AI Auto-Reply per chat: ${on.length}ta chat-এ ON\nChat select করে ON/OFF করো:`, xKb([
                    [{ text: '💬 Chat select করো', callback_data: 'x:pick:aiauto:0' }]
                ]));
                return 'x-aiauto-menu';
            }
            if (action === 'x:statusviewers') {
                const viewers = extra.listStatusViewers();
                const lines = [];
                const rows = [];
                for (let i = 0; i < Math.min(viewers.length, 15); i++) {
                    const pr = await resolvePerson({ jid: viewers[i].jid, name: viewers[i].name });
                    rows.push([{ text: `${i + 1}. 👁️ ${pr.name || 'WhatsApp User'}`.slice(0, 60), callback_data: 'x:statusviewers' }]);
                }
                await send(`👁️ Status Viewers (${Math.min(viewers.length, 15)}ta)`, xKb(rows), { rich: true });
                return 'x-status-viewers';
            }
            if (action === 'x:reminder') return xPrompt('x-reminder', '⏰ Reminder লিখো এই format-এ:\n5m | message\nba 2h | message\nba YYYY-MM-DD hh:mm AM/PM | message');
            if (action === 'x:xp') {
                const list = extra.listXp().slice(0, 10);
                const rows = list.map((u, i) => [{ text: `${i + 1}. 🏆 ${u.name || 'WhatsApp User'} — Lv ${u.level}, XP ${u.xp}, 🪙 ${u.coins}`.slice(0, 60), callback_data: 'x:xp' }]);
                rows.push([{ text: '♻️ XP/Economy Reset', callback_data: 'x:xpreset' }]);
                await send(`🏆 Level/XP Leaderboard (${list.length}ta)`, xKb(rows), { rich: true });
                return 'x-xp';
            }
            if (action === 'x:xpreset') {
                if (parts[2] !== 'yes') {
                    await send('⚠️ Sure? Sobar XP/coins reset হবে.', { inline_keyboard: [[
                        { text: '✅ হ্যাঁ, Reset করো', callback_data: 'x:xpreset:yes' },
                        { text: '❌ Cancel', callback_data: 'x:xp' }]] });
                    return 'x-xp-confirm';
                }
                extra.resetXp();
                await send('♻️ XP/Economy reset হয়েছে.', xKb([]));
                return 'x-xp-reset-ok';
            }
            if (action === 'x:language') {
                const cur = extra.getLanguage();
                await send(`🌐 Language: ${cur}\nAI auto-reply + bot notice এই language-এ হবে:`, xKb([
                    [{ text: (cur === 'bn' ? '✅ ' : '') + '🇧🇩 Bangla/Banglish', callback_data: 'x:lang:bn' }, { text: (cur === 'en' ? '✅ ' : '') + '🇬🇧 English', callback_data: 'x:lang:en' }],
                    [{ text: (cur === 'hi' ? '✅ ' : '') + '🇮🇳 Hindi', callback_data: 'x:lang:hi' }, { text: (cur === 'ar' ? '✅ ' : '') + '🇸🇦 Arabic', callback_data: 'x:lang:ar' }]
                ]));
                return 'x-language';
            }
            if (action.startsWith('x:lang:')) { extra.setLanguage(parts[2]); return handleExtra('x:language'); }
            if (action === 'x:night') {
                const n = extra.getNightMode();
                await send(`🌙 Night Mode: ${n.enabled ? 'ON ✅' : 'OFF ❌'} (${n.start}:00 – ${n.end}:00 Dhaka)\nNight-এ non-owner command বন্ধ থাকবে, notice যাবে.`, xKb([
                    [{ text: n.enabled ? '❌ Night Mode OFF' : '✅ Night Mode ON', callback_data: 'x:nighttoggle' }],
                    [{ text: '🌙 11 PM – 7 AM', callback_data: 'x:nighthours:23:7' }, { text: '🌙 12 AM – 6 AM', callback_data: 'x:nighthours:0:6' }]
                ]));
                return 'x-night';
            }
            if (action === 'x:nighttoggle') { const n = extra.getNightMode(); extra.setNightMode({ enabled: !n.enabled }); return handleExtra('x:night'); }
            if (action.startsWith('x:nighthours:')) { extra.setNightMode({ start: Number(parts[2]), end: Number(parts[3]), enabled: true }); return handleExtra('x:night'); }
            if (action === 'x:whitelist') {
                const list = extra.getLinkWhitelist();
                const rows = list.map((d, i) => [{ text: `${i + 1}. 🔗 ${d}`.slice(0, 60), callback_data: 'x:wldel:' + encodeURIComponent(d) }]);
                rows.push([{ text: '➕ Domain Add', callback_data: 'x:wladd' }]);
                await send(`🔗 Link Whitelist: ${list.length}ta domain\nএই domain-এর link antilink-এ allow হবে.`, xKb(rows), { rich: true });
                return 'x-whitelist';
            }
            if (action === 'x:wladd') return xPrompt('x-whitelist', '🔗 Domain লিখো, যেমন: youtube.com');
            if (action.startsWith('x:wldel:')) { extra.removeLinkWhitelist(decodeURIComponent(parts.slice(2).join(':'))); return handleExtra('x:whitelist'); }
            if (action === 'x:joinleave') {
                const on = extra.getJoinLeaveLog();
                await send(`🚪 Join/Leave Log to Telegram: ${on ? 'ON ✅' : 'OFF ❌'}`, xKb([
                    [{ text: on ? '❌ Log OFF' : '✅ Log ON', callback_data: 'x:joinleavetoggle' }]
                ]));
                return 'x-joinleave';
            }
            if (action === 'x:joinleavetoggle') { extra.setJoinLeaveLog(!extra.getJoinLeaveLog()); return handleExtra('x:joinleave'); }
            if (action === 'x:downloader') return xPrompt('x-downloader', '⬇️ YouTube link পাঠাও, video download করে Telegram-এ দিবো.\nAudio চাইলে link-এর আগে audio লিখো:\naudio https://youtube.com/watch?v=...');
            if (action === 'x:stickermaker') {
                pendingInput = { kind: 'x-media-sticker' };
                await send('🎨 Photo পাঠাও, sticker baniye Telegram + WhatsApp-এ pathanor option দিবো.', xKb([]));
                return 'x-sticker-prompt';
            }
            if (action === 'x:imageai') return xPrompt('x-imageai', '🖼️ Image AI: কী ছবি banaba লিখো, যেমন: cute cat in Dhaka street, anime style');
            if (action === 'x:prayerweather') {
                const pw = extra.getPrayerWeather();
                await send(`🕌 Prayer/Weather Notice: ${pw.enabled ? 'ON ✅' : 'OFF ❌'} (সকাল ${((pw.hour + 11) % 12 + 1)}:00 ${pw.hour < 12 ? 'AM' : 'PM'}, Dhaka)\nপ্রতিদিন Fajr..Isha time + weather Telegram-এ আসবে.`, xKb([
                    [{ text: pw.enabled ? '❌ OFF করো' : '✅ ON করো', callback_data: 'x:pwtoggle' }],
                    [{ text: '🕌 এখন Dekhao', callback_data: 'x:pwnow' }]
                ]));
                return 'x-prayer-weather';
            }
            if (action === 'x:pwtoggle') { const pw = extra.getPrayerWeather(); extra.setPrayerWeather({ enabled: !pw.enabled }); return handleExtra('x:prayerweather'); }
            if (action === 'x:pwnow') { await send(await buildPrayerWeatherText(), xKb([]), { rich: true }); return 'x-prayer-weather-now'; }
            if (action === 'x:birthday') {
                const list = extra.listBirthdays();
                const rows = list.map((b, i) => [{ text: `${i + 1}. 🎂 ${b.name} — ${b.date}`.slice(0, 60), callback_data: 'x:bddel:' + b.id }]);
                rows.push([{ text: '➕ Birthday Add (নাম লিখে)', callback_data: 'x:bdadd', style: 'success' }]);
                rows.push([{ text: '👤 Member Select করে Add', callback_data: 'x:bdmember', style: 'primary' }]);
                await send(`🎂 Birthday Reminder: ${list.length}ta\nওই দিন সকালে Telegram reminder + WhatsApp chat-এ auto wish যাবে (member select করে add করলে)।`, xKb(rows));
                return 'x-birthday';
            }
            if (action === 'x:bdadd') return xPrompt('x-birthday', '🎂 লিখো: Name | MM-DD\nযেমন: Rahim | 05-20');
            if (action === 'x:bdmember') { pendingInput = { kind: 'x-bd-pick' }; return xChatPicker('bdmemberrun', 0, '🎂 কোন group-এর member-এর birthday add করবা?'); }
            if (action.startsWith('x:bddel:')) { extra.removeBirthday(parts[2]); return handleExtra('x:birthday'); }
            if (action === 'x:vote') return xChatPicker('vote', 0);
            if (action === 'x:afk') {
                const afk = extra.getAfk();
                await send(`💤 AFK/DND: ${afk.enabled ? 'ON ✅' : 'OFF ❌'}\nMessage: ${escHtml(afk.message)}\nON থাকলে inbox-এ কেউ message দিলে auto AFK reply যাবে (proti chat-এ 10 minute-এ 1bar).`, xKb([
                    [{ text: afk.enabled ? '❌ AFK OFF' : '✅ AFK ON', callback_data: 'x:afktoggle' }],
                    [{ text: '✏️ Message Change', callback_data: 'x:afkmsg' }]
                ]));
                return 'x-afk';
            }
            if (action === 'x:afktoggle') { const a = extra.getAfk(); extra.setAfk({ enabled: !a.enabled }); return handleExtra('x:afk'); }
            if (action === 'x:afkmsg') return xPrompt('x-afk-message', '💤 AFK message লিখো:');
            if (action === 'x:cooldown') {
                const cd = extra.getCooldown();
                await send(`⏱️ Command Cooldown/Limit: ${cd.enabled ? 'ON ✅' : 'OFF ❌'} (${cd.seconds} second)\nEk user porpor command দিলে wait করতে বলবে. Owner/sudo free.`, xKb([
                    [{ text: cd.enabled ? '❌ Cooldown OFF' : '✅ Cooldown ON', callback_data: 'x:cdtoggle' }],
                    [{ text: '5s', callback_data: 'x:cdsec:5' }, { text: '10s', callback_data: 'x:cdsec:10' }, { text: '30s', callback_data: 'x:cdsec:30' }]
                ]));
                return 'x-cooldown';
            }
            if (action === 'x:cdtoggle') { const cd = extra.getCooldown(); extra.setCooldown({ enabled: !cd.enabled }); return handleExtra('x:cooldown'); }
            if (action.startsWith('x:cdsec:')) { extra.setCooldown({ seconds: Number(parts[2]) || 5, enabled: true }); return handleExtra('x:cooldown'); }
            if (action === 'x:ramalert') {
                const ra = extra.getRamAlert();
                await send(`🧠 RAM Alert: ${ra.enabled ? 'ON ✅' : 'OFF ❌'} (${ra.percent}%+ হলে Telegram-এ alert + one-tap restart button)`, xKb([
                    [{ text: ra.enabled ? '❌ RAM Alert OFF' : '✅ RAM Alert ON', callback_data: 'x:ratoggle' }],
                    [{ text: '80%', callback_data: 'x:rapercent:80' }, { text: '85%', callback_data: 'x:rapercent:85' }, { text: '92%', callback_data: 'x:rapercent:92' }]
                ]));
                return 'x-ram-alert';
            }
            if (action === 'x:ratoggle') { const ra = extra.getRamAlert(); extra.setRamAlert({ enabled: !ra.enabled }); return handleExtra('x:ramalert'); }
            if (action.startsWith('x:rapercent:')) { extra.setRamAlert({ percent: Number(parts[2]) || 85, enabled: true }); return handleExtra('x:ramalert'); }
            if (action === 'x:weekly') {
                const list = extra.weeklyLeaderboard().slice(0, 10);
                const rows = list.map((u, i) => [{ text: `${i + 1}. 📅 ${u.name || 'WhatsApp User'} — Lv ${u.level}, XP ${u.xp}, 🪙 ${u.coins}`.slice(0, 60), callback_data: 'x:weekly' }]);
                await send(`📅 Weekly Leaderboard (${list.length}ta)`, xKb(rows));
                return 'x-weekly';
            }
            if (action === 'x:healthalert') {
                const ha = extra.getHealthAlert(); const ra = extra.getRamAlert();
                await send(`🚨 Auto Health Alert: ${ha.enabled ? 'ON ✅' : 'OFF ❌'}\n• WhatsApp offline 3min+ হলে notice\n• RAM ${ra.percent}%+ (RAM Alert setting)\n• Disk ${ha.diskPercent}%+ হলে notice\n• 10 minute-এ ${ha.errorThreshold}+ error হলে notice\n• Restart loop (10min-এ 3+ boot) হলে notice\nProttek notice-এ one-tap Restart / Clean tmp / Status button থাকবে. Spam throttle আছে.`, xKb([
                    [{ text: ha.enabled ? '❌ Health Alert OFF' : '✅ Health Alert ON', callback_data: 'x:hatoggle' }],
                    [{ text: 'Disk 80%', callback_data: 'x:hadisk:80' }, { text: 'Disk 85%', callback_data: 'x:hadisk:85' }, { text: 'Disk 92%', callback_data: 'x:hadisk:92' }],
                    [{ text: '🩺 Health Check', callback_data: 'health' }, { text: '🧾 Error Logs', callback_data: 'logs20' }]
                ]));
                return 'x-health-alert';
            }
            if (action === 'x:hatoggle') { const ha = extra.getHealthAlert(); extra.setHealthAlert({ enabled: !ha.enabled }); return handleExtra('x:healthalert'); }
            if (action.startsWith('x:hadisk:')) { extra.setHealthAlert({ diskPercent: Number(parts[2]) || 85, enabled: true }); return handleExtra('x:healthalert'); }
            if (action === 'x:errorfix') {
                const errs = recentLogs.filter(l => /error|fail|exception/i.test(l)).slice(-5);
                await send('🛠️ Error Auto-Fix Notice: ON ✅\nBot error/disconnect হলে Telegram-এ notice + one-tap restart button আসবে.\n\nRecent errors:\n' + (errs.join('\n') || 'Recent error নাই 🎉'), xKb([
                    [{ text: '🔄 One-Tap Restart', callback_data: 'restart_yes' }]
                ]));
                return 'x-error-fix';
            }

            if (action.startsWith('x:aiauto:')) {
                const chat = lastXChats[Number(parts[2])];
                if (!chat) { await send('❌ Chat expire হয়েছে.', xKb([])); return 'x-expired'; }
                extra.setAiAutoReply(chat.chatId, parts[3] === 'on');
                await send(`🧠 AI Auto-Reply ${parts[3] === 'on' ? 'ON ✅' : 'OFF ❌'} — ${escHtml(chat.label)}`, xKb([]));
                return 'x-aiauto-set';
            }
            if (action.startsWith('x:raid:')) {
                const g = lastXGroups[Number(parts[2])];
                if (!g) { await send('❌ Group expire হয়েছে.', xKb([])); return 'x-expired'; }
                extra.setRaid(g.jid, parts[3] === 'on');
                await send(`🛡️ Raid Protection ${parts[3] === 'on' ? 'ON ✅' : 'OFF ❌'} — ${escHtml(g.subject)}`, xKb([]));
                return 'x-raid-set';
            }
            if (action.startsWith('x:rules:')) {
                const g = lastXGroups[Number(parts[2])];
                if (!g) { await send('❌ Group expire হয়েছে.', xKb([])); return 'x-expired'; }
                if (parts[3] === 'edit') return xPrompt('x-rules-set', `📜 ${escHtml(g.subject)}-er নতুন rules text লিখো:`, { chatId: g.jid });
                const fs2 = require('fs'); const path2 = require('path');
                const file = path2.join(__dirname, '../data/groupRules.json');
                let all = {}; try { all = JSON.parse(fs2.readFileSync(file, 'utf8')); } catch {}
                delete all[g.jid];
                fs2.mkdirSync(path2.dirname(file), { recursive: true });
                fs2.writeFileSync(file, JSON.stringify(all, null, 2));
                await send('♻️ Default rules set হয়েছে.', xKb([]));
                return 'x-rules-reset';
            }
            if (action.startsWith('x:goodbye:')) {
                const g = lastXGroups[Number(parts[2])];
                if (!g) { await send('❌ Group expire হয়েছে.', xKb([])); return 'x-expired'; }
                const idx = require('./index');
                if (parts[3] === 'edit') return xPrompt('x-goodbye-set', `👋 ${escHtml(g.subject)}-er goodbye text লিখো ({user} {date} {time} use করা যাবে):`, { chatId: g.jid });
                if (parts[3] === 'reset') { await idx.delGoodBye(g.jid).catch(() => {}); await send('♻️ Default goodbye set হয়েছে.', xKb([])); return 'x-goodbye-reset'; }
                const current = await idx.getGoodbye(g.jid).catch(() => '');
                await idx.addGoodbye(g.jid, parts[3] === 'on', current || undefined);
                await send(`👋 Goodbye ${parts[3] === 'on' ? 'ON ✅' : 'OFF ❌'} — ${escHtml(g.subject)}`, xKb([]));
                return 'x-goodbye-set-toggle';
            }
            if (action === 'x:fun') {
                const rows = [];
                for (let i = 0; i < FUN_COMMANDS.length; i += 2) {
                    rows.push(FUN_COMMANDS.slice(i, i + 2).map(([label, cmd], j) => ({ text: label, callback_data: 'x:funpick:' + (i + j) })));
                }
                await send('🎮 Fun Commands', xKb(rows));
                return 'x-fun-menu';
            }
            if (action.startsWith('x:funpick:')) {
                const item = FUN_COMMANDS[Number(parts[2])];
                if (!item) { await send('❌ Command expire হয়েছে.', xKb([])); return 'x-expired'; }
                if (item[1] === '.hangman') return hangmanScreen();
                if (item[1] === '.truthdare') {
                    await send('🎲 Truth or Dare — কোনটা?', { inline_keyboard: [
                        [{ text: '🤔 Truth', callback_data: 'x:tod:truth', style: 'primary' },
                         { text: '😈 Dare', callback_data: 'x:tod:dare', style: 'danger' }],
                        [{ text: '⬅️ Back', callback_data: 'x:fun' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                    return 'x-tod-menu';
                }
                if (item[1] === '.quiz') return handleExtra('x:quiz');
                if (item[1] === '.wyr') { pendingInput = { kind: 'x-wyr-pick' }; return xChatPicker('wyrrun', 0, '🤔 Would You Rather — কোন chat-এ পাঠাবা?'); }
                if (item[1] === '.guessgame') {
                    await send('🔢 Guess Game — কোনটা খেলবা?', { inline_keyboard: [
                        [{ text: '🔢 Guess Number (1-20)', callback_data: 'x:guess:number', style: 'primary' },
                         { text: '🔤 Guess Word', callback_data: 'x:guess:word', style: 'success' }],
                        [{ text: '⬅️ Back', callback_data: 'x:fun' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                    return 'x-guess-menu';
                }
                if (item[1] === '.emojimix') {
                    await send('😀 EmojiMix / Sticker Maker:', { inline_keyboard: [
                        [{ text: '😀 EmojiMix (2 emoji)', callback_data: 'x:emojimix', style: 'primary' },
                         { text: '🎨 Sticker Maker (photo)', callback_data: 'x:stickermaker', style: 'success' }],
                        [{ text: '⬅️ Back', callback_data: 'x:fun' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                    return 'x-emojisticker-menu';
                }
                if (item[1] === '.voicefun') { pendingInput = { kind: 'x-voicefun-pick' }; return xChatPicker('voicefunrun', 0, '🎙️ Voice Note Fun — কোন chat-এ voice পাঠাবা?'); }
                if (item[1] === '.birthday') return handleExtra('x:birthday');
                if (item[1] === '.tictactoe') { pendingInput = { kind: 'x-ttt-pick' }; return xChatPicker('tttrun', 0, '⭕ TicTacToe — কোন group-এ game শুরু করবা?'); }
                if (item[1] === '.shayari') return shayariScreen();
                if (item[1] === '.joke' || item[1] === '.compliment' || item[1] === '.fact') {
                    const cmd = item[1].slice(1);
                    const ctx = pendingInput?.kind === 'x-' + cmd && pendingInput.chatId ? pendingInput : null;
                    if (ctx) return funMentionOrSend({ cmd, mode: 'bangla', chatId: ctx.chatId, label: ctx.label });
                    pendingInput = { kind: 'x-' + cmd + '-pick', mode: 'bangla', jokeMode: 'bangla' };
                    return xChatPicker(cmd + 'run', 0, `${item[0]} — কোন chat-এ pathaba?`);
                }
                pendingInput = { kind: 'x-fun-pick', funCmd: item[1] };
                return xChatPicker('funrun', 0, `${item[0]} (${item[1]}) — কোন chat-এ run করবা?`);
            }
            if (action === 'x:aiimage') {
                await send('🎨 AI Image / Edit:', xKb([
                    [{ text: '🖼️ Image AI (prompt)', callback_data: 'x:imageai' }, { text: '✂️ RemoveBG (photo)', callback_data: 'x:removebg' }],
                    [{ text: '✨ Remini Enhance (photo)', callback_data: 'x:remini' }, { text: '🌫️ Blur (photo)', callback_data: 'x:blur' }],
                    [{ text: '😀 EmojiMix', callback_data: 'x:emojimix' }, { text: '🔤 TextMaker', callback_data: 'x:textmaker' }]
                ]));
                return 'x-aiimage-menu';
            }
            if (action === 'x:removebg' || action === 'x:remini' || action === 'x:blur') {
                pendingInput = { kind: 'x-media-' + parts[1] };
                await send(`🎨 ${parts[1] === 'removebg' ? 'Background remove' : parts[1] === 'remini' ? 'Remini enhance' : 'Blur'} করার photo পাঠাও:`, xKb([]));
                return 'x-aiimage-prompt';
            }
            if (action === 'x:emojimix') return xPrompt('x-emojimix', '😀 2ta emoji লিখো, যেমন: 😀+🔥');
            if (action === 'x:textmaker') return xPrompt('x-textmaker', '🔤 TextMaker text লিখো:');
            if (action === 'x:info') {
                await send('🎵 Lyrics / News / Anime / GitHub / Screenshot:', xKb([
                    [{ text: '🎵 Lyrics Search', callback_data: 'x:lyrics' }, { text: '📰 News (chat-এ)', callback_data: 'x:infopick:news' }],
                    [{ text: '🎌 Animu (chat-এ)', callback_data: 'x:infopick:anime' }, { text: '🐙 GitHub User', callback_data: 'x:github' }],
                    [{ text: '📸 Screenshot (URL)', callback_data: 'x:screenshot' }, { text: '🌦️ Weather', callback_data: 'x:pwnow' }]
                ]));
                return 'x-info-menu';
            }
            if (action === 'x:lyrics') return xPrompt('x-lyrics', '🎵 Ganer naam লিখো (Artist - Song দিলে aro ভালো):');
            if (action === 'x:github') return xPrompt('x-github', '🐙 GitHub username লিখো:');
            if (action === 'x:screenshot') return xPrompt('x-screenshot', '📸 Screenshot নেওয়ার website URL লিখো:');
            if (action === 'x:animuscreen') return animuTypeScreen(0);
            if (action.startsWith('x:animupage:')) return animuTypeScreen(parseInt(parts[2], 10) || 0);
            if (action.startsWith('x:animu:')) {
                const type = parts[2];
                if (!ANIMU_TYPES.some(([, t]) => t === type)) return animuTypeScreen();
                const ctx = pendingInput?.kind === 'x-animu' && pendingInput.chatId ? pendingInput : null;
                if (ctx) return funMentionOrSend({ cmd: 'animu', mode: type, chatId: ctx.chatId, label: ctx.label });
                pendingInput = { kind: 'x-animu-pick', animuType: type };
                return xChatPicker('animurun', 0, `🎌 Animu ${type} — কোন chat-এ pathaba?`);
            }
            if (action === 'x:hangman') return hangmanScreen();
            if (action === 'x:hang:pick') { pendingInput = { kind: 'x-hangman-pick' }; return xChatPicker('hangmanrun', 0, '🎯 Hangman — কোন chat-এ game শুরু করবা?'); }
            if (action === 'x:hang:start') {
                const ctx = hangCtx();
                if (ctx) return funMentionOrSend({ cmd: 'hangman', chatId: ctx.chatId, label: ctx.label });
                return hangmanAct((hm, sock, cid, opts) => hm.startHangman(sock, cid, opts), 'start');
            }
            if (action === 'x:hang:hint') return hangmanAct((hm, sock, cid, opts) => hm.hangmanHint(sock, cid, opts), 'hint');
            if (action === 'x:hang:stop') return hangmanAct((hm, sock, cid, opts) => hm.stopHangman(sock, cid, opts), 'stop');
            if (action.startsWith('x:hang:letter:')) {
                const letter = parts[3];
                if (!/^[a-z]$/.test(letter || '')) return hangmanScreen();
                return hangmanAct((hm, sock, cid, opts) => hm.guessLetter(sock, cid, letter, opts), 'guess ' + letter.toUpperCase());
            }
            if (action === 'x:shayariscreen') return shayariScreen();
            if (action.startsWith('x:shayari:')) {
                const mode = parts[2] === 'hindi' ? 'hinglish' : parts[2];
                if (!['bangla', 'banglish', 'hinglish'].includes(mode)) return shayariScreen();
                const ctx = pendingInput?.kind === 'x-shayari' && pendingInput.chatId ? pendingInput : null;
                if (ctx) return funMentionOrSend({ cmd: 'shayari', mode, chatId: ctx.chatId, label: ctx.label });
                pendingInput = { kind: 'x-shayari-pick', shayariMode: mode };
                return xChatPicker('shayarirun', 0, `🌹 Shayari (${mode}) — কোন chat-এ pathaba?`);
            }
            if (action === 'x:jokepick') { pendingInput = { kind: 'x-joke-pick', jokeMode: pendingInput?.jokeMode || 'bangla' }; return xChatPicker('jokerun', 0, '😂 Joke — কোন chat-এ pathaba?'); }
            if (action === 'x:jokescreen') return jokeScreen();
            if (action === 'x:joke' || action.startsWith('x:joke:')) {
                const mode = parts[2] === 'banglish' ? 'banglish' : 'bangla';
                const ctx = pendingInput?.kind === 'x-joke' && pendingInput.chatId ? pendingInput : null;
                if (ctx) return funMentionOrSend({ cmd: 'joke', mode, chatId: ctx.chatId, label: ctx.label });
                pendingInput = { kind: 'x-joke-pick', jokeMode: mode };
                return xChatPicker('jokerun', 0, `😂 ${mode === 'banglish' ? 'Banglish' : 'বাংলা'} Joke — কোন chat-এ pathaba?`);
            }
            if (action.startsWith('x:mentionpage:')) return mentionPickerScreen(parseInt(parts[2], 10) || 0);
            if (action.startsWith('x:mention:')) {
                const st = pendingInput?.kind === 'x-funmention' ? pendingInput : null;
                if (!st) { await send('❌ Mention select expire হয়েছে, আবার try করো।', xKb([[{ text: '🎮 Fun Commands', callback_data: 'x:fun' }]])); return 'x-expired'; }
                if (parts[2] === 'skip') return dispatchFun(st.flow, null);
                const member = st.members[Number(parts[2])];
                if (!member) return mentionPickerScreen(0);
                const target = { jid: member.jid, name: member.name,
                    tag: '@' + String(member.jid).split('@')[0].split(':')[0] };
                if (st.flow.cmd === '.ship' && !st.flow.firstTarget) {
                    pendingInput = { kind: 'x-funmention', members: st.members,
                        flow: { ...st.flow, firstTarget: target } };
                    await send(`💘 প্রথমজন: ${escHtml(target.name)}\nএবার দ্বিতীয়জন select করো (Skip দিলে random হবে):`, xKb([]));
                    return mentionPickerScreen(0);
                }
                return dispatchFun(st.flow, target);
            }
            if (action === 'x:complimentpick' || action === 'x:factpick') {
                const cmd = action.includes('compliment') ? 'compliment' : 'fact';
                pendingInput = { kind: 'x-' + cmd + '-pick', mode: 'bangla' };
                return xChatPicker(cmd + 'run', 0, 'কোন chat-এ pathaba?');
            }
            if (action.startsWith('x:compliment:') || action.startsWith('x:fact:')) {
                const cmd = parts[1];
                const mode = parts[2] === 'banglish' ? 'banglish' : 'bangla';
                const ctx = pendingInput?.kind === 'x-' + cmd && pendingInput.chatId ? pendingInput : null;
                if (ctx) return funMentionOrSend({ cmd, mode, chatId: ctx.chatId, label: ctx.label });
                pendingInput = { kind: 'x-' + cmd + '-pick', mode };
                return xChatPicker(cmd + 'run', 0, `${cmd === 'compliment' ? '😍 Compliment' : '💡 Fact'} (${mode}) — কোন chat-এ pathaba?`);
            }
            if (action.startsWith('x:infopick:')) {
                if (parts[2] === 'anime') { pendingInput = null; return animuTypeScreen(); }
                pendingInput = { kind: 'x-fun-pick', funCmd: '.' + parts[2] };
                return xChatPicker('funrun', 0, `কোন chat-এ .${parts[2]} run করবা?`);
            }
            if (action === 'x:grouptools') {
                await send('👥 Group Tools+', xKb([
                    [{ text: '🙈 Hidetag', callback_data: 'x:gpick:hidetag:0' }, { text: '🏷️ TagNotAdmin', callback_data: 'x:gpick:tagnotadmin:0' }],
                    [{ text: '👮 Staff List', callback_data: 'x:gpick:staff:0' }, { text: '🏆 Top Members', callback_data: 'x:gpick:topmembers:0' }]
                ]));
                return 'x-grouptools-menu';
            }
            if (action === 'x:ttsmenu') {
                await send('🔊 TTS / Translate+:', xKb([
                    [{ text: '🔊 TTS (text → voice, chat-এ)', callback_data: 'x:ttspick' }],
                    [{ text: '🌐 Translate Message', callback_data: 'x:msgpick:translate' }, { text: '🌐 Translate Text', callback_data: 'x:translatetext' }]
                ]));
                return 'x-tts-menu';
            }
            if (action === 'x:ttspick') return xChatPicker('tts', 0, '🔊 কোন chat-এ voice pathaba?');
            if (action === 'x:translatetext') return xPrompt('x-translate-text', '🌐 Translate করার text লিখো (Bangla ↔ English auto):');
            if (action === 'x:util') {
                await send('🧰 Quiz / Note / Todo / Calculator / QR / Shortener / Converter:', xKb([
                    [{ text: '❓ Quiz', callback_data: 'x:quiz' }, { text: '📝 Notes', callback_data: 'x:notes' }],
                    [{ text: '✅ Todo List', callback_data: 'x:todos' }, { text: '🧮 Calculator', callback_data: 'x:calc' }],
                    [{ text: '🔳 QR Code', callback_data: 'x:qr' }, { text: '🔗 URL Shortener', callback_data: 'x:shorten' }],
                    [{ text: '🔄 Converter', callback_data: 'x:convert' }]
                ]));
                return 'x-util-menu';
            }
            if (action === 'x:calc') return xPrompt('x-calculator', '🧮 Math লিখো, যেমন: 25*4+10 ba (100-20)/4');
            if (action === 'x:qr') return xPrompt('x-qr', '🔳 QR bananor text/link লিখো:');
            if (action === 'x:shorten') return xPrompt('x-shorten', '🔗 Short করার link লিখো:');
            if (action === 'x:convert') return xPrompt('x-convert', '🔄 Convert লিখো, যেমন: 100 usd to bdt / 5 km to mile / 37 c to f / 10 kg to lb');
            if (action === 'x:notes') {
                const notes = extra.listNotes();
                const rows = notes.slice(0, 10).map((n, i) => [{ text: `${i + 1}. 📝 ${n.text.slice(0, 40)}`.slice(0, 60), callback_data: 'x:notedel:' + n.id }]);
                rows.push([{ text: '➕ Note Add', callback_data: 'x:noteadd' }]);
                await send(`📝 Notes (${Math.min(notes.length, 10)}ta)`, xKb(rows));
                return 'x-notes';
            }
            if (action === 'x:noteadd') return xPrompt('x-note', '📝 Note লিখো:');
            if (action.startsWith('x:notedel:')) { extra.removeNote(parts[2]); return handleExtra('x:notes'); }
            if (action === 'x:todos') {
                const todos = extra.listTodos();
                const rows = [];
                todos.slice(0, 10).forEach((t, i) => { rows.push([{ text: `${i + 1}. ${t.done ? '✅' : '⬜'} ${t.text.slice(0, 35)}`.slice(0, 60), callback_data: 'x:todotoggle:' + t.id }]);
                    rows.push([{ text: `🗑️ Delete ${i + 1}`, callback_data: 'x:tododel:' + t.id }]); });
                rows.push([{ text: '➕ Todo Add', callback_data: 'x:todoadd' }]);
                await send('✅ Todo List (tap = done/undone):', xKb(rows));
                return 'x-todos';
            }
            if (action === 'x:todoadd') return xPrompt('x-todo', '✅ Todo লিখো:');
            if (action.startsWith('x:todotoggle:')) { extra.toggleTodo(parts[2]); return handleExtra('x:todos'); }
            if (action.startsWith('x:tododel:')) { extra.removeTodo(parts[2]); return handleExtra('x:todos'); }
            if (action.startsWith('x:tod:')) {
                pendingInput = { kind: 'x-tod-pick', todCmd: parts[2] === 'dare' ? '.dare' : '.truth' };
                return xChatPicker('todrun', 0, '🎲 Truth or Dare — কোন chat-এ পাঠাবা?');
            }
            if (action.startsWith('x:wyrvote:')) {
                const ctx = pendingInput?.kind === 'x-wyr' ? pendingInput : null;
                const sock2 = xSock();
                if (!ctx || !sock2) { await send('❌ WYR expire হয়েছে, আবার শুরু করো।', xKb([[{ text: '🎮 Fun Commands', callback_data: 'x:fun' }]])); return 'x-expired'; }
                await waPending('WYR vote');
                const fun15 = require('../commands/fun15');
                const game = await fun15.voteWyr(sock2, ctx.chatId, parts[2], {
                    senderJid: 'tg:' + auth.senderId,
                    sendFn: (sk, cid, c) => waSendVerified(sk, cid, c) });
                pendingInput = ctx;
                await send(`✅ WhatsApp confirm দিছে — vote গেছে: ${escHtml(ctx.label)}\n${escHtml(fun15.wyrText(game))}`,
                    { inline_keyboard: [
                        [{ text: '1️⃣ Vote', callback_data: 'x:wyrvote:1', style: 'primary' },
                         { text: '2️⃣ Vote', callback_data: 'x:wyrvote:2', style: 'success' }],
                        [{ text: '⬅️ Back', callback_data: 'x:fun' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                return 'x-wyr-vote-ok';
            }
            if (action.startsWith('x:guess:')) {
                pendingInput = { kind: 'x-guess-pick', guessType: parts[2] === 'word' ? 'word' : 'number' };
                return xChatPicker('guessrun', 0, '🔢 Guess Game — কোন chat-এ খেলবা?');
            }
            if (action.startsWith('x:guessnum:')) {
                const ctx = pendingInput?.kind === 'x-guess' ? pendingInput : null;
                const sock2 = xSock();
                if (!ctx || !sock2) { await send('❌ Guess game expire হয়েছে।', xKb([[{ text: '🎮 Fun Commands', callback_data: 'x:fun' }]])); return 'x-expired'; }
                await waPending('Guess');
                const fun15 = require('../commands/fun15');
                const r = await fun15.guessTry(sock2, ctx.chatId, parts[2], {
                    senderJid: 'tg:' + auth.senderId, senderName: 'MSK',
                    sendFn: (sk, cid, c) => waSendVerified(sk, cid, c) });
                pendingInput = ctx;
                await send(r?.won ? '🎉 সঠিক guess! WhatsApp-এ confirm গেছে।' : '✅ Guess WhatsApp-এ গেছে, আবার number tap করো।',
                    xKb([[{ text: '🎮 Fun Commands', callback_data: 'x:fun' }]]));
                return 'x-guessnum-ok';
            }
            if (action.startsWith('x:tttmove:')) {
                const ctx = pendingInput?.kind === 'x-ttt' ? pendingInput : null;
                if (!ctx) { await send('❌ TicTacToe expire হয়েছে।', xKb([[{ text: '🎮 Fun Commands', callback_data: 'x:fun' }]])); return 'x-expired'; }
                await runWaCommand(ctx.chatId, '.move ' + parts[2]);
                pendingInput = ctx;
                const rows = [1,4,7].map(r => [0,1,2].map(j => ({ text: String(r + j), callback_data: 'x:tttmove:' + (r + j) })));
                await send(`✅ চাল গেছে: ${parts[2]} (${escHtml(ctx.label)})`, { inline_keyboard: [...rows,
                    [{ text: '⬅️ Back', callback_data: 'x:fun' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                return 'x-tttmove-ok';
            }
            if (action === 'x:quiz') {
                const { pickFun } = require('./funLang');
                const item = pickFun('trivia', 'bangla');
                const options = [...item.options].sort(() => Math.random() - 0.5);
                pendingInput = { kind: 'x-quiz-answer', correct: item.a, options };
                const rows = options.map((o, i) => [{ text: `${i + 1}. ${o}`.slice(0, 60), callback_data: 'x:quizans:' + i,
                    style: ['primary', 'success', 'default', 'primary'][i] }]);
                rows.push([{ text: '⬅️ Back', callback_data: 'x:fun' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
                const me = extra.getXpUser('tg:' + auth.senderId);
                await send(`🧠 বাংলা কুইজ\n\nপ্রশ্ন: ${escHtml(item.q)}\n\n🏆 তোমার পয়েন্ট: ${me?.points || 0} | 🪙 কয়েন: ${me?.coins || 0}`, { inline_keyboard: rows });
                return 'x-quiz';
            }
            if (action.startsWith('x:quizans:')) {
                const options = pendingInput?.options || [];
                const picked = options[Number(parts[2])];
                const correct = pendingInput?.correct;
                pendingInput = null;
                let line = '';
                if (picked === correct) {
                    const user = extra.addPoints('tg:' + auth.senderId, 'MSK', { points: 10, coins: 5 });
                    line = `\n🏆 +১০ পয়েন্ট (মোট ${user.points}) | 🪙 +5 কয়েন (মোট ${user.coins})`;
                }
                await send(picked === correct ? '🎉 সঠিক উত্তর! ✅' + line : `❌ ভুল। সঠিক উত্তর: ${escHtml(correct || '?')}`,
                    { inline_keyboard: [
                        [{ text: '🧠 আরো কুইজ', callback_data: 'x:quiz', style: 'success' }],
                        [{ text: '⬅️ Back', callback_data: 'x:fun' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                return 'x-quiz-answer';
            }
            if (action.startsWith('x:rundirect:')) {
                const chat = lastXChats[Number(parts[2])];
                if (!chat) { await send('❌ Chat expire হয়েছে.', xKb([])); return 'x-expired'; }
                await runWaCommand(chat.chatId, '.' + parts[3]);
                await send(`✅ .${parts[3]} run হয়েছে: ${escHtml(chat.label)}`, xKb([]));
                return 'x-rundirect-ok';
            }

            if (action === 'x:mediafwd') {
                const mf = extra.getMediaForward();
                await send(`📥 Message Notice to Telegram\n\n📥 Inbox Message Notice: ${mf.inbox ? 'ON ✅' : 'OFF ❌'}\n👥 Group Message Notice: ${mf.group ? 'ON ✅' : 'OFF ❌'}\n\nText message + photo/video/voice/audio/document/sticker — ON থাকা দিকের notice Telegram-এ আসবে, Reply/React/Delete button shoho. Voice-এ Transcribe button-ও থাকবে.\nOFF করলে শুধু ওই দিকের message notice বন্ধ; bot reply, order আর error notice আগের মতোই আসবে.`, xKb([
                    [{ text: `📥 Inbox Message Notice: ${mf.inbox ? 'ON ✅' : 'OFF ❌'}`, callback_data: 'x:msgnotice:inbox' }],
                    [{ text: `👥 Group Message Notice: ${mf.group ? 'ON ✅' : 'OFF ❌'}`, callback_data: 'x:msgnotice:group' }]
                ]));
                return 'x-mediafwd-menu';
            }
            if (action === 'x:msgnotice:inbox' || action === 'x:msgnotice:group') {
                const mf = extra.getMediaForward(); const key = parts[2];
                extra.setMediaForward({ [key]: !mf[key] }); return handleExtra('x:mediafwd');
            }
            // Purano button (update-er ager message) — kaj korbe, notun
            // alada toggle-ei giye bosbe.
            if (action === 'x:mediafwdtoggle') { const mf = extra.getMediaForward(); extra.setMediaForward({ enabled: !mf.enabled }); return handleExtra('x:mediafwd'); }
            if (action.startsWith('x:mediafwdscope:')) { extra.setMediaForward({ scope: parts[2], enabled: true }); return handleExtra('x:mediafwd'); }
            if (action.startsWith('fwd:') || action.startsWith('fwdpreset:')) {
                const [, verb, fid] = action.startsWith('fwdpreset:') ? ['fwd', 'preset', parts[1]] : parts;
                const rec = extra.getForwardedMedia(fid);
                if (!rec) { await send('❌ এই media expire হয়েছে.', xKb([])); return 'fwd-expired'; }
                // Sub report-er reply nijer sub socket diyei jabe;
                // onno slot/main-er rec sub-owner tap korle locked.
                if (tgSessionRole === 'sub' && Number(rec.slot || 0) !== Number(activeSubSlot || 0)) {
                    await send('🔒 এই report-ta তোমার Bot-er না.', xKb([])); return 'fwd-locked';
                }
                const fwdSock = rec.slot
                    ? require('./subBots').getSubBotSocket(rec.slot)
                    : sock;
                if (!fwdSock) { await send('❌ WhatsApp connected না.', xKb([])); return 'fwd-no-sock'; }
                const key = { remoteJid: rec.chatId, id: rec.msgId, fromMe: rec.fromMe, ...(rec.participant ? { participant: rec.participant } : {}) };
                if (verb === 'reply') {
                    pendingInput = { kind: 'x-fwd-reply', slot: rec.slot || null, chatId: rec.chatId, msgId: rec.msgId, participant: rec.participant, quote: replyQuoteOf(rec) };
                    await send(withReplyQuote('↩️ Reply', rec, 'Reply লিখো, অথবা preset option-এ tap করো:'), { inline_keyboard: [
                        ...replyPresetRows('fwdpreset:' + fid),
                        [{ text: '❌ Cancel', callback_data: 'x:menu' }]] });
                    return 'fwd-reply-prompt';
                }
                if (verb === 'preset') {
                    const text = replyPresetText(action.startsWith('fwdpreset:') ? parts[2] : parts[3]);
                    try { await waSendConfirmed(fwdSock, rec.chatId, { text }, { quoted: { key, message: { conversation: rec.text || '' } } }, 'reply'); }
                    catch (e) { await send(withReplyQuote(`❌ Reply confirm হয়নি: ${e.message}`, rec, 'Preset আবার tap করো:'), { inline_keyboard: [...replyPresetRows('fwdpreset:' + fid), [{ text: '❌ Cancel', callback_data: 'x:menu' }]] }); return 'fwd-preset-failed'; }
                    pendingInput = null;
                    await send(withReplyQuote('✅ WhatsApp confirm দিছে — reply পাঠানো হয়েছে।', rec), xKb([]));
                    return 'fwd-preset-sent';
                }
                if (verb === 'react') {
                    await send('❤️ React select করো:', xKb([
                        [{ text: '❤️', callback_data: `fwd:reactdone:${fid}:heart` }, { text: '😂', callback_data: `fwd:reactdone:${fid}:laugh` },
                         { text: '👍', callback_data: `fwd:reactdone:${fid}:like` }, { text: '😮', callback_data: `fwd:reactdone:${fid}:wow` }]
                    ]));
                    return 'fwd-react-menu';
                }
                if (verb === 'reactdone') {
                    const emoji = { heart: '❤️', laugh: '😂', like: '👍', wow: '😮' }[parts[3]] || '❤️';
                    await fwdSock.sendMessage(rec.chatId, { react: { text: emoji, key } });
                    await send(`✅ React হয়েছে: ${emoji}`, xKb([]));
                    return 'fwd-react-ok';
                }
                if (verb === 'delete') {
                    if (parts[3] !== 'yes') {
                        await send('⚠️ Sure? WhatsApp message delete হবে (শুধু নিজের message / admin হলে).', { inline_keyboard: [[
                            { text: '✅ হ্যাঁ, Delete', callback_data: `fwd:delete:${fid}:yes` }, { text: '❌ Cancel', callback_data: 'x:menu' }]] });
                        return 'fwd-delete-confirm';
                    }
                    await fwdSock.sendMessage(rec.chatId, { delete: key });
                    await send('🗑️ Delete request পাঠানো হয়েছে.', xKb([]));
                    return 'fwd-delete-ok';
                }
                if (verb === 'transcribe') {
                    await send('🎙️ Voice transcribe করতে ওই voice message-ta এই chat-এ forward করে পাঠাও, auto transcript আসবে.', xKb([]));
                    return 'fwd-transcribe-note';
                }
                return 'fwd-unknown';
            }

            if (action === 'x:groupnotices') {
                const gn = extra.getGroupNotices();
                const muted = Object.keys(gn.mutedGroups || {}).length;
                await send(`👥 Group Activity Notices to Telegram: ${gn.enabled ? 'ON ✅' : 'OFF ❌'}\nMuted group: ${muted}ta\nActive/inactive, join/leave, promote/demote, name/description change, bot added/removed — সব notice আসবে.`, xKb([
                    [{ text: gn.enabled ? '❌ Notices OFF' : '✅ Notices ON', callback_data: 'x:groupnoticestoggle' }],
                    [{ text: '🔊 সব Mute Clear', callback_data: 'x:groupnoticesunmuteall' }]
                ]));
                return 'x-group-notices-menu';
            }
            if (action === 'x:groupnoticestoggle') { const gn = extra.getGroupNotices(); extra.setGroupNotices({ enabled: !gn.enabled }); return handleExtra('x:groupnotices'); }
            if (action === 'x:groupnoticesunmuteall') { extra.setGroupNotices({ mutedGroups: {} }); return handleExtra('x:groupnotices'); }
            if (action.startsWith('x:gnmute:')) {
                const jid = decodeURIComponent(parts.slice(2).join(':'));
                extra.muteGroupNotice(jid, true);
                await send('🔇 এই group-এর activity notice mute হয়েছে. Extra Control → Group Activity Notices থেকে unmute করা যাবে.', xKb([]));
                return 'x-gn-mute-ok';
            }
            return null;
        } catch (e) {
            await send(`❌ Extra action failed: ${e.message}`, xKb([]));
            return 'x-failed';
        }
    };

    const handleExtraText = async (kind, text, pend) => {
        const sock = xSock();
        try {
            if (kind === 'x-sched-text' || kind === 'x-sched-custom') {
                let at, body = text;
                if (kind === 'x-sched-custom') {
                    const m = text.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})\s*(AM|PM)?\s*\|\s*([\s\S]+)$/i);
                    if (!m) { await send('❌ Format ঠিক নাই. YYYY-MM-DD hh:mm AM/PM | message', xKb([])); return 'x-sched-invalid'; }
                    at = new Date(`${m[1]}T${String(m[4] ? (Number(m[2]) % 12) + (/pm/i.test(m[4]) ? 12 : 0) : Number(m[2])).padStart(2, '0')}:${m[3]}:00+06:00`).getTime();
                    body = m[5];
                } else at = Date.now() + (Number(pend.delayMin) || 5) * 60000;
                const item = extra.addSchedule(pend.chatId, pend.label, body, at);
                await send(`⏰ Scheduled হয়েছে: ${formatDhaka(item.at)} → ${escHtml(pend.label || 'Chat')}`, xKb([[{ text: '⏰ Scheduled List', callback_data: 'x:sched' }]]));
                return 'x-sched-ok';
            }
            if (kind === 'x-autoreply') {
                const idx = text.indexOf('|');
                if (idx < 1) { await send('❌ Format: keyword | reply text', xKb([])); return 'x-autoreply-invalid'; }
                const rule = extra.addAutoReply(text.slice(0, idx), text.slice(idx + 1).trim());
                await send(`🤖 Auto-reply add হয়েছে: "${escHtml(rule.keyword)}"`, xKb([[{ text: '🤖 Auto-Reply Rules', callback_data: 'x:autoreply' }]]));
                return 'x-autoreply-ok';
            }

            if (kind === 'x-reminder') {
                const m = text.match(/^(\d+)\s*([mh])\s*\|\s*([\s\S]+)$/i);
                const m2 = text.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})\s*(AM|PM)?\s*\|\s*([\s\S]+)$/i);
                let at, body;
                if (m) { at = Date.now() + Number(m[1]) * (m[2].toLowerCase() === 'h' ? 3600000 : 60000); body = m[3]; }
                else if (m2) { at = new Date(`${m2[1]}T${String(m2[4] ? (Number(m2[2]) % 12) + (/pm/i.test(m2[4]) ? 12 : 0) : Number(m2[2])).padStart(2, '0')}:${m2[3]}:00+06:00`).getTime(); body = m2[5]; }
                else { await send('❌ Format: 5m | message / 2h | message / YYYY-MM-DD hh:mm AM/PM | message', xKb([])); return 'x-reminder-invalid'; }
                extra.addSchedule('reminder', 'Reminder', body, at);
                await send(`⏰ Reminder set: ${formatDhaka(at)}`, xKb([]));
                return 'x-reminder-ok';
            }
            if (kind === 'x-whitelist') { extra.addLinkWhitelist(text); await send('🔗 Whitelist-এ add হয়েছে.', xKb([[{ text: '🔗 Link Whitelist', callback_data: 'x:whitelist' }]])); return 'x-whitelist-ok'; }
            if (kind === 'x-birthday') {
                const segs = text.split('|').map(x => x.trim());
                if (segs.length < 2 || !/^\d{2}-\d{2}$/.test(segs[1])) { await send('❌ Format: Name | MM-DD', xKb([])); return 'x-birthday-invalid'; }
                extra.addBirthday(segs[0], segs[1]);
                await send(`🎂 Birthday add হয়েছে: ${escHtml(segs[0])} (${segs[1]})`, xKb([[{ text: '🎂 Birthday List', callback_data: 'x:birthday' }]]));
                return 'x-birthday-ok';
            }
            if (kind === 'x-afk-message') { extra.setAfk({ message: text.slice(0, 500), enabled: true }); await send('💤 AFK message save + ON হয়েছে.', xKb([])); return 'x-afk-ok'; }
            if (kind === 'x-note') { extra.addNote(text); await send('📝 Note save হয়েছে.', xKb([[{ text: '📝 Notes', callback_data: 'x:notes' }]])); return 'x-note-ok'; }
            if (kind === 'x-todo') { extra.addTodo(text); await send('✅ Todo add হয়েছে.', xKb([[{ text: '✅ Todo List', callback_data: 'x:todos' }]])); return 'x-todo-ok'; }
            if (kind === 'x-calculator') {
                const expr = text.replace(/[^0-9+\-*/().% ]/g, '');
                if (!expr.trim()) { await send('❌ Math বোঝা যায়নি.', xKb([])); return 'x-calc-invalid'; }
                try {
                    const val = Function('"use strict"; return (' + expr + ')')();
                    await send(`🧮 ${escHtml(expr)} = ${val}`, xKb([[{ text: '🧮 Aro Calculate', callback_data: 'x:calc' }]]));
                } catch { await send('❌ Math ভুল আছে.', xKb([])); return 'x-calc-invalid'; }
                return 'x-calc-ok';
            }
            if (kind === 'x-qr') {
                const url = 'https://api.qrserver.com/v1/create-qr-code/?size=512x512&data=' + encodeURIComponent(text);
                const r = await fetchImpl(url, { signal: AbortSignal.timeout(20000) });
                if (!r.ok) throw new Error('QR HTTP ' + r.status);
                await xSendPhoto(Buffer.from(await r.arrayBuffer()), '🔳 QR Code');
                await send('🔳 QR ready.', xKb([]));
                return 'x-qr-ok';
            }
            if (kind === 'x-shorten') {
                const r = await fetchImpl('https://is.gd/create.php?format=simple&url=' + encodeURIComponent(text.trim()), { signal: AbortSignal.timeout(20000) });
                const short = (await r.text()).trim();
                await send(short.startsWith('http') ? `🔗 Short link:\n<code>${escHtml(short)}</code>` : '❌ Short করা যায়নি: ' + escHtml(short.slice(0, 150)), xKb(short.startsWith('http') ? [[copyButton('Link', short)]] : []));
                return 'x-shorten-ok';
            }
            if (kind === 'x-convert') {
                const m = text.trim().toLowerCase().match(/^([\d.]+)\s*([a-z°]+)\s+(?:to|in)\s+([a-z°]+)$/);
                if (!m) { await send('❌ Format: 100 usd to bdt / 5 km to mile / 37 c to f', xKb([])); return 'x-convert-invalid'; }
                const val = Number(m[1]), from = m[2], to = m[3];
                const units = { km: 1000, mile: 1609.34, m: 1, cm: 0.01, kg: 1, lb: 0.4536, g: 0.001, l: 1, ml: 0.001 };
                let result = null;
                if (from === 'c' && to === 'f') result = val * 9 / 5 + 32;
                else if (from === 'f' && to === 'c') result = (val - 32) * 5 / 9;
                else if (units[from] && units[to]) result = val * units[from] / units[to];
                else {
                    try {
                        const r = await fetchImpl(`https://api.exchangerate-api.com/v4/latest/${from.toUpperCase()}`, { signal: AbortSignal.timeout(15000) });
                        const d = await r.json();
                        if (d?.rates?.[to.toUpperCase()]) result = val * d.rates[to.toUpperCase()];
                    } catch {}
                }
                await send(result !== null ? `🔄 ${val} ${from} = ${Number(result.toFixed(4))} ${to}` : '❌ Convert করা যায়নি (unit/currency check করো).', xKb([]));
                return 'x-convert-ok';
            }
            if (kind === 'x-lyrics') {
                const { fetchLyrics } = require('../commands/lyrics');
                const result = await fetchLyrics(text);
                if (!result) { await send(`❌ Lyrics পাওয়া যায়নি: ${escHtml(text)}\n💡 Artist - Song format-এ try করো.`, xKb([])); return 'x-lyrics-notfound'; }
                await send(`🎵 ${escHtml(result.title)}${result.artist ? ' — ' + escHtml(result.artist) : ''}\n\n${escHtml(result.lyrics.slice(0, 3500))}`, xKb([]));
                return 'x-lyrics-ok';
            }
            if (kind === 'x-github') {
                const r = await fetchImpl('https://api.github.com/users/' + encodeURIComponent(text.trim()), { headers: { 'User-Agent': 'MahiruBot' }, signal: AbortSignal.timeout(15000) });
                if (!r.ok) { await send('❌ GitHub user পাওয়া যায়নি.', xKb([])); return 'x-github-notfound'; }
                const u = await r.json();
                await send(`🐙 ${escHtml(u.login)}${u.name ? ' (' + escHtml(u.name) + ')' : ''}\n📦 Repos: ${u.public_repos} | 👥 Followers: ${u.followers} | Following: ${u.following}\n${escHtml(u.bio || '')}\n🔗 ${u.html_url}`, xKb([]));
                return 'x-github-ok';
            }
            if (kind === 'x-screenshot') {
                const target = /^https?:\/\//i.test(text.trim()) ? text.trim() : 'https://' + text.trim();
                const r = await fetchImpl('https://image.thum.io/get/width/1024/' + target, { signal: AbortSignal.timeout(45000) });
                if (!r.ok) throw new Error('Screenshot HTTP ' + r.status);
                await xSendPhoto(Buffer.from(await r.arrayBuffer()), '📸 ' + target);
                await send('📸 Screenshot ready.', xKb([]));
                return 'x-screenshot-ok';
            }
            if (kind === 'x-emojimix') {
                const emojis = [...text].filter(c => /\p{Extended_Pictographic}/u.test(c));
                if (emojis.length < 2) { await send('❌ 2ta emoji দাও, যেমন: 😀+🔥', xKb([])); return 'x-emojimix-invalid'; }
                const r = await fetchImpl(`https://emojik.vercel.app/s/${encodeURIComponent(emojis[0])}_${encodeURIComponent(emojis[1])}?size=256`, { signal: AbortSignal.timeout(20000) });
                if (!r.ok) { await send('❌ এই emoji mix banano যায়নি, অন্য 2ta try করো.', xKb([])); return 'x-emojimix-failed'; }
                await xSendPhoto(Buffer.from(await r.arrayBuffer()), `😀 EmojiMix ${emojis[0]}+${emojis[1]}`);
                await send('😀 EmojiMix ready.', xKb([]));
                return 'x-emojimix-ok';
            }
            if (kind === 'x-textmaker') {
                const r = await fetchImpl('https://api.popcat.xyz/textmaker?text=' + encodeURIComponent(text.slice(0, 50)), { signal: AbortSignal.timeout(20000) });
                if (!r.ok) throw new Error('TextMaker HTTP ' + r.status);
                await xSendPhoto(Buffer.from(await r.arrayBuffer()), '🔤 TextMaker');
                await send('🔤 TextMaker ready.', xKb([]));
                return 'x-textmaker-ok';
            }
            if (kind === 'x-imageai') {
                const r = await fetchImpl('https://image.pollinations.ai/prompt/' + encodeURIComponent(text.slice(0, 300)) + '?width=1024&height=1024&nologo=true', { signal: AbortSignal.timeout(90000) });
                if (!r.ok) throw new Error('Image AI HTTP ' + r.status);
                await xSendPhoto(Buffer.from(await r.arrayBuffer()), '🖼️ ' + text.slice(0, 200));
                await send('🖼️ Image AI ready.', xKb([]));
                return 'x-imageai-ok';
            }
            if (kind === 'x-downloader') {
                const audio = /^audio\s+/i.test(text.trim());
                const url = text.trim().replace(/^audio\s+/i, '');
                const yt = require('./mahiruYoutube');
                const info = await yt.getFormats(url);
                const fmt = audio ? info.audio : info.video;
                if (!fmt?.url) { await send('❌ Download format পাওয়া যায়নি.', xKb([])); return 'x-download-notfound'; }
                // File rule (Msk): file hisebei pathao; Telegram bot send
                // limit 50MB — tar beshi hoilei shudhu link.
                try {
                    const fileRule = require('./fileRule');
                    const dl = await fileRule.downloadToTemp(fmt.url, {
                        maxBytes: fileRule.TG_SEND_MAX_BYTES,
                        fileName: audio ? 'audio.mp3' : 'video.mp4' });
                    try {
                        const buf = require('fs').readFileSync(dl.path);
                        await xSendDocument(buf, (audio ? 'audio.mp3' : 'video.mp4'),
                            `⬇️ ${info.title || 'YouTube'}`);
                    } finally { dl.cleanup(); }
                    await send('✅ File পাঠানো হয়েছে।', xKb([]));
                } catch (e) {
                    if (!/file-too-big/.test(e.message)) throw e;
                    await send(`⬇️ ${escHtml(info.title || 'YouTube')}\nFile 50 MB-এর বেশি — Telegram bot limit-এর কারণে link দিলাম:\n${fmt.url}`, xKb([]));
                }
                return 'x-download-ok';
            }
            if (kind === 'x-translate-text') {
                const hasBangla = /[\u0980-\u09FF]/.test(text);
                const tl = hasBangla ? 'en' : 'bn';
                const r = await fetchImpl(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${tl}&dt=t&q=${encodeURIComponent(text)}`, { signal: AbortSignal.timeout(15000) });
                const d = await r.json().catch(() => null);
                const translated = d?.[0]?.map(seg => seg?.[0] || '').join('') || '';
                await send(translated ? `🌐 Translation:\n${escHtml(translated)}` : '❌ Translate করা যায়নি.', xKb([]));
                return 'x-translate-text-ok';
            }
            if (!sock) { await send('⏳ WhatsApp এখনো connected হয়নি। একটু পরে একই file/media-টা আবার পাঠাও, context ধরে রাখছি।', xKb([])); return 'x-no-sock'; }
            if (kind === 'x-poll') {
                const segs = text.split('|').map(s => s.trim()).filter(Boolean);
                if (segs.length < 3) { await send('❌ Poll format: Question | Option1 | Option2', xKb([])); return 'x-poll-invalid'; }
                await waSendConfirmed(sock, pend.chatId, { poll: { name: segs[0].slice(0, 255), values: segs.slice(1, 13), selectableCount: 1 } }, undefined, 'poll');
                await send('✅ WhatsApp confirm দিছে — Poll পাঠানো হয়েছে।', xKb([]));
                return 'x-poll-ok';
            }
            if (kind === 'x-location') {
                const m = text.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
                if (!m) { await send('❌ Format: latitude,longitude', xKb([])); return 'x-location-invalid'; }
                await waSendConfirmed(sock, pend.chatId, { location: { degreesLatitude: Number(m[1]), degreesLongitude: Number(m[2]) } }, undefined, 'location');
                await send('✅ WhatsApp confirm দিছে — Location পাঠানো হয়েছে।', xKb([]));
                return 'x-location-ok';
            }
            if (kind === 'x-groupcreate') {
                const name = text.slice(0, 100);
                let created = null;
                try { created = await sock.groupCreate(name, []); }
                catch {
                    const users = await knownUsers().catch(() => []);
                    const first = users.find(u => u.phone || u.lid);
                    if (!first) throw new Error('Group create-এ ontoto ekjon participant লাগবে, known user নাই');
                    created = await sock.groupCreate(name, [first.phone ? first.phone + '@s.whatsapp.net' : first.lid]);
                }
                await send(`➕ Group create হয়েছে: ${escHtml(name)}`, xKb([[{ text: '👥 Group Controls', callback_data: 'wagroups:0' }]]));
                return 'x-groupcreate-ok';
            }
            if (kind === 'x-groupjoin') {
                const code = (text.match(/chat\.whatsapp\.com\/([A-Za-z0-9]+)/) || [])[1] || text.trim();
                await sock.groupAcceptInvite(code);
                await send('🔗 Group-এ join হয়েছে.', xKb([]));
                return 'x-groupjoin-ok';
            }
            if (kind === 'x-invite') {
                const ident = await parseTypedIdentity(text);
                if (!ident?.phone && !ident?.lid) { await send('❌ সঠিক number দাও.', xKb([])); return 'x-invite-invalid'; }
                const jid = ident.phone ? ident.phone + '@s.whatsapp.net' : ident.lid;
                try {
                    await sock.groupParticipantsUpdate(pend.chatId, [jid], 'add');
                    await send(`➕ Invite/add হয়েছে: ${personText(ident.name, ident.phone)}`, xKb([]));
                } catch {
                    const code = await sock.groupInviteCode(pend.chatId);
                    await waSendConfirmed(sock, jid, { text: `👥 Group-এ join করো: https://chat.whatsapp.com/${code}` }, undefined, 'invite link');
                    await send(`🔗 Direct add হয়নি, invite link পাঠানো হয়েছে: ${personText(ident.name, ident.phone)}`, xKb([]));
                }
                return 'x-invite-ok';
            }
            if (kind === 'x-search') {
                const results = extra.searchMessages(xInbox(), text);
                lastXChats = xInbox().listChats('all');
                const rows = results.slice(0, 10).map((r, i) => {
                    const idx = lastXChats.findIndex(c => c.chatId === r.chat.chatId);
                    return [{ text: `${i + 1}. 🔍 ${r.msg.senderName || r.chat.name || r.chat.groupName || 'User'}: ${String(r.msg.text).slice(0, 40)}`.slice(0, 60), callback_data: 'inboxchat:' + idx }];
                });
                // inbox thread uses lastChatIds — sync it with this order.
                lastChatIds = lastXChats.map(c => c.chatId);
                await send(`🔍 "${escHtml(text)}" — ${results.length}ta result (stored message-এ)`, xKb(rows));
                return 'x-search-ok';
            }
            if (kind === 'x-keyword') {
                extra.addKeyword(text);
                await send(`🔔 Keyword add হয়েছে: ${escHtml(text.trim().toLowerCase())}`, xKb([[{ text: '🔔 Alerts', callback_data: 'x:alerts' }]]));
                return 'x-keyword-ok';
            }
            if (kind === 'x-welcome-set') {
                await require('./index').addWelcome(pend.chatId, true, text.slice(0, 2000));
                await send(`👋 Welcome text save হয়েছে: ${escHtml(pend.label || 'Group')}`, xKb([[{ text: '👋 Welcome Editor', callback_data: 'x:gpick:welcome:0' }]]));
                return 'x-welcome-set-ok';
            }
            if (kind === 'x-edit') {
                await waSendConfirmed(sock, pend.chatId, { text: text.slice(0, 3000), edit: { remoteJid: pend.chatId, id: pend.msgId, fromMe: true } }, undefined, 'edited message');
                await send('✅ WhatsApp confirm দিছে — Message edit হয়েছে।', xKb([]));
                return 'x-edit-ok';
            }

            if (kind === 'x-vote') {
                const segs = text.split('|').map(x => x.trim()).filter(Boolean);
                if (segs.length < 3) { await send('❌ Vote format: Question | Option1 | Option2', xKb([])); return 'x-vote-invalid'; }
                await waSendConfirmed(sock, pend.chatId, { poll: { name: '🗳️ ' + segs[0].slice(0, 250), values: segs.slice(1, 13), selectableCount: 1 } }, undefined, 'vote');
                await send('✅ WhatsApp confirm দিছে — Group vote পাঠানো হয়েছে।', xKb([]));
                return 'x-vote-ok';
            }
            if (kind === 'x-rules-set') {
                const file = path.join(ROOT, 'data', 'groupRules.json');
                let all = {}; try { all = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
                all[pend.chatId] = text.slice(0, 4000);
                fs.mkdirSync(path.dirname(file), { recursive: true });
                fs.writeFileSync(file, JSON.stringify(all, null, 2));
                await send('📜 Rules save হয়েছে.', xKb([[{ text: '📜 Rules Editor', callback_data: 'x:gpick:rules:0' }]]));
                return 'x-rules-set-ok';
            }
            if (kind === 'x-goodbye-set') {
                await require('./index').addGoodbye(pend.chatId, true, text.slice(0, 2000));
                await send('👋 Goodbye text save হয়েছে.', xKb([[{ text: '👋 Goodbye Editor', callback_data: 'x:gpick:goodbye:0' }]]));
                return 'x-goodbye-set-ok';
            }
            if (kind === 'x-hidetag') {
                await runWaCommand(pend.chatId, '.hidetag ' + text);
                await send(`🙈 Hidetag হয়েছে: ${escHtml(pend.label || 'Group')}`, xKb([]));
                return 'x-hidetag-ok';
            }
            if (kind === 'x-runcmd') {
                const cmd = text.trim().startsWith('.') ? text.trim() : '.' + text.trim();
                await runWaCommand(pend.chatId, cmd);
                await send(`✅ ${escHtml(cmd)} run হয়েছে: ${escHtml(pend.label || 'Chat')}`, xKb([]));
                return 'x-runcmd-ok';
            }
            if (kind === 'x-voicefun') {
                await waPending('Voice Note Fun');
                await runWaCommand(pend.chatId, '.voicefun ' + text);
                await send(`✅ Voice note fun পাঠানো হয়েছে: ${escHtml(pend.label || 'Chat')}`, xKb([[{ text: '🎮 Fun Commands', callback_data: 'x:fun' }]]));
                return 'x-voicefun-ok';
            }
            if (kind === 'x-guessword') {
                const fun15 = require('../commands/fun15');
                await waPending('Guess Word');
                const r = await fun15.guessTry(sock, pend.chatId, text, {
                    senderJid: 'tg:' + auth.senderId, senderName: 'MSK',
                    sendFn: (sk, cid, c) => waSendVerified(sk, cid, c) });
                await send(r?.won ? '🎉 সঠিক শব্দ! WhatsApp-এ confirm গেছে।' : '✅ Guess WhatsApp-এ গেছে। আবার লিখে guess করো:',
                    xKb([[{ text: '🎮 Fun Commands', callback_data: 'x:fun' }]]));
                if (!r?.won) pendingInput = { kind: 'x-guessword', chatId: pend.chatId, label: pend.label };
                return 'x-guessword-ok';
            }
            if (kind === 'x-bddate') {
                const m = text.trim().match(/^(\d{1,2})-(\d{1,2})$/);
                if (!m) { await send('❌ Date format: MM-DD, যেমন 05-20', xKb([])); pendingInput = pend; return 'x-bddate-invalid'; }
                const date = String(Number(m[1])).padStart(2, '0') + '-' + String(Number(m[2])).padStart(2, '0');
                const item = extra.addBirthday(pend.targetName || 'বন্ধু', date, { chatId: pend.chatId, jid: pend.targetJid });
                await send(`🎂 Birthday save হয়েছে: ${escHtml(item.name)} (${item.date})\nওই দিন ${escHtml(pend.label || 'chat')}-এ auto wish যাবে।`,
                    xKb([[{ text: '🎂 Birthday List', callback_data: 'x:birthday' }]]));
                return 'x-bddate-ok';
            }
            if (kind === 'x-tts') {
                await runWaCommand(pend.chatId, '.tts ' + text);
                await send(`🔊 TTS voice পাঠানো হয়েছে: ${escHtml(pend.label || 'Chat')}`, xKb([]));
                return 'x-tts-ok';
            }

            if (kind === 'x-fwd-reply') {
                const replySock = pend.slot ? require('./subBots').getSubBotSocket(pend.slot) : sock;
                if (!replySock) throw new Error('ওই bot connected না — reply আটকে আছে, অন্য bot দিয়ে যাবে না');
                await waSendConfirmed(replySock, pend.chatId, { text: text.slice(0, 3000) }, {
                    quoted: { key: { remoteJid: pend.chatId, id: pend.msgId, fromMe: false, ...(pend.participant ? { participant: pend.participant } : {}) }, message: { conversation: '' } }
                }, 'reply');
                await send(withReplyQuote('✅ WhatsApp confirm দিছে — Quoted reply পাঠানো হয়েছে।', pend.quote), xKb([]));
                return 'x-fwd-reply-ok';
            }
            return null;
        } catch (e) {
            pendingInput = pend; // keep context so owner can resend
            await send(`❌ Confirm হয়নি: ${e.message}\nএকইটা আবার পাঠাও, context ধরে রাখছি।`, xKb([]));
            return 'x-text-failed';
        }
    };

    const handleExtraMedia = async (msg, pend) => {
        const sock = xSock();
        if (!sock) { await send('❌ WhatsApp connected না.', xKb([])); return 'x-no-sock'; }
        const kind = pend.kind;
        const caption = String(msg.caption || '').slice(0, 1000);
        let media = null, type = null, fileName = '';
        if (msg.photo?.length) { media = msg.photo[msg.photo.length - 1]; type = 'image'; }
        else if (msg.video) { media = msg.video; type = 'video'; }
        else if (msg.voice) { media = msg.voice; type = 'voice'; }
        else if (msg.audio) { media = msg.audio; type = 'audio'; }
        else if (msg.sticker) { media = msg.sticker; type = 'sticker'; }
        else if (msg.animation) { media = msg.animation; type = 'animation'; fileName = msg.animation.file_name || 'animation.mp4'; }
        else if (msg.video_note) { media = msg.video_note; type = 'video'; }
        else if (msg.document) { media = msg.document; type = 'document'; fileName = msg.document.file_name || 'file'; }
        if (!media?.file_id) { await send('❌ Media বোঝা যায়নি, photo/video/file/voice/sticker পাঠাও.', xKb([])); return 'x-media-invalid'; }
        if (media.file_size && media.file_size > MAX_RESTORE_BYTES) { await send('❌ File 20 MB-এর বেশি — Telegram bot এত বড় file download-ই করতে পারে না, তাই compress করেও পাঠানো যাবে না। 20 MB-এর ছোট file পাঠাও, context ধরে রাখছি।', xKb([])); return 'x-media-too-big'; }
        try {
            const buffer = await xDownload(media.file_id);
            if (kind === 'x-media-status') {
                if (type !== 'image' && type !== 'video') { await send('❌ Status-এ শুধু photo/video যাবে.', xKb([])); return 'x-media-invalid'; }
                const jids = await xStatusJids();
                await waSendConfirmed(sock, 'status@broadcast', { [type]: buffer, ...(caption ? { caption } : {}) },
                    { broadcast: true, ...(jids.length ? { statusJidList: jids } : {}) }, 'status');
                await send(`✅ WhatsApp confirm দিছে — ${type === 'image' ? 'Photo' : 'Video'} status post হয়েছে।`, xKb([]));
                return 'x-status-media-ok';
            }
            if (kind === 'x-media-profilepic') {
                if (type !== 'image') { await send('❌ Profile picture-এ photo লাগবে.', xKb([])); return 'x-media-invalid'; }
                try { await sock.updateProfilePicture(sock.user.id, buffer); }
                catch {
                    const tmp = path.join(ROOT, 'tmp', 'tg-profile-' + Date.now() + '.jpg');
                    fs.mkdirSync(path.dirname(tmp), { recursive: true });
                    fs.writeFileSync(tmp, buffer);
                    try { await sock.updateProfilePicture(sock.user.id, { url: tmp }); }
                    finally { try { fs.unlinkSync(tmp); } catch {} }
                }
                await send('🖼️ Profile picture update হয়েছে.', xKb([]));
                return 'x-profilepic-ok';
            }
            if (kind === 'x-media-transcribe') {
                if (type !== 'voice' && type !== 'audio') { await send('❌ Voice/audio পাঠাও.', xKb([])); return 'x-media-invalid'; }
                const ai = deps.mahiruAI || require('./mahiruAI');
                const r = await ai.transcribeWithMahiruAI(buffer, msg.voice?.mime_type || msg.audio?.mime_type || 'audio/ogg');
                const txt = String(r?.text || r?.transcript || r || '').trim();
                await send(txt ? `🎙️ Transcript:\n${escHtml(txt.slice(0, 3500))}` : '❌ Transcript খালি আসছে.', xKb([]));
                return 'x-transcribe-ok';
            }

            if (kind === 'x-media-sticker') {
                if (type !== 'image') { await send('❌ Sticker-এ photo পাঠাও.', xKb([])); return 'x-media-invalid'; }
                const { sticker } = require('./sticker');
                const webp = await sticker(buffer, null, 'Mahiru', 'MSK');
                const form = new FormData();
                form.append('chat_id', replyChatId);
                form.append('sticker', new Blob([webp], { type: 'image/webp' }), 'mahiru-sticker.webp');
                const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendSticker`, { method: 'POST', body: form, signal: AbortSignal.timeout(60000) });
                if (!res.ok) throw new Error('Telegram sendSticker HTTP ' + res.status);
                pendingInput = { kind: 'x-sticker-send', stickerBuffer: webp };
                await send('🎨 Sticker ready! WhatsApp chat-এ pathate চাইলে button tap করো:', xKb([
                    [{ text: '📎 WhatsApp Chat-এ পাঠাও', callback_data: 'x:pick:stickersend:0' }]
                ]));
                return 'x-sticker-ok';
            }
            if (kind === 'x-media-removebg' || kind === 'x-media-remini' || kind === 'x-media-blur') {
                if (type !== 'image') { await send('❌ Photo পাঠাও.', xKb([])); return 'x-media-invalid'; }
                if (kind === 'x-media-blur') {
                    const sharp = require('sharp');
                    const out = await sharp(buffer).blur(12).jpeg().toBuffer();
                    await xSendPhoto(out, '🌫️ Blurred');
                    await send('🌫️ Blur ready.', xKb([]));
                    return 'x-blur-ok';
                }
                // removebg/remini via existing WhatsApp command path is media-reply based;
                // from Telegram we upload to a temp chat command is not possible, so use free API fallback note.
                await send('⚠️ এই feature WhatsApp-এ photo reply দিয়ে কাজ করে (.removebg / .remini). Telegram থেকে direct API key নাই, তাই WhatsApp chat-এ photo-তে reply দিয়ে command দাও.', xKb([]));
                return 'x-aiimage-note';
            }
            if (kind === 'x-media-chat') {
                const comp = await compressMedia(type, buffer, { mimetype: msg.document?.mime_type || msg.audio?.mime_type, fileName });
                const buf = comp.buffer;
                const content = type === 'image' ? { image: buf, ...(caption ? { caption } : {}) }
                    : type === 'video' ? { video: buf, ...(caption ? { caption } : {}) }
                    : type === 'voice' ? { audio: buf, ptt: true, mimetype: 'audio/ogg; codecs=opus' }
                    : type === 'audio' ? { audio: buf, mimetype: comp.mimetype || msg.audio?.mime_type || 'audio/mpeg' }
                    : type === 'sticker' ? { sticker: buf }
                    : type === 'animation' ? { video: buf, gifPlayback: true, ...(caption ? { caption } : {}) }
                    : { document: buf, fileName: comp.fileName || fileName, mimetype: comp.mimetype || msg.document?.mime_type || 'application/octet-stream', ...(caption ? { caption } : {}) };
                await waPending('media');
                const result = await waSendVerified(sock, pend.chatId, content);
                if (caption && ['voice', 'audio', 'sticker'].includes(type)) {
                    await waSendVerified(sock, pend.chatId, { text: caption });
                }
                try { xInbox().record({ chatId: pend.chatId, msgId: result?.key?.id || ('tg-' + Date.now()), senderName: 'Me', isGroup: String(pend.chatId).endsWith('@g.us'), fromMe: true, text: caption || ('📎 ' + type), time: Date.now() }); } catch {}
                await send(`✅ WhatsApp confirm দিছে — Media পাঠানো হয়েছে: ${escHtml(pend.label || 'Chat')}${compressNote(comp)}`, xKb([]));
                return 'x-media-chat-ok';
            }
            return null;
        } catch (e) {
            console.warn('[TG CONTROL] media send failed:', kind, type, e.message);
            pendingInput = pend;
            await send(`❌ Confirm হয়নি: ${e.message}\nএকই file/media-টা আবার পাঠাও, context ধরে রাখছি।`, xKb([]));
            return 'x-media-failed';
        }
    };


    // Telegram -> WhatsApp same-type media (Msk 2026-12-13 07:27 +06:
    // "Voice দিলে voice যাইবো image দিলে image যাইবো"). Used by every
    // pending send/reply flow so voice stays a WhatsApp voice note (ptt),
    // photo stays image, etc. — never text/link/failure.
    const tgMediaOf = (m) => {
        if (m.photo?.length) return { type: 'image', media: m.photo[m.photo.length - 1] };
        if (m.voice) return { type: 'voice', media: m.voice };
        if (m.audio) return { type: 'audio', media: m.audio };
        if (m.video) return { type: 'video', media: m.video };
        if (m.video_note) return { type: 'video', media: m.video_note };
        if (m.animation) return { type: 'animation', media: m.animation };
        if (m.sticker) return { type: 'sticker', media: m.sticker };
        if (m.document) return { type: 'document', media: m.document };
        return null;
    };
    const waMediaContent = async (m, found, rawBuffer) => {
        const caption = String(m.caption || '').slice(0, 1000);
        const { type, media } = found;
        const comp = await compressMedia(type, rawBuffer, { mimetype: media.mime_type, fileName: media.file_name });
        const buffer = comp.buffer;
        const done = (content) => { content.__compress = comp; return content; };
        if (type === 'image') return done({ image: buffer, ...(caption ? { caption } : {}) });
        if (type === 'video') return done({ video: buffer, ...(caption ? { caption } : {}) });
        if (type === 'animation') return done({ video: buffer, gifPlayback: true, ...(caption ? { caption } : {}) });
        if (type === 'sticker') return done({ sticker: buffer });
        if (type === 'audio') return done({ audio: buffer, mimetype: comp.mimetype || media.mime_type || 'audio/mpeg' });
        if (type === 'document') return done({ document: buffer, fileName: comp.fileName || media.file_name || 'file', mimetype: comp.mimetype || media.mime_type || 'application/octet-stream', ...(caption ? { caption } : {}) });
        // voice: Telegram voice is already ogg/opus; convert only if not.
        let out = buffer;
        if (!/ogg|opus/i.test(media.mime_type || 'audio/ogg')) {
            const { execFile } = require('child_process');
            const tmpIn = path.join(ROOT, 'tmp', 'tg-voice-' + Date.now() + '.in');
            const tmpOut = tmpIn + '.ogg';
            fs.mkdirSync(path.dirname(tmpIn), { recursive: true });
            fs.writeFileSync(tmpIn, buffer);
            try {
                await new Promise((res, rej) => execFile('ffmpeg', ['-y', '-i', tmpIn, '-vn', '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '32k', '-application', 'voip', '-f', 'ogg', tmpOut], { timeout: 90000, windowsHide: true }, (e) => e ? rej(e) : res()));
                out = fs.readFileSync(tmpOut);
            } finally { try { fs.unlinkSync(tmpIn); } catch {} try { fs.unlinkSync(tmpOut); } catch {} }
        }
        return done({ audio: out, ptt: true, mimetype: 'audio/ogg; codecs=opus' });
    };
    const MEDIA_REPLY_KINDS = new Set(['inbox-reply', 'inbox-chat-reply', 'inbox-msg-reply', 'wa-send', 'x-fwd-reply', 'wa-status']);
    const handleMediaReply = async (m, pend) => {
        const found = tgMediaOf(m);
        if (!found?.media?.file_id) return null;
        const kind = pend?.kind || 'broadcast';
        const kb = { inline_keyboard: [[{ text: '📥 Chat List', callback_data: 'inbox' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] };
        // Boro file part-e ele jomao (Msk 2026-12-25): sob part ele
        // jora diye asol file WhatsApp-e jabe, reply/broadcast duitai.
        if (found.type === 'document' && require('./fileParts').isPartFileName(found.media.file_name)) {
            const fp = require('./fileParts');
            try {
                const partBuf = await xDownload(found.media.file_id);
                const parsed = fp.parsePart(partBuf);
                if (!parsed) throw new Error('Part file-er header thik nai');
                const bag = pend.__parts || (pend.__parts = []);
                if (!bag.some(b => { const q = fp.parsePart(b); return q && q.meta.id === parsed.meta.id && q.meta.index === parsed.meta.index; }))
                    bag.push(partBuf);
                const got = new Set(bag.map(b => fp.parsePart(b)?.meta.index).filter(Boolean));
                if (got.size < parsed.meta.total) {
                    pendingInput = pend;
                    await send('📦 Part পেয়েছি: ' + got.size + '/' + parsed.meta.total + ' — বাকি part-গুলোও পাঠাও, সব এলে জোড়া দিয়ে পাঠাবো।', kb);
                    return 'media-part-collecting';
                }
                const joined = fp.joinParts(bag);
                delete pend.__parts;
                const synth = { ...m, document: { file_id: stashJoinedBuffer(joined.buffer),
                    file_name: joined.fileName, file_size: joined.buffer.length,
                    mime_type: 'application/octet-stream' } };
                return handleMediaReply(synth, pend);
            } catch (e) {
                pendingInput = pend;
                await send('❌ Part জোড়া দেওয়া যায়নি: ' + e.message + '\nএকই file-এর সব part আবার পাঠাও, context ধরে রাখছি।', kb);
                return 'media-part-failed';
            }
        }
        if (found.media.file_size && found.media.file_size > MAX_RESTORE_BYTES &&
            !String(found.media.file_id).startsWith('joined:')) {
            await send('❌ File 20 MB-এর বেশি — Telegram Bot API দিয়ে bot এত বড় file download করতে পারে না (upload 50 MB, download 20 MB)। বড় file হলে part করে পাঠাও (.part1of2, .part2of2 …), সব part এলে bot জোড়া দিয়ে পাঠাবে। Context ধরে রাখছি।', kb);
            return 'media-reply-too-big';
        }
        const sock = deps.getSock?.();
        if (!sock?.sendMessage) {
            await send('⏳ WhatsApp এখনো connected হয়নি (bot restart/reconnect হইতেছে)। একটু পরে একই voice/image-টা আবার পাঠাও, chat context ধরে রাখছি।', kb);
            return 'media-reply-waiting-wa';
        }
        try {
            const buffer = await xDownload(found.media.file_id);
            const content = await waMediaContent(m, found, buffer);
            const comp = content.__compress; delete content.__compress;
            const inbox = scopedInbox();
            if (kind === 'broadcast') {
                pendingBroadcast = { stage: 'await-confirm', text: String(m.caption || '').slice(0, 3000), mediaContent: content, mediaType: found.type, captionAfter: ['voice', 'audio', 'sticker'].includes(found.type) ? String(m.caption || '').slice(0, 3000) : '' };
                let count = '?';
                try { if (sock.groupFetchAllParticipating) count = Object.keys(await sock.groupFetchAllParticipating() || {}).length; } catch {}
                await send(`📢 Broadcast preview (${count} group-এ যাবে):\n\n${found.type === 'voice' ? '🎙️ Voice note' : found.type === 'image' ? '🖼️ Image' : '📎 ' + found.type}${m.caption ? '\n' + escHtml(String(m.caption).slice(0, 500)) : ''}${compressNote(comp)}\n\nPathaba?`, broadcastConfirmKb(), { flow: { step: 2, total: 2, title: 'Broadcast confirm করো', chips: { Groups: count } } });
                return 'broadcast-media-confirm';
            }
            if (kind === 'wa-status') {
                if (found.type !== 'image' && found.type !== 'video' && found.type !== 'animation') {
                    await send('❌ Status-এ শুধু photo/video যাবে। Photo/video পাঠাও, context ধরে রাখছি।', kb);
                    return 'media-reply-status-invalid';
                }
                const jids = await xStatusJids();
                await waSendConfirmed(sock, 'status@broadcast', content, { broadcast: true, ...(jids.length ? { statusJidList: jids } : {}) }, 'status');
                pendingInput = null;
                await send('✅ WhatsApp confirm দিছে — Status post হয়েছে।' + compressNote(comp), { inline_keyboard: [[{ text: '📱 WA Control', callback_data: 'wa' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                return 'media-status-ok';
            }
            // Resolve target chat (same rules as typed reply fix).
            const chat = pend.chatId ? inbox.getChat(pend.chatId) : null;
            const item = kind === 'inbox-reply'
                ? (inbox.get(Number(pend.index)) || chat?.messages?.find(x => x.msgId === pend.msgId) || null)
                : (kind === 'inbox-msg-reply' || kind === 'x-fwd-reply')
                    ? (chat?.messages?.find(x => x.msgId === pend.msgId) || null)
                    : null;
            const targetChatId = item?.chatId || chat?.chatId || pend.chatId || null;
            if (!targetChatId) {
                await send('❌ কোন chat-এ যাবে বুঝতে পারি নাই (context expire)। 📥 Chat List থেকে chat-টা আবার open করে পাঠাও।', kb);
                return 'media-reply-no-chat';
            }
            const quotedId = item?.msgId || pend.msgId;
            if (kind !== 'x-fwd-reply') {
                // Customize button dhap: media age preview, button
                // chaile media-r pore button card jabe.
                const label = found.type === 'voice' ? '🎙️ Voice note' : found.type === 'image' ? '🖼️ Image' : found.type === 'video' || found.type === 'animation' ? '🎬 Video' : found.type === 'sticker' ? '🎨 Sticker' : found.type === 'audio' ? '🎵 Audio' : '📄 Document';
                return custbtnScreen({
                    flow: 'chat', chatId: targetChatId, text: '', buttons: [], backCb: 'inbox',
                    contents: [content], mediaLabel: label + (m.caption ? ' — ' + String(m.caption).slice(0, 200) : ''),
                    captionAfter: (m.caption && ['voice', 'audio', 'sticker'].includes(found.type)) ? String(m.caption).slice(0, 3000) : '',
                    quote: (item || pend.quote) ? replyQuoteOf(item || pend.quote) : null
                });
            }
            await waPending('media');
            let result;
            try {
                result = quotedId
                    ? await waSendVerified(sock, targetChatId, content, { quoted: { key: { remoteJid: targetChatId, id: quotedId, fromMe: Boolean(item?.fromMe), ...((item?.participant || pend.participant) ? { participant: item?.participant || pend.participant } : {}) }, message: { conversation: item?.text || '' } } })
                    : await waSendVerified(sock, targetChatId, content);
            } catch (quotedErr) {
                if (!quotedId || quotedErr.code === 'WA_ACK_TIMEOUT' || quotedErr.code === 'WA_ACK_NO_KEY') throw quotedErr;
                console.warn('[TG CONTROL] quoted media send failed, retrying plain:', found.type, quotedErr.message);
                result = await waSendVerified(sock, targetChatId, content);
            }
            // Caption together (Msk 2026-12-13 07:28): image/video/document
            // carry it natively; voice/audio/sticker cannot, so send the
            // caption as accompanying text right after the media.
            if (m.caption && ['voice', 'audio', 'sticker'].includes(found.type)) {
                await waSendVerified(sock, targetChatId, { text: String(m.caption).slice(0, 3000) });
            }
            try { inbox.record({ chatId: targetChatId, msgId: result?.key?.id || ('tg-' + Date.now()), senderName: 'Me', isGroup: chat?.isGroup ?? String(targetChatId).endsWith('@g.us'), fromMe: true, text: String(m.caption || ('📎 ' + found.type)), quote: (item || pend.quote) ? replyQuoteOf(item || pend.quote) : null, time: Date.now() }); } catch {}
            pendingInput = null;
            const label = found.type === 'voice' ? '🎙️ Voice note' : found.type === 'image' ? '🖼️ Image' : found.type === 'video' || found.type === 'animation' ? '🎬 Video' : found.type === 'sticker' ? '🎨 Sticker' : found.type === 'audio' ? '🎵 Audio' : '📄 Document';
            await send(withReplyQuote(`✅ WhatsApp confirm দিছে — ${label} পাঠানো হয়েছে।${compressNote(comp)}`, item || pend.quote), kb);
            return 'media-reply-sent';
        } catch (e) {
            console.warn('[TG CONTROL] media reply failed:', kind, found.type, e.message);
            pendingInput = pend;
            await send(`❌ Confirm হয়নি: ${e.message}\nWhatsApp connected হইলে একইটা আবার পাঠাও, context ধরে রাখছি।`, kb);
            return 'media-reply-failed';
        }
    };

    // Album / media-group (Msk 2026-12-13 07:50): Telegram sends each album
    // file as its OWN update with the same media_group_id, caption on only
    // one item. Old code handled item 1, cleared pendingInput, and item 2+
    // fell into held-media/ignored — only one file arrived, caption lost.
    // Now items are collected (short debounce in the update flow below),
    // then ALL files are sent sequentially, caption on the first media
    // that succeeds, confirmation shows the real X/Y count.
    const handleMediaReplyGroup = async (msgs, pend) => {
        const kind = pend?.kind || 'broadcast';
        // Album hishebe part gulo eksathe ele jora diye ek file.
        if (msgs.length > 1 && msgs.every(m => m.document && require('./fileParts').isPartFileName(m.document.file_name))) {
            const fp = require('./fileParts');
            try {
                const bufs = [];
                for (const m of msgs) bufs.push(await xDownload(m.document.file_id));
                const joined = fp.joinParts(bufs);
                const caption = String(msgs.find(m => String(m.caption || '').trim())?.caption || '');
                return handleMediaReply({ caption, document: { file_id: stashJoinedBuffer(joined.buffer),
                    file_name: joined.fileName, file_size: joined.buffer.length,
                    mime_type: 'application/octet-stream' } }, pend);
            } catch (e) {
                // kom part hote pare — single collector-e pathao prottekta
                let last = null;
                for (const m of msgs) last = await handleMediaReply(m, pend);
                return last;
            }
        }
        const kb = { inline_keyboard: [[{ text: '📥 Chat List', callback_data: 'inbox' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] };
        const groupCaption = String(msgs.find(m => String(m.caption || '').trim())?.caption || '').slice(0, 3000);
        const sock = deps.getSock?.();
        if (!sock?.sendMessage) {
            await send('⏳ WhatsApp এখনো connected হয়নি। একটু পরে album-টা আবার পাঠাও, chat context ধরে রাখছি।', kb);
            return 'media-group-waiting-wa';
        }
        const inbox = scopedInbox();
        const chat = pend.chatId ? inbox.getChat(pend.chatId) : null;
        const item = kind === 'inbox-reply'
            ? (inbox.get(Number(pend.index)) || chat?.messages?.find(x => x.msgId === pend.msgId) || null)
            : (kind === 'inbox-msg-reply' || kind === 'x-fwd-reply')
                ? (chat?.messages?.find(x => x.msgId === pend.msgId) || null)
                : null;
        const targetChatId = item?.chatId || chat?.chatId || pend.chatId || null;
        if (kind !== 'broadcast' && kind !== 'wa-status' && !targetChatId) {
            await send('❌ কোন chat-এ যাবে বুঝতে পারি নাই (context expire)। 📥 Chat List থেকে chat-টা আবার open করে পাঠাও।', kb);
            return 'media-group-no-chat';
        }
        if (kind !== 'broadcast') await waPending(`${msgs.length} file album`);
        const failures = [];
        const contents = []; // broadcast: prepared contents
        let sentCount = 0;
        let captionPending = Boolean(groupCaption);
        let captionAfterSent = false;
        for (let i = 0; i < msgs.length; i++) {
            const m = msgs[i];
            const found = tgMediaOf(m);
            const label = found?.media?.file_name || found?.type || 'file';
            try {
                if (!found?.media?.file_id) throw new Error('media file নাই');
                if (found.media.file_size && found.media.file_size > MAX_RESTORE_BYTES) {
                    throw new Error('20 MB-এর বেশি — Telegram bot download করতে পারে না');
                }
                if (kind === 'wa-status' && !['image', 'video', 'animation'].includes(found.type)) {
                    throw new Error('Status-এ শুধু photo/video যাবে');
                }
                const buffer = await xDownload(found.media.file_id);
                const withCaption = captionPending && ['image', 'video', 'animation', 'document'].includes(found.type);
                const content = await waMediaContent({ ...m, caption: withCaption ? groupCaption.slice(0, 1000) : '' }, found, buffer);
                delete content.__compress;
                if (kind === 'broadcast' || (kind !== 'wa-status' && kind !== 'x-fwd-reply')) { contents.push(content); sentCount++; if (withCaption) captionPending = false; continue; }
                if (kind === 'wa-status') {
                    const jids = await xStatusJids();
                    await waSendVerified(sock, 'status@broadcast', content, { broadcast: true, ...(jids.length ? { statusJidList: jids } : {}) });
                } else {
                    const quotedId = sentCount === 0 ? (item?.msgId || pend.msgId) : null;
                    try {
                        await (quotedId
                            ? waSendVerified(sock, targetChatId, content, { quoted: { key: { remoteJid: targetChatId, id: quotedId, fromMe: Boolean(item?.fromMe), ...((item?.participant || pend.participant) ? { participant: item?.participant || pend.participant } : {}) }, message: { conversation: item?.text || '' } } })
                            : waSendVerified(sock, targetChatId, content));
                    } catch (quotedErr) {
                        if (!quotedId || quotedErr.code === 'WA_ACK_TIMEOUT' || quotedErr.code === 'WA_ACK_NO_KEY') throw quotedErr;
                        await waSendVerified(sock, targetChatId, content);
                    }
                }
                sentCount++;
                if (withCaption) captionPending = false;
                if (captionPending && ['voice', 'audio', 'sticker'].includes(found.type) && targetChatId) {
                    await waSendVerified(sock, targetChatId, { text: groupCaption }); captionPending = false; captionAfterSent = true;
                }
                try { inbox.record({ chatId: targetChatId || 'status@broadcast', msgId: 'tg-' + Date.now() + '-' + i, senderName: 'Me', isGroup: chat?.isGroup ?? String(targetChatId || '').endsWith('@g.us'), fromMe: true, text: (i === 0 && groupCaption) || ('📎 ' + found.type), quote: i === 0 && (item || pend.quote) ? replyQuoteOf(item || pend.quote) : null, time: Date.now() }); } catch {}
            } catch (e) {
                failures.push(`${label}: ${e.message}`);
            }
        }
        if (kind !== 'broadcast' && kind !== 'wa-status' && kind !== 'x-fwd-reply') {
            if (!contents.length) {
                await send(`❌ Album-এর একটা file-ও তৈরি করা যায়নি (${sentCount}/${msgs.length})।\n${failures.join('\n')}`, kb);
                return 'media-group-failed';
            }
            return custbtnScreen({
                flow: 'chat', chatId: targetChatId, text: '', buttons: [], backCb: 'inbox',
                contents, mediaLabel: `📎 Album — ${contents.length}/${msgs.length} file` + (groupCaption ? ' — ' + groupCaption.slice(0, 200) : ''),
                captionAfter: captionPending ? groupCaption : '',
                quote: (item || pend.quote) ? replyQuoteOf(item || pend.quote) : null
            });
        }
        if (kind === 'broadcast') {
            if (!contents.length) {
                await send(`❌ Album-এর একটা file-ও broadcast-এর জন্য তৈরি করা যায়নি (${sentCount}/${msgs.length})।\n${failures.join('\n')}`, kb);
                return 'media-group-broadcast-failed';
            }
            pendingBroadcast = { stage: 'await-confirm', text: groupCaption, mediaContent: contents[0], mediaContents: contents,
                mediaType: 'album', captionAfter: captionPending ? groupCaption : '' };
            let count = '?';
            try { if (sock.groupFetchAllParticipating) count = Object.keys(await sock.groupFetchAllParticipating() || {}).length; } catch {}
            await send(`📢 Broadcast preview (${count} group-এ যাবে):\n\n📎 Album — ${contents.length}/${msgs.length} file${groupCaption ? '\n' + escHtml(groupCaption.slice(0, 500)) : ''}${failures.length ? '\n⚠️ যায়নি:\n' + escHtml(failures.join('\n')) : ''}\n\nPathaba?`, broadcastConfirmKb(), { flow: { step: 2, total: 2, title: 'Broadcast confirm করো', chips: { Groups: count } } });
            return 'broadcast-media-group-confirm';
        }
        if (sentCount > 0 && !failures.length) pendingInput = null; else if (failures.length) pendingInput = pend;
        const failText = failures.length ? `\n⚠️ যায়নি (${failures.length}টা):\n${escHtml(failures.join('\n'))}` : '';
        if (sentCount === 0) {
            await send(`❌ Album-এর একটা file-ও WhatsApp-এ যায়নি (0/${msgs.length})।${failText}\nContext ধরে রাখছি, আবার পাঠাও।`, kb);
            return 'media-group-failed';
        }
        await send(withReplyQuote(`✅ WhatsApp confirm দিছে — album পাঠানো হয়েছে: ${sentCount}/${msgs.length} file${groupCaption ? ' + caption' : ''}।${failText}`, item || pend.quote), kb);
        return 'media-group-sent';
    };


    // ===== Customize Button (Msk 2026-12-17 raat) =====
    // Telegram theke WhatsApp group/inbox/broadcast-e message pathanor
    // age preview screen: button chara pathano, notun link/copy button
    // jog, save kora set beche neya, chaile set save. Save data per-bot
    // alada file-e (lib/customButtons, main data/ sub data/sub-<slot>/).
    const custBtn = require('./customButtons');
    const custbtnScreen = async (draft, note = '') => {
        draft.buttons = custBtn.normalizeButtons(draft.buttons);
        pendingInput = { kind: 'custbtn-draft', draft };
        const lines = [
            draft.flow === 'broadcast' ? '📢 Broadcast — Button সাজাও' : '💬 Message — Button সাজাও',
            '',
            draft.mediaLabel ? `📎 ${draft.mediaLabel}` : escHtml(String(draft.text || '').slice(0, 800)),
            '',
            draft.buttons.length
                ? '🔘 Button (' + draft.buttons.length + '/' + custBtn.MAX_BUTTONS + '):\n' +
                  draft.buttons.map((b, i) => `${i + 1}. ${custBtn.buttonLabel(b)} — ${escHtml(b.url || b.copyCode)}`).join('\n')
                : '🔘 এখনো button নাই — চাইলে যোগ করো, না চাইলে সরাসরি পাঠাও।',
            ...(note ? ['', note] : [])
        ];
        const rows = [
            [{ text: draft.buttons.length ? '✅ Button সহ পাঠাও' : '✅ Button ছাড়াই পাঠাও', callback_data: 'custbtn:send', style: 'success' }],
            [{ text: '🔗 Link Button যোগ', callback_data: 'custbtn:addlink', style: 'primary' },
             { text: '📋 Copy Button যোগ', callback_data: 'custbtn:addcopy', style: 'primary' }],
            [{ text: '💾 Save করা Button', callback_data: 'custbtn:saved' },
             ...(draft.buttons.length ? [{ text: '💾 এই set Save করো', callback_data: 'custbtn:save' }] : [])]
        ];
        draft.buttons.forEach((b, i) => rows.push([
            { text: `🗑️ ${i + 1}. ${custBtn.buttonLabel(b)}`.slice(0, 50), callback_data: 'custbtn:remove:' + i, style: 'danger' }]));
        rows.push([{ text: '❌ Cancel', callback_data: draft.backCb || 'menu', style: 'danger' }]);
        await send(lines.join('\n'), { inline_keyboard: rows }, { rich: true });
        return 'custbtn-screen';
    };
    const custbtnSendDraft = async (draft) => {
        if (draft.flow === 'broadcast') {
            if (!pendingBroadcast || pendingBroadcast.stage !== 'await-confirm') {
                await send('❌ Broadcast preview expire হয়েছে, আবার Broadcast থেকে শুরু করো।', mainKeyboard());
                return 'custbtn-broadcast-expired';
            }
            pendingBroadcast = { ...pendingBroadcast, buttons: custBtn.normalizeButtons(draft.buttons) };
            pendingInput = null;
            return handleAction('broadcast_yes');
        }
        const sock = deps.getSock?.();
        if (!sock?.sendMessage) {
            await send('⏳ WhatsApp connected না, একটু পরে আবার পাঠাও tap করো। Context ধরে রাখছি।',
                { inline_keyboard: [[{ text: '✅ আবার পাঠাও', callback_data: 'custbtn:send', style: 'success' }]] });
            return 'custbtn-waiting-wa';
        }
        const quoted = draft.quoteKey
            ? { key: draft.quoteKey, message: { conversation: draft.quoteText || '' } } : null;
        try {
            await waPending('message');
            let result = null;
            if (draft.contents?.length) {
                const fails = [];
                for (const c of draft.contents) {
                    try { result = await waSendVerified(sock, draft.chatId, c); }
                    catch (e) { fails.push(`${c.fileName || 'file'}: ${e.message}`); }
                }
                if (fails.length && fails.length >= draft.contents.length) throw new Error(fails.join('\n'));
                if (fails.length) draft.partialFail = `${draft.contents.length - fails.length}/${draft.contents.length} file গেছে, যায়নি:\n${fails.join('\n')}`;
                if (draft.captionAfter) result = await waSendVerified(sock, draft.chatId, { text: draft.captionAfter });
                if (draft.buttons?.length) result = await custBtn.sendWithButtons(sock, draft.chatId, '👇', draft.buttons);
            } else if (draft.buttons?.length) {
                result = await custBtn.sendWithButtons(sock, draft.chatId, draft.text, draft.buttons, quoted);
            } else {
                result = await waSendVerified(sock, draft.chatId, { text: draft.text }, quoted ? { quoted } : undefined);
            }
            try { scopedInbox().record({ chatId: draft.chatId, msgId: result?.key?.id || ('tg-' + Date.now()), senderName: 'Me', isGroup: String(draft.chatId).endsWith('@g.us'), fromMe: true, text: draft.text || draft.mediaLabel || '📎 media', quote: draft.quote || null, time: Date.now() }); } catch {}
            pendingInput = null;
            await send(withReplyQuote('✅ WhatsApp confirm দিছে — message পাঠানো হয়েছে।' + (draft.partialFail ? '\n⚠️ ' + draft.partialFail : ''), draft.quote) +
                (draft.buttons?.length ? `\n🔘 Button: ${draft.buttons.map(b => custBtn.buttonLabel(b)).join(', ')}` : ''),
                { inline_keyboard: [[{ text: '📥 Chat List', callback_data: 'inbox' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
            return 'custbtn-sent';
        } catch (e) {
            return custbtnScreen(draft, `❌ পাঠানো confirm হয়নি: ${escHtml(e.message)}\nআবার পাঠাও tap করো।`);
        }
    };
    const custbtnAction = async (action) => {
        const draft = pendingInput?.draft || null;
        if (action === 'custbtn:open') {
            if (!pendingBroadcast || pendingBroadcast.stage !== 'await-confirm') {
                await send('❌ Broadcast preview expire হয়েছে, আবার Broadcast থেকে শুরু করো।', mainKeyboard());
                return 'custbtn-broadcast-expired';
            }
            return custbtnScreen({ flow: 'broadcast', text: pendingBroadcast.text || '',
                mediaLabel: pendingBroadcast.mediaContents?.length || pendingBroadcast.mediaContent
                    ? (pendingBroadcast.mediaType || 'media') : '',
                buttons: pendingBroadcast.buttons || [], backCb: 'broadcast' });
        }
        if (!draft) {
            await send('❌ Message context expire হয়েছে, আবার message লিখে পাঠাও।', mainKeyboard());
            return 'custbtn-expired';
        }
        if (action === 'custbtn:send') return custbtnSendDraft(draft);
        if (action === 'custbtn:addlink' || action === 'custbtn:addcopy') {
            if ((draft.buttons || []).length >= custBtn.MAX_BUTTONS) {
                return custbtnScreen(draft, `⚠️ Button limit ${custBtn.MAX_BUTTONS}ta full.`);
            }
            const isLink = action === 'custbtn:addlink';
            pendingInput = { kind: 'custbtn-input', step: isLink ? 'link-text' : 'copy-text', draft };
            await send(isLink
                ? '🔗 Link button-এর লেখাটা লিখো:\nযেমন: 🌐 Website দেখো'
                : '📋 Copy button-এর লেখাটা লিখো:\nযেমন: 📋 Number Copy করো',
                { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'custbtn:back', style: 'danger' }]] });
            return 'custbtn-add-prompt';
        }
        if (action === 'custbtn:back') return custbtnScreen(draft);
        if (action.startsWith('custbtn:remove:')) {
            draft.buttons = (draft.buttons || []).filter((_, i) => i !== Number(action.split(':')[2]));
            return custbtnScreen(draft);
        }
        if (action === 'custbtn:saved') {
            const sets = custBtn.loadSets(activeSubSlot);
            pendingInput = { kind: 'custbtn-draft', draft };
            const rows = sets.map((st, i) => [
                { text: `🔘 ${st.name} (${st.buttons.length}ta)`.slice(0, 45), callback_data: 'custbtn:use:' + i, style: 'primary' },
                { text: '🗑️', callback_data: 'custbtn:delset:' + i, style: 'danger' }]);
            rows.push([{ text: '⬅️ Back', callback_data: 'custbtn:back' }]);
            await send(sets.length
                ? '💾 Save করা button set — tap করলেই এই message-এ বসবে:'
                : '💾 এখনো save করা button set নাই।\nButton যোগ করে “এই set Save করো” tap করলেই এখানে থাকবে।',
                { inline_keyboard: rows }, { rich: true });
            return 'custbtn-saved-list';
        }
        if (action.startsWith('custbtn:use:')) {
            const set = custBtn.loadSets(activeSubSlot)[Number(action.split(':')[2])];
            if (!set) return custbtnScreen(draft, '❌ Set-টা আর নাই।');
            draft.buttons = set.buttons;
            return custbtnScreen(draft, `✅ “${escHtml(set.name)}” set বসানো হয়েছে।`);
        }
        if (action.startsWith('custbtn:delset:')) {
            const r = custBtn.deleteSet(activeSubSlot, Number(action.split(':')[2]));
            return custbtnScreen(draft, r.ok ? `🗑️ “${escHtml(r.removed.name)}” set delete হয়েছে।` : '❌ Set-টা নাই।');
        }
        if (action === 'custbtn:save') {
            if (!draft.buttons?.length) return custbtnScreen(draft, '⚠️ আগে button যোগ করো, তারপর save।');
            pendingInput = { kind: 'custbtn-input', step: 'set-name', draft };
            await send('💾 এই button set-এর একটা নাম লিখো:\nযেমন: Shop Button',
                { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'custbtn:back', style: 'danger' }]] });
            return 'custbtn-save-prompt';
        }
        return custbtnScreen(draft);
    };

    const handleAction = async (action) => {
        if (action.startsWith('custbtn:')) return custbtnAction(action);
        if (action.startsWith('aireplychat:')) {
            // AI reply card-er Chat Thread button: chatId diye thread
            // khule (list index expire holeo kaj kore).
            try {
                const targetChatId = decodeURIComponent(action.slice('aireplychat:'.length));
                const inboxMod = deps.telegramInbox || require('./telegramInbox');
                if (!inboxMod.getChat(targetChatId)) {
                    inboxMod.ensureChat({ chatId: targetChatId, isGroup: targetChatId.endsWith('@g.us') });
                }
                lastChatIds = inboxMod.listChats('all').map(c => c.chatId);
                const idx = lastChatIds.indexOf(targetChatId);
                action = idx >= 0 ? 'inboxchat:' + idx : 'inbox';
            } catch { action = 'inbox'; }
        }
        if (action === 'eph:revert') {
            // Delete this user's ephemeral screen; the original shared
            // message comes back on their screen, others never changed.
            if (ephemeralCtx?.ephemeralMessageId) {
                try {
                    await tgApi(fetchImpl, token, 'deleteEphemeralMessage', {
                        chat_id: replyChatId,
                        receiver_user_id: ephemeralCtx.receiverUserId,
                        ephemeral_message_id: ephemeralCtx.ephemeralMessageId
                    });
                    return 'ephemeral-revert';
                } catch (e) {
                    console.warn('[TG CONTROL] deleteEphemeralMessage failed:', e.message);
                }
            }
            await send('↩️ Revert করা গেলো না, menu থেকে আবার try করো.', homeKb());
            return 'ephemeral-revert-failed';
        }
        if (action === 'nav:back') {
            if (['restore-file','restore-confirm','full-restore-file','full-restore-key','full-restore-confirm','my-restore-file','my-restore-key','my-restore-confirm'].includes(pendingInput?.kind)) pendingInput = null;
            // One Back = previous DISTINCT screen: skip any same-screen
            // states left in the stack (toggle refreshes / old sessions).
            // Complete screen-er Back = fresh list render (snapshot
            // stale, notun add dekha jabe na) — explicit target thakle.
            if (navCurrent?.backTarget && /^(✅|🎉|🛒|🛍️)/.test(String(navCurrent.text || '').trim()) && /হয়েছে|সম্পন্ন/.test(String(navCurrent.text || ''))) {
                return handleAction(navCurrent.backTarget);
            }
            let prev = navStack.pop();
            while (prev && ((navCurrent && prev.sig && prev.sig === navCurrent.sig) || prev.isPrompt)) prev = navStack.pop();
            if (!prev || (isRootKeyboard(prev.keyboard) && navCurrent?.parentTarget)) {
                // History nai (restart/old message) ba ager screen
                // sudhu main menu — screen je category list theke
                // asche sekhanei Back jabe, soja main list-e na
                // (Msk 2026-12-17 Shadow Admin/Payment Verify).
                const bt = navCurrent?.backTarget;
                if (bt && bt !== 'menu') return handleAction(bt);
                const pt = navCurrent?.parentTarget;
                if (pt) { navCurrent = prev || null; return handleAction(pt); }
                if (!prev) return handleAction('menu');
            }
            activeSubSlot = prev.activeSubSlot ?? null;
            await send(prev.text, prev.keyboard, { fromBack: true, richHtml: prev.richHtml || null });
            return 'nav-back';
        }
        if (role === 'guest' && !isGuestActionAllowed(action)) {
            // Nijer pending pairing-er Resend/Edit guest holeo cholbe —
            // tracked pairing message nijer chat-e thaklei claim hobe.
            const guestPairSlot = guestOwnPairingSlot(action, auth.senderId, deps.subAdmins || getSubAdmins(), subPairState());
            if (!guestPairSlot) {
                console.warn(`[TG CONTROL] 🔒 Guest tried locked action: ${action}`);
                await send('🔒 এই option-টা তোমার জন্য না। নিজের Bot add করে শুধু সেটাই control করতে পারবা।', homeKb());
                return 'guest-denied';
            }
            bindOwnSlot(guestPairSlot);
        }
        if (role === 'sub' && !(action.startsWith('tgbroadcast') && canTgBroadcast()) && !isSubAdminActionAllowed(action, ownedSlots)) {
            console.warn(`[TG CONTROL] 🔒 Sub-Bot owner (slots ${ownedSlots.join(',')}) tried locked action: ${action}`);
            await send('🔒 এই option-টা শুধু Bot Owner/Admin-এর জন্য, অথবা অন্য কারো Bot-এর। তুমি শুধু নিজের Bot control করতে পারবা।', homeKb());
            return 'sub-admin-denied';
        }
        // Owner/Admin alada (Msk 2026-12-14): Bot Admin Owner command
        // dekhteo parbe na, purano button/callback tap dileo cholbe na.
        if (role === 'main' && !isOwner && isOwnerOnlyAction(action)) {
            console.warn(`[TG CONTROL] 🔒 Bot Admin tried Owner-only action: ${action}`);
            pendingInput = null; pendingBroadcast = null;
            await send('🔒 এই command-ta শুধু Bot Owner-এর জন্য.', homeKb());
            return 'owner-only-denied';
        }
        // Silent ON gate: WhatsApp-dependent Telegram action cholbe na
        // (bot WhatsApp-e kichui pathabe/respond korbe na). Status/
        // Backup/Help/power screen cholbe — ON ekhan thekei hobe.
        {
            const sg0 = require('./sessionGate');
            const silentSettingsAction = /^(gtoggles|gactpick)(:|$)/.test(action) || /^(gp|gf):/.test(action) || /^(ngact|ga2):/.test(action);
            if (sg0.isWhatsAppDependent(action) && !action.startsWith('help') && !silentSettingsAction) {
                const slot0 = action.startsWith('subctx:') ? Number(action.split(':')[1]) : activeSubSlot;
                let silent = false;
                try { silent = slot0
                    ? (deps.subBots || require('./subBots')).getSubBotMode?.(slot0) === 'silent'
                    : require('./mainBotPower').isSilent(); } catch {}
                if (silent) {
                    pendingInput = null; pendingBroadcast = null;
                    const onBtn = slot0
                        ? { text: '🟢 Bot ON করো', callback_data: 'subpower:' + slot0 + ':on', style: 'success' }
                        : { text: '🟢 Main Bot ON করো', callback_data: 'mainpower:on', style: 'success' };
                    await send(role === 'main'
                        ? '🔇 Bot Silent ON আছে — normal user/sudo-র জন্য silence, শুধু Bot Owner WhatsApp-এ নিজের command use করতে পারবে. এই action এখন চলবে না, Normal করতে ON চাপ দাও.'
                        : '🔇 তোমার Bot Silent ON আছে — normal user-এর জন্য silence, শুধু তুমি (Bot-এর মালিক) নিজের command use করতে পারবা. এই action এখন চলবে না, Normal করতে ON চাপ দাও.',
                        { inline_keyboard: [[onBtn, { text: '📊 Status', callback_data: 'status' }], [{ text: '🏠 Main Menu', callback_data: 'menu' }]] });
                    return 'silent-mode-gate';
                }
            }
        }
        // Session gate (Msk 2026-12-13 15:30): session/pairing na thakle
        // WhatsApp-dependent command cholbe na — pairing korte bolbe.
        // Safe screens (Status/Logs/Backup/Menu/Pair/Sub-Bots) cholbe.
        {
            const sg = require('./sessionGate');
            if (sg.isWhatsAppDependent(action)) {
                const slotForGate = action.startsWith('subctx:') ? Number(action.split(':')[1]) : activeSubSlot;
                const sessDir = slotForGate ? path.join(ROOT, 'session-sub' + slotForGate) : path.join(ROOT, 'session');
                let gateSock = null;
                try { gateSock = slotForGate ? (deps.subBots || require('./subBots')).getSubBotSocket?.(slotForGate) : deps.getSock?.(); } catch {}
                if (!sg.isAuthenticated(gateSock, sessDir)) {
                    pendingInput = null; pendingBroadcast = null;
                    // Main Bot OFF is not a pairing problem: show ON button.
                    let mainOff = false;
                    try { mainOff = !slotForGate && !require('./mainBotPower').isEnabled(); } catch {}
                    if (mainOff) {
                        await send('🔴 Main Bot OFF আছে — WhatsApp command এখন চলবে না. Session preserve আছে, ON করলেই re-pair ছাড়া reconnect হবে.',
                            { inline_keyboard: [[{ text: '🟢 Main Bot ON করো', callback_data: 'mainpower:on', style: 'success' }, { text: '📊 Status', callback_data: 'status' }], [{ text: '🏠 Main Menu', callback_data: 'menu' }]] });
                        return 'main-power-off-gate';
                    }
                    if (require('./noticeThrottle').shouldSend(sg.pairingPromptText())) await send(sg.pairingPromptText(), sg.pairingPromptKeyboard());
                    return 'session-gate';
                }
            }
        }
        if (action === 'noslot') {
            if (role !== 'main') { await send('🚫 জায়গা খালি নাই — এখন নতুন Bot pair করা যাচ্ছে না. কিছুক্ষণ পরে আবার try করো.', homeKb()); return 'no-slot'; }
            let info = '';
            try { const ri = (deps.subBots || require('./subBots')).ramInfo(); info = `\nSlot used: ${ri.current}/${ri.maxSubBots} (RAM ${ri.usedMb}MB/${ri.limitMb}MB)`; } catch {}
            await send(`🚫 জায়গা খালি নাই (No slot available).${info}\nServer RAM limit full, এখন নতুন Sub-Bot pairing start করা যাবে না. কোনো slot খালি হলে আবার try করো.`, homeKb());
            return 'no-slot';
        }
        if (action === 'sublimit') {
            await send(userLimitText(myUserLimit()), homeKb());
            return 'subbot-user-limit';
        }
        // Owner 3 mode (Msk 2026-12-15): Admin Mode = Main Bot full
        // control, Sub-Bot Mode = sob sub-bot normal user-er moto view,
        // Normal User Mode = normal user ja dekhe thik tai. Shudhu owner.
        if (action.startsWith('ownmode:')) {
            if (!isOwner) return handleAction('menu');
            const mode = action.split(':')[1];
            if (mode === 'restore') {
                pendingInput = { kind: 'my-restore-file', slot: null, guestRestore: true, at: Date.now() };
                await send('♻️ আমার Bot Restore\n\n📁 Backup file-টা এই chat-এ Document হিসেবে পাঠাও।\nসব format চলবে: .bin / .json.gz / .json / .gz / .zip — .bin হলে key লাগবে।\n• অন্য কারো backup restore হবে না, Main Bot-এ কিছু হবে না', { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'ownmode:normal', style: 'danger' }]] });
                return 'ownmode-restore';
            }
            if (['admin', 'normal', 'sub'].includes(mode)) setOwnerViewMode(mode);
            if (mode === 'admin') return handleAction('menu');
            if (mode === 'normalhelp') return handleAction('help');
            const modeRow = [{ text: '👑 Admin Mode', callback_data: 'ownmode:admin' }, { text: '🤖 Sub-Bot Mode', callback_data: 'ownmode:sub' }, { text: '👤 Normal User Mode', callback_data: 'ownmode:normal' }];
            if (mode === 'normal') {
                await send('🌸 Mahiru-তে welcome!\n\nTumi এখানে নিজের WhatsApp number দিয়ে নিজের Bot pair করতে পারবা. যে Bot tumi pair করবা, শুধু tumi-ই seta দেখতে/control করতে পারবা.', { inline_keyboard: [
                    [addSubBotButton('➕ আমার Bot add করো')],
                    [{ text: '🤖 আমার Bot List', callback_data: 'subbots' }, { text: '❓ Help', callback_data: 'ownmode:normalhelp' }],
                    modeRow] });
                return 'ownmode-normal';
            }
            let live = [];
            try { live = (deps.subBots || require('./subBots')).listSubBots().filter(b => b.status !== 'empty'); } catch {}
            await send(live.length ? '🤖 আমার Bot List — তোমার Bot-গুলো এখানে আছে:' : '🤖 এখনো কোনো Bot pair করা নাই.', { inline_keyboard: [
                ...live.map(b => [{ text: `🎛️ আমার Bot Control (${b.slot})`, callback_data: 'subctx:' + b.slot + ':menu' }]),
                [addSubBotButton('➕ আমার Bot add করো')],
                [{ text: '🤖 আমার Bot List', callback_data: 'subbots' }, { text: '❓ Help', callback_data: 'guesthelp' }],
                modeRow] });
            return 'ownmode-sub';
        }
        if (role !== 'main' && (action === 'guestmenu' || action === 'menu')) {
            const live = role === 'sub' ? myLiveSlots() : [];
            if (role === 'sub' && action === 'menu' && live.length === 1) return handleAction('subctx:' + live[0] + ':menu');
            await send(role === 'guest' || !live.length
                ? '🌸 Mahiru-তে welcome!\n\nTumi এখানে নিজের WhatsApp number দিয়ে নিজের Bot pair করতে পারবা. যে Bot tumi pair করবা, শুধু tumi-ই seta দেখতে/control করতে পারবা.'
                : '🤖 আমার Bot List — তোমার Bot-গুলো এখানে আছে:', { inline_keyboard: [
                ...(role === 'sub' ? live.map(slot => [{ text: '🎛️ আমার Bot Control', callback_data: 'subctx:' + slot + ':menu' }]) : []),
                [addSubBotButton()],
                // Msk 2026-12-14 18:44: normal user-er /start screen-e
                // bot login na thakle niche Restore button thakbe na.
                // /restore command + onno jaygar restore flow ager motoi.
                [{ text: '🤖 আমার Bot List', callback_data: 'subbots' }, { text: '❓ Help', callback_data: 'guesthelp' }]] });
            return 'guest-menu';
        }
        if (action === 'guesthelp') action = 'help';
        // Help (Msk 2026-12-14/16, video style): heading +
        // category heading + ⌄ dropdown row click-e expand,
        // ekta khulle baki bondho, ghor/table EN/BN. Help-e
        // KONO button nai — category button-o na, Next/Prev-o
        // na; EK message-ei sob dropdown (Msk 2026-12-16),
        // shudhu sheshe Back/Main Menu footer.
        // Role filter: normal user admin/owner/Main-Sub kichui
        // dekhbe na; owner Normal/Sub-Bot Mode-eo guest Help-i.
        if (action === 'help' || action.startsWith('help:')) {
            const vm = isOwner ? getOwnerViewMode() : 'admin';
            const helpRole = isOwner && vm !== 'admin' ? 'guest'
                : isOwner ? 'owner' : role === 'main' ? 'admin' : auth.allSubs ? 'subadmin' : role;
            // Purano help:cat:/help:page: button tap holeo ekhon
            // puro Help-i dropdown scroll-e asbe (button nai).
            const chunks = require('./telegramHelp').helpChunks(helpRole, helpTgCats());
            const footer = { inline_keyboard: [[
                { text: '⬅️ Back', callback_data: 'nav:back' },
                { text: '🏠 Main Menu', callback_data: isOwner && vm !== 'admin' ? 'ownmode:' + vm : 'menu' }]] };
            for (let i = 0; i < chunks.length; i++) {
                const last = i === chunks.length - 1;
                await send(chunks[i].text, last ? footer : null,
                    { noNavFooter: true, richHtml: chunks[i].html, ...(i ? { fresh: true } : {}) });
            }
            return 'help-screen';
        }
        if (action.startsWith('subctx:')) {
            const [, slotRaw, target] = action.split(':');
            const slot = Number(slotRaw);
            const subBots = deps.subBots || require('./subBots');
            const b = subBots.listSubBots().find(x => x.slot === slot);
            if (!b || b.status === 'empty') {
                activeSubSlot = null;
                if (role !== 'main') {
                    await send('🤖 তোমার Bot এখনো pair করা নাই.\n\nনিচের button-এ tap করে নিজের WhatsApp number দাও, pairing code পাবা. Code-ta WhatsApp > Linked Devices > Link with phone number-এ দিলেই Bot connect হবে — শুধু তোমার-ই থাকবে.',
                        { inline_keyboard: [[addSubBotButton('➕ আমার Bot Pair করো')], [{ text: '❓ Help', callback_data: 'guesthelp' }, { text: '🏠 Menu', callback_data: 'guestmenu' }]] });
                    return 'subctx-empty-pair';
                }
                await send(`🤖 ${subLabel(slot)} নাই / pair করা নাই.`, { inline_keyboard: [[{ text: '⬅️ Back to Sub-Bots', callback_data: 'subbots' }]] }); return 'subctx-empty';
            }
            activeSubSlot = slot;
            if (b.status === 'off' && target && target !== 'menu' && target !== 'sudo' && target !== 'tempadmin') {
                await send(`🔴 ${subLabel(slot)} OFF আছে. আগে ON করো, তারপর এই control কাজ করবে. Session/ID preserve আছে.`, subManageKeyboard(slot));
                return 'subctx-off';
            }
            if (target === 'menu' || !target) {
                const pr = await resolvePerson({ phone: b.number || '', name: b.name || '' });
                // Disconnected/logged-out -> /start-ei pairing bolbe
                // (Msk 2026-12-14 17:57); Silent/Full OFF-e na.
                const subPairRow = subNeedsPairing(b) ? [[
                    { text: role === 'sub' ? '🔑 আমার Bot Pair করো' : `🔑 ${subLabel(slot)} Pair`, callback_data: 'subpairmode:' + slot, style: 'success' },
                    { text: '🔁 Reconnect', callback_data: 'subrestart:' + slot }]] : [];
                const subStatusText = buildStartSubStatusText(b, personText(pr?.name || b.name, pr?.phone || b.number), isOwner);
                const subStartText = subNeedsPairing(b)
                    ? withPairingPrompt(subStatusText, pairingPromptSub(role === 'sub' ? 'তোমার Bot' : subLabel(slot)))
                    : subStatusText;
                await send(subStartText, { inline_keyboard: [
                    ...subPairRow,
                    ...subHomeKeyboard(slot, role === 'sub').inline_keyboard] });
                return 'subctx-menu';
            }
            if (target && target.startsWith('cat-')) {
                const sc = subCatKeyboard(slot, role === 'sub', target.slice(4));
                if (!sc) return handleAction('subctx:' + slot + ':menu');
                await send(`${role === 'sub' ? 'আমার Bot' : subLabel(slot)} — ${sc.title}`, sc.keyboard);
                return 'subctx-' + target;
            }
            const map = { inbox: 'inbox', groups: 'groups', wa: 'wa', broadcast: 'broadcast', profile: 'wacat:profile', toggles: 'toggles', mode: 'mode', extra: 'x:menu', giveaway: 'giveaway', apkdl: 'apkdl', reports: 'reports', errdoctor: 'errdoctor', postsajano: 'postsajano', logdoctor: 'logdoctor', srvstatus: 'srvstatus', learn: 'learn', payments: 'payments', custnotes: 'custnotes', shadowadmin: 'shadowadmin', shop: 'shop', fedban: 'fedban', chanwa: 'chanwa' };
            return handleAction(target === 'sudo' ? 'subsudo:' + slot : target === 'tempadmin' ? 'subtemp:' + slot : (map[target] || 'subctx:' + slot + ':menu'));
        }
        if (action === 'menu' || action === 'subbots') activeSubSlot = null;
        if (action.startsWith('x:') || action.startsWith('fwd:') || action.startsWith('fwdpreset:')) { const r = await withActiveBotScope(() => handleExtra(action)); if (r) return r; }
        if (action === 'menu' || action === 'statuscollapse') {
            pendingBroadcast = null; pendingInput = null;
            let startText = await buildStartStatusText(deps.getSock, deps.subBots, isOwner);
            let startKb = mainKeyboard();
            // Disconnected/logged-out bot -> /start-ei pairing bolbe,
            // Pair button sobar upore (Msk 2026-12-14 17:57). Main
            // pairing owner-only, tai Bot Admin button pabe na,
            // shudhu prompt line dekhbe.
            const promptRows = [];
            if (mainNeedsPairing(deps.getSock?.())) {
                startText = withPairingPrompt(startText, PAIRING_PROMPT_MAIN);
                if (isOwner) promptRows.push([{ text: '🔑 Pair করো', callback_data: 'pair', style: 'success' }]);
            }
            try {
                for (const b of (deps.subBots || require('./subBots')).listSubBots()) {
                    if (!subNeedsPairing(b)) continue;
                    startText = withPairingPrompt(startText, pairingPromptSub(subLabel(b.slot)));
                    promptRows.push([
                        { text: `🔑 ${subLabel(b.slot)} Pair`, callback_data: 'subpairmode:' + b.slot, style: 'success' },
                        { text: '🔁 Reconnect', callback_data: 'subrestart:' + b.slot }]);
                }
            } catch {}
            for (const row of promptRows.reverse()) startKb = withTopRow(startKb, row);
            if (isOwner) startKb = withTopRow(startKb, [{ text: '👑 Admin Mode ✅', callback_data: 'ownmode:admin', style: 'primary' }, { text: '🤖 Sub-Bot Mode', callback_data: 'ownmode:sub' }, { text: '👤 Normal User Mode', callback_data: 'ownmode:normal' }]);
            await send(startText, startKb); return 'menu';
        }
        if (action.startsWith('mcat:') || action.startsWith('wacat:') || action.startsWith('toolcat:') || action.startsWith('owncat:')) {
            const [prefix, id] = [action.split(':')[0], action.split(':')[1]];
            const map = { mcat: [MAIN_CATS, '🏠 Main Menu', 'menu', '🏠 Main Menu'], wacat: [WA_CATS, '⬅️ WA Control', 'wa', '📱 WA Control'], toolcat: [TOOLS_CATS, '⬅️ More Tools', 'tools', '🛠️ More Tools'], owncat: [OWNER_CATS, '⬅️ Owner Commands', 'owner', '👑 Owner Commands'] };
            const [cats, backText, backData, title] = map[prefix];
            const cat = cats.find(c => c[0] === id);
            if (!cat) { await send(await buildStartStatusText(deps.getSock, deps.subBots, isOwner), mainKeyboard()); return 'cat-expired'; }
            await send(`${title} — ${cat[1]}`, categoryCommandsKeyboard(cat, backText, backData));
            return prefix + '-' + id;
        }
        if (action === 'statusfull') { await send(await buildStatusText(deps.getSock, deps.subBots, isOwner), mainKeyboard(), { richOpen: true }); return 'statusfull'; }
        if (action.startsWith('substatusfull:')) { const slot = Number(action.split(':')[1]); const b = (deps.subBots || require('./subBots')).listSubBots().find(x => x.slot === slot) || { slot }; const pr = await resolvePerson({ phone: b.number || '', name: b.name || '' }); await send(buildSubStatusText(b, personText(pr?.name || b.name, pr?.phone || b.number), isOwner), { inline_keyboard: [[{ text: '⬅️ Back to Sub-Bots', callback_data: 'subbots' }, { text: '🏠 Main Bot Menu', callback_data: 'menu' }]] }, { richOpen: true }); return 'substatusfull'; }
        if (action === 'status' || action === 'details') { await send(activeSubSlot ? buildSubStatusText((deps.subBots || require('./subBots')).listSubBots().find(x => x.slot === activeSubSlot) || { slot: activeSubSlot }, null, isOwner) : await buildStatusText(deps.getSock, deps.subBots, isOwner), activeSubSlot ? subHomeKeyboard(activeSubSlot, role === 'sub') : mainKeyboard(), { richOpen: true }); return action; }
        if (action === 'ping') {
            const t0 = Date.now();
            let tgMs = null;
            try { await tgApi(fetchImpl, token, 'getMe', {}); tgMs = Date.now() - t0; } catch {}
            const sock = deps.getSock?.();
            let waMs = null;
            if (sock?.query) {
                const w0 = Date.now();
                try {
                    await Promise.race([
                        sock.query({ tag: 'iq', attrs: { to: 's.whatsapp.net', type: 'get', xmlns: 'w:p' }, content: [{ tag: 'ping', attrs: {} }] }),
                        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 5000))
                    ]);
                    waMs = Date.now() - w0;
                } catch {}
            }
            const lines = ['🏓 Pong!', `📡 Ping: ${tgMs !== null ? tgMs + ' ms' : 'measure করা যায়নি'} (Telegram API round-trip)`];
            if (waMs !== null) lines.push(`💬 WhatsApp socket ping: ${waMs} ms`);
            else lines.push(botLineForViewer(activeSubSlot ? subLabel(activeSubSlot) : 'Main Bot', sock));
            lines.push(`⏱️ Uptime: ${fmtUptime(process.uptime())}`);
            await send(lines.join('\n'), { inline_keyboard: [
                [{ text: '🏓 Re-Ping', callback_data: 'ping' }, { text: '📊 Status', callback_data: 'status' }],
                [{ text: '⬅️ Main Menu', callback_data: 'menu' }]] }, { rich: true });
            return 'ping';
        }
        if (action === 'giveaway' || action.startsWith('giveaway:')) {
            // 🎁 Giveaway Telegram control (Msk 2026-12-15): group select
            // serial, prize/time/winner count input, start, join list,
            // end/winner, cancel. Sub owner nijer bot-er group-ei parbe
            // (sock + data scope activeSubSlot onujayi), guest parbe na.
            const gf = require('./groupFeatures5');
            const gaCmd = require('../commands/groupFeatures5');
            const gaKb = (rows) => ({ inline_keyboard: rows });
            const homeData = activeSubSlot ? 'subctx:' + activeSubSlot + ':menu' : 'menu';
            const backHome = [{ text: '⬅️ Back', callback_data: 'giveaway' }, { text: '🏠 Main Menu', callback_data: homeData }];
            const gaCfg = (jid) => withActiveBotScope(() => gf.getCfg(jid));
            const gaPicker = async (page) => {
                try { withActiveBotScope(() => gaCmd.rearmGiveawayTimers(deps.getSock?.())); } catch {}
                const sock = deps.getSock?.();
                if (!sock?.groupFetchAllParticipating) {
                    await send('🎁 WhatsApp connected না — group list আনা যায়নি.', gaKb([backHome]));
                    return 'giveaway-no-sock';
                }
                let groups = [];
                try {
                    const all = await Promise.race([sock.groupFetchAllParticipating(),
                        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]) || {};
                    groups = Object.entries(all).map(([jid, g]) => ({ jid, subject: g?.subject || 'Group' }))
                        .sort((a, b) => a.subject.localeCompare(b.subject));
                } catch {
                    await send('🎁 Groups list আনা যায়নি (timeout).', gaKb([backHome]));
                    return 'giveaway-groups-failed';
                }
                lastWaGroups = groups;
                const PAGE = 10, slice = groups.slice(page * PAGE, page * PAGE + PAGE);
                const lines = ['🎁 Giveaway', '', 'কোন group-এ Giveaway চালাবা?'];
                slice.forEach((g, i) => {
                    const ga = gaCfg(g.jid).giveaway;
                    lines.push(`${page * PAGE + i + 1}. 👥 ${g.subject}${ga?.open ? ` — 🎁 চলতাছে (${Object.keys(ga.entries).length} entry)` : ''}`);
                });
                if (!groups.length) lines.push('কোনো group নাই।');
                const rows = [];
                for (let i = 0; i < slice.length; i += 2)
                    rows.push(slice.slice(i, i + 2).map((g, j) => ({
                        text: truncateGraphemes(`${page * PAGE + i + j + 1}. 👥 ${g.subject}`, 60),
                        callback_data: 'giveaway:group:' + (page * PAGE + i + j),
                        style: ((i / 2) + j) % 2 ? 'success' : 'primary' })));
                const nav = [];
                if (page > 0) nav.push({ text: '⬅️ Prev', callback_data: 'giveaway:groups:' + (page - 1) });
                if ((page + 1) * PAGE < groups.length) nav.push({ text: 'Next ➡️', callback_data: 'giveaway:groups:' + (page + 1) });
                if (nav.length) rows.push(nav);
                rows.push([{ text: '⬅️ Back', callback_data: homeData }, { text: '🏠 Main Menu', callback_data: homeData }]);
                await send(lines.join('\n'), gaKb(rows), { rich: true });
                return 'giveaway-picker';
            };
            const gaDetail = async (idx) => {
                const g = lastWaGroups[idx];
                if (!g) return gaPicker(0);
                const ga = gaCfg(g.jid).giveaway;
                const lines = ['🎁 Giveaway', `👥 ${g.subject}`, ''];
                if (ga?.open) {
                    lines.push('• Status: 🟢 চলতাছে', `• Prize: ${ga.prize}`,
                        `• Winner: ${ga.winnerCount || 1} জন`,
                        `• Entry: ${Object.keys(ga.entries).length} জন`,
                        ga.endsAt ? `• শেষ: ${formatDhaka(new Date(ga.endsAt))}` : '• শেষ: Admin end করলে');
                } else if (ga?.winners?.length) {
                    lines.push('• Status: শেষ', `• Prize: ${ga.prize}`,
                        `• Winner: ${ga.winners.length} জন`, `• মোট entry: ${Object.keys(ga.entries).length} জন`);
                } else lines.push('• Status: 🔴 এখন কোনো Giveaway নাই');
                lines.push('', 'Group-এ 🎁 Join option tap করলেই join হইবো, message/reply যাবে না।');
                const rows = [];
                if (ga?.open) {
                    rows.push([{ text: '👥 Join List', callback_data: 'giveaway:list:' + idx, style: 'primary' },
                        { text: '🏆 End / Winner', callback_data: 'giveaway:end:' + idx, style: 'success' }]);
                    rows.push([{ text: '✏️ Winner সংখ্যা', callback_data: 'giveaway:winners:' + idx, style: 'primary' },
                        { text: '❌ Cancel Giveaway', callback_data: 'giveaway:cancel:' + idx, style: 'danger' }]);
                } else {
                    rows.push([{ text: '🎁 নতুন Giveaway Start', callback_data: 'giveaway:start:' + idx, style: 'success' }]);
                    rows.push([{ text: '🗄️ Prize Vault', callback_data: 'giveaway:vault:' + idx, style: 'primary' }]);
                    if (ga?.winners?.length) rows.push([{ text: '👥 Join List', callback_data: 'giveaway:list:' + idx, style: 'primary' }]);
                }
                rows.push(backHome);
                await send(lines.join('\n'), gaKb(rows), { rich: true });
                return 'giveaway-detail';
            };
            if (action === 'giveaway') return gaPicker(0);
            if (action.startsWith('giveaway:groups:'))
                return gaPicker(Math.max(0, Number(action.split(':')[2]) || 0));
            const gaIdx = Number(action.split(':')[2]);
            const gaGroup = lastWaGroups[gaIdx];
            if (action.startsWith('giveaway:group:')) return gaDetail(gaIdx);
            if (!gaGroup) return gaPicker(0);
            if (action.startsWith('giveaway:vault:') || action.startsWith('giveaway:vaultdel:') ||
                action.startsWith('giveaway:vaultadd:')) {
                const gf2 = require('./groupFeatures5');
                if (action.startsWith('giveaway:vaultdel:')) {
                    const delId = action.split(':')[3];
                    withActiveBotScope(() => gf2.deletePrize(delId));
                }
                if (action.startsWith('giveaway:vaultadd:')) {
                    pendingInput = { kind: 'giveaway-vault-name', groupIdx: gaIdx };
                    await send('🗄️ Prize-এর নাম লিখো:', gaKb([
                        [{ text: '❌ Cancel', callback_data: 'giveaway:vault:' + gaIdx, style: 'danger' }]]));
                    return 'giveaway-vault-name-prompt';
                }
                const list = withActiveBotScope(() => gf2.listPrizes());
                const lines = ['🗄️ Prize Vault', 'Winner হইলে prize private-এ যাবে, group-এ না।', ''];
                list.forEach((it, i) => lines.push(`${i + 1}. ${it.name} (${it.type === 'file' ? '📎 ' + (it.fileName || 'file') : it.type})`));
                if (!list.length) lines.push('খালি — Add করে text/link/file রাইখা দাও।');
                const rows = [[{ text: '➕ Prize Add', callback_data: 'giveaway:vaultadd:' + gaIdx, style: 'success' }]];
                list.forEach((it, i) => rows.push([{ text: `🗑️ ${i + 1}. ${it.name}`.slice(0, 60),
                    callback_data: 'giveaway:vaultdel:' + gaIdx + ':' + it.id, style: 'danger' }]));
                rows.push([{ text: '⬅️ Back', callback_data: 'giveaway:group:' + gaIdx },
                    { text: '🏠 Main Menu', callback_data: homeData }]);
                await send(lines.join('\n'), gaKb(rows), { rich: true });
                return 'giveaway-vault';
            }
            if (action.startsWith('giveaway:selprize:')) {
                const pend = pendingInput;
                if (!pend || pend.kind !== 'giveaway-select') return gaDetail(gaIdx);
                const sel = action.split(':')[3];
                const list = withActiveBotScope(() => require('./groupFeatures5').listPrizes());
                const item = sel === 'none' ? null : list.find(x => x.id === sel) || null;
                if (sel !== 'none' && !item) { await send('🎁 ওই prize আর Vault-এ নাই — আবার select করো।', gaKb([backHome])); return 'giveaway-prize-gone'; }
                pendingInput = null;
                const sock = deps.getSock?.();
                if (!sock) { await send('🎁 WhatsApp connected না — Giveaway start হয়নি.', gaKb([backHome])); return 'giveaway-no-sock'; }
                const started = await withActiveBotScope(() => gaCmd.startGiveaway(sock, pend.groupJid,
                    pend.prize, pend.mins || 0, 'telegram:' + auth.senderId, null,
                    pend.winners || 1, item?.id || ''));
                if (started?.alreadyOpen) { await send('🎁 একটা Giveaway already চলতাছে — আগে End/Cancel করো, entry হারাইবো না।', gaKb([backHome])); return 'giveaway-already-open'; }
                await send(['🎁 Giveaway start হয়েছে', `👥 ${pend.groupName}`,
                    `• Prize: ${pend.prize}`, `• Winner: ${pend.winners || 1} জন`,
                    item ? `• Prize Vault: ${item.name} (winner private-এ পাবে)` : '• Prize Vault: নাই',
                    '', 'Group-এ 🎁 Join option tap করলেই join, message যাবে না।'].join('\n'),
                    gaKb([[{ text: '🎁 Giveaway', callback_data: 'giveaway:group:' + gaIdx, style: 'primary' },
                        { text: '🏠 Main Menu', callback_data: homeData }]]), { rich: true });
                return 'giveaway-started';
            }
            if (action.startsWith('giveaway:start:')) {
                if (gaCfg(gaGroup.jid).giveaway?.open) return gaDetail(gaIdx);
                pendingInput = { kind: 'giveaway-prize', groupIdx: gaIdx, groupJid: gaGroup.jid, groupName: gaGroup.subject };
                await send(`🎁 ${gaGroup.subject}\nPrize কি, লিখো (যেমন: 100MB)\nবা file/media পাঠাও — Vault-এ add হয়ে ওইটাই prize হইবো, group-এ যাবে না।`,
                    gaKb([[{ text: '❌ Cancel', callback_data: 'giveaway:group:' + gaIdx, style: 'danger' }]]));
                return 'giveaway-prize-prompt';
            }
            if (action.startsWith('giveaway:winners:')) {
                pendingInput = { kind: 'giveaway-winners', groupIdx: gaIdx, groupJid: gaGroup.jid, groupName: gaGroup.subject };
                await send(`🏆 Winner কয়জন হইবো? Number লিখো (এখন: ${gaCfg(gaGroup.jid).giveaway?.winnerCount || 1}):`,
                    gaKb([[{ text: '❌ Cancel', callback_data: 'giveaway:group:' + gaIdx, style: 'danger' }]]));
                return 'giveaway-winners-prompt';
            }
            if (action.startsWith('giveaway:list:')) {
                const ga = gaCfg(gaGroup.jid).giveaway;
                const names = Object.values(ga?.entries || {});
                const lines = [`🎁 Join List — ${gaGroup.subject}`, `মোট ${names.length} জন`, ''];
                names.forEach((n, i) => lines.push(`${i + 1}. ${n || 'Member'}`));
                if (!names.length) lines.push('এখনো কেউ যোগ হয়নি।');
                await send(lines.join('\n'), gaKb([
                    [{ text: '⬅️ Back', callback_data: 'giveaway:group:' + gaIdx }, { text: '🏠 Main Menu', callback_data: homeData }]]),
                    { rich: true });
                return 'giveaway-list';
            }
            if (action.startsWith('giveaway:endyes:')) {
                const sock = deps.getSock?.();
                if (!sock) { await send('🎁 WhatsApp connected না.', gaKb([backHome])); return 'giveaway-no-sock'; }
                const r = await withActiveBotScope(() => gaCmd.endGiveaway(sock, gaGroup.jid, null, { telegramReport: false }));
                const lines = r.alreadyEnded
                    ? ['🎁 এখন কোনো Giveaway চলতাছে না।', `👥 ${gaGroup.subject}`]
                    : r.out?.winners?.length
                    ? ['🎉 Giveaway শেষ — Winner group-এ announce হয়েছে', `👥 ${gaGroup.subject}`,
                        `• Prize: ${r.cfg.giveaway.prize}`, `• Winner: ${r.winnerNames.join(', ')}`,
                        `• মোট entry: ${r.out.total}`,
                        `• Prize/অভিনন্দন private-এ পাঠানো: ${r.prizeDelivered} জন${r.prizeFailed ? `, fail ${r.prizeFailed} জন ⚠️` : ''}`,
                        ...(r.prizeDeleted ? ['• Prize দেওয়া শেষ — Vault থেকে file delete হয়ে গেছে।'] : [])]
                    : ['🎁 Giveaway শেষ — কেউ যোগ হয়নি।', `👥 ${gaGroup.subject}`];
                await send(lines.join('\n'), gaKb([
                    [{ text: '🎁 Giveaway', callback_data: 'giveaway:group:' + gaIdx }, { text: '🏠 Main Menu', callback_data: homeData }]]),
                    { rich: true });
                return 'giveaway-ended';
            }
            if (action.startsWith('giveaway:end:')) {
                const ga = gaCfg(gaGroup.jid).giveaway;
                await send(`🏆 এখনই Giveaway শেষ করে ${ga?.winnerCount || 1} জন Winner announce করবা?\n👥 ${gaGroup.subject}\n• Prize: ${ga?.prize || ''}\n• Entry: ${Object.keys(ga?.entries || {}).length} জন`,
                    gaKb([[{ text: '✅ হ্যাঁ, End / Winner', callback_data: 'giveaway:endyes:' + gaIdx, style: 'success' },
                        { text: '❌ Cancel', callback_data: 'giveaway:group:' + gaIdx, style: 'danger' }]]), { rich: true });
                return 'giveaway-end-confirm';
            }
            if (action.startsWith('giveaway:cancelyes:')) {
                const sock = deps.getSock?.();
                if (sock) await withActiveBotScope(() => gaCmd.cancelGiveaway(sock, gaGroup.jid, null));
                else withActiveBotScope(() => gf.setCfg(gaGroup.jid, c => gf.giveawayCancel(c)));
                await send(`🎁 Giveaway cancel হয়েছে\n👥 ${gaGroup.subject}`, gaKb([
                    [{ text: '🎁 Giveaway', callback_data: 'giveaway:group:' + gaIdx }, { text: '🏠 Main Menu', callback_data: homeData }]]),
                    { rich: true });
                return 'giveaway-cancelled';
            }
            if (action.startsWith('giveaway:cancel:')) {
                await send(`❌ Giveaway cancel করবা? Winner announce হইবো না।\n👥 ${gaGroup.subject}`,
                    gaKb([[{ text: '✅ হ্যাঁ, Cancel', callback_data: 'giveaway:cancelyes:' + gaIdx, style: 'danger' },
                        { text: '⬅️ Back', callback_data: 'giveaway:group:' + gaIdx }]]), { rich: true });
                return 'giveaway-cancel-confirm';
            }
            return gaPicker(0);
        }

        if (action === 'apkdl' || action.startsWith('apkdl:')) {
            // 📱 APK Downloader Telegram control (Msk 2026-12-15, notun
            // rule: notun command Telegram-eo thakbe): APK-r naam likho
            // -> khuje naam/version/size card -> group bachai -> file
            // WhatsApp group-e jabe. Source naam/link dekhano hoy na.
            // Sub owner nijer bot-er group-ei parbe.
            const apkLib = require('./apkDownloader');
            const apkKb = (rows) => ({ inline_keyboard: rows });
            const homeData = activeSubSlot ? 'subctx:' + activeSubSlot + ':menu' : 'menu';
            const backHome = [{ text: '⬅️ Back', callback_data: 'apkdl' }, { text: '🏠 Main Menu', callback_data: homeData }];
            if (action === 'apkdl') {
                pendingInput = { kind: 'apk-name' };
                await send('📱 APK Downloader\n\nকোন APK লাগবে, নাম লিখো (যেমন: WhatsApp, VLC):',
                    apkKb([[{ text: '❌ Cancel', callback_data: homeData, style: 'danger' }]]), { rich: true });
                return 'apkdl-prompt';
            }
            if (action.startsWith('apkdl:groups:') || action === 'apkdl:pick') {
                const r = pendingInput?.apkResult;
                if (!r) return handleAction('apkdl');
                const sock = deps.getSock?.();
                if (!sock?.groupFetchAllParticipating) {
                    await send('📱 WhatsApp connected না — group list আনা যায়নি.', apkKb([backHome]));
                    return 'apkdl-no-sock';
                }
                let groups = [];
                try {
                    const all = await Promise.race([sock.groupFetchAllParticipating(),
                        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]) || {};
                    groups = Object.entries(all).map(([jid, g]) => ({ jid, subject: g?.subject || 'Group' }))
                        .sort((a, b) => a.subject.localeCompare(b.subject));
                } catch {
                    await send('📱 Groups list আনা যায়নি (timeout).', apkKb([backHome]));
                    return 'apkdl-groups-failed';
                }
                lastWaGroups = groups;
                const page = Math.max(0, Number(action.split(':')[2]) || 0);
                const PAGE = 10, slice = groups.slice(page * PAGE, page * PAGE + PAGE);
                const lines = ['📱 APK Downloader', '', apkLib.apkCaption(r).replace(/\*/g, ''), '',
                    'কোন group-এ পাঠাবা?'];
                slice.forEach((g, i) => lines.push(`${page * PAGE + i + 1}. 👥 ${g.subject}`));
                if (!groups.length) lines.push('কোনো group নাই।');
                const rows = [];
                for (let i = 0; i < slice.length; i += 2)
                    rows.push(slice.slice(i, i + 2).map((g, j) => ({
                        text: truncateGraphemes(`${page * PAGE + i + j + 1}. 👥 ${g.subject}`, 60),
                        callback_data: 'apkdl:send:' + (page * PAGE + i + j),
                        style: ((i / 2) + j) % 2 ? 'success' : 'primary' })));
                const nav = [];
                if (page > 0) nav.push({ text: '⬅️ Prev', callback_data: 'apkdl:groups:' + (page - 1) });
                if ((page + 1) * PAGE < groups.length) nav.push({ text: 'Next ➡️', callback_data: 'apkdl:groups:' + (page + 1) });
                if (nav.length) rows.push(nav);
                rows.push([{ text: '🔍 অন্য APK খোঁজো', callback_data: 'apkdl', style: 'primary' }]);
                rows.push(backHome);
                await send(lines.join('\n'), apkKb(rows), { rich: true });
                return 'apkdl-picker';
            }
            if (action.startsWith('apkdl:send:')) {
                const r = pendingInput?.apkResult;
                const g = lastWaGroups[Number(action.split(':')[2])];
                if (!r || !g) return handleAction('apkdl');
                const sock = deps.getSock?.();
                if (!sock) { await send('📱 WhatsApp connected না.', apkKb([backHome])); return 'apkdl-no-sock'; }
                await send(`📱 ${r.name} পাঠাইতাছি 👥 ${g.subject}-এ...`, apkKb([backHome]), { rich: true });
                // Boro file hoileo file-i jabe, link kokhonoi na (Msk)
                try {
                    await withActiveBotScope(() => apkLib.sendApk(sock, g.jid, r));
                } catch (e) {
                    const why = /apk-too-big/.test(e?.message || '')
                        ? '❌ File 2GB-এর বেশি — WhatsApp-এ এত বড় file পাঠানো যায় না।'
                        : /apk-disk-full/.test(e?.message || '')
                        ? '❌ Server-এ জায়গা কম, বড় file-টা নামানো যায়নি — একটু পরে আবার try করো।'
                        : '❌ APK পাঠানো যায়নি — আবার try করো।';
                    await send(why, apkKb([backHome]), { rich: true });
                    return 'apkdl-send-failed';
                }
                pendingInput = null;
                await send(['✅ APK পাঠানো হয়েছে', `📱 ${r.name}`, `• Version: ${r.version}`,
                    `• Size: ${r.sizeText}`, `👥 ${g.subject}`,
                    '• APK file গেছে (বড় হইলেও file-ই, link না)'].join('\n'),
                    apkKb([[{ text: '📱 আরেকটা APK', callback_data: 'apkdl', style: 'success' },
                        { text: '🏠 Main Menu', callback_data: homeData }]]), { rich: true });
                return 'apkdl-sent';
            }
            return handleAction('apkdl');
        }
        if (action === 'reports' || action.startsWith('rpt:') ||
            action === 'errdoctor' || action.startsWith('errdoctor:')) {
            // 2+8+15 Telegram control (Msk 2026-12-15): Report Card
            // action, Screenshot Error Doctor, Server Auto Backup
            // Config (backup server select/customize, buyer list).
            // Sub owner shudhu nijer bot-er data (scoped + slot check).
            const f28 = require('./features2815');
            const kb28 = (rows) => ({ inline_keyboard: rows });
            const homeData = activeSubSlot ? 'subctx:' + activeSubSlot + ':menu' : 'menu';
            const backHome = (back) => [{ text: '⬅️ Back', callback_data: back }, { text: '🏠 Main Menu', callback_data: homeData }];
            const inScope = (fn) => withActiveBotScope(fn);

            if (action === 'reports') {
                const list = inScope(() => f28.listReports('pending'));
                const lines = ['🚨 Report List', '', list.length ? `Pending report: ${list.length}টা` : 'কোনো pending report নাই।',
                    'Group-এ খারাপ message-এ reply দিয়া .report লিখলেই এখানে card আসবে।'];
                const rows = list.slice(0, 10).map((r, i) => [{
                    text: truncateGraphemes(`${i + 1}. 👥 ${r.groupName} — ${r.targetLabel}`, 60),
                    callback_data: 'rpt:view:' + r.id, style: i % 2 ? 'success' : 'primary' }]);
                rows.push(backHome(homeData));
                await send(lines.join('\n'), kb28(rows), { rich: true });
                return 'reports-list';
            }
            if (action.startsWith('rpt:')) {
                const [, verb, rid] = action.split(':');
                // Rec slot onujayi scope: sub report sub-owner-i action
                // parbe, main report main-ei.
                const rec = f28.runWithScope(activeSubSlot ? 'sub:' + activeSubSlot : 'main',
                    () => f28.getReport(rid));
                if (!rec) { await send('❌ এই report আর নাই (expire হয়েছে)।', kb28([backHome('reports')])); return 'rpt-expired'; }
                if (verb === 'view') {
                    await send(f28.reportCardText(rec), f28.reportKeyboard(rec), { rich: true });
                    return 'rpt-view';
                }
                if (verb === 'kick' && action.split(':')[3] !== 'yes') {
                    await send(`🚫 ${rec.targetLabel}-কে 👥 ${rec.groupName} থেকে বের করবা?`,
                        kb28([[{ text: '✅ হ্যাঁ, Kick', callback_data: 'rpt:kick:' + rid + ':yes', style: 'danger' },
                            { text: '⬅️ Back', callback_data: 'rpt:view:' + rid }]]), { rich: true });
                    return 'rpt-kick-confirm';
                }
                const sock = rec.slot
                    ? require('./subBots').getSubBotSocket(rec.slot)
                    : deps.getSock?.();
                const r = await f28.runWithScope(rec.slot ? 'sub:' + rec.slot : 'main',
                    () => f28.actOnReport(sock, rid, verb));
                await send(r.text + '\n\n' + f28.reportCardText(f28.runWithScope(rec.slot ? 'sub:' + rec.slot : 'main', () => f28.getReport(rid)) || rec),
                    kb28([backHome('reports')]), { rich: true });
                return 'rpt-' + verb;
            }
            if (action === 'errdoctor' || action.startsWith('errdoctor:')) {
                if (action === 'errdoctor:toggle') inScope(() => f28.setDoctor(!f28.doctorOn()));
                const on = inScope(() => f28.doctorOn());
                pendingInput = { kind: 'errdoctor-photo' };
                await send(['🩺 Screenshot Error Doctor', '',
                    `অবস্থা: ${on ? 'ON ✅' : 'OFF ❌'}`, '',
                    'Error-এর screenshot এই chat-এ পাঠাও — সমস্যা কি আর কোন ৩টা setting check করবা, বইলা দিমু।',
                    'WhatsApp-এও screenshot-এ reply দিয়া .errdoctor লিখলে চলবে।'].join('\n'),
                    kb28([[{ text: on ? '🔴 Doctor OFF' : '🟢 Doctor ON', callback_data: 'errdoctor:toggle', style: on ? 'danger' : 'success' }],
                        backHome(homeData)]), { rich: true });
                return 'errdoctor-prompt';
            }
            return 'errdoctor-prompt';
        }

        if (action === 'payments' || action.startsWith('pay:') ||
            action === 'custnotes' || action.startsWith('custnotes:') ||
            action === 'shadowadmin' || action.startsWith('shadow:')) {
            // 1+2+15 Telegram control (Msk 2026-12-15)
            const f12 = require('./features1215');
            const kb12 = (rows) => ({ inline_keyboard: rows });
            const homeData = activeSubSlot ? 'subctx:' + activeSubSlot + ':menu' : 'menu';
            const backHome = (back) => [{ text: '⬅️ Back', callback_data: back }, { text: '🏠 Main Menu', callback_data: homeData }];
            const inScope = (fn) => withActiveBotScope(fn);
            if (action === 'payments') {
                const list = inScope(() => f12.listPayments('pending'));
                pendingInput = { kind: 'payverify-photo' };
                const rows = list.slice(0, 10).map((r, i) => [{ text: truncateGraphemes(`${i + 1}. 💳 ${r.provider} ${r.amount || '?'} টাকা — ${r.senderLabel}`, 60), callback_data: 'pay:view:' + r.id, style: i % 2 ? 'success' : 'primary' }]);
                rows.push(backHome(homeData));
                await send(['💳 Payment Screenshot Verify', '', list.length ? `Pending: ${list.length}টা` : 'কোনো pending payment নাই।',
                    'Payment screenshot এই chat-এ পাঠাইলেও check হবে। WhatsApp-এ .payverify-ও চলবে।',
                    'Approve/Reject তুমিই চাপবা।'].join('\n'), kb12(rows), { rich: true });
                return 'payments-list';
            }
            if (action.startsWith('pay:')) {
                const [, verb, pid] = action.split(':');
                const rec = inScope(() => f12.getPayment(pid));
                if (!rec) { await send('❌ এই payment আর নাই।', kb12([backHome('payments')])); return 'pay-expired'; }
                if (verb === 'view') { await send(f12.paymentCardText(rec), f12.paymentKeyboard(rec), { rich: true }); return 'pay-view'; }
                if (rec.status !== 'pending') { await send('ℹ️ আগেই action নেওয়া হয়েছে: ' + rec.status + '\n\n' + f12.paymentCardText(rec), kb12([backHome('payments')]), { rich: true }); return 'pay-done'; }
                const updated = inScope(() => f12.setPaymentStatus(pid, verb === 'approve' ? 'approved' : 'rejected'));
                await send((verb === 'approve' ? '✅ Payment Approve করা হয়েছে।' : '❌ Payment Reject করা হয়েছে।') + '\n\n' + f12.paymentCardText(updated), kb12([backHome('payments')]), { rich: true });
                return 'pay-' + verb;
            }
            if (action === 'custnotes' || action.startsWith('custnotes:')) {
                if (action === 'custnotes:add') {
                    pendingInput = { kind: 'custnote-add' };
                    await send('📝 ধাপ 1/2 — Customer-এর WhatsApp number লিখো:\nযেমন 8801xxxxxxxxx\n\nWhatsApp-এ customer-এর message-এ reply দিয়া .note <লেখা>-ও চলবে।',
                        kb12([[{ text: '❌ Cancel', callback_data: 'custnotes', style: 'danger' }]]), { rich: true });
                    return 'custnotes-add-prompt';
                }
                if (action.startsWith('custnotes:del:')) {
                    const list = inScope(() => f12.listNotes()); const n = list[Number(action.split(':')[2])];
                    if (n) inScope(() => f12.deleteNote(n.jid));
                }
                const list = inScope(() => f12.listNotes());
                const lines = ['📝 Customer Note & Tag', '', list.length ? `Note: ${list.length}টা` : 'কোনো note নাই।',
                    'Customer message দিলেই Telegram-এ note card আসবে।'];
                list.slice(0, 10).forEach((n, i) => lines.push(`${i + 1}. ${n.label}${n.tag ? ' 🏷️ ' + n.tag : ''} — ${n.note}`));
                const rows = list.slice(0, 10).map((n, i) => [{ text: `❌ ${i + 1}. ${truncateGraphemes(n.label, 40)}`, callback_data: 'custnotes:del:' + i, style: 'danger' }]);
                rows.push([{ text: '➕ Note Add', callback_data: 'custnotes:add', style: 'success' }]);
                rows.push(backHome(homeData));
                await send(lines.join('\n'), kb12(rows), { rich: true });
                return 'custnotes-list';
            }
            if (action === 'shadowadmin' || action.startsWith('shadow:')) {
                if (action.startsWith('shadow:approve:') || action.startsWith('shadow:reject:')) {
                    const [, verb, sid] = action.split(':');
                    const rec = inScope(() => f12.getShadowPending(sid));
                    if (!rec) { await send('❌ এই approval আর নাই।', kb12([backHome('shadowadmin')])); return 'shadow-expired'; }
                    const sock = rec.slot ? require('./subBots').getSubBotSocket(rec.slot) : deps.getSock?.();
                    const r = await f12.runWithScope(rec.slot ? 'sub:' + rec.slot : 'main', () => f12.actOnShadow(sock, sid, verb));
                    await send(r.text + '\n\n' + f12.shadowCardText(inScope(() => f12.getShadowPending(sid)) || rec), kb12([backHome('shadowadmin')]), { rich: true });
                    return 'shadow-' + verb;
                }
                if (action === 'shadow:add') {
                    pendingInput = { kind: 'shadow-add' };
                    await send('👤 Shadow Admin-এর WhatsApp number লিখো:\nযেমন 8801xxxxxxxxx\n\nWhatsApp-এ reply/@mention দিয়া .shadowadmin add-ও চলবে।',
                        kb12([[{ text: '❌ Cancel', callback_data: 'shadowadmin', style: 'danger' }]]), { rich: true });
                    return 'shadow-add-prompt';
                }
                if (action.startsWith('shadow:del:')) {
                    const list = inScope(() => f12.listShadow()); const n = list[Number(action.split(':')[2])];
                    if (n) inScope(() => f12.removeShadow(n.jid));
                }
                const list = inScope(() => f12.listShadow());
                const pending = inScope(() => f12.listShadowPending('pending'));
                const lines = ['👤 Shadow Admin', '', 'নতুন Admin-এর kick/delete আগে তোমার approval লাগবে।',
                    list.length ? `Shadow Admin: ${list.length}জন` : 'কোনো Shadow Admin নাই।', `⏳ Pending approval: ${pending.length}টা`];
                list.forEach((n, i) => lines.push(`${i + 1}. ${n.label}`));
                const rows = pending.slice(0, 5).map((r, i) => [{ text: truncateGraphemes(`⏳ ${i + 1}. ${r.action} — ${r.actorLabel}`, 60), callback_data: 'shadow:view:' + r.id, style: 'primary' }]);
                if (action.startsWith('shadow:view:')) {
                    const rec = inScope(() => f12.getShadowPending(action.split(':')[2]));
                    if (rec) { await send(f12.shadowCardText(rec), f12.shadowKeyboard(rec), { rich: true }); return 'shadow-view'; }
                }
                list.slice(0, 10).forEach((n, i) => rows.push([{ text: `❌ Remove ${i + 1}. ${truncateGraphemes(n.label, 40)}`, callback_data: 'shadow:del:' + i, style: 'danger' }]));
                rows.push([{ text: '➕ Shadow Admin Add', callback_data: 'shadow:add', style: 'success' }]);
                rows.push(backHome(homeData));
                await send(lines.join('\n'), kb12(rows), { rich: true });
                return 'shadowadmin-list';
            }
        }

        if (action === 'fedban' || action.startsWith('fedban:')) {
            // Federation Ban Telegram control (Msk 2026-12-15)
            const fed = require('./federationBan');
            const homeData = activeSubSlot ? 'subctx:' + activeSubSlot + ':menu' : 'menu';
            const inScope = (fn) => withActiveBotScope(fn);
            if (action.startsWith('fedban:del:')) {
                const list = inScope(() => fed.listBans());
                const rec = list[Number(action.split(':')[2])];
                if (rec) inScope(() => fed.removeBan(rec.jid));
            }
            const list = inScope(() => fed.listBans());
            const rows = list.slice(0, 15).map((b, i) => [
                { text: truncateGraphemes(`${i + 1}. 🚫 ${b.label}`, 44), callback_data: 'fedban', style: 'primary' },
                { text: `✅ Unban ${i + 1}`, callback_data: 'fedban:del:' + i, style: 'success' }]);
            rows.push([{ text: '⬅️ Back', callback_data: activeSubSlot ? homeData : 'mcat:whatsapp' }, { text: '🏠 Main Menu', callback_data: homeData }]);
            await send(inScope(() => fed.listText()) +
                '\n\nনতুন Federation Ban: WhatsApp-এ কারো message-এ reply দিয়া `.fban <কারণ>` — সব group থেকে kick, আবার join করলে auto kick।',
                { inline_keyboard: rows }, { rich: true });
            return 'fedban-list';
        }
        if (action === 'shop' || action.startsWith('shop:')) {
            // Catalog+Order+Invoice Telegram control (Msk 2026-12-15):
            // item/dam fix, trigger word edit/add/delete, order status.
            const shop = require('./shop');
            const kbS = (rows) => ({ inline_keyboard: rows });
            const homeData = activeSubSlot ? 'subctx:' + activeSubSlot + ':menu' : 'menu';
            const backHome = (back) => [{ text: '⬅️ Back', callback_data: back }, { text: '🏠 Main Menu', callback_data: homeData }];
            const inScope = (fn) => withActiveBotScope(fn);
            const parts = action.split(':');
            if (action === 'shop:toggle') inScope(() => shop.setAutoCatalog(!shop.autoCatalogOn()));
            if (action === 'shop:item:add') {
                pendingInput = { kind: 'shop-item-add-name' };
                await send('🛒 Catalog Item Add — ধাপ 1/4\n\nItem-এর নাম লিখো:\nযেমন: Paid File',
                    kbS([[{ text: '❌ Cancel', callback_data: 'shop:items', style: 'danger' }]]), { rich: true });
                return 'shop-item-add-name-prompt';
            }
            if (parts[1] === 'item' && parts[2] === 'edit') {
                pendingInput = { kind: 'shop-item-edit-name', shopIndex: Number(parts[3]) };
                await send('✏️ Catalog Item Edit — ধাপ 1/4\n\nItem-এর নতুন নাম লিখো:', kbS([[{ text: '❌ Cancel', callback_data: 'shop:items', style: 'danger' }]]), { rich: true });
                return 'shop-item-edit-name-prompt';
            }
            if (action === 'shop:item:skiptime' && pendingInput && (pendingInput.kind === 'shop-item-add-time' || pendingInput.kind === 'shop-item-edit-time')) {
                const d = pendingInput;
                pendingInput = { kind: d.kind.replace('-time', '-desc'), shopIndex: d.shopIndex, shopName: d.shopName, shopPrice: d.shopPrice, shopDuration: '' };
                await send(`🛒 ${d.kind.startsWith('shop-item-add') ? 'Catalog Item Add' : 'Catalog Item Edit'} — ধাপ 4/4\n\n• নাম: ${d.shopName}\n• দাম: ${d.shopPrice} টাকা\n\n📝 Details লিখো (না থাকলে Skip চাপো):`,
                    kbS([[{ text: '⏭️ Skip', callback_data: 'shop:item:skipdesc', style: 'primary' }, { text: '❌ Cancel', callback_data: 'shop:items', style: 'danger' }]]), { rich: true });
                return 'shop-item-time-skipped';
            }
            if (action === 'shop:item:skipdesc' && pendingInput && (pendingInput.kind === 'shop-item-add-desc' || pendingInput.kind === 'shop-item-edit-desc')) {
                const d = pendingInput; pendingInput = null;
                const val = `${d.shopName} | ${d.shopPrice} | ${d.shopDuration || '-'}`;
                const it = inScope(() => d.kind === 'shop-item-add-desc' ? shop.addItem(val) : shop.editItem(d.shopIndex, val));
                await send(it ? `🛒 Item ${d.kind === 'shop-item-add-desc' ? 'add' : 'বদলানো'} হয়েছে ✅\n• ${it.name} — ${it.price} টাকা${it.duration ? ' • ⏰ ' + it.duration : ''}` : '❌ Item save হয়নি।',
                    kbS([[{ text: '⬅️ Back — Catalog Item', callback_data: 'shop:items', style: 'primary' }, { text: '🏠 Main Menu', callback_data: homeData }]]), { rich: true });
                return 'shop-item-desc-skipped';
            }
            if (parts[1] === 'item' && parts[2] === 'del') inScope(() => shop.deleteItem(Number(parts[3])));
            if (parts[1] === 'item' && parts[2] === 'toggle') inScope(() => shop.toggleItem(Number(parts[3])));
            if (action === 'shop:items' || (parts[1] === 'item' && ['del','toggle'].includes(parts[2]))) {
                const items = inScope(() => shop.listItems());
                const lines = ['🛒 Catalog Item', '', items.length ? `Item: ${items.length}টা` : 'কোনো item নাই — ➕ Item Add চাপো।'];
                items.forEach((i, n) => lines.push(`${n + 1}. ${i.on === false ? '🔴 OFF' : '🟢 ON'} ${i.name} — ${i.price} টাকা${i.duration ? ' • ⏰ ' + i.duration : ''}${i.desc ? ' • ' + i.desc : ''}${shop.deliveryLabel(i) ? ' • ' + shop.deliveryLabel(i) : ''} • ${i.bizImage ? '🖼️ ছবি set' : '🖼️ ছবি নাই'}`));
                if (items.some(i => i.on !== false && !i.bizImage)) lines.push('', '🖼️ সব item-এ ছবি দিলেই WhatsApp catalog carousel হবে; ছবি ছাড়া item থাকলে আগের list catalog যাবে।');
                const rows = [];
                items.slice(0, 10).forEach((i, n) => rows.push([
                    { text: `✏️ ${n + 1}`, callback_data: 'shop:item:edit:' + n, style: 'primary' },
                    { text: i.on === false ? `🟢 ON ${n + 1}` : `🔴 OFF ${n + 1}`, callback_data: 'shop:item:toggle:' + n, style: i.on === false ? 'success' : 'danger' },
                    { text: `🗑️ ${n + 1}`, callback_data: 'shop:item:del:' + n, style: 'danger' },
                    { text: `📦 Delivery ${n + 1}`, callback_data: 'shop:item:delivery:' + n, style: 'success' },
                    { text: `🖼️ ছবি ${n + 1}`, callback_data: 'shop:item:image:' + n, style: 'primary' }]));
                rows.push([{ text: '➕ Item Add', callback_data: 'shop:item:add', style: 'success' }]);
                rows.push(backHome('shop'));
                await send(lines.join('\n'), kbS(rows), { rich: true });
                return 'shop-items';
            }
            if (parts[1] === 'item' && parts[2] === 'image') {
                const n = Number(parts[3]);
                const item = inScope(() => shop.listItems()[n]);
                if (!item) { await send('❌ Item পাওয়া যায়নি।', kbS([backHome('shop:items')]), { rich: true }); return 'shop-item-image-missing'; }
                await send(`🖼️ Catalog Item ছবি — ${n + 1}. ${item.name}\n\n${item.bizImage ? '✅ ছবি set আছে। বদলাতে নতুন ছবি/URL দাও, অথবা ছবি সরাও।' : '❌ ছবি set নাই। ছবি দিলে WhatsApp catalog carousel-এ এই item ছবিসহ যাবে।'}\nসব item-এ ছবি থাকলেই পুরো catalog carousel হবে।`,
                    kbS([[{ text: item.bizImage ? '📷 ছবি বদলাও (photo পাঠাও)' : '📷 ছবি দাও (photo পাঠাও)', callback_data: 'shop:item:imagephoto:' + n, style: 'success' }],
                        [{ text: '🔗 Image URL দাও', callback_data: 'shop:item:imageurl:' + n, style: 'primary' }],
                        ...(item.bizImage ? [[{ text: '🗑️ ছবি সরাও', callback_data: 'shop:item:imagedel:' + n, style: 'danger' }]] : []),
                        [{ text: '⬅️ Back — Catalog Item', callback_data: 'shop:items', style: 'primary' }, { text: '🏠 Main Menu', callback_data: homeData }]]), { rich: true });
                return 'shop-item-image';
            }
            if (parts[1] === 'item' && parts[2] === 'imagephoto') {
                const n = Number(parts[3]);
                const item = inScope(() => shop.listItems()[n]);
                pendingInput = { kind: 'shop-item-image', shopIndex: n };
                await send(`🖼️ ${item ? item.name : 'Item'} — ছবিটা photo হিসেবে পাঠাও।\nSet হলেই WhatsApp catalog carousel-এ এই ছবি যাবে।`,
                    kbS([[{ text: '❌ Cancel', callback_data: 'shop:item:image:' + n, style: 'danger' }]]), { rich: true });
                return 'shop-item-image-photo-prompt';
            }
            if (parts[1] === 'item' && parts[2] === 'imageurl') {
                const n = Number(parts[3]);
                const item = inScope(() => shop.listItems()[n]);
                pendingInput = { kind: 'shop-item-image-url', shopIndex: n };
                await send(`🔗 ${item ? item.name : 'Item'} — ছবির সরাসরি URL লিখো (https://...jpg/png/webp):`,
                    kbS([[{ text: '❌ Cancel', callback_data: 'shop:item:image:' + n, style: 'danger' }]]), { rich: true });
                return 'shop-item-image-url-prompt';
            }
            if (parts[1] === 'item' && parts[2] === 'imagedel') {
                const n = Number(parts[3]);
                const item = inScope(() => shop.setItemBizImage(n, null));
                await send(`🗑️ ছবি সরানো হয়েছে — ${item ? item.name : 'Item'}\nএই item-এ আবার ছবি না দিলে catalog আগের list আকারে যাবে, carousel নয়।`,
                    kbS([[{ text: '🖼️ ছবি দাও', callback_data: 'shop:item:image:' + n, style: 'success' },
                        { text: '⬅️ Back — Catalog Item', callback_data: 'shop:items', style: 'primary' }],
                        [{ text: '🏠 Main Menu', callback_data: homeData }]]), { rich: true });
                return 'shop-item-image-deleted';
            }
            if (action === 'shop:trigger:add') {
                pendingInput = { kind: 'shop-trigger-add' };
                await send('🔤 নতুন trigger word লিখো — এইটা লিখলেই catalog আসবে:\nযেমন: bypass file লাগবে', kbS([[{ text: '❌ Cancel', callback_data: 'shop:triggers', style: 'danger' }]]), { rich: true });
                return 'shop-trigger-add-prompt';
            }
            if (parts[1] === 'trigger' && parts[2] === 'edit') {
                pendingInput = { kind: 'shop-trigger-edit', shopIndex: Number(parts[3]) };
                await send('✏️ Trigger-এর নতুন লেখাটা লিখো:', kbS([[{ text: '❌ Cancel', callback_data: 'shop:triggers', style: 'danger' }]]), { rich: true });
                return 'shop-trigger-edit-prompt';
            }
            if (parts[1] === 'trigger' && parts[2] === 'del') inScope(() => shop.deleteTrigger(Number(parts[3])));
            if (action === 'shop:triggers' || (parts[1] === 'trigger' && parts[2] === 'del')) {
                const trigs = inScope(() => shop.listTriggers());
                const lines = ['🔤 Trigger Word', '', 'এগুলার যেকোনো একটা লিখলেই .catalog ছাড়াই catalog আসবে।', ''];
                trigs.forEach((w, n) => lines.push(`${n + 1}. ${w}`));
                const rows = [];
                trigs.slice(0, 12).forEach((w, n) => rows.push([
                    { text: `✏️ ${n + 1}. ${truncateGraphemes(w, 30)}`, callback_data: 'shop:trigger:edit:' + n, style: 'primary' },
                    { text: `🗑️ ${n + 1}`, callback_data: 'shop:trigger:del:' + n, style: 'danger' }]));
                rows.push([{ text: '➕ Trigger Add', callback_data: 'shop:trigger:add', style: 'success' }]);
                rows.push(backHome('shop'));
                await send(lines.join('\n'), kbS(rows), { rich: true });
                return 'shop-triggers';
            }

            // Official WhatsApp Business Catalog (Msk 2026-12-16):
            // Mahiru item official catalog-e sync, chhobi set, list, del.
            if (parts[1] === 'biz') {
                const biz = require('./businessCatalog');
                // Sub context-e main socket fallback NA — sub item main
                // official catalog-e jaibo na (isolation).
                const bizSock = () => activeSubSlot
                    ? require('./subBots').getSubBotSocket(activeSubSlot)
                    : deps.getSock?.();
                const bizScreen = async (extra) => {
                    const items = inScope(() => shop.listItems());
                    const lines = ['🛍️ Business Catalog', '',
                        'Mahiru Catalog item official WhatsApp Business catalog-এ add/update হবে।',
                        'ছবি set না থাকলে Mahiru default ছবি যাবে, নিজের ছবি দিলে ওইটাই।', ''];
                    if (!items.length) lines.push('কোনো Mahiru Catalog item নাই — আগে Item Add করো।');
                    items.forEach((i, n) => lines.push(
                        `${n + 1}. ${i.on === false ? '🔴 OFF' : '🟢 ON'} ${i.name} — ${i.price} টাকা${i.duration ? ' • ⏰ ' + i.duration : ''}`,
                        `   ${shop.bizLabel(i)}${i.bizImage ? ' • 🖼️ নিজের ছবি set' : ' • 🖼️ default ছবি'}`));
                    if (extra) lines.push('', extra);
                    const rows = [];
                    items.slice(0, 10).forEach((i, n) => rows.push([
                        { text: `🛍️ Sync ${n + 1}`, callback_data: 'shop:biz:sync:' + n, style: 'success' },
                        { text: `🖼️ ছবি ${n + 1}`, callback_data: 'shop:biz:image:' + n, style: 'primary' },
                        ...(i.biz?.productId ? [{ text: `🗑️ ${n + 1}`, callback_data: 'shop:biz:del:' + n, style: 'danger' }] : [])]));
                    rows.push([{ text: '🛍️ সব Sync করো', callback_data: 'shop:biz:syncall', style: 'success' },
                        { text: '📋 Official List', callback_data: 'shop:biz:list', style: 'primary' }]);
                    rows.push(backHome('shop'));
                    await send(lines.join('\n'), kbS(rows), { rich: true });
                    return 'shop-biz';
                };
                if (parts[2] === 'image') {
                    const item = inScope(() => shop.listItems()[Number(parts[3])]);
                    pendingInput = { kind: 'shop-biz-image', shopIndex: Number(parts[3]) };
                    await send(`🖼️ Business Catalog ছবি — ${item ? item.name : 'Item'}\n\nছবিটা পাঠাও — set হয়েই official catalog-এ sync হবে।`,
                        kbS([[{ text: '❌ Cancel', callback_data: 'shop:biz', style: 'danger' }]]), { rich: true });
                    return 'shop-biz-image-prompt';
                }
                if (parts[2] === 'del') {
                    const item = inScope(() => shop.listItems()[Number(parts[3])]);
                    await send(`🗑️ Official catalog থেকে বাদ করবা?\n• ${item ? item.name : 'Item'}\nMahiru Catalog item আগের মতোই থাকবে।`,
                        kbS([[{ text: '✅ হ্যাঁ, বাদ করো', callback_data: 'shop:biz:delyes:' + parts[3], style: 'danger' },
                            { text: '❌ Cancel', callback_data: 'shop:biz' }]]), { rich: true });
                    return 'shop-biz-del-confirm';
                }
                if (parts[2] === 'delyes') {
                    const n = Number(parts[3]);
                    const item = inScope(() => shop.listItems()[n]);
                    try {
                        await biz.deleteOfficial(bizSock(), item?.biz?.productId);
                        inScope(() => shop.setItemBizProduct(n, null));
                        return bizScreen('✅ Official catalog থেকে বাদ হয়েছে — ' + (item?.name || 'Item'));
                    } catch (e) { return bizScreen('❌ বাদ হয়নি: ' + biz.friendlyError(e)); }
                }
                if (parts[2] === 'list') {
                    try {
                        const products = await biz.listOfficial(bizSock(), 50);
                        return bizScreen(products.length
                            ? '📋 Official catalog-এ এখন:\n' + products.map((x, n) => biz.officialLine(x, n)).join('\n')
                            : '📋 Official catalog খালি — Business account না হইলে, বা product add না থাকলে এমন দেখায়।');
                    } catch (e) { return bizScreen('❌ Official list আনা যায়নি: ' + biz.friendlyError(e)); }
                }
                if (parts[2] === 'sync' || parts[2] === 'syncall') {
                    const sock = bizSock();
                    if (!sock) return bizScreen('❌ WhatsApp connected না — আগে Bot connect করো।');
                    await send('🛍️ Business Catalog sync হচ্ছে...', kbS([backHome('shop:biz')]), { rich: true });
                    const results = await inScope(() => require('../commands/shop')
                        .syncBusinessCatalog(sock, parts[2] === 'syncall' ? 'all' : Number(parts[3])));
                    return bizScreen(require('../commands/shop').bizResultsText(results));
                }
                return bizScreen();
            }
            if (action === 'shop:payinfo') {
                pendingInput = { kind: 'shop-payinfo' };
                await send('💳 Payment নিয়ম লিখো — order card-এ buyer payment number আলাদা লাইনে দেখবে, long press copy:\nযেমন: bKash Personal: 01XXXXXXXXX\nNagad: 01XXXXXXXXX\nPayment করে screenshot পাঠাও', kbS([[{ text: '❌ Cancel', callback_data: 'shop', style: 'danger' }]]), { rich: true });
                return 'shop-payinfo-prompt';
            }
            // Order Buttons customize (Msk 2026-12-16 7:36 PM):
            // order card-er bhitore nije link/reply button add/
            // edit/ON-OFF/delete. cta_copy bad. Purano shop:copybtn
            // callback-o ekhanei ashbe (alias).
            // Copy Button Telegram control (Msk 2026-12-17): nijer
            // moto text/copy sajano, ON-OFF/delete/reset.
            if (action === 'shop:copybtn:add') {
                pendingInput = { kind: 'shop-copybtn-add-text' };
                await send('📋 Button-এর text লিখো (button-এ যেই লেখা দেখবে):',
                    kbS([[{ text: '❌ Cancel', callback_data: 'shop:copybtn', style: 'danger' }]]), { rich: true });
                return 'shop-copybtn-add-text-prompt';
            }
            if (parts[1] === 'copybtn' && parts[2] === 'edittext') {
                pendingInput = { kind: 'shop-copybtn-edit-text', shopIndex: Number(parts[3]) };
                const cur = inScope(() => shop.listCopyButtons()[Number(parts[3])]);
                await send(`✏️ নতুন text লিখো (এখন: ${cur ? cur.text : '—'}):`,
                    kbS([[{ text: '❌ Cancel', callback_data: 'shop:copybtn', style: 'danger' }]]), { rich: true });
                return 'shop-copybtn-edit-text-prompt';
            }
            if (parts[1] === 'copybtn' && parts[2] === 'editcopy') {
                pendingInput = { kind: 'shop-copybtn-edit-copy', shopIndex: Number(parts[3]) };
                const cur = inScope(() => shop.listCopyButtons()[Number(parts[3])]);
                await send(`📋 নতুন copy text লিখো (এখন: ${cur ? cur.copy : '—'}):`,
                    kbS([[{ text: '❌ Cancel', callback_data: 'shop:copybtn', style: 'danger' }]]), { rich: true });
                return 'shop-copybtn-edit-copy-prompt';
            }
            if (parts[1] === 'copybtn' && parts[2] === 'del') {
                const cur = inScope(() => shop.listCopyButtons()[Number(parts[3])]);
                await send(`🗑️ Delete করবা?\n📋 ${cur ? cur.text : ''}`,
                    kbS([[{ text: '✅ হ্যাঁ, Delete', callback_data: 'shop:copybtn:delyes:' + parts[3], style: 'danger' },
                        { text: '❌ Cancel', callback_data: 'shop:copybtn' }]]), { rich: true });
                return 'shop-copybtn-del-confirm';
            }
            if (parts[1] === 'copybtn' && parts[2] === 'delyes') inScope(() => shop.deleteCopyButton(Number(parts[3])));
            if (parts[1] === 'copybtn' && parts[2] === 'toggle') inScope(() => shop.toggleCopyButton(Number(parts[3])));
            if (parts[1] === 'copybtn' && parts[2] === 'reset') inScope(() => shop.resetCopyButtons());
            if (action === 'shop:copybtn' || (parts[1] === 'copybtn' && ['delyes','toggle','reset'].includes(parts[2]))) {
                const list = inScope(() => shop.listCopyButtons());
                const lines = ['📋 Copy Button', '',
                    list.length ? 'নিজের সাজানো button order card-এ যাবে, tap করলেই copy text আলাদা message-এ আসবে।'
                        : 'নিজের সাজানো button নাই — auto bKash/Nagad Copy button যাচ্ছে। নিজে add করলেই ওইটাই যাবে।', ''];
                if (list.length) list.forEach((b, n) => lines.push(
                    `${n + 1}. 📋 ${b.text} — ${b.on === false ? 'OFF ❌' : 'ON ✅'}`,
                    `📋 Copy: ${String(b.copy).slice(0, 80)}`));
                const rows = [];
                list.slice(0, 6).forEach((b, n) => rows.push([
                    { text: `${n + 1}. ${b.on === false ? '🔴 OFF' : '🟢 ON'}`, callback_data: 'shop:copybtn:toggle:' + n, style: b.on === false ? 'danger' : 'success' },
                    { text: '✏️ Text', callback_data: 'shop:copybtn:edittext:' + n, style: 'primary' },
                    { text: '📋 Copy', callback_data: 'shop:copybtn:editcopy:' + n, style: 'primary' },
                    { text: '🗑️ Delete', callback_data: 'shop:copybtn:del:' + n, style: 'danger' }]));
                rows.push([{ text: '📋 Copy Button add করো', callback_data: 'shop:copybtn:add', style: 'success' }]);
                if (list.length) rows.push([{ text: '↩️ Auto bKash/Nagad ফিরাও', callback_data: 'shop:copybtn:reset', style: 'primary' }]);
                rows.push(backHome('shop'));
                await send(lines.join('\n'), kbS(rows), { rich: true });
                return 'shop-copybtn';
            }
            if (action === 'shop:orderbtn:add') {
                await send('🔘 কোন ধরনের button add করবা?', kbS([
                    [{ text: '🔗 Link Button', callback_data: 'shop:orderbtn:addlink', style: 'primary' },
                     { text: '↩️ Reply Button', callback_data: 'shop:orderbtn:addreply', style: 'success' }],
                    [{ text: '❌ Cancel', callback_data: 'shop:orderbtn', style: 'danger' }]]), { rich: true });
                return 'shop-orderbtn-add-type';
            }
            if (action === 'shop:orderbtn:addlink' || action === 'shop:orderbtn:addreply') {
                pendingInput = { kind: 'shop-orderbtn-add-text', shopBtnType: action.endsWith('addlink') ? 'link' : 'reply' };
                await send('🔘 Button-এর text লিখো (button-এ যেই লেখা দেখবে):',
                    kbS([[{ text: '❌ Cancel', callback_data: 'shop:orderbtn', style: 'danger' }]]), { rich: true });
                return 'shop-orderbtn-add-text-prompt';
            }
            if (parts[1] === 'orderbtn' && parts[2] === 'edittext') {
                pendingInput = { kind: 'shop-orderbtn-edit-text', shopIndex: Number(parts[3]) };
                const cur = inScope(() => shop.listOrderButtons()[Number(parts[3])]);
                await send(`✏️ নতুন text লিখো (এখন: ${cur ? cur.text : '—'}):`,
                    kbS([[{ text: '❌ Cancel', callback_data: 'shop:orderbtn', style: 'danger' }]]), { rich: true });
                return 'shop-orderbtn-edit-text-prompt';
            }
            if (parts[1] === 'orderbtn' && parts[2] === 'editvalue') {
                pendingInput = { kind: 'shop-orderbtn-edit-value', shopIndex: Number(parts[3]) };
                const cur = inScope(() => shop.listOrderButtons()[Number(parts[3])]);
                await send(cur?.type === 'link' ? '🔗 নতুন link লিখো:' : '↩️ নতুন reply লেখা লিখো (tap করলে এইটাই reply যাবে):',
                    kbS([[{ text: '❌ Cancel', callback_data: 'shop:orderbtn', style: 'danger' }]]), { rich: true });
                return 'shop-orderbtn-edit-value-prompt';
            }
            if (parts[1] === 'orderbtn' && parts[2] === 'del') {
                const cur = inScope(() => shop.listOrderButtons()[Number(parts[3])]);
                await send(`🗑️ Delete করবা?\n🔘 ${cur ? cur.text : ''}\n${cur?.type === 'link' ? '🔗' : '↩️'} ${cur ? String(cur.value).slice(0, 80) : ''}`,
                    kbS([[{ text: '✅ হ্যাঁ, Delete', callback_data: 'shop:orderbtn:delyes:' + parts[3], style: 'danger' },
                        { text: '❌ Cancel', callback_data: 'shop:orderbtn' }]]), { rich: true });
                return 'shop-orderbtn-del-confirm';
            }
            if (parts[1] === 'orderbtn' && parts[2] === 'delyes') inScope(() => shop.deleteOrderButton(Number(parts[3])));
            if (parts[1] === 'orderbtn' && parts[2] === 'toggle') inScope(() => shop.toggleOrderButton(Number(parts[3])));
            if (action === 'shop:orderbtn' || (parts[1] === 'orderbtn' && ['delyes','toggle'].includes(parts[2]))) {
                const list = inScope(() => shop.listOrderButtons());
                const lines = ['🔘 Order Button', '',
                    list.length ? 'ON button order card-এর ভিতরে যাবে। Link tap-এ link খুলবে, Reply tap-এ reply যাবে।'
                        : 'কোনো button নাই — order card plain যাবে, Payment number long press copy। নিজে link/reply button add করতে পারবা।', ''];
                if (list.length) list.forEach((b, n) => lines.push(
                    `${n + 1}. ${b.type === 'link' ? '🔗' : '↩️'} ${b.text} — ${b.on === false ? 'OFF ❌' : 'ON ✅'}`,
                    `${b.type === 'link' ? '🔗' : '↩️'} ${String(b.value).slice(0, 80)}`));
                else lines.push('কোনো button entry নাই।');
                const rows = [];
                list.slice(0, 6).forEach((b, n) => rows.push([
                    { text: `${n + 1}. ${b.on === false ? '🔴 OFF' : '🟢 ON'}`, callback_data: 'shop:orderbtn:toggle:' + n, style: b.on === false ? 'danger' : 'success' },
                    { text: '✏️ Text', callback_data: 'shop:orderbtn:edittext:' + n, style: 'primary' },
                    { text: b.type === 'link' ? '🔗 Link' : '↩️ Reply', callback_data: 'shop:orderbtn:editvalue:' + n, style: 'primary' },
                    { text: '🗑️ Delete', callback_data: 'shop:orderbtn:del:' + n, style: 'danger' }]));
                rows.push([{ text: '🔘 Order Button add করো', callback_data: 'shop:orderbtn:add', style: 'success' }]);
                rows.push(backHome('shop'));
                await send(lines.join('\n'), kbS(rows), { rich: true });
                return 'shop-orderbtn';
            }
            if (parts[1] === 'item' && parts[2] === 'delivery') {
                pendingInput = { kind: 'shop-item-delivery', shopIndex: Number(parts[3]) };
                const item = inScope(() => shop.listItems()[Number(parts[3])]);
                await send(`📦 Delivery set — ${item ? item.name : 'Item'}\n\nFile/media/text/link পাঠাও — Paid হইলেই auto buyer-এর কাছে যাবে।\nনা দিলেও চলবে, Skip চাপো।`,
                    kbS([[{ text: '⏭️ Skip / Clear', callback_data: 'shop:item:deliveryclear:' + parts[3], style: 'primary' }, { text: '❌ Cancel', callback_data: 'shop:items', style: 'danger' }]]), { rich: true });
                return 'shop-item-delivery-prompt';
            }
            if (parts[1] === 'item' && parts[2] === 'deliveryclear') {
                pendingInput = null;
                inScope(() => shop.setItemDelivery(Number(parts[3]), null));
                await send('📦 Delivery preset নাই — Paid-এর পর নিজে দিতে পারবা, Skip-ও চলবে।',
                    kbS([[{ text: '⬅️ Back — Catalog Item', callback_data: 'shop:items', style: 'primary' }, { text: '🏠 Main Menu', callback_data: homeData }]]), { rich: true });
                return 'shop-item-delivery-clear';
            }
            if ((parts[1] === 'deliver' || parts[1] === 'deliveryskip') && parts[2]) {
                const oid = parts.slice(2).join(':');
                let order = inScope(() => shop.getOrder(oid));
                if (!order) { await send('❌ এই order আর নাই।', kbS([backHome('shop:orders')])); return 'shop-order-expired'; }
                const sock = order.slot ? require('./subBots').getSubBotSocket(order.slot) : deps.getSock?.();
                if (parts[1] === 'deliveryskip') {
                    pendingInput = null;
                    let done = order;
                    try { if (sock) done = (await inScope(() => require('../commands/shop').deliverOrder(sock, order, { kind: 'text', text: '' }))).order; } catch {}
                    if (done.status !== 'delivered') done = inScope(() => shop.setOrderStatus(oid, 'delivered'));
                    await send('📦 Delivery Skip — কিছু না দিয়াই Delivered ✅\n\n' + shop.orderTelegramText(done), shop.orderKeyboard(done), { rich: true });
                    return 'shop-delivery-skip';
                }
                const item = inScope(() => shop.listItems().find(i => i.id === order.itemId));
                if (shop.itemDelivery(item) && sock) {
                    const r = await inScope(() => require('../commands/shop').deliverOrder(sock, order));
                    await send('📦 Delivery auto গেছে ✅\n\n' + shop.orderTelegramText(r.order), shop.orderKeyboard(r.order), { rich: true });
                    return 'shop-delivery-auto';
                }
                pendingInput = { kind: 'shop-delivery', shopOrderId: oid };
                await send(`📦 Delivery — ${oid}\n\nFile/media/text/link পাঠাও, buyer-এর কাছে যাবে।\nকিছু না দিলেও চলবে — Skip চাপলেই Delivered।`,
                    kbS([[{ text: '⏭️ Skip — কিছু না দিয়া Delivered', callback_data: 'shop:deliveryskip:' + oid, style: 'primary' }],
                         [{ text: '❌ Cancel', callback_data: 'shop:order:' + oid, style: 'danger' }]]), { rich: true });
                return 'shop-delivery-prompt';
            }
            if (['paid','delivered','cancel','invoice','order'].includes(parts[1]) && parts[2]) {
                const oid = parts.slice(2).join(':');
                let order = inScope(() => shop.getOrder(oid));
                if (!order) { await send('❌ এই order আর নাই।', kbS([backHome('shop:orders')])); return 'shop-order-expired'; }
                if (parts[1] !== 'order') {
                    if (parts[1] !== 'invoice') order = inScope(() => shop.setOrderStatus(oid, parts[1] === 'cancel' ? 'cancelled' : parts[1]));
                    const sock = order.slot ? require('./subBots').getSubBotSocket(order.slot) : deps.getSock?.();
                    let sent = false;
                    try { if (sock && order.chatId) {
                        // Cancel: ager order message-tai edit, na hoile notun (Msk 2026-12-16)
                        if (parts[1] === 'cancel') await inScope(() => require('../commands/shop').updateOrderCard(sock, order));
                        else await sock.sendMessage(order.chatId, { text: parts[1] === 'paid' || parts[1] === 'invoice' ? shop.invoiceText(order) : shop.orderCardText(order) });
                        sent = true; } } catch {}
                    if (parts[1] === 'paid' && sock) {
                        const item = inScope(() => shop.listItems().find(i => i.id === order.itemId));
                        if (shop.itemDelivery(item)) {
                            const r = await inScope(() => require('../commands/shop').deliverOrder(sock, order));
                            await send('✅ Paid — invoice গেছে, Delivery auto গেছে 📦\n\n' + shop.orderTelegramText(r.order), shop.orderKeyboard(r.order), { rich: true });
                            return 'shop-paid-auto-delivery';
                        }
                        pendingInput = { kind: 'shop-delivery', shopOrderId: oid };
                        await send((sent ? '✅ Paid — buyer invoice পাইছে।' : '⚠️ Buyer-কে invoice পাঠানো যায়নি (WhatsApp connected?)।') +
                            `\n\n📦 Delivery — ${oid}\nFile/media/text/link পাঠাও, buyer-এর কাছে যাবে।\nকিছু না দিলেও চলবে — Skip চাপলেই Delivered।`,
                            kbS([[{ text: '⏭️ Skip — কিছু না দিয়া Delivered', callback_data: 'shop:deliveryskip:' + oid, style: 'primary' }],
                                 [{ text: '🧾 Order Book', callback_data: 'shop:orders', style: 'success' }, { text: '🏠 Main Menu', callback_data: homeData }]]), { rich: true });
                        return 'shop-paid-delivery-prompt';
                    }
                    await send((sent ? '✅ Buyer-কে পাঠানো হয়েছে।' : '⚠️ Buyer-কে পাঠানো যায়নি (WhatsApp connected?)।') + '\n\n' + shop.orderTelegramText(order), shop.orderKeyboard(order), { rich: true });
                    return 'shop-' + parts[1];
                }
                await send(shop.orderTelegramText(order) + '\n\n' + shop.invoiceText(order, { showId: true }), shop.orderKeyboard(order), { rich: true });
                return 'shop-order-view';
            }
            if (action === 'shop:orders') {
                const list = inScope(() => shop.listOrders());
                const pending = list.filter(o => o.status === 'pending');
                const lines = ['🛒 Order Book', '', `⏳ Pending: ${pending.length}টা • মোট: ${list.length}টা`, ''];
                list.slice(0, 15).forEach(o => lines.push(`• ${o.id} — ${o.itemName} (${o.price} টাকা) ${shop.statusLabel(o.status)} — ${o.buyerLabel}`));
                const rows = list.slice(0, 10).map((o, n) => [{ text: truncateGraphemes(`${n + 1}. ${o.id} ${shop.statusLabel(o.status)} — ${o.buyerLabel}`, 60), callback_data: 'shop:order:' + o.id, style: o.status === 'pending' ? 'primary' : 'success' }]);
                rows.push(backHome('shop'));
                await send(lines.join('\n'), kbS(rows), { rich: true });
                return 'shop-orders';
            }
            const on = inScope(() => shop.autoCatalogOn());
            const items = inScope(() => shop.listItems(true));
            const pending = inScope(() => shop.listOrders('pending'));
            await send(['🛒 Catalog / Order Book', '',
                `Auto Catalog: ${on ? 'ON ✅' : 'OFF ❌'} (trigger লিখলেই catalog, .catalog লাগবে না)`,
                `Item: ${items.length}টা • ⏳ Pending Order: ${pending.length}টা`, '',
                'Buyer paid/bypass file চাইলে catalog দেখবে, number বললেই payment number + নিজের Order Button সহ Order Pending (Order ID proof-এর আগে buyer পাবে না), proof দিলে buyer Order ID পাবে আর Pending check card এখানে আসবে, Paid চাপলেই Invoice + Delivery (file/text/link বা Skip)।'].join('\n'),
                kbS([[{ text: '🛒 Catalog Item', callback_data: 'shop:items', style: 'primary' }, { text: '🔤 Trigger Word', callback_data: 'shop:triggers', style: 'primary' }],
                    [{ text: '🧾 Order Book', callback_data: 'shop:orders', style: 'success' }, { text: '💳 Payment নিয়ম', callback_data: 'shop:payinfo' }],
                    [{ text: '🔘 Order Button', callback_data: 'shop:orderbtn', style: 'primary' }, { text: '📋 Copy Button', callback_data: 'shop:copybtn', style: 'primary' }],
                    [{ text: '🛍️ Business Catalog', callback_data: 'shop:biz', style: 'success' }],
                    [{ text: on ? '🔴 Auto Catalog OFF' : '🟢 Auto Catalog ON', callback_data: 'shop:toggle', style: on ? 'danger' : 'success' }],
                    backHome(homeData)]), { rich: true });
            return 'shop-home';
        }
        if (action === 'postsajano' || action.startsWith('postsajano:') ||
            action === 'logdoctor' || action.startsWith('logdoctor:') ||
            action === 'srvstatus' || action.startsWith('srvstatus:') ||
            action === 'learn' || action.startsWith('learn:')) {
            // 4+5+11+17 Telegram control (Msk 2026-12-15): Post Sajano
            // Preview Approve, Log Doctor, Server Status select/alert,
            // Bhul theke shekhe list/add/delete. Sub shudhu nijer data.
            const f45 = require('./features451117');
            const kb45 = (rows) => ({ inline_keyboard: rows });
            const homeData = activeSubSlot ? 'subctx:' + activeSubSlot + ':menu' : 'menu';
            const backHome = (back) => [{ text: '⬅️ Back', callback_data: back }, { text: '🏠 Main Menu', callback_data: homeData }];
            const inScope = (fn) => withActiveBotScope(fn);
            const fetchGroups = async () => {
                const sock = deps.getSock?.();
                if (!sock?.groupFetchAllParticipating) return null;
                try {
                    const all = await Promise.race([sock.groupFetchAllParticipating(),
                        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]) || {};
                    return Object.entries(all).map(([jid, g]) => ({ jid, subject: g?.subject || 'Group' }))
                        .sort((a, b) => a.subject.localeCompare(b.subject));
                } catch { return null; }
            };
            const groupPicker = async (title, cbPrefix, back) => {
                const groups = await fetchGroups();
                if (!groups) { await send('👥 WhatsApp connected না — group list আনা যায়নি।', kb45([backHome(back)]), { rich: true }); return 'grp-failed'; }
                lastWaGroups = groups;
                const lines = [title, '', 'কোন group?'];
                groups.slice(0, 20).forEach((g, i) => lines.push(`${i + 1}. 👥 ${g.subject}`));
                if (!groups.length) lines.push('কোনো group নাই।');
                const rows = [];
                for (let i = 0; i < Math.min(groups.length, 20); i += 2)
                    rows.push(groups.slice(i, i + 2).map((g, j) => ({
                        text: truncateGraphemes(`${i + j + 1}. 👥 ${g.subject}`, 60),
                        callback_data: cbPrefix + (i + j), style: ((i / 2) + j) % 2 ? 'success' : 'primary' })));
                rows.push(backHome(back));
                await send(lines.join('\n'), kb45(rows), { rich: true });
                return 'grp-picker';
            };

            /* 4. Post Sajano */
            if (action === 'postsajano') {
                pendingInput = { kind: 'postsajano-text' };
                await send(['✨ Post Sajano', '',
                    'এলোমেলো লেখাটা এই chat-এ পাঠাও — সুন্দর post সাজাইয়া Preview দেখামু।',
                    'Link/number বদলাবে না। Approve করলে group select করে post পাঠাতে পারবা।',
                    'WhatsApp-এও .sajano <লেখা> চলবে।'].join('\n'),
                    kb45([backHome(homeData)]), { rich: true });
                return 'postsajano-prompt';
            }
            if (action === 'postsajano:approve') {
                if (!pendingInput?.sajanoText) return handleAction('postsajano');
                return groupPicker('✨ Post Sajano — Approve হয়েছে', 'postsajano:send:', 'postsajano');
            }
            if (action === 'postsajano:cancel') {
                pendingInput = null;
                await send('❌ Post Sajano cancel করা হয়েছে।', kb45([backHome(homeData)]), { rich: true });
                return 'postsajano-cancel';
            }
            if (action.startsWith('postsajano:send:')) {
                const text = pendingInput?.sajanoText;
                const g = lastWaGroups[Number(action.split(':')[2])];
                const sock = deps.getSock?.();
                if (!text || !g || !sock) return handleAction('postsajano');
                try { await sock.sendMessage(g.jid, { text }); }
                catch { await send('❌ Post পাঠানো যায়নি — আবার try করো।', kb45([backHome('postsajano')]), { rich: true }); return 'postsajano-send-failed'; }
                pendingInput = null;
                await send(['✅ Post পাঠানো হয়েছে', `👥 ${g.subject}`, '', text].join('\n'),
                    kb45([[{ text: '✨ আরেকটা Post', callback_data: 'postsajano', style: 'success' },
                        { text: '🏠 Main Menu', callback_data: homeData }]]), { rich: true });
                return 'postsajano-sent';
            }
            /* 5. Log Doctor */
            if (action === 'logdoctor') {
                pendingInput = { kind: 'logdoctor-text' };
                const rows = [];
                if (!activeSubSlot) rows.push([{ text: '🧾 Recent Log দেখো', callback_data: 'logdoctor:recent', style: 'primary' }]);
                rows.push(backHome(homeData));
                await send(['🩺 Log Doctor', '',
                    'Error-এর লেখাটা এই chat-এ পাঠাও — সহজ বাংলায় বলমু কি হয়েছে, কত serious, কি করবা।',
                    'WhatsApp-এও .logdoctor <error> চলবে।'].join('\n'), kb45(rows), { rich: true });
                return 'logdoctor-prompt';
            }
            if (action === 'logdoctor:recent') {
                if (activeSubSlot) { await send('🩺 Recent log শুধু main Bot-এ। Error-এর লেখাটা পাঠাও।', kb45([backHome('logdoctor')]), { rich: true }); return 'logdoctor-recent-denied'; }
                const raw = recentLogs.slice(-5).join('\n');
                await send((await f45.diagnoseLog(raw)).replace(/\*/g, ''),
                    kb45([[{ text: '🩺 Log Doctor', callback_data: 'logdoctor', style: 'primary' }], backHome(homeData)]), { rich: true });
                return 'logdoctor-recent';
            }
            /* 11. Server Status */
            if (action === 'srvstatus' || action === 'srvstatus:check') {
                if (action === 'srvstatus:check') {
                    await send('🖥️ Server check করতাছি...', kb45([backHome('srvstatus')]), { rich: true });
                    const sock = deps.getSock?.();
                    await inScope(() => f45.tickServers({ force: true,
                        notify: async (text) => { await sendTelegramNotice(text, null, { sock, force: true }); },
                        sendGroup: async (jid, text) => { if (sock) await sock.sendMessage(jid, { text }); } }));
                }
                const servers = inScope(() => f45.listServers());
                const lines = ['🖥️ Server Live Status', '',
                    servers.length ? `Server: ${servers.length}টা — down হইলে Telegram alert যাবে, group notice ON থাকলে group-এও।`
                        : 'কোনো server add করা নাই। ➕ Server Add করে নিজের server select করো (নাম + link বা host:port)।'];
                servers.forEach((s, i) => lines.push('', `${i + 1}. ` + f45.serverStatusText(s)));
                const rows = [];
                servers.forEach((s, i) => {
                    rows.push([
                        { text: `${i + 1}. Monitor ${s.on ? '🟢 ON' : '🔴 OFF'}`, callback_data: 'srvstatus:toggle:' + s.id, style: s.on ? 'success' : 'danger' },
                        { text: `${i + 1}. 👥 Group Notice`, callback_data: 'srvstatus:group:' + s.id, style: 'primary' },
                        { text: `${i + 1}. 🗑️ Delete`, callback_data: 'srvstatus:del:' + s.id, style: 'danger' }]);
                });
                rows.push([{ text: '➕ Server Add', callback_data: 'srvstatus:add', style: 'success' },
                    { text: '🔄 এখনই Check', callback_data: 'srvstatus:check', style: 'primary' }]);
                rows.push(backHome(homeData));
                await send(lines.join('\n'), kb45(rows), { rich: true });
                return 'srvstatus-list';
            }
            if (action === 'srvstatus:add') {
                pendingInput = { kind: 'srvstatus-name' };
                await send('🖥️ Server-এর নাম লিখো (যেমন: Main Server):',
                    kb45([[{ text: '❌ Cancel', callback_data: 'srvstatus', style: 'danger' }]]), { rich: true });
                return 'srvstatus-add-name';
            }
            if (action.startsWith('srvstatus:toggle:')) {
                const sid = action.split(':')[2];
                inScope(() => { const s = f45.getServer(sid); if (s) f45.updateServer(sid, { on: !s.on }); });
                return handleAction('srvstatus');
            }
            if (action.startsWith('srvstatus:del:')) {
                const sid = action.split(':')[2];
                if (action.split(':')[3] !== 'yes') {
                    const s = inScope(() => f45.getServer(sid));
                    await send(`🗑️ ${s ? s.name : 'Server'} delete করবা? Monitor বন্ধ হয়ে যাবে।`,
                        kb45([[{ text: '✅ হ্যাঁ, Delete', callback_data: 'srvstatus:del:' + sid + ':yes', style: 'danger' },
                            { text: '⬅️ Back', callback_data: 'srvstatus' }]]), { rich: true });
                    return 'srvstatus-del-confirm';
                }
                inScope(() => f45.deleteServer(sid));
                return handleAction('srvstatus');
            }
            if (action.startsWith('srvstatus:group:')) {
                const sid = action.split(':')[2];
                const s = inScope(() => f45.getServer(sid));
                if (!s) return handleAction('srvstatus');
                pendingInput = { kind: 'srvstatus-group-pick', serverId: sid };
                const r = await groupPicker(`👥 ${s.name} — Group Notice`, 'srvstatus:setgroup:', 'srvstatus');
                if (r === 'grp-picker') {
                    // OFF option-o thakbe picker-er niche
                    await send(`👥 Group Notice এখন: ${s.groupNotice && s.noticeGroupJid ? 'ON ✅ (' + (s.noticeGroupName || 'Group') + ')' : 'OFF ❌'}\nউপরে group select করলে ওই group-এ down/up notice যাবে।`,
                        kb45([[{ text: '🔴 Group Notice OFF', callback_data: 'srvstatus:groupoff:' + sid, style: 'danger' }],
                            backHome('srvstatus')]), { rich: true });
                }
                return 'srvstatus-group-picker';
            }
            if (action.startsWith('srvstatus:setgroup:')) {
                const g = lastWaGroups[Number(action.split(':')[2])];
                const sid = pendingInput?.serverId;
                if (!g || !sid) return handleAction('srvstatus');
                inScope(() => f45.updateServer(sid, { groupNotice: true, noticeGroupJid: g.jid, noticeGroupName: g.subject }));
                pendingInput = null;
                await send(`✅ Group Notice ON — 👥 ${g.subject}\nServer down/up হইলে এই group-এ notice যাবে।`,
                    kb45([backHome('srvstatus')]), { rich: true });
                return 'srvstatus-group-set';
            }
            if (action.startsWith('srvstatus:groupoff:')) {
                inScope(() => f45.updateServer(action.split(':')[2], { groupNotice: false }));
                pendingInput = null;
                return handleAction('srvstatus');
            }
            /* 17. Bhul theke shekhe */
            if (action === 'learn') {
                const list = inScope(() => f45.listCorrections());
                const lines = ['🧠 ভুল থেকে শেখে', '',
                    list.length ? `শেখানো উত্তর: ${list.length}টা — একই প্রশ্নে এখন সঠিকটাই যাবে।`
                        : 'এখনো কিছু শেখানো হয়নি। Bot ভুল reply দিলে ওইটায় ❌ reaction দাও, তারপর সঠিকটা লিখো।'];
                list.slice(0, 10).forEach((c, i) => lines.push('', `${i + 1}. ❓ ${c.question}`, `✅ ${c.correct}`));
                const rows = list.slice(0, 10).map((c, i) => [{
                    text: truncateGraphemes(`${i + 1}. 🗑️ Delete — ${c.question}`, 60),
                    callback_data: 'learn:del:' + c.id, style: 'danger' }]);
                rows.push([{ text: '➕ শেখাও (প্রশ্ন + উত্তর)', callback_data: 'learn:add', style: 'success' }]);
                rows.push(backHome(homeData));
                await send(lines.join('\n'), kb45(rows), { rich: true });
                return 'learn-list';
            }
            if (action === 'learn:add') {
                pendingInput = { kind: 'learn-q' };
                await send('🧠 কোন প্রশ্নের উত্তর শেখাবা? প্রশ্নটা লিখো:',
                    kb45([[{ text: '❌ Cancel', callback_data: 'learn', style: 'danger' }]]), { rich: true });
                return 'learn-add-q';
            }
            if (action.startsWith('learn:del:')) {
                inScope(() => f45.deleteCorrection(action.split(':')[2]));
                return handleAction('learn');
            }
            return 'postsajano-prompt';
        }
        if (action === 'chanwa' || action.startsWith('chanwa:')) return withActiveBotScope(async () => { // sub hole data/sub-<slot>/channelToWhatsApp.json, main hole main file
            const cw = require('./channelToWhatsApp');
            const cwKb = (rows) => ({ inline_keyboard: rows });
            const cwList = async () => {
                // Raw -100... ID dekhabe na: title/username na thakle getChat
                // diye resolve kore save (bot channel admin holei pawa jay).
                for (const m of cw.listMappings()) {
                    if (m.channelTitle && m.channelUsername) continue;
                    try {
                        const chat = await tgApi(fetchImpl, token, 'getChat',
                            { chat_id: m.channelId || ('@' + m.channelUsername) });
                        const patch = {};
                        if (chat?.title) patch.channelTitle = chat.title;
                        if (chat?.username) patch.channelUsername = String(chat.username).toLowerCase();
                        if (chat?.id && !m.channelId) patch.channelId = String(chat.id);
                        if (Object.keys(patch).length) cw.updateMapping(m.id, patch);
                    } catch {}
                }
                const maps = cw.listMappings();
                const lines = ['📣 Channel → WhatsApp', ''];
                if (!maps.length) lines.push('কোনো mapping নাই.');
                maps.forEach((m, i) => lines.push(`${i + 1}. 📺 ${cw.channelLabel(m)} → 👥 ${m.groupName} — ${m.enabled ? 'ON ✅' : 'OFF ❌'}`));
                lines.push('', '✏️ Channel post edit করলে WhatsApp post-ও edit হবে.', '⚠️ Mahiru control bot-ke channel-এর admin করতে হবে, না হলে post আসবে না.');
                const rows = [];
                maps.forEach((m, i) => {
                    rows.push([
                        { text: `${i + 1}. ${m.enabled ? '🟢 ON' : '🔴 OFF'}`, callback_data: 'chanwa:toggle:' + m.id, style: m.enabled ? 'success' : 'danger' },
                        { text: '🔘 Button', callback_data: 'chanwa:btnmap:' + m.id, style: 'primary' },
                        { text: '🗑️ Delete', callback_data: 'chanwa:del:' + m.id, style: 'danger' }]);
                });
                rows.push([{ text: '🔘 Button System', callback_data: 'chanwa:btn', style: 'primary' },
                    { text: '⚙️ Duplicate / Watermark', callback_data: 'chanwa:set', style: 'primary' }]);
                rows.push([{ text: '➕ নতুন Mapping add করো', callback_data: 'chanwa:add', style: 'success' }]);
                await send(lines.join('\n'), cwKb(rows), { rich: true });
                return 'chanwa-list';
            };

            // ♻️ Duplicate + 💧 Watermark (Msk 2026-12-15): proti
            // mapping group-er alada ON/OFF, upore lekha, tap-e edit.
            const cwSetList = async () => {
                const gf = require('./groupFeatures5');
                const maps = cw.listMappings();
                const lines = ['⚙️ Duplicate / Watermark', ''];
                if (!maps.length) lines.push('কোনো mapping নাই — আগে Mapping add করো।');
                const rows = [];
                maps.forEach((m, i) => {
                    const c = gf.getCfg(m.groupJid);
                    lines.push(`${i + 1}. 👥 ${m.groupName}`,
                        `♻️ Duplicate Post Detection — ${c.dup.on ? 'ON ✅' : 'OFF ❌'}`,
                        `💧 Auto Watermark — ${c.wm.on ? 'ON ✅' : 'OFF ❌'}`,
                        `📣 Channel post-এ Watermark — ${c.wm.chan ? 'ON ✅' : 'OFF ❌'}`,
                        `✏️ Text: ${c.wm.text} | 🎨 Color: ${c.wm.color}`,
                        `📍 Position: ${c.wm.position} | 🔠 Size: ${c.wm.size}% | 🌫️ Opacity: ${c.wm.opacity}%`, '');
                    rows.push([
                        { text: `${i + 1}. Duplicate ${c.dup.on ? '🟢 ON' : '🔴 OFF'}`, callback_data: 'chanwa:setdup:' + m.id, style: c.dup.on ? 'success' : 'danger' },
                        { text: `${i + 1}. Watermark ${c.wm.on ? '🟢 ON' : '🔴 OFF'}`, callback_data: 'chanwa:setwm:' + m.id, style: c.wm.on ? 'success' : 'danger' },
                        { text: `${i + 1}. Channel ${c.wm.chan ? '🟢 ON' : '🔴 OFF'}`, callback_data: 'chanwa:setwmchan:' + m.id, style: c.wm.chan ? 'success' : 'danger' }]);
                    rows.push([
                        { text: '✏️ Text', callback_data: 'chanwa:setwmtext:' + m.id, style: 'primary' },
                        { text: '🎨 Color', callback_data: 'chanwa:setwmcolor:' + m.id, style: 'primary' },
                        { text: '📍 Position', callback_data: 'chanwa:setwmpos:' + m.id, style: 'primary' }]);
                    rows.push([
                        { text: '🔠 Size', callback_data: 'chanwa:setwmsize:' + m.id, style: 'primary' },
                        { text: '🌫️ Opacity', callback_data: 'chanwa:setwmopacity:' + m.id, style: 'primary' }]);
                });
                lines.push('একই post/link/ছবি আগে group-এ গেলে duplicate আটকাবে। Watermark ছবিতে branding বসাবে (default উপরে ডান পাশে), fail হইলে original ছবিই যাবে। Color/Position/Size/Opacity button-এ tap করলে পরেরটা আসবে, edit in place হইবো।');
                rows.push([{ text: '⬅️ Back', callback_data: 'chanwa' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
                await send(lines.join('\n'), cwKb(rows), { rich: true });
                return 'chanwa-set-list';
            };
            if (action === 'chanwa:set') return cwSetList();
            if (action.startsWith('chanwa:setdup:') || action.startsWith('chanwa:setwm:') ||
                action.startsWith('chanwa:setwmtext:') || action.startsWith('chanwa:setwmchan:') ||
                action.startsWith('chanwa:setwmcolor:') || action.startsWith('chanwa:setwmpos:') ||
                action.startsWith('chanwa:setwmsize:') || action.startsWith('chanwa:setwmopacity:')) {
                const gf = require('./groupFeatures5');
                const id = action.split(':')[2];
                const m = cw.listMappings().find(x => x.id === id);
                if (!m) return cwSetList();
                if (action.startsWith('chanwa:setdup:'))
                    gf.setCfg(m.groupJid, c => c.dup.on = !c.dup.on);
                else if (action.startsWith('chanwa:setwmtext:')) {
                    pendingInput = { kind: 'chanwa-wm-text', groupJid: m.groupJid };
                    await send(`✏️ Watermark-এর নতুন text লিখো (এখন: ${gf.getCfg(m.groupJid).wm.text}):`,
                        cwKb([[{ text: '❌ Cancel', callback_data: 'chanwa:set', style: 'danger' }]]));
                    return 'chanwa-wm-text-prompt';
                } else if (action.startsWith('chanwa:setwmchan:'))
                    gf.setCfg(m.groupJid, c => c.wm.chan = !c.wm.chan);
                else if (action.startsWith('chanwa:setwmcolor:')) gf.setCfg(m.groupJid, c => {
                    const cols = Object.values(gf.WM_COLORS).filter((v, i, a) => a.indexOf(v) === i);
                    c.wm.color = cols[(cols.indexOf(c.wm.color) + 1) % cols.length]; c.wm.on = true; });
                else if (action.startsWith('chanwa:setwmpos:')) gf.setCfg(m.groupJid, c => {
                    c.wm.position = gf.WM_POSITIONS[(gf.WM_POSITIONS.indexOf(c.wm.position) + 1) % gf.WM_POSITIONS.length];
                    c.wm.on = true; });
                else if (action.startsWith('chanwa:setwmsize:')) gf.setCfg(m.groupJid, c => {
                    const sizes = [3, 4.5, 6, 8, 10];
                    c.wm.size = sizes[(sizes.indexOf(c.wm.size) + 1) % sizes.length]; c.wm.on = true; });
                else if (action.startsWith('chanwa:setwmopacity:')) gf.setCfg(m.groupJid, c => {
                    const ops = [50, 70, 85, 100];
                    c.wm.opacity = ops[(ops.indexOf(c.wm.opacity) + 1) % ops.length]; c.wm.on = true; });
                else gf.setCfg(m.groupJid, c => c.wm.on = !c.wm.on);
                return cwSetList();
            }
            // 🔘 Button System (Msk 2026-12-15, per-group 2026-12-16):
            // Global entry sob mapping-e, mapping-er nijer entry shudhu
            // oi group-e; ek-i text-e nijer-ta global-ke override kore
            // (link/ON-OFF alada). Serial + ON/OFF upore lekha, sob inline.
            const btnScopeCb = (scope) => scope ? 'chanwa:btnmap:' + scope : 'chanwa:btnglobal';
            const btnScopeList = async () => {
                const maps = cw.listMappings();
                const lines = ['🔘 Button System', '',
                    '🌍 Global Button — সব group-এ চলবে',
                    ...maps.map((m, i) => `${i + 1}. 👥 ${m.groupName} — এই group-এর আলাদা Button`),
                    '', 'Channel post-এ নির্দিষ্ট text থাকলে ওই text সরে নিচে button row-তে আসবে, tap করলে link খুলবে।'];
                const rows = [[{ text: '🌍 Global Button', callback_data: 'chanwa:btnglobal', style: 'primary' }]];
                maps.forEach((m, i) => rows.push([
                    { text: `${i + 1}. 👥 ${m.groupName}`, callback_data: 'chanwa:btnmap:' + m.id,
                      style: i % 2 ? 'success' : 'primary' }]));
                rows.push([{ text: '⬅️ Back', callback_data: 'chanwa' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
                await send(lines.join('\n'), cwKb(rows), { rich: true });
                return 'chanwa-btn-scope-list';
            };
            const btnList = async (scope = '') => {
                const mapping = scope ? cw.listMappings().find(m => m.id === scope) : null;
                if (scope && !mapping) return btnScopeList();
                const own = cw.listButtons(undefined, scope);
                const entries = scope ? cw.buttonsForMapping(scope) : own;
                const lines = [scope ? `🔘 Button — 👥 ${mapping.groupName}` : '🔘 Global Button', '',
                    scope ? 'এই group-এর নিজের Button 👥 সব post-এই থাকবে (যাই post করো)। Global Button 🌍 আগের মতো text থাকলেই আসবে। একই text-এ নিজেরটা চলবে।'
                          : 'সব group-এ চলবে, post-এ ওই text থাকলেই আসবে। সব post-এ button চাইলে Button System থেকে ওই group-এর নিজের Button বসাও।', ''];
                if (!entries.length) lines.push('কোনো button entry নাই।');
                entries.forEach((b, i) => lines.push(
                    `${i + 1}. ${scope ? ((b.mappingId || '') === scope ? '👥' : '🌍') + ' ' : ''}${cw.isCopyButton(b) ? '📋' : '🔘'} ${b.text} — ${b.enabled ? 'ON ✅' : 'OFF ❌'}`,
                    cw.isCopyButton(b) ? `📋 Copy: ${String(b.copyText).slice(0, 80)}` : `🔗 ${b.url}`));
                const rows = [];
                entries.forEach((b, i) => {
                    if (scope && (b.mappingId || '') !== scope) {
                        rows.push([{ text: `${i + 1}. 🎛️ এই group-এ বদলাও`,
                            callback_data: `chanwa:btnover:${scope}:${b.id}`, style: 'primary' }]);
                        return;
                    }
                    rows.push([
                        { text: `${i + 1}. ${b.enabled ? '🟢 ON' : '🔴 OFF'}`, callback_data: 'chanwa:btntoggle:' + b.id, style: b.enabled ? 'success' : 'danger' },
                        { text: '✏️ Text', callback_data: 'chanwa:btntext:' + b.id, style: 'primary' },
                        cw.isCopyButton(b)
                            ? { text: '📋 Copy Text', callback_data: 'chanwa:btncopy:' + b.id, style: 'primary' }
                            : { text: '🔗 Link', callback_data: 'chanwa:btnlink:' + b.id, style: 'primary' },
                        { text: '🗑️ Delete', callback_data: 'chanwa:btndel:' + b.id, style: 'danger' }]);
                });
                rows.push([{ text: '➕ নতুন Button add করো',
                    callback_data: 'chanwa:btnadd:' + (scope || 'global'), style: 'success' },
                    { text: '📋 Copy Button add করো',
                    callback_data: 'chanwa:btnaddcopy:' + (scope || 'global'), style: 'primary' }]);
                rows.push([{ text: '⬅️ Back', callback_data: 'chanwa:btn' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
                await send(lines.join('\n'), cwKb(rows), { rich: true });
                return scope ? 'chanwa-btn-map-list' : 'chanwa-btn-list';
            };
            const btnEntryScope = (id) =>
                cw.listAllButtons().find(x => x.id === id)?.mappingId || '';
            if (action === 'chanwa:btn') return btnScopeList();
            if (action === 'chanwa:btnglobal') return btnList('');
            if (action.startsWith('chanwa:btnmap:')) return btnList(action.slice(14));
            if (action.startsWith('chanwa:btnover:')) {
                const [, , mapId, btnId] = action.split(':');
                const r = cw.overrideButton(btnId, mapId);
                if (!r.ok) return btnScopeList();
                return btnList(mapId);
            }
            if (action === 'chanwa:btnadd' || action.startsWith('chanwa:btnadd:')) {
                const scope = action === 'chanwa:btnadd' ? '' :
                    (action.slice(14) === 'global' ? '' : action.slice(14));
                if (scope && !cw.listMappings().some(m => m.id === scope)) return btnScopeList();
                pendingInput = { kind: 'chanwa-btn-add-text', mappingId: scope };
                await send('🔘 Button-এর text লিখো (post-এ যেই text থাকলে button আসবে):',
                    cwKb([[{ text: '❌ Cancel', callback_data: btnScopeCb(scope), style: 'danger' }]]));
                return 'chanwa-btn-add-prompt';
            }
            if (action.startsWith('chanwa:btnaddcopy:')) {
                const scope = action.slice(18) === 'global' ? '' : action.slice(18);
                if (scope && !cw.listMappings().some(m => m.id === scope)) return btnScopeList();
                pendingInput = { kind: 'chanwa-btn-addcopy-text', mappingId: scope };
                await send('📋 Copy Button-এর text লিখো (button-এ যেই লেখা দেখবে):',
                    cwKb([[{ text: '❌ Cancel', callback_data: btnScopeCb(scope), style: 'danger' }]]));
                return 'chanwa-btn-addcopy-prompt';
            }
            if (action.startsWith('chanwa:btncopy:')) {
                const b = cw.listAllButtons().find(x => x.id === action.slice(15));
                if (!b) return btnScopeList();
                pendingInput = { kind: 'chanwa-btn-edit-copy', id: b.id, mappingId: b.mappingId || '' };
                await send('📋 নতুন copy text লিখো (tap করলে এইটাই copy হবে):',
                    cwKb([[{ text: '❌ Cancel', callback_data: btnScopeCb(b.mappingId || ''), style: 'danger' }]]));
                return 'chanwa-btn-copy-prompt';
            }
            if (action.startsWith('chanwa:btntoggle:')) {
                const b = cw.listAllButtons().find(x => x.id === action.slice(17));
                if (b) cw.updateButton(b.id, { enabled: !b.enabled });
                return btnList(b?.mappingId || '');
            }
            if (action.startsWith('chanwa:btntext:')) {
                const b = cw.listAllButtons().find(x => x.id === action.slice(15));
                if (!b) return btnScopeList();
                pendingInput = { kind: 'chanwa-btn-edit-text', id: b.id, mappingId: b.mappingId || '' };
                await send(`✏️ নতুন text লিখো (এখন: ${b.text}):`,
                    cwKb([[{ text: '❌ Cancel', callback_data: btnScopeCb(b.mappingId || ''), style: 'danger' }]]));
                return 'chanwa-btn-text-prompt';
            }
            if (action.startsWith('chanwa:btnlink:')) {
                const b = cw.listAllButtons().find(x => x.id === action.slice(15));
                if (!b) return btnScopeList();
                pendingInput = { kind: 'chanwa-btn-edit-link', id: b.id, mappingId: b.mappingId || '' };
                await send(`🔗 নতুন link লিখো (এখন: ${b.url}):`,
                    cwKb([[{ text: '❌ Cancel', callback_data: btnScopeCb(b.mappingId || ''), style: 'danger' }]]));
                return 'chanwa-btn-link-prompt';
            }
            if (action.startsWith('chanwa:btndel:')) {
                const id = action.slice(14);
                const b = cw.listAllButtons().find(x => x.id === id);
                await send(`🗑️ Delete করবা?\n🔘 ${b?.text || ''}\n${b && cw.isCopyButton(b) ? '📋 Copy: ' + String(b.copyText).slice(0, 80) : '🔗 ' + (b?.url || '')}`,
                    cwKb([[{ text: '✅ হ্যাঁ, Delete', callback_data: 'chanwa:btndelyes:' + id, style: 'danger' },
                           { text: '❌ Cancel', callback_data: btnScopeCb(b?.mappingId || '') }]]));
                return 'chanwa-btn-del-confirm';
            }
            if (action.startsWith('chanwa:btndelyes:')) {
                const id = action.slice(17), scope = btnEntryScope(id);
                cw.deleteButton(id); return btnList(scope);
            }
            if (action === 'chanwa') return cwList();
            if (action === 'chanwa:add') {
                pendingInput = { kind: 'chanwa-channel' };
                await send('📺 Channel-এর username / link / ID লিখো:\n• @channelname\n• https://t.me/channelname\n• -100xxxxxxxxxx (private channel)', cwKb([[{ text: '❌ Cancel', callback_data: 'chanwa', style: 'danger' }]]));
                return 'chanwa-add-prompt';
            }
            if (action.startsWith('chanwa:toggle:')) {
                const m = cw.listMappings().find(x => x.id === action.slice(14));
                if (m) cw.updateMapping(m.id, { enabled: !m.enabled });
                return cwList();
            }
            if (action.startsWith('chanwa:del:')) {
                const id = action.slice(11);
                const m = cw.listMappings().find(x => x.id === id);
                await send(`🗑️ Delete করবা?\n📺 ${m ? cw.channelLabel(m) : ''} → 👥 ${m?.groupName || ''}`,
                    cwKb([[{ text: '✅ হ্যাঁ, Delete', callback_data: 'chanwa:delyes:' + id, style: 'danger' }, { text: '❌ Cancel', callback_data: 'chanwa' }]]));
                return 'chanwa-del-confirm';
            }
            if (action.startsWith('chanwa:delyes:')) { cw.deleteMapping(action.slice(14)); return cwList(); }
            if (action.startsWith('chanwa:groups:')) {
                const page = Math.max(0, Number(action.split(':')[2]) || 0);
                const pend = pendingInput?.kind === 'chanwa-group' ? pendingInput : null;
                if (!pend) return cwList();
                const sock = deps.getSock?.();
                if (!sock?.groupFetchAllParticipating) { await send('👥 WhatsApp connected না — group list আনা যায়নি.', cwKb([[{ text: '📣 Channel → WhatsApp', callback_data: 'chanwa' }]])); return 'chanwa-no-sock'; }
                let groups = [];
                try {
                    const all = await Promise.race([sock.groupFetchAllParticipating(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]) || {};
                    groups = Object.entries(all).map(([jid, g]) => ({ jid, subject: g?.subject || 'Group' })).sort((a, b) => a.subject.localeCompare(b.subject));
                } catch { await send('👥 Groups list আনা যায়নি (timeout).', cwKb([[{ text: '📣 Channel → WhatsApp', callback_data: 'chanwa' }]])); return 'chanwa-groups-failed'; }
                lastWaGroups = groups;
                const PAGE = 10, slice = groups.slice(page * PAGE, page * PAGE + PAGE);
                const rows = [];
                for (let i = 0; i < slice.length; i += 2)
                    rows.push(slice.slice(i, i + 2).map((g, j) => ({ text: truncateGraphemes(`${page * PAGE + i + j + 1}. 👥 ${g.subject}`, 60), callback_data: 'chanwa:group:' + (page * PAGE + i + j), style: ((i / 2) + j) % 2 ? 'success' : 'primary' })));
                const nav = [];
                if (page > 0) nav.push({ text: '⬅️ Prev', callback_data: 'chanwa:groups:' + (page - 1) });
                if ((page + 1) * PAGE < groups.length) nav.push({ text: 'Next ➡️', callback_data: 'chanwa:groups:' + (page + 1) });
                if (nav.length) rows.push(nav);
                rows.push([{ text: '❌ Cancel', callback_data: 'chanwa', style: 'danger' }]);
                await send(`📺 ${pend.channelUsername ? '@' + pend.channelUsername : pend.channelId}\n👥 কোন WhatsApp group-এ post যাবে? (${groups.length}ta)`, cwKb(rows), { rich: true });
                return 'chanwa-group-picker';
            }
            if (action.startsWith('chanwa:group:')) {
                const pend = pendingInput?.kind === 'chanwa-group' ? pendingInput : null;
                const g = lastWaGroups[Number(action.split(':')[2])];
                if (!pend || !g) return cwList();
                pendingInput = null;
                // Channel title/id verify (bot admin na hole getChat fail hote pare — mapping tobu save, notice-e bola ache)
                let title = '', cid = pend.channelId || '';
                try {
                    const chat = await tgApi(fetchImpl, token, 'getChat', { chat_id: pend.channelUsername ? '@' + pend.channelUsername : pend.channelId });
                    title = chat?.title || ''; if (chat?.id) cid = String(chat.id);
                } catch {}
                const r = cw.addMapping({ channelId: cid, channelUsername: pend.channelUsername || '', channelTitle: title, groupJid: g.jid, groupName: g.subject });
                if (!r.ok) { await send('⚠️ এই channel → group mapping আগে থেকেই আছে.', cwKb([[{ text: '📣 Channel → WhatsApp', callback_data: 'chanwa' }]])); return 'chanwa-duplicate'; }
                await send(`✅ Mapping add হয়েছে\n📺 ${cw.channelLabel(r.mapping)} → 👥 ${g.subject} — ON ✅\n\n⚠️ Mahiru control bot-ke channel-এর admin করে দাও, তারপর channel-এ post করলেই AI sajiye group-এ চলে যাবে.`, cwKb([
                    [{ text: '📣 Channel → WhatsApp', callback_data: 'chanwa' }]]), { rich: true });
                return 'chanwa-added';
            }
            return cwList();
        });
        if (action === 'groups' || action.startsWith('groups:')) {
            const sock = deps.getSock?.();
            const page = Math.max(0, Number(action.split(':')[1]) || 0);
            if (!sock?.groupFetchAllParticipating) { await send('👥 Groups: unknown (WhatsApp connected না)', mainKeyboard()); return 'groups'; }
            let groups = [];
            try {
                const all = await Promise.race([sock.groupFetchAllParticipating(),
                    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]) || {};
                groups = Object.entries(all).map(([jid, g]) => ({ jid, subject: g?.subject || 'Group', participants: g?.participants || [], announce: Boolean(g?.announce), desc: g?.desc || '' }))
                    .sort((a, b) => a.subject.localeCompare(b.subject));
            } catch { await send('👥 Groups list আনা যায়নি (timeout).', mainKeyboard()); return 'groups'; }
            lastWaGroups = groups;
            const PAGE = 10, pageGroups = groups.slice(page * PAGE, page * PAGE + PAGE);
            await Promise.all(pageGroups.map(async g => { if (!realLabel(g.subject)) { const sub = await resolveGroupSubject(g.jid, g.subject); if (sub) g.subject = sub; } }));
            // Serial list: 1. 2. 3. ... one group per row, tap name = group open
            const rows = pageGroups.map((g, i) => [{ text: `${page * PAGE + i + 1}. 👥 ${g.subject} (${g.participants.length})`.slice(0, 60), callback_data: 'wagroup:' + (page * PAGE + i) }]);
            const nav = [];
            if (page > 0) nav.push({ text: '⬅️ Prev', callback_data: 'groups:' + (page - 1) });
            if ((page + 1) * PAGE < groups.length) nav.push({ text: 'Next ➡️', callback_data: 'groups:' + (page + 1) });
            if (nav.length) rows.push(nav);
            rows.push([{ text: '⬅️ Main Menu', callback_data: 'menu' }]);
            const groupsTitle = `👥 Groups (${groups.length}ta${groups.length > PAGE ? `, page ${page + 1}/${Math.ceil(groups.length / PAGE)}` : ''})`;
            await send(groupsTitle, { inline_keyboard: rows }, { richHtml: richListHtml(groupsTitle, [{ heading: '👥 Group List',
                items: pageGroups.map((g, i) => `${page * PAGE + i + 1}. 👥 ${g.subject} — ${g.participants.length} members${g.announce ? ' • 🔇 announce-only' : ''}`) }]) });
            return 'groups';
        }
        if (action === 'logs') {
            const logs = ownRecentLogs();
            await send(logs.length ? '🧾 Last 5 errors/warnings:\n\n' + logs.slice(-5).join('\n') : '🧾 Recent error/warning নাই ✅', activeSubSlot ? { inline_keyboard: [[{ text: '⬅️ Status & Info', callback_data: 'subctx:' + activeSubSlot + ':cat-status' }]] } : mainKeyboard(), { rich: true });
            return 'logs';
        }


        if (action === 'wa' || action.startsWith('wa:') || action.startsWith('wagroups') || action.startsWith('wagroup:') ||
            action.startsWith('wamembers:') || action.startsWith('wamember:') || action.startsWith('waact:') ||
            action.startsWith('wachatact:') || action.startsWith('wamsg:') || action.startsWith('wasend:')) {
            const sock = deps.getSock?.();
            const inbox = scopedInbox();
            if (!sock) { await send('❌ WhatsApp connected না.', mainKeyboard()); return 'wa-no-sock'; }
            const backWa = [{ text: '⬅️ WA Control', callback_data: 'wa', style: 'default' }, { text: '🏠 Main Menu', callback_data: 'menu' }];
            const fetchGroups = async () => {
                let all = {};
                try { all = await Promise.race([sock.groupFetchAllParticipating(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]) || {}; } catch {}
                return Object.entries(all).map(([jid, g]) => ({ jid, subject: g?.subject || 'Group', participants: g?.participants || [], announce: Boolean(g?.announce), desc: g?.desc || '' }))
                    .sort((a, b) => a.subject.localeCompare(b.subject));
            };
            if (action === 'wa') {
                if (role === 'sub') {
                    await send(`📱 ${subLabel(subSlot)} WA Control:`, { inline_keyboard: [
                        [{ text: '👥 Group Controls', callback_data: 'wagroups:0' }],
                        [{ text: '👤 Profile & Status', callback_data: 'wacat:profile' }],
                        [{ text: '📸 Post Status (photo/video)', callback_data: 'x:statusmedia' }, { text: '🖼️ Profile Picture', callback_data: 'x:profilepic' }],
                        [{ text: `🎛️ ${subLabel(subSlot)} Menu`, callback_data: 'subctx:' + subSlot + ':menu' }]] });
                    return 'wa-menu';
                }
                await send('📱 WhatsApp Control', categoryKeyboard(WA_CATS, 'wacat:', '⬅️ Main Menu', 'menu'));
                return 'wa-menu';
            }
            if (action.startsWith('wa:presence:')) {
                const kind = action.split(':')[2];
                try { await sock.sendPresenceUpdate(kind); await send(`✅ Presence এখন: ${kind}`, { inline_keyboard: [backWa] }); return 'wa-presence'; }
                catch (e) { await send(`❌ Presence failed: ${e.message}`, { inline_keyboard: [backWa] }); return 'wa-presence-failed'; }
            }
            if (action === 'wa:status' || action === 'wa:profilename' || action === 'wa:profileabout') {
                const kind = action === 'wa:status' ? 'wa-status' : action === 'wa:profilename' ? 'wa-profile-name' : 'wa-profile-about';
                pendingInput = { kind };
                await send(action === 'wa:status' ? '📸 Status text লিখে পাঠাও:' : action === 'wa:profilename' ? '👤 নতুন profile name লিখে পাঠাও:' : '📝 নতুন profile about লিখে পাঠাও:',
                    { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'wa' }]] });
                return 'wa-input-prompt';
            }
            if (action.startsWith('wa:sendpick:')) {
                const page = Math.max(0, Number(action.split(':')[2]) || 0);
                const groups = await fetchGroups();
                const chats = inbox.listChats('all');
                const map = new Map();
                for (const c of chats) map.set(c.chatId, { chatId: c.chatId, isGroup: c.isGroup, label: c.isGroup ? (c.groupName || 'Group') : (c.name || 'WhatsApp User'), phone: c.phone || '', lid: c.lid || '', lastTime: c.lastTime || 0 });
                for (const g of groups) {
                    if (!map.has(g.jid)) map.set(g.jid, { chatId: g.jid, isGroup: true, label: g.subject, phone: '', lid: '', lastTime: 0 });
                    else if (realLabel(g.subject)) map.get(g.jid).label = g.subject;
                }
                const all = [...map.values()].sort((a, b) => b.lastTime - a.lastTime);
                await upgradeChatLabels(all);
                lastWaChatIds = all.map(c => c.chatId);
                const PAGE = 10, pageChats = all.slice(page * PAGE, page * PAGE + PAGE);
                const rows = pageChats.map((c, i) => [{ text: `${page * PAGE + i + 1}. ${c.isGroup ? '👥' : '👤'} ${c.label}`.slice(0, 60), callback_data: 'wasend:' + (page * PAGE + i) }]);
                const nav = [];
                if (page > 0) nav.push({ text: '⬅️ Prev', callback_data: 'wa:sendpick:' + (page - 1) });
                if ((page + 1) * PAGE < all.length) nav.push({ text: 'Next ➡️', callback_data: 'wa:sendpick:' + (page + 1) });
                if (nav.length) rows.push(nav);
                rows.push(backWa);
                await send(`✉️ কোন chat-এ message pathaba? (${all.length}ta chat, auto list)`, { inline_keyboard: rows },
                    { richHtml: richListHtml(`✉️ Send Message (${all.length}ta chat)`, [
                        { heading: '💬 Personal Chats', items: pageChats.map((c, i) => ({ c, i })).filter(x => !x.c.isGroup).map(x => `${page * PAGE + x.i + 1}. 👤 ${x.c.label}`) },
                        { heading: '👥 Group Chats', items: pageChats.map((c, i) => ({ c, i })).filter(x => x.c.isGroup).map(x => `${page * PAGE + x.i + 1}. 👥 ${x.c.label}`) }
                    ].filter(sec => sec.items.length)) });
                return 'wa-send-pick';
            }
            if (action.startsWith('wasend:')) {
                const chatId = lastWaChatIds[Number(action.split(':')[1])];
                if (!chatId) { await send('❌ Chat expire হয়েছে, আবার pick করো.', { inline_keyboard: [backWa] }); return 'wa-expired'; }
                pendingInput = { kind: 'wa-send', chatId };
                await send('✉️ Message লিখো, অথবা voice/image/video/file পাঠাও (caption দিলে caption-ও একসাথে যাবে), অথবা preset option-এ tap করো:', { inline_keyboard: [
                    ...replyPresetRows('wasendpreset'),
                    [{ text: '❌ Cancel', callback_data: 'wa' }]] });
                return 'wa-send-prompt';
            }
            if (action.startsWith('wagroups')) {
                const page = Math.max(0, Number(action.split(':')[1]) || 0);
                const groups = await fetchGroups();
                lastWaGroups = groups;
                const PAGE = 10, pageGroups = groups.slice(page * PAGE, page * PAGE + PAGE);
            await Promise.all(pageGroups.map(async g => { if (!realLabel(g.subject)) { const sub = await resolveGroupSubject(g.jid, g.subject); if (sub) g.subject = sub; } }));
                const rows = pageGroups.map((g, i) => [{ text: `${page * PAGE + i + 1}. 👥 ${g.subject} (${g.participants.length})`.slice(0, 60), callback_data: 'wagroup:' + (page * PAGE + i) }]);
                const nav = [];
                if (page > 0) nav.push({ text: '⬅️ Prev', callback_data: 'wagroups:' + (page - 1) });
                if ((page + 1) * PAGE < groups.length) nav.push({ text: 'Next ➡️', callback_data: 'wagroups:' + (page + 1) });
                if (nav.length) rows.push(nav);
                rows.push(backWa);
                const waGroupsTitle = `👥 Group Controls (${groups.length}ta group${groups.length > PAGE ? `, page ${page + 1}/${Math.ceil(groups.length / PAGE)}` : ''})`;
                await send(waGroupsTitle, { inline_keyboard: rows }, { richHtml: richListHtml(waGroupsTitle, [{ heading: '👥 Group List',
                    items: pageGroups.map((g, i) => `${page * PAGE + i + 1}. 👥 ${g.subject} — ${g.participants.length} members${g.announce ? ' • 🔇 announce-only' : ''}`) }]) });
                return 'wa-groups';
            }
            const groupByIndex = async (idx) => {
                if (!lastWaGroups.length) lastWaGroups = await fetchGroups();
                return lastWaGroups[Number(idx)] || null;
            };
            if (action.startsWith('wagroup:')) {
                const idx = Number(action.split(':')[1]);
                const g = await groupByIndex(idx);
                if (!g) { await send('❌ Group expire হয়েছে, list থেকে আবার open করো.', { inline_keyboard: [backWa] }); return 'wa-expired'; }
                let meta = g;
                try { const m = await sock.groupMetadata(g.jid); if (m) meta = { ...g, subject: m.subject || g.subject, participants: m.participants || g.participants, announce: Boolean(m.announce), desc: m.desc || '' }; lastWaGroups[idx] = meta; } catch {}
                await send(`👥 ${escHtml(meta.subject)}\n👥 Members: ${meta.participants.length}\n🔇 Mute (announcement): ${meta.announce ? 'ON' : 'OFF'}${meta.desc ? '\n📝 ' + escHtml(String(meta.desc).slice(0, 200)) : ''}`,
                    { inline_keyboard: [
                        [{ text: '👥 Members', callback_data: `wamembers:${idx}:0` }, { text: meta.announce ? '🔊 Unmute Group' : '🔇 Mute Group', callback_data: `waact:${idx}:mute` }],
                        [{ text: '✏️ Group Name', callback_data: `waact:${idx}:name` }, { text: '📝 Group Description', callback_data: `waact:${idx}:desc` }],
                        [{ text: '🔗 Invite Link', callback_data: `waact:${idx}:link` }, { text: '♻️ Revoke Link', callback_data: `waact:${idx}:revoke` }],
                        [{ text: '📣 Tag All', callback_data: `waact:${idx}:tagall` }, { text: '💬 Send Message', callback_data: `waact:${idx}:send` }],
                        [{ text: '⬅️ Groups', callback_data: 'wagroups:0' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] }, { rich: true });
                return 'wa-group';
            }
            if (action.startsWith('wamembers:')) {
                const [, gidx, pageRaw] = action.split(':');
                const page = Math.max(0, Number(pageRaw) || 0);
                const g = await groupByIndex(gidx);
                if (!g) { await send('❌ Group expire হয়েছে.', { inline_keyboard: [backWa] }); return 'wa-expired'; }
                let participants = g.participants;
                try { const m = await sock.groupMetadata(g.jid); if (m?.participants) { participants = m.participants; lastWaGroups[Number(gidx)] = { ...g, participants }; } } catch {}
                lastWaMembers = participants;
                const PAGE = 10, pageMembers = participants.slice(page * PAGE, page * PAGE + PAGE);
                const rows = [];
                for (let i = 0; i < pageMembers.length; i++) {
                    const pt = pageMembers[i];
                    const pr = await resolvePerson({ phone: phoneDigits(pt.phoneNumber || (String(pt.id || '').includes('@lid') ? '' : pt.id)), lid: lidJid(pt.lid || pt.id), name: pt.notify || pt.name || '' });
                    rows.push([{ text: `${page * PAGE + i + 1}. ${pt.admin ? '👑' : '👤'} ${pr.name || 'WhatsApp User'}`.slice(0, 60), callback_data: `wamember:${gidx}:${page * PAGE + i}` }]);
                }
                const nav = [];
                if (page > 0) nav.push({ text: '⬅️ Prev', callback_data: `wamembers:${gidx}:${page - 1}` });
                if ((page + 1) * PAGE < participants.length) nav.push({ text: 'Next ➡️', callback_data: `wamembers:${gidx}:${page + 1}` });
                if (nav.length) rows.push(nav);
                rows.push([{ text: '⬅️ Group', callback_data: 'wagroup:' + gidx }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
                await send(`👥 ${escHtml(g.subject)} — Members (${participants.length}ta${participants.length > PAGE ? `, page ${page + 1}/${Math.ceil(participants.length / PAGE)}` : ''})`, { inline_keyboard: rows },
                    { richHtml: richListHtml(`👥 ${g.subject} — Members (${participants.length}ta)`, [{ items: rows.slice(0, pageMembers.length).map(r => r[0].text) }]) });
                return 'wa-members';
            }
            if (action.startsWith('wamember:')) {
                const [, gidx, midx] = action.split(':');
                const g = await groupByIndex(gidx);
                const pt = lastWaMembers[Number(midx)];
                if (!g || !pt) { await send('❌ Member expire হয়েছে, list থেকে আবার open করো.', { inline_keyboard: [backWa] }); return 'wa-expired'; }
                const pr = await resolvePerson({ phone: phoneDigits(pt.phoneNumber || (String(pt.id || '').includes('@lid') ? '' : pt.id)), lid: lidJid(pt.lid || pt.id), name: pt.notify || pt.name || '' });
                await send(`👤 ${personText(pr.name, pr.phone)}\n👥 ${escHtml(g.subject)}${pt.admin ? '\n👑 Admin' : ''}`,
                    { inline_keyboard: [
                        [{ text: '⬆️ Promote', callback_data: `waact:${gidx}:promote:${midx}` }, { text: '⬇️ Demote', callback_data: `waact:${gidx}:demote:${midx}` }],
                        [{ text: '⚠️ Warn', callback_data: `waact:${gidx}:warn:${midx}` }, { text: '🚫 Ban', callback_data: `waact:${gidx}:ban:${midx}` }],
                        [{ text: '👢 Kick', callback_data: `waact:${gidx}:kick:${midx}` }, { text: '⛔ Block', callback_data: `waact:${gidx}:block:${midx}` }],
                        [{ text: '⬅️ Members', callback_data: `wamembers:${gidx}:0` }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                return 'wa-member';
            }
            if (action.startsWith('waact:')) {
                const [, gidx, act, midx, confirm] = action.split(':');
                const g = await groupByIndex(gidx);
                if (!g) { await send('❌ Group expire হয়েছে.', { inline_keyboard: [backWa] }); return 'wa-expired'; }
                const pt = midx !== undefined ? lastWaMembers[Number(midx)] : null;
                const targetJid = pt?.id || '';
                // Owner/sudo-r upor warn/kick/ban/block/demote cholbe na
                if (['warn', 'kick', 'ban', 'block', 'demote'].includes(act) && targetJid &&
                    await require('./ownerExempt').isExemptTarget(sock, targetJid, g.jid,
                        [pt?.lid, pt?.phoneNumber].filter(Boolean))) {
                    await send('🛡️ Bot Owner/Sudo-র উপর এই action চলবে না।', { inline_keyboard: [[{ text: '👥 Members', callback_data: `wamembers:${gidx}:0` }]] });
                    return 'wa-exempt';
                }
                const danger = ['kick', 'ban', 'revoke', 'block'].includes(act);
                if (danger && confirm !== 'yes') {
                    await send(`⚠️ Sure? ${act.toUpperCase()} — ${escHtml(g.subject)}`, { inline_keyboard: [[
                        { text: '✅ হ্যাঁ, করো', callback_data: `waact:${gidx}:${act}:${midx ?? ''}:yes` },
                        { text: '❌ Cancel', callback_data: 'wagroup:' + gidx }]] });
                    return 'wa-confirm';
                }
                try {
                    if (act === 'mute') { await sock.groupSettingUpdate(g.jid, g.announce ? 'not_announcement' : 'announcement'); await send(`✅ Group ${g.announce ? 'unmute' : 'mute'} হয়েছে.`, { inline_keyboard: [[{ text: '👥 Group', callback_data: 'wagroup:' + gidx }]] }); }
                    else if (act === 'name') { pendingInput = { kind: 'wa-group-name', chatId: g.jid }; await send('✏️ নতুন group name লিখে পাঠাও:', { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'wagroup:' + gidx }]] }); return 'wa-input-prompt'; }
                    else if (act === 'desc') { pendingInput = { kind: 'wa-group-desc', chatId: g.jid }; await send('📝 নতুন group description লিখে পাঠাও:', { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'wagroup:' + gidx }]] }); return 'wa-input-prompt'; }
                    else if (act === 'send') { pendingInput = { kind: 'wa-send', chatId: g.jid }; await send('💬 Message লিখো, অথবা voice/image/video/file পাঠাও (caption দিলে caption-ও একসাথে যাবে), অথবা preset option-এ tap করো:', { inline_keyboard: [...replyPresetRows('wasendpreset'), [{ text: '❌ Cancel', callback_data: 'wagroup:' + gidx }]] }); return 'wa-send-prompt'; }
                    else if (act === 'link') { const code = await sock.groupInviteCode(g.jid); await send(`🔗 Invite Link:\nhttps://chat.whatsapp.com/${code}`, { inline_keyboard: [[copyButton('Link', 'https://chat.whatsapp.com/' + code)], [{ text: '👥 Group', callback_data: 'wagroup:' + gidx }]] }); }
                    else if (act === 'revoke') { const code = await sock.groupRevokeInvite(g.jid); await send(`♻️ Link revoke হয়েছে. নতুন link:\nhttps://chat.whatsapp.com/${code}`, { inline_keyboard: [[copyButton('Link', 'https://chat.whatsapp.com/' + code)], [{ text: '👥 Group', callback_data: 'wagroup:' + gidx }]] }); }
                    else if (act === 'tagall') {
                        const mentions = (g.participants || []).map(p => p.id).filter(Boolean).slice(0, 256);
                        await waSendConfirmed(sock, g.jid, { text: '📣 ' + mentions.map(m => '@' + m.split('@')[0].split(':')[0]).join(' '), mentions }, undefined, 'Tag All');
                        await send('✅ WhatsApp confirm দিছে — Tag All পাঠানো হয়েছে।', { inline_keyboard: [[{ text: '👥 Group', callback_data: 'wagroup:' + gidx }]] });
                    }
                    else if (act === 'promote' || act === 'demote' || act === 'kick') {
                        await sock.groupParticipantsUpdate(g.jid, [targetJid], act === 'kick' ? 'remove' : act);
                        await send(`✅ ${act} হয়েছে.`, { inline_keyboard: [[{ text: '👥 Members', callback_data: `wamembers:${gidx}:0` }]] });
                    }
                    else if (act === 'warn') {
                        const warnings = readJsonFile(scopedDataRel('warnings.json'), {});
                        warnings[g.jid] = warnings[g.jid] || {};
                        warnings[g.jid][targetJid] = (warnings[g.jid][targetJid] || 0) + 1;
                        const count = warnings[g.jid][targetJid];
                        if (count >= 3) { await sock.groupParticipantsUpdate(g.jid, [targetJid], 'remove'); delete warnings[g.jid][targetJid]; }
                        writeJsonFile(scopedDataRel('warnings.json'), warnings);
                        await send(`⚠️ Warn দেওয়া হয়েছে (${count}/3)${count >= 3 ? ' — 3 warn-এ auto-kick হয়েছে.' : ''}`, { inline_keyboard: [[{ text: '👥 Members', callback_data: `wamembers:${gidx}:0` }]] });
                    }
                    else if (act === 'ban') {
                        const banned = readJsonFile(scopedDataRel('banned.json'), []);
                        const list = Array.isArray(banned) ? banned : Object.keys(banned || {});
                        if (!list.includes(targetJid)) list.push(targetJid);
                        writeJsonFile(scopedDataRel('banned.json'), list);
                        await send('🚫 Ban হয়েছে (bot use করতে পারবে না).', { inline_keyboard: [[{ text: '👥 Members', callback_data: `wamembers:${gidx}:0` }]] });
                    }
                    else if (act === 'block') { await sock.updateBlockStatus(targetJid, 'block'); await send('⛔ Block হয়েছে.', { inline_keyboard: [[{ text: '👥 Members', callback_data: `wamembers:${gidx}:0` }]] }); }
                    else { await send('❌ Unknown action.', { inline_keyboard: [backWa] }); return 'wa-unknown'; }
                    return 'wa-action-ok';
                } catch (e) { await send(`❌ ${act} failed: ${e.message}\nBot group admin আছে কেনা check করো.`, { inline_keyboard: [[{ text: '👥 Group', callback_data: 'wagroup:' + gidx }]] }); return 'wa-action-failed'; }
            }
            if (action.startsWith('wachatact:')) {
                const idx = Number(action.split(':')[1]);
                const chatId = lastChatIds[idx];
                const chat = chatId ? inbox.getChat(chatId) : null;
                if (!chat) { await send('❌ Chat expire হয়েছে, list থেকে আবার open করো.', mainKeyboard()); return 'wa-expired'; }
                const msgs = (chat.messages || []).slice(-5);
                const offset = (chat.messages || []).length - msgs.length;
                const rows = [];
                if (!chat.isGroup) rows.push([{ text: '⛔ Block', callback_data: `wamsg:${idx}:block` }, { text: '✅ Unblock', callback_data: `wamsg:${idx}:unblock` }]);
                rows.push([{ text: '⌨️ Typing...', callback_data: `wamsg:${idx}:typing` }, { text: '🔇 Mute Chat', callback_data: `wamsg:${idx}:mutechat` }]);
                msgs.forEach((m, i) => {
                    rows.push([
                        { text: `❤️ React: ${String(m.text || '(media)').slice(0, 20)}`, callback_data: `wamsg:${idx}:react:${offset + i}` },
                        { text: '🗑️ Delete', callback_data: `wamsg:${idx}:delete:${offset + i}` }]);
                });
                rows.push([{ text: '⬅️ Thread', callback_data: 'inboxchat:' + idx }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
                await send('⚙️ Chat Actions — button tap করো:', { inline_keyboard: rows });
                return 'wa-chat-actions';
            }
            if (action.startsWith('wamsg:')) {
                const [, idx, act, msgIdx, confirm] = action.split(':');
                const chatId = lastChatIds[Number(idx)];
                const chat = chatId ? inbox.getChat(chatId) : null;
                if (!chat) { await send('❌ Chat expire হয়েছে.', mainKeyboard()); return 'wa-expired'; }
                if (['block', 'delete'].includes(act) && confirm !== 'yes') {
                    await send(`⚠️ Sure? ${act.toUpperCase()} করবা?`, { inline_keyboard: [[
                        { text: '✅ হ্যাঁ, করো', callback_data: `wamsg:${idx}:${act}:${msgIdx ?? ''}:yes` },
                        { text: '❌ Cancel', callback_data: 'wachatact:' + idx }]] });
                    return 'wa-confirm';
                }
                try {
                    if (act === 'block' || act === 'unblock') await sock.updateBlockStatus(chat.chatId, act);
                    else if (act === 'typing') { await sock.sendPresenceUpdate('composing', chat.chatId); setTimeout(() => sock.sendPresenceUpdate('paused', chat.chatId).catch(() => {}), 3000); }
                    else if (act === 'mutechat') await sock.chatModify({ mute: 8 * 60 * 60 * 1000 }, chat.chatId);
                    else if (act === 'react' || act === 'delete') {
                        const m = chat.messages?.[Number(msgIdx)];
                        if (!m) throw new Error('Message expire হয়েছে');
                        const key = { remoteJid: chat.chatId, id: m.msgId, fromMe: Boolean(m.fromMe), ...(m.participant ? { participant: m.participant } : {}) };
                        if (act === 'react') await sock.sendMessage(chat.chatId, { react: { text: '❤️', key } });
                        else await sock.sendMessage(chat.chatId, { delete: key });
                    }
                    await send(`✅ ${act} হয়েছে.`, { inline_keyboard: [[{ text: '⚙️ Chat Actions', callback_data: 'wachatact:' + idx }, { text: '💬 Thread', callback_data: 'inboxchat:' + idx }]] });
                    return 'wa-msg-ok';
                } catch (e) { await send(`❌ ${act} failed: ${e.message}`, { inline_keyboard: [[{ text: '⚙️ Chat Actions', callback_data: 'wachatact:' + idx }]] }); return 'wa-msg-failed'; }
            }
            return 'wa-unknown';
        }
        if (action === 'inbox' || action.startsWith('inboxchats:') || action.startsWith('inboxchat:') ||
            action.startsWith('inboxview:') || action.startsWith('inboxreply:') || action.startsWith('inboxmsgreply:') ||
            action.startsWith('inboxpreset:') || action.startsWith('inboxmsgpreset:') || action.startsWith('inboxchatreply:') || action.startsWith('inboxchatpreset:') ||
            action === 'inboxrecent' || action === 'inboxown' || action === 'inboxclear' || action === 'inboxclear_yes') {
            const inbox = scopedInbox();
            const sock = deps.getSock?.();
            const groupNames = {};
            if (sock?.groupFetchAllParticipating) {
                try { const all = await Promise.race([sock.groupFetchAllParticipating(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 5000))]);
                    for (const [jid, g] of Object.entries(all || {})) groupNames[jid] = g?.subject || ''; } catch {}
            }
            const fmtTime = (t) => t ? formatDhaka(t) : '';
            const enrich = async (item) => {
                const pr = await resolvePerson({ phone: item.senderPhone, lid: item.senderLid, name: item.senderName });
                return { ...item, name: pr.name || item.senderName || '', phone: pr.phone, group: item.isGroup ? (groupNames[item.chatId] || item.groupName || 'Group') : 'Inbox' };
            };
            const recordOwn = (chatId, text, result, isGroup, quote) => {
                try { inbox.record({ chatId, msgId: result?.key?.id || ('tg-' + Date.now()), senderName: 'Me', isGroup: Boolean(isGroup), fromMe: true, text, quote: quote ? replyQuoteOf(quote) : null, time: Date.now() }); } catch {}
            };
            const sendReply = async (item, text) => {
                if (!sock?.sendMessage) throw new Error('WhatsApp connected না');
                const result = await waSendConfirmed(sock, item.chatId, { text }, { quoted: {
                    key: { remoteJid: item.chatId, id: item.msgId, fromMe: Boolean(item.fromMe), ...(item.participant ? { participant: item.participant } : {}) },
                    message: { conversation: item.text || '' }
                }}, 'reply');
                recordOwn(item.chatId, text, result, item.isGroup, item);
            };
            const sendToChat = async (chat, text) => {
                if (!sock?.sendMessage) throw new Error('WhatsApp connected না');
                const result = await waSendConfirmed(sock, chat.chatId, { text }, undefined, 'message');
                recordOwn(chat.chatId, text, result, chat.isGroup);
            };
            // Presets (defaults + Msk's custom options) on EVERY reply
            // screen — coordinated colors, never red for neutral presets.
            const presetRows = replyPresetRows;
            // Auto-add: stored chats + every existing group (even with no stored
            // message yet) get a button automatically. New group / new inbox
            // message appears on next open, recent first. No manual add.
            const allChats = () => {
                const map = new Map();
                for (const c of inbox.listChats('all')) map.set(c.chatId, { ...c });
                for (const [jid, subject] of Object.entries(groupNames)) {
                    if (!map.has(jid)) map.set(jid, { chatId: jid, isGroup: true, groupName: subject || 'Group', name: '', phone: '', lid: '', lastTime: 0, lastPreview: '', unread: 0, messages: [] });
                    else if (subject) map.get(jid).groupName = subject;
                }
                return [...map.values()].sort((a, b) => (b.lastTime || 0) - (a.lastTime || 0));
            };
            const chatByIndex = (idx) => {
                const chatId = lastChatIds[Number(idx)];
                if (!chatId) return null;
                return allChats().find(c => c.chatId === chatId) || inbox.getChat(chatId);
            };
            const chatTitle = async (chat) => {
                if (chat.isGroup) return '👥 ' + escHtml(groupNames[chat.chatId] || chat.groupName || 'Group');
                const pr = await resolvePerson({ phone: chat.phone, lid: chat.lid, name: chat.name });
                return '👤 ' + personText(pr.name || chat.name, pr.phone || chat.phone);
            };
            const chatLabel = (chat) => chat.isGroup
                ? (groupNames[chat.chatId] || chat.groupName || 'Group')
                : (chat.name || 'WhatsApp User');

            if (action === 'inboxown') {
                inbox.setIgnoreOwn(!inbox.getIgnoreOwn());
                await send(`📥 নিজের message ignore: ${inbox.getIgnoreOwn() ? 'ON ✅' : 'OFF ❌'}`, { inline_keyboard: [[{ text: '📥 Chat List', callback_data: 'inbox' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                return 'inbox-own-toggle';
            }
            if (action === 'inboxclear') { await send('⚠️ Inbox-এর সব chat history clear করবা?', confirmKeyboard('inboxclear_yes', '✅ হ্যাঁ, Clear')); return 'inbox-clear-confirm'; }
            if (action === 'inboxclear_yes') { inbox.clear(); await send('✅ Inbox clear হয়েছে.', mainKeyboard()); return 'inbox-cleared'; }
            if (action.startsWith('inboxpreset:')) {
                const [, idx, n] = action.split(':');
                const item = inbox.get(Number(idx));
                if (!item) { await send('❌ Message expire হয়েছে.', mainKeyboard()); return 'inbox-expired'; }
                try { await sendReply(item, replyPresetText(n)); await send(withReplyQuote('✅ WhatsApp confirm দিছে — reply পাঠানো হয়েছে।', item), { inline_keyboard: [[{ text: '📥 Chat List', callback_data: 'inbox' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] }); return 'inbox-reply-sent'; }
                catch (e) { await send(withReplyQuote(`❌ Reply confirm হয়নি: ${e.message}`, item, 'Preset আবার tap করো।'), mainKeyboard()); return 'inbox-reply-failed'; }
            }
            if (action.startsWith('inboxmsgpreset:')) {
                const [, idx, msgIdx, n] = action.split(':');
                const chat = chatByIndex(idx);
                const item = chat?.messages?.[Number(msgIdx)];
                if (!item) { await send('❌ Message expire হয়েছে.', mainKeyboard()); return 'inbox-expired'; }
                try { await sendReply(item, replyPresetText(n)); await send(withReplyQuote('✅ WhatsApp confirm দিছে — reply পাঠানো হয়েছে।', item), { inline_keyboard: [[{ text: '💬 Chat Thread', callback_data: 'inboxchat:' + idx }, { text: '📥 Chat List', callback_data: 'inbox' }]] }); return 'inbox-reply-sent'; }
                catch (e) { await send(withReplyQuote(`❌ Reply confirm হয়নি: ${e.message}`, item, 'Preset আবার tap করো।'), mainKeyboard()); return 'inbox-reply-failed'; }
            }
            if (action.startsWith('inboxchatpreset:')) {
                const [, idx, n] = action.split(':');
                const chat = chatByIndex(idx);
                if (!chat) { await send('❌ Chat expire হয়েছে, list থেকে আবার open করো.', mainKeyboard()); return 'inbox-expired'; }
                try { await sendToChat(chat, replyPresetText(n)); await send('✅ WhatsApp confirm দিছে — message পাঠানো হয়েছে।', { inline_keyboard: [[{ text: '💬 Chat Thread', callback_data: 'inboxchat:' + idx }, { text: '📥 Chat List', callback_data: 'inbox' }]] }); return 'inbox-chat-sent'; }
                catch (e) { await send(`❌ Message confirm হয়নি: ${e.message}\nPreset আবার tap করো।`, mainKeyboard()); return 'inbox-chat-failed'; }
            }
            if (action.startsWith('inboxmsgreply:')) {
                const [, idx, msgIdx] = action.split(':');
                const chat = chatByIndex(idx);
                const item = chat?.messages?.[Number(msgIdx)];
                if (!item) { await send('❌ Message expire হয়েছে.', mainKeyboard()); return 'inbox-expired'; }
                pendingInput = { kind: 'inbox-msg-reply', chatId: chat.chatId, msgId: item.msgId, quote: replyQuoteOf(item) };
                await send(withReplyQuote('↩️ Reply', item, 'Reply লিখো, অথবা voice/image/video/file পাঠাও, অথবা preset button ব্যবহার করো:'), { inline_keyboard: [
                    ...presetRows(`inboxmsgpreset:${idx}:${msgIdx}`),
                    [{ text: '❌ Cancel', callback_data: 'inboxchat:' + idx }]] });
                return 'inbox-reply-prompt';
            }
            if (action.startsWith('animuchat:')) {
                const idx = action.split(':')[1];
                const chat = chatByIndex(idx);
                if (!chat) { await send('❌ Chat expire হয়েছে, list থেকে আবার open করো.', mainKeyboard()); return 'inbox-expired'; }
                pendingInput = { kind: 'x-animu', chatId: chat.chatId, label: chatLabel(chat) };
                return withActiveBotScope(() => handleExtra('x:animuscreen'));
            }
            if (action.startsWith('inboxchatreply:')) {
                const idx = action.split(':')[1];
                const chat = chatByIndex(idx);
                if (!chat) { await send('❌ Chat expire হয়েছে, list থেকে আবার open করো.', mainKeyboard()); return 'inbox-expired'; }
                pendingInput = { kind: 'inbox-chat-reply', chatId: chat.chatId };
                await send('✍️ Message লিখো, অথবা voice/image/video/file পাঠাও (caption-ও একসাথে যাবে), অথবা preset button ব্যবহার করো:', { inline_keyboard: [
                    ...presetRows(`inboxchatpreset:${idx}`),
                    [{ text: '❌ Cancel', callback_data: 'inboxchat:' + idx }]] });
                return 'inbox-chat-reply-prompt';
            }
            if (action.startsWith('inboxreply:')) {
                const idx = Number(action.split(':')[1]);
                if (!inbox.get(idx)) { await send('❌ Message expire হয়েছে.', mainKeyboard()); return 'inbox-expired'; }
                const replyItem = inbox.get(idx);
                pendingInput = { kind: 'inbox-reply', index: idx, chatId: replyItem?.chatId, msgId: replyItem?.msgId, quote: replyQuoteOf(replyItem) };
                await send(withReplyQuote('↩️ Reply', replyItem, 'Reply লিখো, অথবা voice/image/video/file পাঠাও, অথবা preset button ব্যবহার করো:'), { inline_keyboard: [
                    ...presetRows(`inboxpreset:${idx}`),
                    [{ text: '❌ Cancel', callback_data: 'inbox' }]] });
                return 'inbox-reply-prompt';
            }
            if (action.startsWith('inboxview:')) {
                const idx = Number(action.split(':')[1]);
                const raw = inbox.get(idx);
                if (!raw) { await send('❌ Message expire হয়েছে.', mainKeyboard()); return 'inbox-expired'; }
                const item = await enrich(raw);
                await send(`📥 ${item.isGroup ? '👥 ' + escHtml(item.group) : '📥 Inbox'}\n👤 ${personText(item.name, item.phone)}\n🕒 ${fmtTime(item.time)}\n\n${escHtml(item.text || '(media)')}`,
                    { inline_keyboard: [
                        [{ text: '↩️ Reply', callback_data: 'inboxreply:' + idx }],
                        [{ text: '⬅️ Chat List', callback_data: 'inbox' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] }, { rich: true });
                return 'inbox-view';
            }
            if (action.startsWith('inboxchat:')) {
                const idx = Number(action.split(':')[1]);
                const chat = chatByIndex(idx);
                if (!chat) { await send('❌ Chat expire হয়েছে, list থেকে আবার open করো.', mainKeyboard()); return 'inbox-expired'; }
                inbox.markRead(chat.chatId);
                const msgs = (chat.messages || []).slice(-12);
                const offset = (chat.messages || []).length - msgs.length;
                const lines = [];
                for (const m of msgs) {
                    const who = m.fromMe ? '🟢 Me' : '👤 ' + escHtml(m.senderName || 'WhatsApp User');
                    lines.push(`${who} • ${fmtTime(m.time)}\n${escHtml(m.text || '(media)')}` +
                        (m.quote ? '\n' + replyQuoteText(m.quote) : ''));
                }
                const rows = [];
                msgs.forEach((m, i) => {
                    if (!m.fromMe) rows.push([{ text: `↩️ Reply: ${String(m.text || '(media)').replace(/\s+/g, ' ').slice(0, 35)}`, callback_data: `inboxmsgreply:${idx}:${offset + i}` }]);
                });
                rows.push([{ text: '💬 Reply to Chat', callback_data: 'inboxchatreply:' + idx }, { text: '⚙️ Chat Actions', callback_data: 'wachatact:' + idx }]);
                rows.push([{ text: '🎌 Animu', callback_data: 'animuchat:' + idx }]);
                rows.push([{ text: '⬅️ Chat List', callback_data: 'inbox' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
                await send(`${await chatTitle(chat)}\n${chat.isGroup ? '👥 Group chat' : '💬 Inbox chat'} • ${msgs.length}ta recent message\n\n${lines.join('\n\n') || 'এখনো কোনো stored message নাই. Reply to Chat দিয়ে message pathate পারো.'}`,
                    { inline_keyboard: rows }, { rich: true });
                return 'inbox-thread';
            }
            if (action === 'inboxrecent') {
                const items = inbox.list().slice(0, 15);
                // Serial list like Groups: header only, one chat per row,
                // serial + name inside the button itself, no text list above.
                const rows = [];
                for (let i = 0; i < items.length; i++) {
                    const item = await enrich(items[i]);
                    const label = item.isGroup ? item.group : (item.name || 'WhatsApp User');
                    rows.push([{ text: `${i + 1}. ${item.isGroup ? '👥' : '👤'} ${label}`.slice(0, 60), callback_data: 'inboxview:' + i }]);
                }
                rows.push([{ text: '⬅️ Chat List', callback_data: 'inbox' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
                const recentItems = [];
                for (let i = 0; i < items.length; i++) {
                    const item = await enrich(items[i]);
                    const label = item.isGroup ? item.group : (item.name || 'WhatsApp User');
                    recentItems.push(`${i + 1}. ${item.isGroup ? '👥' : '👤'} ${label} — ${String(item.text || '(media)').replace(/\s+/g, ' ').slice(0, 80)} • ${fmtTime(item.time)}`);
                }
                await send('🕘 Recent Messages (' + items.length + 'ta)', { inline_keyboard: rows },
                    { richHtml: richListHtml('🕘 Recent Messages (' + items.length + 'ta)', [{ items: recentItems }]) });
                return 'inbox-recent';
            }
            // Chat list (default): serial list exactly like Groups —
            // header only (no chat names/text above), chats 1, 2, 3...
            // 2 per row side by side (odd last = full width), serial + name in button
            // itself, tap opens that chat thread. Filter/nav/footer
            // buttons stay below the serial rows. Auto-added chats:
            // new group/inbox message appears on next open.
            const parts = action.split(':');
            const filter = ['group', 'dm'].includes(parts[1]) ? parts[1] : 'all';
            const page = Math.max(0, Number(parts[2]) || 0);
            const PAGE = 10;
            const chats = allChats().filter(c => filter === 'all' || (filter === 'group' ? c.isGroup : !c.isGroup));
            lastChatIds = chats.map(c => c.chatId);
            const pageChats = chats.slice(page * PAGE, page * PAGE + PAGE);
            const rows = [];
            const richItems = [];
            for (let i = 0; i < pageChats.length; i++) {
                const chat = pageChats[i];
                const idx = page * PAGE + i;
                const unread = chat.unread ? ` 🔴${chat.unread}` : '';
                let label = chatLabel(chat);
                if (chat.isGroup && !realLabel(label)) {
                    const subject = await resolveGroupSubject(chat.chatId, label);
                    if (subject) label = subject;
                }
                if (!chat.isGroup && (!chat.name || chat.name === 'WhatsApp User')) {
                    try { const pr = await resolvePerson({ phone: chat.phone, lid: chat.lid, name: chat.name }); if (pr.name) label = pr.name; } catch {}
                }
                rows.push([{ text: `${idx + 1}. ${chat.isGroup ? '👥' : '👤'} ${label}${unread}`.slice(0, 60), callback_data: 'inboxchat:' + idx }]);
                const preview = String(chat.lastPreview || '').replace(/\s+/g, ' ').slice(0, 80);
                richItems.push({ isGroup: chat.isGroup,
                    text: `${idx + 1}. ${chat.isGroup ? '👥' : '👤'} ${label}${unread}` +
                        (preview ? ` — ${preview}` : '') +
                        (chat.lastTime ? ` • ${fmtTime(chat.lastTime)}` : '') });
            }
            if (!rows.length) rows.push([{ text: '📭 কোনো chat নাই', callback_data: 'inbox' }]);
            rows.push([
                { text: (filter === 'all' ? '✅ ' : '') + '📥 All', callback_data: 'inboxchats:all:0' },
                { text: (filter === 'group' ? '✅ ' : '') + '👥 Groups', callback_data: 'inboxchats:group:0' },
                { text: (filter === 'dm' ? '✅ ' : '') + '💬 Inbox', callback_data: 'inboxchats:dm:0' }]);
            const nav = [];
            if (page > 0) nav.push({ text: '⬅️ Prev', callback_data: `inboxchats:${filter}:${page - 1}` });
            if ((page + 1) * PAGE < chats.length) nav.push({ text: 'Next ➡️', callback_data: `inboxchats:${filter}:${page + 1}` });
            if (nav.length) rows.push(nav);
            rows.push([{ text: '🕘 Recent Messages', callback_data: 'inboxrecent' }]);
            rows.push([{ text: inbox.getIgnoreOwn() ? '🙈 নিজের Msg Ignore: ON' : '👀 নিজের Msg Ignore: OFF', callback_data: 'inboxown' }, { text: '🧹 Clear Inbox', callback_data: 'inboxclear' }]);
            rows.push([{ text: '⬅️ Main Menu', callback_data: 'menu' }]);
            const inboxTitle = `📥 WhatsApp Inbox (${chats.length}ta${chats.length > PAGE ? `, page ${page + 1}/${Math.ceil(chats.length / PAGE)}` : ''})`;
            const personal = richItems.filter(i => !i.isGroup).map(i => i.text);
            const groupItems = richItems.filter(i => i.isGroup).map(i => i.text);
            const inboxRich = richListHtml(inboxTitle, [
                ...(personal.length ? [{ heading: '💬 Personal Chats', items: personal }] : []),
                ...(groupItems.length ? [{ heading: '👥 Group Chats', items: groupItems }] : []),
                ...(!richItems.length ? [{ text: '📭 কোনো chat নাই এখনো.' }] : [])
            ]);
            await send(inboxTitle, { inline_keyboard: rows }, { richHtml: inboxRich });
            return 'inbox-chat-list';
        }
        if (action.startsWith('wasendpreset:')) {
            const chatId = pendingInput?.kind === 'wa-send' ? pendingInput.chatId : null;
            const sock = deps.getSock?.();
            if (!chatId) { await send('❌ Chat expire হয়েছে, আবার pick করো.', { inline_keyboard: [[{ text: '📱 WA Control', callback_data: 'wa' }]] }); return 'wa-preset-expired'; }
            if (!sock?.sendMessage) { await send('⏳ WhatsApp connected না, একটু pore আবার tap করো. Context ধরে rakhsi.', { inline_keyboard: [...replyPresetRows('wasendpreset'), [{ text: '❌ Cancel', callback_data: 'wa' }]] }); return 'wa-preset-waiting'; }
            try {
                const text = replyPresetText(action.split(':')[1]);
                const result = await waSendConfirmed(sock, chatId, { text }, undefined, 'message');
                try { scopedInbox().record({ chatId, msgId: result?.key?.id || ('tg-' + Date.now()), senderName: 'Me', isGroup: String(chatId).endsWith('@g.us'), fromMe: true, text, time: Date.now() }); } catch {}
                pendingInput = null;
                await send('✅ WhatsApp confirm দিছে — message পাঠানো হয়েছে।', { inline_keyboard: [[{ text: '📱 WA Control', callback_data: 'wa' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                return 'wa-preset-sent';
            } catch (e) { await send(`❌ Message confirm হয়নি: ${e.message}\nPreset আবার tap করো, context ধরে রাখছি:`, { inline_keyboard: [...replyPresetRows('wasendpreset'), [{ text: '❌ Cancel', callback_data: 'wa' }]] }); return 'wa-preset-failed'; }
        }
        if (action === 'replyopts' || action === 'replyoptadd' || action.startsWith('replyoptdel:')) {
            if (role === 'guest') { await send('🔒 Reply Options নিজের Bot থাকলেই manage করতে পারবা.', homeKb()); return 'replyopts-denied'; }
            const custom = loadCustomReplyPresets();
            if (action === 'replyoptadd') {
                if (custom.length >= MAX_CUSTOM_REPLY_PRESETS) { await send(`⚠️ Custom option limit ${MAX_CUSTOM_REPLY_PRESETS}ta full. আগে একটা delete করো.`, { inline_keyboard: [[{ text: '💬 Reply Options', callback_data: 'replyopts' }]] }); return 'replyopt-full'; }
                pendingInput = { kind: 'replyopt-add' };
                await send('➕ নতুন reply option-এর text-ta লিখে পাঠাও:\nযেমন: হ্যাঁ, এখন busy আছি, pore কথা হবে.\n\nEta সব reply screen-এ preset button হিসেবে আসবে.', { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'replyopts' }]] });
                return 'replyopt-add-prompt';
            }
            if (action.startsWith('replyoptdel:')) {
                const i = Number(action.split(':')[1]);
                const removed = custom[i];
                if (removed !== undefined) saveCustomReplyPresets(custom.filter((_, j) => j !== i));
                await send(removed !== undefined ? `🗑️ Option delete হয়েছে: ${escHtml(removed)}` : '❌ Option-ta নাই.', { inline_keyboard: [[{ text: '💬 Reply Options', callback_data: 'replyopts' }]] });
                return 'replyopt-deleted';
            }
            const rows = [[{ text: '➕ Add Option', callback_data: 'replyoptadd', style: 'success' }]];
            custom.forEach((t, i) => rows.push([{ text: `🗑️ ${i + 1}. ${t.replace(/\s+/g, ' ').slice(0, 40)}`, callback_data: 'replyoptdel:' + i, style: 'danger' }]));
            const lines = [
                '💬 Reply Options',
                '',
                'Default option (সব reply screen-এ থাকবে):',
                ...DEFAULT_REPLY_PRESETS.map((d, i) => `${i + 1}. ${d.label}`),
                '',
                `তোমার custom option (${custom.length}/${MAX_CUSTOM_REPLY_PRESETS}):`,
                ...(custom.length ? custom.map((t, i) => `${i + 1}. ${escHtml(t)}`) : ['এখনো নাই. ➕ Add Option tap করে নিজের option add করো.']),
                '',
                'Custom option delete করতে নিচে ওই option-এর 🗑️ button tap করো.'
            ];
            await send(lines.join('\n'), { inline_keyboard: rows }, { rich: true });
            return 'replyopts-menu';
        }
        if (action === 'apitest') {
            // API Test (Msk 2026-12-19): control bot-eo sob API test —
            // owner-only (telegramRoles), key-r man card-e kokhono na.
            // Loading card ek-i message edit hoye result card hobe;
            // progress asol sesh howa API-r hisabe. Main/sub context
            // duitotei chole (API global), Back footer auto.
            const kb = { inline_keyboard: [[{ text: '🔁 আবার Test করো', callback_data: 'apitest', style: 'success' }]] };
            const apiT0 = Date.now();
            const apiLoading = (pct, done, total) => centralLoadingText('API Test', pct, '🧪',
                'চলছে... সব API একে একে test হচ্ছে', {
                    done, total,
                    etaSec: done > 0 && total > done
                        ? (Date.now() - apiT0) / 1000 / done * (total - done) : undefined,
                });
            const first = await send(apiLoading(1, 0, 0), kb, { rich: true });
            if (!editMessageId && first?.message_id) editMessageId = first.message_id;
            let lastPct = 1, lastEdit = Date.now();
            try {
                const { runApiTests } = require('./apiTest');
                const results = await runApiTests({
                    onProgress: (done, total) => {
                        const pct = Math.min(99, Math.max(1, Math.round(done / total * 100)));
                        if (pct === lastPct || Date.now() - lastEdit < 700) return;
                        lastPct = pct; lastEdit = Date.now();
                        send(apiLoading(pct, done, total), kb, { rich: true }).catch(() => {});
                    }
                });
                const ok = results.filter((r) => r.icon === '✅').length;
                const bad = results.filter((r) => r.icon === '❌').length;
                const warn = results.length - ok - bad;
                const resultLines = [];
                let lastCat = null;
                for (const r of results) {
                    if (r.cat && r.cat !== lastCat) { resultLines.push('', r.cat); lastCat = r.cat; }
                    resultLines.push(r.icon + ' ' + r.label + ' — ' + r.text + (r.ms != null ? ' (' + r.ms + ' ms)' : ''));
                }
                const lines = [
                    '🧪 API Test — সব API, কোনটা চালু কোনটা বন্ধ',
                    '✅ চালু ' + ok + 'টা • ❌ বন্ধ ' + bad + 'টা • ⚠️ ' + warn + 'টা (মোট ' + results.length + 'টা)',
                    ...resultLines,
                    '',
                    '🕒 ' + formatDhaka()
                ];
                await send(lines.join('\n'), kb, { rich: true });
            } catch (e) {
                await send('❌ API Test হয়নি: ' + String(e?.message || e).slice(0, 200), kb, { rich: true });
            }
            return 'apitest';
        }
        if (action === 'tools') {
            await send('🛠️ More Tools', categoryKeyboard(TOOLS_CATS, 'toolcat:', '⬅️ Main Menu', 'menu'));
            return 'tools-menu';
        }
        if (action === 'health' || action === 'localdata' || action === 'sessioninfo' || action === 'envcheck' ||
            action === 'storage' || action === 'cmdstats' || action === 'groupstats' || action === 'backuplist' ||
            action === 'versioncheck' || action === 'logs20') {
            const sock = deps.getSock?.();
            const back = activeSubSlot ? { inline_keyboard: [[{ text: '⬅️ Status & Info', callback_data: 'subctx:' + activeSubSlot + ':cat-status' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] }
                : { inline_keyboard: [[{ text: '🛠️ More Tools', callback_data: 'tools' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] };
            const dirSize = (dir) => { let total = 0, files = 0; const walk = (d) => { try { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const fp = path.join(d, e.name); if (e.isDirectory()) walk(fp); else { try { total += fs.statSync(fp).size; files++; } catch {} } } } catch {} }; walk(path.join(ROOT, dir)); return { total, files }; };
            const fmtBytes = (n) => n >= 1048576 ? (n / 1048576).toFixed(2) + ' MB' : n >= 1024 ? (n / 1024).toFixed(1) + ' KB' : n + ' B';
            if (action === 'logs20') { const logs = ownRecentLogs(); await send(logs.length ? '🧾 Last ' + Math.min(20, logs.length) + ' errors/warnings:\n\n' + logs.slice(-20).join('\n') : '🧾 Recent error/warning নাই ✅', back, { rich: true }); return 'logs20'; }
            if (action === 'localdata') {
                let line = '🗄️ Data: local files ✅';
                try {
                    const st = require('./persistent_data').getLocalDataStatus?.();
                    line += '\nBackup: Telegram-এ পাঠানো হয়, local-এ থাকে না';
                } catch (e) { line = '🗄️ Local data check failed: ' + e.message; }
                await send(line + '\nLive data: data/ folder + baileys_store.json\nBackup: Telegram-এ যায়, local-এ থাকে না', back, { rich: true }); return 'localdata';
            }
            if (action === 'envcheck') {
                const names = ['GEMINI_API_KEY','GROQ_API_KEY','OPENROUTER_API_KEY','TELEGRAM_BOT_TOKEN','BACKUP_TG_BOT_TOKEN','BACKUP_TG_CHAT_ID','UPDATE_ZIP_URL'];
                const rows = names.map(n => {
                    const present = Boolean(process.env[n]) || [1,2,3,4,5].some(i => process.env[n + '_' + i] || process.env[n.replace('_KEY','_KEY_' + i)]);
                    return (present ? '✅ ' : '❌ ') + n;
                });
                await send('🧩 Env Check (শুধু name, value না):\n\n' + rows.join('\n'), back, { rich: true }); return 'envcheck';
            }
            if (action === 'sessioninfo') {
                const sess = dirSize('session');
                let registered = 'unknown';
                try { registered = JSON.parse(fs.readFileSync(path.join(ROOT, 'session', 'creds.json'), 'utf8'))?.registered ? 'yes ✅' : 'no ❌'; } catch {}
                await send(['🔐 Session Info', botLineForViewer(activeSubSlot ? subLabel(activeSubSlot) : 'Main Bot', sock), `👤 Account: ${sock?.user?.name || 'Mahiru Shiina'}`, `📁 Session folder: ${fmtBytes(sess.total)} (${sess.files} file)`, `✅ Registered: ${registered}`, '⚠️ Session file কারো সাথে share করো না.'].join('\n'), back, { rich: true });
                return 'sessioninfo';
            }
            if (action === 'storage') {
                const parts = ['tmp','temp','data','session','node_modules'].map(d => { const r = dirSize(d); return `📁 ${d}: ${fmtBytes(r.total)} (${r.files} file)`; });
                let res = ''; try { res = require('./hostingResources').getResourceLines().disk; } catch {}
                await send('🧹 Storage:\n' + (res ? res + '\n' : '') + '\n' + parts.join('\n'), { inline_keyboard: [
                    [{ text: '🧹 Clear tmp/temp Cache', callback_data: 'cleantmp' }],
                    [{ text: '🛠️ More Tools', callback_data: 'tools' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] }, { rich: true });
                return 'storage';
            }
            if (action === 'cmdstats') {
                let text = '📊 Command Stats:\n\n';
                try {
                    const data = JSON.parse(fs.readFileSync(path.join(ROOT, scopedDataRel('commandUsage.json')), 'utf8'));
                    const counts = data?.counts || {};
                    const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 15);
                    text += (data?.date ? 'Date: ' + data.date + '\n' : '') + (top.length ? top.map(([n, c], i) => `${i + 1}. .${n} — ${c}`).join('\n') + `\n\nTotal: ${Object.values(counts).reduce((a, b) => a + b, 0)}` : 'Ajo কোনো command use হয়নি.');
                } catch { text += 'Stats data নাই.'; }
                await send(text, back, { rich: true }); return 'cmdstats';
            }
            if (action === 'groupstats') {
                let text = '👥 Group Stats: WhatsApp connected না';
                if (sock?.groupFetchAllParticipating) {
                    try {
                        const all = await Promise.race([sock.groupFetchAllParticipating(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]);
                        const groups = Object.values(all || {});
                        const members = groups.reduce((a, g) => a + (g?.participants?.length || 0), 0);
                        const biggest = [...groups].sort((a, b) => (b?.participants?.length || 0) - (a?.participants?.length || 0)).slice(0, 5);
                        text = `👥 Group Stats\nTotal groups: ${groups.length}\nTotal members (সব group miliye): ${members}\n\nবড় group:\n` +
                            biggest.map((g, i) => `${i + 1}. ${g?.subject || 'Group'} (${g?.participants?.length ?? '?'} members)`).join('\n');
                    } catch { text = '👥 Group Stats আনা যায়নি (timeout).'; }
                }
                await send(text, back, { rich: true }); return 'groupstats';
            }
            if (action === 'backuplist') {
                const rows = [];
                for (const dir of ['.mahiru-backup', 'backups', 'backup']) {
                    try {
                        for (const f of fs.readdirSync(path.join(ROOT, dir))) {
                            try { const st = fs.statSync(path.join(ROOT, dir, f)); if (st.isFile()) rows.push({ f: dir + '/' + f, size: st.size, mtime: st.mtimeMs }); } catch {}
                        }
                    } catch {}
                }
                rows.sort((a, b) => b.mtime - a.mtime);
                await send('💾 Backup List (' + rows.length + '):\n\n' + (rows.length
                    ? rows.slice(0, 15).map((r, i) => `${i + 1}. ${r.f} — ${fmtBytes(r.size)} — ${formatDhaka(r.mtime)}`).join('\n')
                    : 'Local backup file নাই. Daily backup Telegram-এ পাঠানো হয়.'), back, { rich: true });
                return 'backuplist';
            }
            if (action === 'versioncheck') {
                let latest = 'check করা যায়নি';
                try {
                    const res = await fetchImpl('https://raw.githubusercontent.com/sahariya13-coder/Mahiru-whatsappBot/main/settings.js', { signal: AbortSignal.timeout(10000) });
                    const txt = await res.text();
                    const m = txt.match(/version\s*[:=]\s*['"]([0-9.]+)['"]/);
                    if (m) latest = 'v' + m[1];
                } catch {}
                const current = 'v' + (settings.version || 'unknown');
                await send(`⬆️ Version Check\nCurrent: ${current}\nGitHub main: ${latest}\n` +
                    (latest === current ? '✅ Up to date আছে.' : latest.startsWith('v') ? (activeSubSlot ? '⚠️ নতুন version আছে.' : '⚠️ নতুন version আছে — Update button দিয়ে update করতে পারো.') : ''),
                    activeSubSlot ? back : { inline_keyboard: [[{ text: '⬆️ Update Now', callback_data: 'update' }], [{ text: '🛠️ More Tools', callback_data: 'tools' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] }, { rich: true });
                return 'versioncheck';
            }
            // health
            const mem = process.memoryUsage();
            let dataLine = 'local files ✅';
            try { const st = require('./persistent_data').getLocalDataStatus?.(); dataLine = 'local files ✅ (backup Telegram-এ)'; } catch {}
            let resLines = '';
            try { const r = require('./hostingResources').getResourceLines(); resLines = r.ram + '\n' + r.disk; } catch { resLines = `🧠 RAM: ${Math.round(mem.rss / 1048576)} MB`; }
            // Sub: nijer bot-er health-i — RAM/Disk/Uptime/system
            // data na, error count-o nijer slot-er (Chunk A).
            await send(activeSubSlot
                ? ['🩺 Health Check', `📶 WhatsApp: ${isWaAuthenticated(sock) ? 'Connected ✅' : 'Not connected ❌'}`, `⚙️ Version: v${settings.version || 'unknown'}`, `🧾 Recent errors: ${ownRecentLogs().length}`, `🕒 ${formatDhaka()}`].join('\n')
                : ['🩺 Health Check', `📶 WhatsApp: ${isWaAuthenticated(sock) ? 'Connected ✅' : 'Not connected ❌'}`, `⚙️ Version: v${settings.version || 'unknown'}`, `⏱️ Uptime: ${fmtUptime(process.uptime())}`, resLines, `🗄️ Data: ${dataLine}`, `🧾 Recent errors: ${recentLogs.length}`, `🕒 ${formatDhaka()}`].join('\n'),
                { inline_keyboard: [[{ text: '🏓 Ping', callback_data: 'ping' }, { text: '🧾 Error Logs', callback_data: 'logs20' }],
                    activeSubSlot ? [{ text: '⬅️ Status & Info', callback_data: 'subctx:' + activeSubSlot + ':cat-status' }, { text: '🏠 Main Menu', callback_data: 'menu' }]
                        : [{ text: '🛠️ More Tools', callback_data: 'tools' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] }, { rich: true });
            return 'health';
        }
        if (action === 'reconnect') { await send('⚠️ WhatsApp socket reconnect করবা? Bot restart হবে না, শুধু connection নতুন হবে, kichukhon offline থাকবে.', confirmKeyboard('reconnect_yes', '✅ হ্যাঁ, Reconnect')); return 'reconnect-confirm'; }
        if (action === 'reconnect_yes') {
            if (require('./pairingGate').pairingHoldActive()) {
                await send('⏸️ Pairing hold ON আছে (account restriction) — reconnect/socket হবে না. Restriction উঠলে hold remove করে restart দাও.', mainKeyboard());
                return 'reconnect-hold';
            }
            const sock = deps.getSock?.();
            try {
                if (deps.reconnectSock) await deps.reconnectSock();
                else if (sock?.ws?.close) sock.ws.close();
                else if (sock?.end) sock.end(new Error('Telegram reconnect'));
                else throw new Error('Socket পাওয়া যায়নি');
                await send('🔌 Reconnect শুরু হয়েছে, auto-reconnect হবে. Status button দিয়ে check করো.', mainKeyboard());
                return 'reconnect-ok';
            } catch (e) { await send(`❌ Reconnect failed: ${e.message}`, mainKeyboard()); return 'reconnect-failed'; }
        }
        if (action === 'maintenance') {
            let maint = false;
            try { maint = !!JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'maintenance.json'), 'utf8'))?.enabled; } catch {}
            await send(`🛠️ Maintenance Mode এখন ${maint ? 'ON ✅ (owner/sudo ছাড়া command বন্ধ)' : 'OFF ❌'}\n${maint ? 'OFF' : 'ON'} করবা?`, confirmKeyboard('maintenance_yes', maint ? '✅ হ্যাঁ, OFF করো' : '✅ হ্যাঁ, ON করো'));
            return 'maintenance-confirm';
        }
        if (action === 'maintenance_yes') {
            let maint = false;
            try { maint = !!JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'maintenance.json'), 'utf8'))?.enabled; } catch {}
            try {
                fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true });
                fs.writeFileSync(path.join(ROOT, 'data', 'maintenance.json'), JSON.stringify({ enabled: !maint, updatedAt: Date.now() }, null, 2));
                await send(`🛠️ Maintenance Mode এখন ${!maint ? 'ON ✅ — owner/sudo ছাড়া সব command বন্ধ থাকবে.' : 'OFF ❌ — সব command আবার চলবে.'}`, mainKeyboard());
                return 'maintenance-ok';
            } catch (e) { await send(`❌ Maintenance toggle failed: ${e.message}`, mainKeyboard()); return 'maintenance-failed'; }
        }
        if ((action === 'backup' || action === 'restore') && role !== 'main') {
            const live = role === 'sub' ? myLiveSlots() : [];
            if (live.length) return handleAction('mybackup:' + (live.includes(subSlot) ? subSlot : live[0]));
            // Bot connect/pair na thakleo restore hobe (Msk 2026-12-14
            // 17:04): assign kora empty slot thakle oitai, na thakle
            // guest restore — file+key verify-r por slot allocate hobe.
            if (action === 'restore') {
                if (ownedSlots.length) return handleAction('mybackup:' + ownedSlots[0] + ':restore');
                pendingInput = { kind: 'my-restore-file', slot: null, guestRestore: true, at: Date.now() };
                await send('♻️ আমার Bot Restore\n\nBot pair/connect না থাকলেও restore করতে পারবা।\n📁 Backup file-টা এই chat-এ Document হিসেবে পাঠাও।\nসব format চলবে: .bin / .json.gz / .json / .gz / .zip — .bin হলে key লাগবে, বাকিগুলোতে key লাগবে না।\n\n• Full Backup হলে session সহ connect হবে, pairing লাগবে না\n• Normal Backup হলে data restore হয়ে pair করতে হবে\n• অন্য কারো backup restore হবে না',
                    { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'guestmenu', style: 'danger' }], [{ text: '⬅️ Back', callback_data: 'guestmenu' }, { text: '🏠 Main Menu', callback_data: 'guestmenu' }]] });
                return 'guest-restore-prompt';
            }
            return handleAction('subadd');
        }
        if (action === 'restore') {
            // Dedicated prompt screen + pending state (Msk 2026-12-13: tap
            // showed no file ask — old code sent one line with the ROOT
            // main-menu keyboard, so it looked like a menu reset, set no
            // pending state, and had no Back). Non-root keyboard => nav
            // footer [⬅️ Back] [🏠 Main Menu] is added by send().
            if (role !== 'main') { await send('🔒 Backup/restore শুধু main admin-এর জন্য.', homeKb()); return 'restore-denied'; }
            activeSubSlot = null;
            pendingInput = { kind: 'restore-file', at: Date.now() };
            await send('♻️ Restore\n\n📁 এখন Mahiru backup file-টা এই chat-এ Document হিসেবে পাঠাও।\nসব format চলবে: .bin / .json.gz / .json / .gz / .zip — .bin হলে key লাগবে, বাকিগুলোতে key লাগবে না।' +
                '\n\n⚠️ File পাঠালেই restore হবে না — আগে Confirm চাইবো। Confirm দিলে বর্তমান অবস্থার safety backup নিয়ে তারপর restore + restart হবে।\n📏 File 20 MB-এর বেশি হলে Telegram দিয়ে হবে না।',
                { inline_keyboard: [
                    ...(isOwner ? [[{ text: '🔐 Full Restore (Session shoho)', callback_data: 'fullrestore', style: 'success' }]] : []),
                    [{ text: '❌ Cancel Restore', callback_data: 'restore_cancel', style: 'danger' }]] });
            return 'restore-prompt';
        }
        if (action === 'restore_cancel') {
            if (['restore-file','restore-confirm','full-restore-file','full-restore-key','full-restore-confirm','my-restore-file','my-restore-key','my-restore-confirm'].includes(pendingInput?.kind)) pendingInput = null;
            await send('❌ Restore cancel করা হয়েছে. কোনো file restore হয়নি.', mainKeyboard());
            return 'restore-cancel';
        }
        if (action === 'restore_yes') {
            if (role !== 'main') { await send('🔒 Backup/restore শুধু main admin-এর জন্য.', homeKb()); return 'restore-denied'; }
            const pend = pendingInput?.kind === 'restore-confirm' ? pendingInput : null;
            if (!pend?.fileId) {
                await send('⚠️ Restore confirm expire হয়ে গেছে. আবার ♻️ Restore button tap করে file-ta পাঠাও.', mainKeyboard());
                return 'restore-confirm-expired';
            }
            pendingInput = null;
            try {
                await send(centralLoadingText('Restore', 30, '♻️', 'backup file verify করে restore করা হচ্ছে, আগে safety backup নেওয়া হচ্ছে...'));
                const buffer = await downloadTgFileBuffer(fetchImpl, token, pend.fileId);
                const restore = deps.restoreBuffer || require('../commands/backup').restoreBackupBuffer;
                const result = restore(buffer); // safety pre-restore backup inside
                await rememberRestart('restart', await send(`✅ Restore successful!\n📁 ${pend.fileName || 'backup'}\nBackup date: ${fmtBackupDate(result?.createdAt)}\nBot restart হচ্ছে...`));
                const exit = restartExit(deps, 'telegram-restore');
                exit(0);
                return 'restore-ok';
            } catch (error) {
                console.warn('[TG CONTROL] Restore failed:', error.message);
                await send(`❌ Restore failed: ${error.message}\nসঠিক Mahiru backup file (.bin / .json.gz / .json / .gz / .zip) আবার ♻️ Restore button দিয়ে পাঠাও।`, mainKeyboard());
                return 'restore-failed';
            }
        }
        if (action === 'backup') {
            if (role !== 'main') { await send('🔒 Backup শুধু main admin-এর জন্য.', homeKb()); return 'backup-denied'; }
            return backupScreen();
        }
        if (action === 'backup_normal') {
            if (role !== 'main') { await send('🔒 Backup শুধু main admin-এর জন্য.', homeKb()); return 'backup-denied'; }
            try { await doBackup(); await send('✅ Normal Backup পাঠানো হয়েছে.', mainKeyboard()); return 'backup-ok'; }
            catch (e) { await send(`❌ Backup failed: ${e.message}`, mainKeyboard()); return 'backup-failed'; }
        }
        if (action === 'backup_full') {
            if (!isOwner) { await send('🔒 Full Backup শুধু original owner নিতে পারবে.', homeKb()); return 'backup-full-denied'; }
            await send('🔐 Full Backup\n\n• Session + সব data (Group Toggles সহ) + settings\n• Encrypted file এই chat-এ আসবে, key WhatsApp owner inbox-এ যাবে — WhatsApp-এ না গেলে key এই chat-এই আলাদা card-এ আসবে\n• .env থাকবে না (host/panel-এই থাকবে)\n• Cache/temp/backup folder থাকবে না\n\nFull Backup নেবে?',
                { inline_keyboard: [[
                    { text: '✅ হ্যাঁ, Full Backup নাও', callback_data: 'backup_full_yes', style: 'success' },
                    { text: '❌ Cancel', callback_data: 'backup', style: 'danger' }]] },
                { flow: { step: 2, total: 2, title: 'Full Backup confirm', chips: { Type: 'Full (encrypted)' } } });
            return 'backup-full-confirm';
        }
        if (action === 'backup_full_yes') {
            if (!isOwner) { await send('🔒 Full Backup শুধু original owner নিতে পারবে.', homeKb()); return 'backup-full-denied'; }
            try {
                const r = await doFullBackup();
                await send(`✅ Full Backup পাঠানো হয়েছে।\n📦 ফাইল: ${require('./backupCard').fmtCount(r.fileCount)}টি\n🔑 Key ${r.keyVia === 'whatsapp' ? 'তোমার WhatsApp owner inbox-এ পাঠানো হয়েছে' : 'উপরে আলাদা message-এ এই chat-এই দেওয়া হয়েছে'} — backup file আর key দুটোই যত্নে রাখো।`, mainKeyboard());
                return 'backup-full-ok';
            } catch (e) { await send(`❌ Full Backup failed: ${e.message}`, mainKeyboard()); return 'backup-full-failed'; }
        }
        if (action === 'fullrestore') {
            if (!isOwner) { await send('🔒 Full Restore শুধু original owner করতে পারবে.', homeKb()); return 'full-restore-denied'; }
            activeSubSlot = null;
            pendingInput = { kind: 'full-restore-file', at: Date.now() };
            await send('🔐 Full Restore\n\n📁 Backup file-টা এই chat-এ Document হিসেবে পাঠাও। সব format চলবে: .bin / .json.gz / .json / .gz / .zip — .bin হলে key লাগবে, বাকিগুলোতে key লাগবে না।\n\n⚠️ Confirm-এর আগে কিছু restore হবে না। Confirm দিলে safety Normal Backup নিয়ে restore + restart হবে।',
                { inline_keyboard: [[{ text: '❌ Cancel Restore', callback_data: 'restore_cancel', style: 'danger' }]] });
            return 'full-restore-prompt';
        }
        if (action === 'fullrestore_yes') {
            if (!isOwner) { await send('🔒 Full Restore শুধু original owner করতে পারবে.', homeKb()); return 'full-restore-denied'; }
            const pend = pendingInput?.kind === 'full-restore-confirm' ? pendingInput : null;
            if (!pend?.fileId || !pend?.key) {
                await send('⚠️ Full Restore confirm expire হয়ে গেছে. আবার ♻️ Restore থেকে Full Restore tap করো.', mainKeyboard());
                return 'full-restore-expired';
            }
            pendingInput = null;
            try {
                await send(centralLoadingText('Full Restore', 30, '🔐', 'হচ্ছে, আগে safety Normal Backup নেওয়া হচ্ছে...'));
                try { await doBackup({ source: 'full-restore' }); } catch (e) { throw new Error('Safety backup fail, restore বন্ধ: ' + e.message); }
                const buffer = await downloadTgFileBuffer(fetchImpl, token, pend.fileId);
                const restore = deps.restoreFullBackup || require('./fullBackup').restoreFullBackup;
                const result = restore(require('./backupFormats').detectBackup(buffer).buffer || buffer, pend.key);
                await rememberRestart('restart', await send(`✅ Full Restore হয়েছে, session file যাচাই হয়েছে।\n📦 ফাইল: ${require('./backupCard').fmtCount(result.fileCount)}টি\nBackup-এর তারিখ: ${fmtBackupDate(result.createdAt)}\nBot restart হচ্ছে — connected হলে আলাদা Connected notice আসবে। না এলে Status-এ দেখো, pairing লাগতে পারে।`));
                restartExit(deps, 'telegram-full-restore')(0);
                return 'full-restore-ok';
            } catch (error) {
                console.warn('[TG CONTROL] Full restore failed:', error.message);
                await send(`❌ Full Restore failed: ${error.message}`, mainKeyboard());
                return 'full-restore-failed';
            }
        }
        // Amar Bot Backup/Restore (Msk 2026-12-14): normal user shudhu
        // NIjer bot. Assigned owner check — Sub-Bot Admin (allSubs) o
        // onner bot-er backup parbe na. Main/owner: Full Backup ache.
        if (action.startsWith('mybackup:')) {
            const [, slotRaw, sub] = action.split(':');
            const slot = Number(slotRaw);
            const assigned = (deps.subAdmins || getSubAdmins())[slot];
            const guestRestoreOk = role === 'guest' && pendingInput?.guestRestore
                && Number(pendingInput.slot) === slot && ['restore_yes', 'cancel'].includes(sub);
            // Full Restore-e Amar Bot backup ele bot nije ei pothe
            // niye ashe (ownerRouted) — owner confirm korte parbe.
            const ownerRoutedOk = isOwner && pendingInput?.ownerRouted
                && Number(pendingInput.slot) === slot && ['restore_yes', 'cancel'].includes(sub);
            if (!guestRestoreOk && !ownerRoutedOk && (role !== 'sub' || String(assigned) !== String(auth.senderId))) {
                await send('🔒 এই backup শুধু ওই Bot-এর malik-এর জন্য.', homeKb());
                return 'mybackup-denied';
            }
            const backRow = [{ text: '⬅️ Back', callback_data: 'subctx:' + slot + ':menu' }, { text: '🏠 Main Menu', callback_data: 'menu' }];
            if (!sub) {
                await send('💾 আমার Bot Backup / Restore\n\n1. 💾 Normal Backup — আমার Bot-এর settings/data (session ছাড়া)\n2. 🔐 Full Backup — session সহ, encrypted, restore-এ আবার pair লাগবে না\n3. ♻️ Restore — আমার backup file + key দিয়ে ফিরিয়ে আনো\n\n• শুধু তোমার নিজের Bot — অন্য কারোটা নয়\n• File encrypted, key আলাদা message-এ যাবে — দুটোই যত্নে রাখো',
                    { inline_keyboard: [
                        [{ text: '1. 💾 Normal Backup', callback_data: 'mybackup:' + slot + ':normal', style: 'primary' }],
                        [{ text: '2. 🔐 Full Backup (Session সহ)', callback_data: 'mybackup:' + slot + ':full', style: 'success' }],
                        [{ text: '3. ♻️ Restore', callback_data: 'mybackup:' + slot + ':restore' }],
                        backRow] },
                    { flow: { step: 1, total: 2, title: 'আমার Bot Backup', chips: { Bot: 'আমার Bot' } } });
                return 'mybackup-menu';
            }
            if (sub === 'normal' || sub === 'full') {
                try {
                    const r = await doUserBotBackup(slot, sub === 'full');
                    await send(`✅ Backup পাঠানো হয়েছে।\n📦 ফাইল: ${require('./backupCard').fmtCount(r.fileCount)}টি\n🔑 Key ${r.keyVia === 'whatsapp' ? 'তোমার WhatsApp-এর নিজের inbox-এ (নিজের নম্বরের chat-এ) পাঠানো হয়েছে' : 'উপরে আলাদা message-এ এই chat-এই দেওয়া হয়েছে'} — backup file আর key দুটোই যত্নে রাখো।`, homeKb());
                    return 'mybackup-ok';
                } catch (e) { await send(`❌ Backup failed: ${e.message}`, homeKb()); return 'mybackup-failed'; }
            }
            if (sub === 'restore') {
                pendingInput = { kind: 'my-restore-file', slot, at: Date.now() };
                await send('♻️ আমার Bot Restore\n\n📁 Backup file-টা এই chat-এ Document হিসেবে পাঠাও। সব format চলবে: .bin / .json.gz / .json / .gz / .zip — .bin হলে key লাগবে, বাকিগুলোতে key লাগবে না।\n\n⚠️ অন্য কারো backup restore হবে না। Confirm-এর আগে কিছু restore হবে না।',
                    { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'mybackup:' + slot + ':cancel', style: 'danger' }], backRow] });
                return 'mybackup-restore-prompt';
            }
            if (sub === 'cancel') {
                if (String(pendingInput?.kind || '').startsWith('my-restore')) pendingInput = null;
                await send('❌ Restore cancel করা হয়েছে. কিছু restore হয়নি.', homeKb());
                return 'mybackup-restore-cancel';
            }
            if (sub === 'restore_yes') {
                const pend = pendingInput?.kind === 'my-restore-confirm' && Number(pendingInput.slot) === slot ? pendingInput : null;
                if (!pend?.fileId || (!pend?.key && !pend?.plain)) { await send('⚠️ Restore confirm expire হয়ে গেছে. আবার Restore tap করে file পাঠাও.', homeKb()); return 'mybackup-restore-expired'; }
                pendingInput = null;
                try {
                    await send(centralLoadingText('Restore', 30, '♻️', 'হচ্ছে, আগে তোমার বর্তমান Bot-এর safety backup নেওয়া হচ্ছে...'));
                    { const gate = require('./autoBackupGate');
                      if (!gate.autoBackupAlreadySentToday('sub:' + slot)) {
                          const sentSafety = await doUserBotBackup(slot, true).then(() => true)
                              .catch(async () => doUserBotBackup(slot, false).then(() => true).catch(() => false));
                          if (sentSafety) gate.markAutoBackupSent('sub:' + slot, 'my-restore');
                      } }
                    const buffer = await downloadTgFileBuffer(fetchImpl, token, pend.fileId);
                    const ub = require('./userBotBackup');
                    const result = pend.plain
                        ? (deps.restoreUserBotPlainBackup || ub.restoreUserBotPlainBackup)(buffer, { slot, ownerTgId: auth.senderId })
                        : (deps.restoreUserBotBackup || ub.restoreUserBotBackup)(require('./backupFormats').detectBackup(buffer).buffer || buffer, pend.key, { slot, ownerTgId: auth.senderId, assignedOwnerTgId: (deps.subAdmins || getSubAdmins())[slot], isBotOwner: isOwner });
                    if (!pend.ownerRouted) setSubAdmin(slot, auth.senderId); // restore kora Bot ekhon tar-i (owner routed hole malik bodlay na)
                    let restarted = false;
                    let connectedNow = false;
                    if (result.includeSession) {
                        try {
                            const sb = deps.subBots || require('./subBots');
                            if (sb.restartSubBot) { await sb.restartSubBot(slot); restarted = true; }
                            for (let i = 0; i < 20 && sb.listSubBots; i++) {
                                const b = sb.listSubBots().find(x => x.slot === slot);
                                if (b?.connected) { connectedNow = true; break; }
                                await new Promise(r => setTimeout(r, 1000));
                            }
                        } catch {}
                    }
                    await send(`✅ Restore সফল হয়েছে।\n📦 ফাইল: ${require('./backupCard').fmtCount(result.fileCount)}টি\nBackup-এর তারিখ: ${fmtBackupDate(result.createdAt)}\n${result.includeSession ? (connectedNow ? 'তোমার Bot session সহ Connected হয়েছে ✅, pairing লাগেনি।' : restarted ? 'Bot restart হয়েছে, কিন্তু এখনো Connected হয়নি — একটু পরে Status দেখো, না হলে Pair করতে হতে পারে।' : 'Bot restart হয়নি — restart হলে session দিয়ে connect চেষ্টা হবে, Status-এ দেখো।') : 'Normal Backup restore হয়েছে — এখন Pair button দিয়ে নিজের নম্বর pair করলেই Bot চালু হবে।'}`,
                        result.includeSession ? homeKb() : { inline_keyboard: [[addSubBotButton('➕ আমার Bot Pair করো')], [{ text: '🏠 Menu', callback_data: 'guestmenu' }]] });
                    return 'mybackup-restore-ok';
                } catch (e) { await send(`❌ Restore failed: ${e.message}`, homeKb()); return 'mybackup-restore-failed'; }
            }
            return handleAction('mybackup:' + slot);
        }
        // Main Bot ON/OFF (Msk 2026-12-14): owner + Bot Admin only
        // (role 'main'); guest/sub allowlists never include mainpower,
        // so normal users never see Main/Sub labels here. Toggle screen:
        // state list above buttons, tap edits in place, green ON red OFF.
        if (action === 'mainpower' || action.startsWith('mainpower:')) {
            if (role !== 'main') { await send('🔒 এই option-ta শুধু main admin-এর জন্য.', homeKb()); return 'main-power-denied'; }
            const power = deps.mainBotPower || require('./mainBotPower');
            const modeOf = () => power.getMode ? power.getMode() : (power.isEnabled() ? 'on' : 'off');
            const powerScreen = (note) => {
                const mode = modeOf();
                const connected = isWaAuthenticated(deps.getSock?.());
                const mark = (m) => mode === m ? ' ◀ এখন এই mode' : '';
                const text = [
                    '⏻ Main Bot Power — 3 Mode',
                    '',
                    `1. 🟢 ON — ${mode === 'on' ? 'ON ✅' : 'OFF ❌'}${mark('on')}`,
                    `2. 🔇 Silent ON — ${mode === 'silent' ? 'ON ✅' : 'OFF ❌'}${mark('silent')}`,
                    `3. 🔴 Full OFF — ${mode === 'off' ? 'ON ✅' : 'OFF ❌'}${mark('off')}`,
                    '',
                    `• WhatsApp: ${connected ? 'Connected ✅' : 'Not connected ❌'}`,
                    '• Silent ON: connected থাকবে, normal user/sudo-র জন্য complete silence — কিন্তু Bot Owner নিজের command use করতে পারবে.',
                    '• Full OFF: socket বন্ধ, session সংরক্ষিত — ON করলেই re-pair ছাড়া reconnect.',
                    ...(power.isHidden?.() ? ['• 📦 Main Bot এখন সংরক্ষিত তালিকায় আছে (session সংরক্ষিত)।'] : []),
                    ...(note ? ['', note] : [])
                ].join('\n');
                const keyboard = { inline_keyboard: [
                    [{ text: '🟢 ON (Normal)', callback_data: 'mainpower:on', style: 'success' },
                     { text: '🔇 Silent ON', callback_data: 'mainpower:silent' }],
                    [{ text: '🔴 Full OFF', callback_data: 'mainpower:off', style: 'danger' }],
                    power.isHidden?.()
                        ? [{ text: '📦 সংরক্ষিত থেকে ফিরিয়ে আনো', callback_data: 'mainunhide', style: 'success' }]
                        : [{ text: '📦 তালিকা থেকে সরাও (session থাকবে)', callback_data: 'mainhide' }],
                    [{ text: '⬅️ Back', callback_data: 'mcat:bots' }, { text: '🏠 Main Menu', callback_data: 'menu' }]
                ] };
                return { text, keyboard, mode };
            };
            if (action === 'mainpower') {
                const sc = powerScreen();
                await send(sc.text, sc.keyboard, { flow: { step: 1, total: 1, title: 'Main Bot Power', chips: { Mode: sc.mode } } });
                return 'main-power-menu';
            }
            const target = action.split(':')[1];
            if (!['on', 'silent', 'off'].includes(target)) return handleAction('mainpower');
            await send(target === 'off' ? centralLoadingText('Main Bot Full OFF', 50, '🔴', 'হচ্ছে, socket বন্ধ হচ্ছে, session সংরক্ষিত থাকবে...')
                : target === 'silent' ? centralLoadingText('Silent ON', 50, '🔇', 'হচ্ছে, connected থাকবে, normal user-এর জন্য silence, owner command চলবে...')
                : centralLoadingText('Main Bot ON', 50, '🟢', 'হচ্ছে, same session দিয়ে reconnect হচ্ছে, re-pair লাগবে না...'));
            try {
                const hook = deps.setMainBotMode || global.__mahiruSetMainBotMode;
                const r = hook ? await hook(target)
                    : deps.setMainBotEnabled ? await deps.setMainBotEnabled(target !== 'off')
                    : (power.setMode ? power.setMode(target) : power.setEnabled(target !== 'off'), { mode: target, connected: false });
                const note = target === 'off'
                    ? '🔴 Full OFF হয়েছে. WhatsApp পুরোপুরি বন্ধ, Telegram control চলছে. ON করলেই re-pair ছাড়া reconnect হবে.'
                    : target === 'silent'
                    ? (r?.connected ? '🔇 Silent ON হয়েছে — WhatsApp connected, normal user/sudo-র জন্য silence, Bot Owner নিজের command use করতে পারবে. Normal করতে 🟢 ON চাপ দাও.' : '🔇 Silent ON set হয়েছে — connect হলে normal silence থাকবে, owner command চলবে. Normal করতে 🟢 ON চাপ দাও.')
                    : r?.connected ? `✅ Main Bot ON — WhatsApp connected${r.seconds ? ` (${r.seconds}s)` : ''}, re-pair লাগে নাই.`
                    : '⚠️ Main Bot ON করা হয়েছে, কিন্তু WhatsApp এখনো open হয়নি. Auto-reconnect try চলছে — একটু pore Status check করো, ba আবার ON চাপ দাও.';
                const sc = powerScreen(note);
                await send(sc.text, sc.keyboard);
                return target === 'on' && !r?.connected ? 'main-bot-on-pending' : 'main-bot-' + target;
            } catch (e) {
                const sc = powerScreen(`❌ Mode change failed: ${e.message}`);
                await send(sc.text, sc.keyboard);
                return 'main-power-failed';
            }
        }
        // Main Bot Logout (Msk 2026-12-14 18:08): owner only (Bot Admin
        // owner-only gate-ei atke jabe). Logout != Full OFF/Silent:
        // OFF session preserve, Logout session sesh — abar pair lagbe.
        if (action === 'mainhide' || action === 'mainhide_yes' || action === 'mainunhide') {
            if (!isOwner) { await send('🔒 এই option শুধু Bot Owner-এর জন্য।', homeKb()); return 'main-hide-denied'; }
            const power = deps.mainBotPower || require('./mainBotPower');
            if (action === 'mainhide') {
                await send(['📦 Main Bot তালিকা থেকে সরাবে?', '',
                    '• Telegram তালিকায় Main Bot দেখাবে না, socket বন্ধ থাকবে।',
                    '• Session file ও data মুছবে না — সংরক্ষিত তালিকা থেকে ফিরিয়ে আনলে re-pair ছাড়া reconnect হবে।'].join('\n'),
                    { inline_keyboard: [
                        [{ text: '✅ হ্যাঁ, তালিকা থেকে সরাও', callback_data: 'mainhide_yes' }],
                        [{ text: '⬅️ Back', callback_data: 'mainpower' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                return 'main-hide-confirm';
            }
            if (action === 'mainhide_yes') {
                try { const hook = deps.setMainBotMode || global.__mahiruSetMainBotMode; if (hook) await hook('off'); else power.setMode('off'); } catch {}
                power.setHidden?.(true);
                await send('✅ Main Bot সংরক্ষিত তালিকায় সরানো হয়েছে। Session সংরক্ষিত আছে — ফিরিয়ে আনতে Bots & Backup → 📦 সংরক্ষিত Bot।',
                    { inline_keyboard: [[{ text: '📦 সংরক্ষিত Bot', callback_data: 'hiddenbots' }], [{ text: '🏠 Main Menu', callback_data: 'menu' }]] });
                return 'main-hidden';
            }
            power.setHidden?.(false);
            try { const hook = deps.setMainBotMode || global.__mahiruSetMainBotMode; if (hook) await hook('on'); else power.setMode('on'); } catch {}
            await send('✅ Main Bot ফিরিয়ে আনা হয়েছে, একই session দিয়ে reconnect হচ্ছে (re-pair লাগবে না)।', homeKb());
            return 'main-unhidden';
        }
        if (action === 'mainlogout') {
            if (!isOwner) { await send('🔒 Main Bot Logout শুধু Bot Owner করতে পারবে.', homeKb()); return 'main-logout-denied'; }
            await send([
                '🚪 Main Bot Logout',
                '',
                '• Logout করলে WhatsApp session শেষ হয়ে যাবে — আবার চালু করতে নতুন করে pairing করতে হবে।',
                '• Full OFF / Silent ON-এ session থাকে, ON করলেই re-pair ছাড়া reconnect হয়। Logout-এ তা হবে না।',
                '• ⚠️ সতর্কতা: Logout WhatsApp থেকেও session শেষ করবে। একই session অন্য bot-এ (main/sub) restore করা থাকলে সেটাও নষ্ট হবে। শুধু এই bot-এর local copy মুছতে Remove ব্যবহার করো — Remove WhatsApp logout পাঠায় না।',
                '• চাইলে আগে Backup নিয়ে নাও (জোর না)।',
            ].join('\n'), { inline_keyboard: [
                [{ text: '💾 Normal Backup', callback_data: 'backup_normal' }, { text: '🔐 Full Backup', callback_data: 'backup_full' }],
                [{ text: '🚪 হ্যাঁ, Logout করো', callback_data: 'mainlogout_yes', style: 'danger' }],
                [{ text: '⬅️ Back', callback_data: 'mcat:bots' }, { text: '🏠 Main Menu', callback_data: 'menu' }],
            ] }, { flow: { step: 1, total: 2, title: 'Main Bot Logout', chips: { Confirm: 'Logout' } } });
            return 'main-logout-confirm';
        }
        if (action === 'mainlogout_yes') {
            if (!isOwner) { await send('🔒 Main Bot Logout শুধু Bot Owner করতে পারবে.', homeKb()); return 'main-logout-denied'; }
            await send(centralLoadingText('Main Bot Logout', 50, '🚪', 'হচ্ছে, session শেষ করা হচ্ছে...'));
            try {
                const hook = deps.logoutMainBot || global.__mahiruLogoutMainBot;
                if (!hook) throw new Error('Logout hook ready নাই — bot restart দিয়ে আবার try করো.');
                await hook();
                await send('✅ Main Bot Logout হয়েছে।\nSession শেষ — আবার চালু করতে Pair button দিয়ে pairing করো।',
                    { inline_keyboard: [
                        [{ text: '🔑 Pair করো', callback_data: 'pair', style: 'success' }],
                        [{ text: '⬅️ Back', callback_data: 'mcat:bots' }, { text: '🏠 Main Menu', callback_data: 'menu' }],
                    ] });
                return 'main-logout-ok';
            } catch (e) {
                await send(`❌ Logout failed: ${e.message}`, { inline_keyboard: [
                    [{ text: '🚪 আবার Logout', callback_data: 'mainlogout', style: 'danger' }],
                    [{ text: '⬅️ Back', callback_data: 'mcat:bots' }, { text: '🏠 Main Menu', callback_data: 'menu' }],
                ] });
                return 'main-logout-failed';
            }
        }
        if (action === 'restart') { await send('⚠️ Bot restart করবা? WhatsApp kichukhon offline থাকবে.', confirmKeyboard('restart_yes', '✅ হ্যাঁ, Restart')); return 'restart-confirm'; }
        if (action === 'restart_yes') {
            // Fast restart (Msk 2026-12-13): in-process socket restart,
            // NO process.exit — hosting does not auto-restart a clean
            // exit and panel Start re-runs npm install (minutes).
            // Stage edits on this same message: ⏳ -> ✅ with seconds.
            const t0 = Date.now();
            await rememberRestart('restart', await send(centralLoadingText('Restart', 50, '🔄', 'হচ্ছে... (fast restart, session থাকবে)')));
            const restartHook = deps.restartMainBot || global.__mahiruRestartMainBot;
            if (restartHook) {
                try {
                    const r = await restartHook();
                    const secs = r?.seconds ?? Math.round((Date.now() - t0) / 100) / 10;
                    if (r?.connected) {
                        try { require('./restartNotice').clearRestartNotice('telegram'); } catch {}
                        await send(`✅ Restart সম্পন্ন, Bot Connected! WhatsApp connected — mot ${secs}s lagse.`, mainKeyboard());
                        return 'restart-ok';
                    }
                    await send(`⚠️ Socket restart হয়েছে (${secs}s), কিন্তু WhatsApp এখনো open হয়নি. একটু pore Status check করো; pairing লাগলে 🔑 Pairing button আসবে.`, mainKeyboard());
                    return 'restart-pending';
                } catch (e) {
                    await send(`❌ Restart failed: ${e.message}`, mainKeyboard());
                    return 'restart-failed';
                }
            }
            // Fallback only (tests / no hook): self-restart spawn.
            await rememberRestart('restart', await send(centralLoadingText('Restart', 50, '🔄', 'হচ্ছে... (auto-restart, panel-এ যেতে হবে না)')));
            restartExit(deps, 'telegram-restart-fallback')(0);
            return 'restart-ok';
        }
        if (action === 'mode') {
            await send(modeText(), modeKeyboard(), { flow: { step: 1, total: 1, title: 'Mode select করো', chips: { Group: modeLabel(getModes().groupMode), Inbox: modeLabel(getModes().inboxMode) } } });
            return 'mode-menu';
        }
        if (action === 'mode_group' || action === 'mode_inbox') {
            const target = action === 'mode_group' ? 'group' : 'inbox';
            try {
                const modes = toggleMode(target);
                await send(modeText(modes), modeKeyboard(modes), { flow: { step: 1, total: 1, title: 'Mode select করো', chips: { Group: modeLabel(modes.groupMode), Inbox: modeLabel(modes.inboxMode) } } });
                return target === 'group' ? 'mode-group-' + modes.groupMode : 'mode-inbox-' + modes.inboxMode;
            } catch (e) { await send(`❌ Mode change failed: ${e.message}`, modeKeyboard()); return 'mode-failed'; }
        }
        if (action === 'mode_public' || action === 'mode_private') {
            const m = action === 'mode_public' ? 'public' : 'private';
            await send(`⚠️ Group + Inbox mode ${m.toUpperCase()} করবা?`, confirmKeyboard(action + '_yes', `✅ হ্যাঁ, ${m}`));
            return 'mode-confirm';
        }
        if (action === 'mode_public_yes' || action === 'mode_private_yes') {
            const m = action.startsWith('mode_public') ? 'public' : 'private';
            try { setMode(m); await send(`✅ Mode এখন ${m.toUpperCase()} (group + inbox).`, mainKeyboard()); return 'mode-ok'; }
            catch (e) { await send(`❌ Mode change failed: ${e.message}`, mainKeyboard()); return 'mode-failed'; }
        }
        if (action === 'update') { await send('⚠️ GitHub থেকে latest code দিয়ে bot update করবা? Restart ছাড়াই চালু হবে, মূল অংশ বদলালে তবেই restart হবে।\nআগে auto backup Telegram-এ পাঠানো হবে (automatic backup file দিনে একবারই — আজ আগেই গেলে আবার আসবে না); backup fail হলে update হবে না.\n\nUpdate হবে private repo থেকে।', { inline_keyboard: [[{ text: '🔒 Private Repo থেকে Update', callback_data: 'update_private_yes', style: 'success' }], [{ text: '⬅️ Back', callback_data: 'mcat:bots' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] }); return 'update-confirm'; }
        if (action === 'update_yes' || action === 'update_private_yes') {
            await rememberRestart('update', await send(centralLoadingText('Update', 1, '⬆️', 'শুরু হচ্ছে...')));
            try {
                const updateCommand = deps.updateCommand || require('../commands/update');
                const fakeSock = { sendMessage: async (_jid, content) => {
                    if (!content?.text) return;
                    // Ekta message-ei sob update stage edit (Msk 2026-12-16):
                    // send() editMessageId dhore ei message-tai edit kore,
                    // content.edit thakleo alada message na. Key ferot dile
                    // updateCommand-er stage() porer stage edit hisebe pathay.
                    const sent = await send(content.text);
                    // Sesh "আপডেট সম্পন্ন। বট রিস্টার্ট হচ্ছে…" message-tai
                    // persist — boot-e edit hoye connected confirm hobe.
                    if (/আপডেট সম্পন্ন|রিস্টার্ট হচ্ছে/.test(content.text)) await rememberRestart('update', sent);
                    return { key: { remoteJid: 'telegram-owner', fromMe: true,
                        id: String(sent?.message_id || editMessageId || 'update') } };
                } };
                await updateCommand(fakeSock, 'telegram-owner', { key: { fromMe: true, remoteJid: 'telegram-owner' } }, action === 'update_private_yes' ? 'private' : undefined);
                return 'update-ok';
            } catch (e) { await send(`❌ Update failed: ${e.message}`, mainKeyboard()); return 'update-failed'; }
        }
        if (action === 'broadcast') {
            // Existing WhatsApp broadcast-er vitorei alada section:
            // Telegram Users Broadcast (Owner/Bot Admin/Sub-Bot Admin,
            // toggle ON thakle; normal user dekhbe na). Owner toggle
            // ekhanei — text-e ON/OFF, green/red, edit in place.
            const tgRows = canTgBroadcast() ? [
                [{ text: '📣 Telegram Users Broadcast', callback_data: 'tgbroadcast', style: 'primary' }],
            ] : [];
            const ownerRows = isOwner ? [
                [{ text: `👑 Admin Broadcast: ${adminBroadcastEnabled() ? 'ON ✅' : 'OFF ❌'}`,
                   callback_data: 'tgbroadcast_admin_toggle',
                   style: adminBroadcastEnabled() ? 'success' : 'danger' }],
            ] : [];
            await send(['📢 Broadcast',
                '1. WhatsApp Broadcast — group-এ announcement',
                ...(canTgBroadcast() ? ['2. Telegram Users Broadcast — bot start করা সব Telegram user-কে'] : []),
                ...(isOwner ? [`3. Admin Broadcast — ${adminBroadcastEnabled() ? 'ON ✅' : 'OFF ❌'} (OFF হলে admin-রা Telegram Broadcast দেখবে/use করতে পারবে না, Owner সবসময় পারবে)`] : []),
                '', 'Preset button tap করো, ba নিজের message লিখতে চাইলে Custom:'].join('\n'),
                { inline_keyboard: [
                [{ text: '🛠️ Maintenance Notice', callback_data: 'bcpreset:0' }],
                [{ text: '⬆️ Bot Updated Notice', callback_data: 'bcpreset:1', style: 'primary' }],
                [{ text: '📜 Rules Reminder', callback_data: 'bcpreset:2', style: 'success' }],
                [{ text: '✍️ Custom Message (type)', callback_data: 'bccustom' }],
                ...tgRows, ...ownerRows,
                [{ text: '⬅️ Back', callback_data: 'menu' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] },
                { flow: { step: 1, total: 2, title: 'Broadcast', chips: isOwner ? { 'Admin Broadcast': adminBroadcastEnabled() ? 'ON' : 'OFF' } : {} } });
            return 'broadcast-menu';
        }
        if (action === 'tgbroadcast_admin_toggle') {
            if (!isOwner) { await send('🔒 Admin Broadcast toggle শুধু Bot Owner বদলাতে পারবে।', homeKb()); return 'tgbroadcast-toggle-denied'; }
            setAdminBroadcast(!adminBroadcastEnabled());
            return handleAction('broadcast');
        }
        if (action === 'tgbroadcast') {
            if (!canTgBroadcast()) { await send('🔒 Telegram Broadcast তোমার জন্য না।', homeKb()); return 'tgbroadcast-denied'; }
            const count = tgBroadcastRecipients(config, deps).length;
            pendingInput = { kind: 'tg-broadcast', stage: 'await-content' };
            await send(['📣 Telegram Users Broadcast',
                `• Bot start করা Telegram user: ${count} জন`,
                '• Text, ba photo/video/file/voice + caption — যেই type দিবা, সবাই ওই type-এই পাবে।',
                '• পাঠানোর আগে preview + confirm আসবে।',
                '', 'এখন broadcast message-ta পাঠাও:'].join('\n'),
                { inline_keyboard: [[
                    { text: '❌ Cancel', callback_data: 'broadcast', style: 'danger' },
                    { text: '⬅️ Back', callback_data: 'broadcast' },
                    { text: '🏠 Main Menu', callback_data: 'menu' }]] },
                { flow: { step: 1, total: 2, title: 'Telegram Broadcast', chips: { Users: count } } });
            return 'tgbroadcast-prompt';
        }
        if (action === 'tgbroadcast_yes') {
            if (!canTgBroadcast()) { pendingInput = null; await send('🔒 Telegram Broadcast তোমার জন্য না।', homeKb()); return 'tgbroadcast-denied'; }
            const pend = pendingInput?.kind === 'tg-broadcast' ? pendingInput : null;
            if (!pend?.content) { await send('❌ Broadcast content নাই — আবার Telegram Broadcast থেকে শুরু করো।', homeKb()); return 'tgbroadcast-empty'; }
            const recipients = tgBroadcastRecipients(config, deps);
            pendingInput = null;
            const c = pend.content;
            const method = { text: 'sendMessage', photo: 'sendPhoto', video: 'sendVideo',
                document: 'sendDocument', voice: 'sendVoice', audio: 'sendAudio',
                animation: 'sendAnimation', sticker: 'sendSticker' }[c.type] || 'sendMessage';
            let ok = 0, fail = 0, blocked = 0;
            const bcT0 = Date.now();
            await send(centralLoadingText('Telegram Broadcast', 1, '📣', 'চলছে...',
                { done: 0, total: recipients.length }), { inline_keyboard: [] },
                { flow: { step: 2, total: 2, title: 'Telegram Broadcast', chips: { Users: recipients.length } } });
            for (let i = 0; i < recipients.length; i++) {
                const uid = recipients[i];
                const body = c.type === 'text'
                    ? { chat_id: uid, text: c.text }
                    : { chat_id: uid, [c.type]: c.fileId, ...(c.caption ? { caption: c.caption } : {}) };
                try { await tgApi(fetchImpl, token, method, body); ok++; }
                catch (e) {
                    const m = String(e.message || '');
                    const retryAfter = Number(/retry after (\d+)/i.exec(m)?.[1] || 0);
                    if (retryAfter > 0) {
                        await new Promise(r => setTimeout(r, (retryAfter + 1) * 1000));
                        try { await tgApi(fetchImpl, token, method, body); ok++; }
                        catch { fail++; }
                    } else if (/blocked|deactivated|chat not found|user is deactivated|bot was blocked/i.test(m)) {
                        blocked++; markTgUserBlocked(uid);
                    } else fail++;
                }
                if ((i + 1) % 25 === 0 && i + 1 < recipients.length) {
                    await send(centralLoadingText('Telegram Broadcast',
                        Math.min(97, Math.max(1, (i + 1) / recipients.length * 100)), '📣',
                        `চলছে... (✅ ${ok} · ❌ ${fail} · 🚫 ${blocked})`, {
                            done: i + 1, total: recipients.length,
                            etaSec: (Date.now() - bcT0) / 1000 / (i + 1) * (recipients.length - i - 1),
                        }), { inline_keyboard: [] }).catch(() => {});
                }
                await new Promise(r => setTimeout(r, deps.tgBroadcastDelayMs ?? 40));
            }
            await send(['📣 Telegram Broadcast শেষ',
                `• মোট user: ${recipients.length} জন`,
                `• ✅ Success: ${ok} জন`,
                `• ❌ Fail: ${fail} জন`,
                `• 🚫 Blocked: ${blocked} জন (পরের broadcast-এ skip হবে)`,
                `• 🕒 ${formatDhaka()}`].join('\n'),
                { inline_keyboard: [[
                    { text: '⬅️ Back', callback_data: 'broadcast' },
                    { text: '🏠 Main Menu', callback_data: 'menu' }]] },
                { rich: true, flow: { step: 2, total: 2, title: 'Telegram Broadcast', chips: { Success: ok, Fail: fail, Blocked: blocked } } });
            return 'tgbroadcast-ok';
        }
        if (action.startsWith('bcpreset:')) {
            const presets = [
                '🛠️ Mahiru maintenance চলছে, kichukhon bot slow/offline থাকতে পারে. ধন্যবাদ! 💗',
                '⬆️ Mahiru bot update হয়েছে! নতুন feature দেখতে .menu লিখো. 💗',
                '📜 সবাই group rules মেনে cholo, spam/link থেকে biroto থাকো. ধন্যবাদ! 💗'];
            pendingBroadcast = { stage: 'await-confirm', text: presets[Number(action.split(':')[1])] || presets[0] };
            const sock = deps.getSock?.(); let count = '?';
            try { if (sock?.groupFetchAllParticipating) count = Object.keys(await sock.groupFetchAllParticipating() || {}).length; } catch {}
            await send(`📢 Broadcast preview (${count} group-এ যাবে):\n\n${pendingBroadcast.text}\n\nPathaba?`, broadcastConfirmKb(), { flow: { step: 2, total: 2, title: 'Broadcast confirm করো', chips: { Groups: count } } });
            return 'broadcast-preset-confirm';
        }
        if (action === 'bccustom') {
            pendingBroadcast = { stage: 'await-text', text: '' };
            await send('📢 Broadcast message-টা এখন লিখে পাঠাও, অথবা voice/image/video/file পাঠাও — যে type দেবে, group-এ ওই type-এই যাবে।', cancelBack('broadcast'));
            return 'broadcast-prompt';
        }
        if (action === 'broadcast_yes') {
            const text = pendingBroadcast?.text || '';
            const mediaContent = pendingBroadcast?.mediaContent || null;
            const mediaContents = pendingBroadcast?.mediaContents?.length ? pendingBroadcast.mediaContents : (mediaContent ? [mediaContent] : []);
            const captionAfter = pendingBroadcast?.captionAfter || '';
            const broadcastSnapshot = pendingBroadcast;
            if (!text && !mediaContents.length) { await send('❌ Broadcast text নাই.', mainKeyboard()); return 'broadcast-empty'; }
            const sock = deps.getSock?.();
            if (!sock?.groupFetchAllParticipating || !sock?.sendMessage) { await send('❌ WhatsApp connected না.', mainKeyboard()); return 'broadcast-failed'; }
            try {
                const all = await sock.groupFetchAllParticipating();
                const jids = Object.keys(all || {});
                await waPending(`broadcast (${jids.length} group)`);
                let ok = 0, fail = 0; const failNames = [];
                for (const jid of jids) {
                    try {
                        const bcButtons = require('./customButtons').normalizeButtons(pendingBroadcast?.buttons);
                        if (mediaContents.length) {
                            for (const c of mediaContents) await waSendVerified(sock, jid, c);
                            if (captionAfter) await waSendVerified(sock, jid, { text: captionAfter });
                            if (bcButtons.length) await require('./customButtons').sendWithButtons(sock, jid, '👇', bcButtons);
                        } else if (bcButtons.length) {
                            await require('./customButtons').sendWithButtons(sock, jid, text, bcButtons);
                        } else await waSendVerified(sock, jid, { text });
                        ok++; // count ONLY acked groups
                    } catch (e) { fail++; failNames.push(`${all[jid]?.subject || 'Group'}: ${e.message}`); }
                    await new Promise(r => setTimeout(r, deps.broadcastDelayMs ?? 1000));
                }
                if (fail) pendingBroadcast = broadcastSnapshot; else pendingBroadcast = null;
                await send(ok
                    ? `✅ WhatsApp confirm দিছে — Broadcast হয়েছে: ${ok}/${jids.length} group${fail ? `\n⚠️ Confirm হয়নি (${fail}টা):\n${escHtml(failNames.slice(0, 10).join('\n'))}\nআবার broadcast tap করলে retry হবে (confirm হওয়া group-এও আবার যেতে পারে)।` : ''}`
                    : `❌ Broadcast-এর একটা group-ও confirm হয়নি (0/${jids.length})।\n${escHtml(failNames.slice(0, 10).join('\n'))}\nContext ধরে রাখছি, আবার try করো।`, mainKeyboard());
                return 'broadcast-ok';
            } catch (e) { await send(`❌ Broadcast failed: ${e.message}`, mainKeyboard()); return 'broadcast-failed'; }
        }
        if (action === 'topcmd') {
            let top = [], total = 0;
            try {
                const data = JSON.parse(fs.readFileSync(path.join(ROOT, scopedDataRel('commandUsage.json')), 'utf8'));
                const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka', hour12: true });
                const counts = data?.date === today ? (data.counts || {}) : {};
                top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 10);
                total = Object.values(counts).reduce((a, b) => a + b, 0);
            } catch {}
            const rows = top.map(([n, c], i) => [{ text: `${i + 1}. 🏆 .${n} — ${c}`.slice(0, 60), callback_data: 'topcmd' }]);
            rows.push([{ text: '🏠 Main Menu', callback_data: 'menu' }]);
            await send(`🏆 Top Commands (total ${total})`, { inline_keyboard: rows }, { richHtml: richListHtml(`🏆 Top Commands (total ${total})`, [{ items: top.map(([n, c], i) => `${i + 1}. 🏆 .${n} — ${c} bar`) }]) }); return 'topcmd';
        }
        if (action === 'banlist') {
            let list = [];
            try { const d = JSON.parse(fs.readFileSync(path.join(ROOT, scopedDataRel('banned.json')), 'utf8')); list = Array.isArray(d) ? d : Object.keys(d || {}); } catch {}
            const persons = [];
            for (const x of list.slice(0, 30)) persons.push(await resolvePerson({ jid: typeof x === 'string' ? x : '' }));
            const rows = persons.map((pr, i) => [{ text: `${i + 1}. 🚫 ${pr.name || 'WhatsApp User'}`.slice(0, 60), callback_data: 'banlist' }]);
            rows.push([{ text: '🏠 Main Menu', callback_data: 'menu' }]);
            await send(`🚫 Ban List (${list.length}ta)`, { inline_keyboard: rows },
                { richHtml: richListHtml(`🚫 Ban List (${list.length}ta)`, [{ items: persons.map((pr, i) => `${i + 1}. 🚫 ${pr.name || 'WhatsApp User'}`) }]) });
            return 'banlist';
        }
        if (action === 'anticall') {
            // Asol obostha: Anticall ba Call Blocker jekono ekta on
            // thaklei ON dekhabe (main/sub jar jar nijer setting).
            let enabled = false;
            try { enabled = toggleStateFor('anticall'); } catch {}
            await send(`📞 Anticall এখন ${enabled ? 'ON ✅' : 'OFF ❌'}`, { inline_keyboard: [
                [{ text: enabled ? '📞 Anticall OFF করো' : '📞 Anticall ON করো', callback_data: enabled ? 'anticall_off' : 'anticall_on' }],
                [{ text: '❌ Cancel', callback_data: 'menu' }]] });
            return 'anticall-menu';
        }
        if (action === 'anticall_on' || action === 'anticall_off') {
            const enable = action === 'anticall_on';
            try {
                if (activeSubSlot) setToggleFor('anticall', enable);
                else setGlobalToggle('anticall', enable);
                // Same screen refresh: Back ager list-ei jabe, main
                // menu-te na (sub-owner main category dekhbe na).
                await handleAction('anticall');
                return 'anticall-ok';
            } catch (e) { await send(`❌ Anticall failed: ${e.message}`, activeSubSlot ? { inline_keyboard: [[{ text: '📞 Anticall', callback_data: 'anticall' }]] } : mainKeyboard()); return 'anticall-failed'; }
        }
        if (action === 'toggles') {
            await send('⚙️ All On/Off Toggles (tap = toggle)\nNote: Autoreact permanently locked OFF (code-এ). Takeover per-inbox, Owner menu-তে count/clear আছে.', togglesKeyboard());
            return 'toggles';
        }
        if (action.startsWith('togcat:')) {
            const cat = TOGGLE_CATS.find(c => c[0] === action.slice(7));
            const lines = (cat ? cat[2] : []).map(k => {
                const label = ([...GLOBAL_TOGGLES.map(t => [t[0], t[1]]), ...EXTRA_TOGGLES].find(t => t[0] === k) || [k, k])[1];
                return `${label}: ${toggleStateFor(k) ? 'ON ✅' : 'OFF ❌'}`;
            });
            await send(`⚙️ ${cat ? cat[1] : 'Toggles'} (tap = toggle)\n\n${lines.join('\n')}`, togglesKeyboard(action.slice(7)));
            return 'toggle-cat';
        }
        if (action.startsWith('tg:')) {
            const key = action.split(':')[1];
            const catId = action.split(':')[2];
            try {
                const next = !toggleStateFor(key);
                setToggleFor(key, next);
                const cat2 = TOGGLE_CATS.find(c => c[0] === catId);
                const lines2 = (cat2 ? cat2[2] : []).map(k => {
                    const label = ([...GLOBAL_TOGGLES.map(t => [t[0], t[1]]), ...EXTRA_TOGGLES].find(t => t[0] === k) || [k, k])[1];
                    return `${label}: ${toggleStateFor(k) ? 'ON ✅' : 'OFF ❌'}`;
                });
                await send(`✅ ${key} এখন ${next ? 'ON' : 'OFF'}\n\n${lines2.join('\n')}`, togglesKeyboard(catId));
                return 'toggle-ok';
            } catch (e) { await send(`❌ Toggle failed: ${e.message}`, togglesKeyboard(catId)); return 'toggle-failed'; }
        }
        if (action === 'gtoggles' || action.startsWith('gtoggles:') || action === 'gactpick' || action.startsWith('gactpick:')) {
            const sock = deps.getSock?.();
            if (!sock?.groupFetchAllParticipating) { await send('❌ WhatsApp connected না.', mainKeyboard()); return 'gtoggles-failed'; }
            const isAct = action.startsWith('gactpick');
            const page = Math.max(0, Number(action.split(':')[1]) || 0);
            try {
                const all = await sock.groupFetchAllParticipating();
                lastGroupList = Object.entries(all || {}).map(([jid, g]) => ({ jid, subject: g?.subject || 'Group' }))
                    .sort((a, b) => a.subject.localeCompare(b.subject));
                const PAGE = 10, pageGroups = lastGroupList.slice(page * PAGE, page * PAGE + PAGE);
                const rows = pageGroups.map((g, i) => [{ text: `${page * PAGE + i + 1}. 👥 ${g.subject}`.slice(0, 60), callback_data: (isAct ? 'ga:' : 'gp:') + (page * PAGE + i) }]);
                const nav = [];
                if (page > 0) nav.push({ text: '⬅️ Prev', callback_data: (isAct ? 'gactpick:' : 'gtoggles:') + (page - 1) });
                if ((page + 1) * PAGE < lastGroupList.length) nav.push({ text: 'Next ➡️', callback_data: (isAct ? 'gactpick:' : 'gtoggles:') + (page + 1) });
                if (nav.length) rows.push(nav);
                rows.push([{ text: '⬅️ Main Menu', callback_data: 'menu' }]);
                await send((isAct ? '👥 কোন group activate/deactivate করবা?' : '👥 কোন group-এর settings change করবা?') + ` (${lastGroupList.length}ta${lastGroupList.length > PAGE ? `, page ${page + 1}/${Math.ceil(lastGroupList.length / PAGE)}` : ''})`, { inline_keyboard: rows });
                return 'group-pick';
            } catch (e) { await send(`❌ Group list failed: ${e.message}`, mainKeyboard()); return 'gtoggles-failed'; }
        }
        if (action.startsWith('gp:') || action.startsWith('gf:')) {
            const parts = action.split(':');
            const idx = Number(parts[1]);
            const group = lastGroupList[idx];
            if (!group) { await send('❌ Group list expire হয়েছে, আবার pick করো.', mainKeyboard()); return 'group-expired'; }
            if (action.startsWith('gf:')) {
                const feature = parts[2];
                try { setGroupFeatureState(group.jid, feature, !groupFeatureState(group.jid, feature)); }
                catch (e) { await send(`❌ ${feature} failed: ${e.message}`); }
            }
            const rows = [];
            GROUP_FEATURES.forEach(([key, label], i) => rows.push([{
                text: `${i + 1}. ${label}: ${groupFeatureState(group.jid, key) ? 'ON ✅' : 'OFF ❌'}`,
                callback_data: `gf:${idx}:${key}`
            }]));
            rows.push([{ text: '⬅️ Group List', callback_data: 'gtoggles' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
            const gtLines = GROUP_FEATURES.map(([key, label], i) =>
                `${i + 1}. ${label} — ${groupFeatureState(group.jid, key) ? 'ON ✅' : 'OFF ❌'}`);
            await send(`👥 ${group.subject} — Group Toggles (tap = toggle)\n\n${gtLines.join('\n')}\n\n🛡️ Anti-Spam customize WhatsApp-এ .antispam দিয়া (limit/slowmode/kick)।`, { inline_keyboard: rows });
            return 'group-toggles';
        }
        if (action.startsWith('ga:')) {
            const group = lastGroupList[Number(action.slice(3))];
            if (!group) { await send('❌ Group list expire হয়েছে.', mainKeyboard()); return 'group-expired'; }
            let active = true;
            try { active = withActiveBotScope(() => require('./groupAccess').isActive(group.jid)); } catch {}
            await send(`👥 ${group.subject}\nStatus: ${active ? 'Active ✅' : 'Inactive ❌'}`, { inline_keyboard: [
                [{ text: active ? '⏸️ Deactivate (gdeact)' : '▶️ Activate (gact)', callback_data: `ga2:${action.slice(3)}:${active ? 'off' : 'on'}` }],
                [{ text: '🗑️ Leave Group (gdelete)', callback_data: `gdel:${action.slice(3)}` }],
                [{ text: '⬅️ Main Menu', callback_data: 'menu' }]] });
            return 'group-access';
        }
        if (action.startsWith('ngact:')) {
            // Notun format ngact:<slot>:<enc jid>:on|off — slot na
            // thakle sub-er Deactive main-er file-e jeto, sub active-i
            // theke jeto (Msk 2026-12-25: Telegram-e Active/Deactive
            // kaj kore na). Purano format-o cholbe (main dhore).
            const rest = action.slice(6);
            const sep = rest.lastIndexOf(':');
            const on = rest.slice(sep + 1) === 'on';
            let slot = 0;
            let enc = sep > 0 ? rest.slice(0, sep) : rest;
            const slotMatch = /^(\d+):(.+)$/.exec(enc);
            if (slotMatch && !decodeURIComponent(slotMatch[2]).includes(':')) {
                slot = Number(slotMatch[1]) || 0;
                enc = slotMatch[2];
            }
            const jid = decodeURIComponent(enc);
            if (!jid.endsWith('@g.us')) return 'ngact-invalid';
            try {
                const scope = slot ? 'sub:' + slot : 'main';
                const ga = require('./groupAccess');
                const botScope = require('./botScope');
                botScope.runWithScope(scope, () => ga.setActive(jid, on));
                const nowActive = botScope.runWithScope(scope, () => ga.isActive(jid));
                if (nowActive !== on) throw new Error('অবস্থা save হয়নি');
                await send(on ? '✅ Group Active হয়েছে. Mahiru এখন এই group-এ active.' : '⏸️ Group Deactive হয়েছে. Bot group-এ থাকবে, কিন্তু inactive.', mainKeyboard());
                return 'ngact-ok';
            } catch (e) { await send(`❌ Failed: ${e.message}`, mainKeyboard()); return 'ngact-failed'; }
        }
        if (action.startsWith('ngleaveyes:') || action.startsWith('ngleave:')) {
            const yes = action.startsWith('ngleaveyes:');
            const rest = action.slice(yes ? 11 : 8);
            let slot = 0;
            let enc = rest;
            const slotMatch = /^(\d+):(.+)$/.exec(rest);
            if (slotMatch) { slot = Number(slotMatch[1]) || 0; enc = slotMatch[2]; }
            const jid = decodeURIComponent(enc);
            if (!jid.endsWith('@g.us')) return 'ngleave-invalid';
            if (!yes) {
                await send('⚠️ এই group থেকে Mahiru bot leave করবে?', confirmKeyboard('ngleaveyes:' + slot + ':' + encodeURIComponent(jid), '✅ হ্যাঁ, Leave'));
                return 'ngleave-confirm';
            }
            const sock = slot
                ? (deps.subBots || require('./subBots')).getSubBotSocket?.(slot)
                : deps.getSock?.();
            try {
                const scope = slot ? 'sub:' + slot : 'main';
                const ga = require('./groupAccess');
                const botScope = require('./botScope');
                botScope.runWithScope(scope, () => ga.setActive(jid, false));
                if (!sock?.groupLeave) throw new Error('ওই bot এখন connected না');
                await sock.groupLeave(jid);
                try { botScope.runWithScope(scope, () => ga.resetGroupNotices(jid)); } catch {}
                await send('🚪 Bot group থেকে leave করেছে.', mainKeyboard());
                return 'ngleave-ok';
            } catch (e) { await send(`❌ Leave failed: ${e.message}`, mainKeyboard()); return 'ngleave-failed'; }
        }
        if (action.startsWith('ga2:')) {
            const [, idx, onoff] = action.split(':');
            const group = lastGroupList[Number(idx)];
            if (!group) return 'group-expired';
            try {
                const ga = require('./groupAccess');
                withActiveBotScope(() => ga.setActive(group.jid, onoff === 'on'));
                const nowActive = withActiveBotScope(() => ga.isActive(group.jid));
                if (nowActive !== (onoff === 'on')) throw new Error('অবস্থা save হয়নি');
                await send(`✅ ${group.subject} ${onoff === 'on' ? 'Active' : 'Deactive'} হয়েছে`, mainKeyboard());
                return 'gact-ok';
            }
            catch (e) { await send(`❌ Failed: ${e.message}`, mainKeyboard()); return 'gact-failed'; }
        }
        if (action.startsWith('gdel:') && !action.endsWith('_yes')) {
            const group = lastGroupList[Number(action.slice(5))];
            await send(`⚠️ ${group?.subject || 'Group'} থেকে bot leave করবে?`, confirmKeyboard(action + '_yes', '✅ হ্যাঁ, Leave'));
            return 'gdelete-confirm';
        }
        if (action.startsWith('gdel:') && action.endsWith('_yes')) {
            const group = lastGroupList[Number(action.slice(5, -4))];
            const sock = deps.getSock?.();
            try {
                withActiveBotScope(() => require('./groupAccess').setActive(group.jid, false));
                await sock.groupLeave(group.jid);
                try { withActiveBotScope(() => require('./groupAccess').resetGroupNotices(group.jid)); } catch {}
                await send(`✅ ${group.subject} থেকে leave করা হয়েছে.`, mainKeyboard());
                return 'gdelete-ok';
            } catch (e) { await send(`❌ Leave failed: ${e.message}`, mainKeyboard()); return 'gdelete-failed'; }
        }
        if (action === 'subadmins' || action === 'subadminadd' || action === 'subadmindelglobal' || action.startsWith('subadmindelglobal:') || action.startsWith('subadmindelglobal_yes:') || action === 'subowners') {
            if (!isOwner) return denyAdminManage();
            if (action === 'subowners') {
                const owners = deps.subAdmins || getSubAdmins();
                const entries = Object.entries(owners).sort((a,b)=>a[0]-b[0]);
                const rows = entries.map(([slot,id], i) => [{ text: `${i + 1}. 🏠 ${subLabel(slot)} — ${maskTelegramId(id)}`.slice(0, 60), url: `tg://user?id=${String(id).replace(/\D/g, '')}` }]);
                rows.push([{ text: '⬅️ Owner Commands', callback_data: 'owner' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
                await send(`🏠 Sub-Bot Owner List (${entries.length}ta)`, { inline_keyboard: rows });
                return 'subowners';
            }
            if (action === 'subadmins') { const added = getSubBotAdmins(); const rows = added.map((id, i) => [{ text: `${i + 1}. 👤 ${maskTelegramId(id)}`, url: `tg://user?id=${String(id).replace(/\D/g, '')}` }]);
                rows.push([{ text: '➕ Add Sub-Bot Admin', callback_data: 'subadminadd' }, { text: '➖ Remove Sub-Bot Admin', callback_data: 'subadmindelglobal' }]);
                rows.push([{ text: '🏠 Sub-Bot Owner List', callback_data: 'subowners' }, { text: '👑 Bot Admin (Main+Sub)', callback_data: 'tgadmins' }]);
                rows.push([{ text: '⬅️ Owner Commands', callback_data: 'owner' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
                await send(`👤 Sub-Bot Admin List (${added.length}ta)`, { inline_keyboard: rows }); return 'subadmins'; }
            if (action === 'subadminadd') {
                pendingInput = { kind: 'subbot-admin-id' };
                await send('➕ Sub-Bot Admin Add (All Subs)\n\nযে Telegram ID-ke সব Sub-Bot control দিতে চাও, tar user ID type করে পাঠাও. Main bot se control করতে পারবে না.',
                    { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'subadmins' }]] });
                return 'subbotadmin-type-id';
            }
            if (action.startsWith('subadmindelglobal_yes:')) return removeSubBotAdminById(action.split(':')[1]);
            if (action.startsWith('subadmindelglobal:')) {
                const tgId = action.split(':')[1];
                await send(`⚠️ Sub-Bot Admin ${maskTelegramId(tgId)} remove করবা?`, confirmKeyboard('subadmindelglobal_yes:' + tgId, '✅ হ্যাঁ, Remove'));
                return 'subbotadmin-remove-confirm';
            }
            const added = getSubBotAdmins();
            if (!added.length) { await send('👤 Sub-Bot Admin কেউ নাই.', subAdminKeyboard()); return 'subbotadmin-remove-empty'; }
            const rows = added.map((id,i)=>[{ text: `➖ ${i+1}. ${maskTelegramId(id)}`, callback_data: 'subadmindelglobal:' + id }]);
            rows.push([{ text: '❌ Cancel', callback_data: 'subadmins' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
            await send('➖ কোন Sub-Bot Admin remove করবা?', { inline_keyboard: rows });
            return 'subbotadmin-remove-picker';
        }
        if (action === 'maintransfer' || action.startsWith('maintransfer:')) {
            // Main Full Transfer (Msk 2026-12-17): owner-only, double
            // confirm. Transfer hole notun user-i main owner, purono
            // ID normal user (owner menu/control kichui na).
            if (!isOwner) return denyAdminManage();
            if (action.startsWith('maintransfer:yes2:')) {
                const tgId = action.split(':')[2];
                if (!/^\d{5,15}$/.test(tgId || '') || tgId === String(auth.senderId)) return handleAction('maintransfer');
                const oldId = String(auth.senderId);
                mainTransfer.setTransfer(tgId, oldId);
                let dmNote = 'তাকে বলো এই bot-এ /start দিতে, তাহলে সে main owner menu পাবে।';
                try {
                    await sendRichNotice(fetchImpl, token, tgId,
                        '👑 Mahiru main bot-এর পুরো মালিকানা তোমার কাছে transfer হয়েছে, তুমি এখন main owner।\n/start দিলে সব control, report আর Sub-Bot menu পাবে।');
                    dmNote = 'নতুন owner-কে Telegram-এ notice পাঠানো হয়েছে; /start দিলেই সে main owner menu পাবে।';
                } catch { dmNote = 'সে এখনো bot start করেনি বলে notice যায়নি — তাকে বলো এই bot-এ /start দিতে।'; }
                await send(`👑 Main Bot Full Transfer সম্পন্ন: ${maskTelegramId(tgId)}\n${dmNote}\nএখন থেকে তোমার ID normal user — owner menu/control আর পাবে না। ভুল ID হলে host-এ data/main-owner-transfer.json delete করে restart দিলে পুরোনো owner ফিরে আসবে।`,
                    { inline_keyboard: [[{ text: '🏠 Menu', callback_data: 'menu' }]] });
                return 'maintransfer-done';
            }
            if (action.startsWith('maintransfer:yes1:')) {
                const tgId = action.split(':')[2];
                if (!/^\d{5,15}$/.test(tgId || '')) return handleAction('maintransfer');
                await send(`⚠️⚠️ Ses confirm — Main Bot Full Transfer\n\nNotun main owner: ${maskTelegramId(tgId)}\nSob control, report, Sub-Bot tar kache jabe. Tomar ID normal user hoye jabe, owner menu ar dekhba na. ID-ta valo kore miliye nao.`,
                    { inline_keyboard: [[
                        { text: '👑 Hya, Full Transfer', callback_data: 'maintransfer:yes2:' + tgId, style: 'danger' },
                        { text: '❌ Cancel', callback_data: 'maintransfer' }]] });
                return 'maintransfer-confirm2';
            }
            if (action === 'maintransfer:set') {
                pendingInput = { kind: 'main-transfer-id' };
                await send('👑 Main Bot Full Transfer\n\nJe Telegram user-ke puro malikana dite chao, tar user ID ba @username type kore pathao.\n⚠️ Transfer-er por tomar ID normal user hoye jabe — owner menu/control kichui thakbe na.',
                    { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'maintransfer' }]] });
                return 'maintransfer-type-id';
            }
            const cur = mainTransfer.readTransfer();
            await send(`👑 Main Bot Full Transfer\n\n${cur
                ? `Transfer hoiche: ${maskTelegramId(cur.telegramId)} ekhon main owner.`
                : 'Ekhono transfer hoy nai — tumi-i main owner.'}\nFull Transfer dile puro malikana (sob control, report, Sub-Bot) oi Telegram user-er kache chole jabe, tomar ID normal user hoye jabe.`,
                { inline_keyboard: [
                    [{ text: '👑 Full Transfer', callback_data: 'maintransfer:set', style: 'danger' }],
                    [{ text: '⬅️ Owner Commands', callback_data: 'owner' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
            return 'maintransfer-menu';
        }
        if (action === 'tgadmins' || action === 'tgadminadd' || action === 'tgadmindel' || action.startsWith('tgadmindel:') || action.startsWith('tgadmindel_yes:')) {
            if (!isOwner) return denyAdminManage();
            if (action === 'tgadmins') { const added = getMainAdmins(); const rows = added.map((id, i) => [{ text: `${i + 1}. 👑 ${maskTelegramId(id)}`, url: `tg://user?id=${String(id).replace(/\D/g, '')}` }]);
                rows.push([{ text: '➕ Add Bot Admin', callback_data: 'tgadminadd' }, { text: '➖ Remove Bot Admin', callback_data: 'tgadmindel' }]);
                rows.push([{ text: '⬅️ Owner Commands', callback_data: 'owner' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
                await send(`👑 Bot Admin List (${added.length}ta)`, { inline_keyboard: rows }); return 'tgadmins'; }
            if (action === 'tgadminadd') {
                pendingInput = { kind: 'main-admin-id' };
                await send('➕ Bot Admin Add (Main+Sub)\n\nযে Telegram ID-ke main bot full control দিতে চাও, tar user ID type করে পাঠাও (শুধু number).\nSe main bot + সব Sub-Bot control করতে পারবে, কিন্তু admin add/remove করতে পারবে না.',
                    { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'tgadmins' }]] });
                return 'tgadmin-type-id';
            }
            if (action.startsWith('tgadmindel_yes:')) return removeMainAdminById(action.split(':')[1]);
            if (action.startsWith('tgadmindel:')) {
                const tgId = action.split(':')[1];
                if ((mainAdminIds(config) || []).includes(tgId)) { await send('🚫 Original owner-ke remove করা যাবে না.', tgAdminKeyboard()); return 'tgadmin-owner-protected'; }
                await send(`⚠️ Bot Admin ${maskTelegramId(tgId)} remove করবা? Se ar main bot control করতে পারবে না.`, confirmKeyboard('tgadmindel_yes:' + tgId, '✅ হ্যাঁ, Remove'));
                return 'tgadmin-remove-confirm';
            }
            const added = getMainAdmins();
            if (!added.length) { await send('👑 Added Bot Admin কেউ নাই, remove করার কিছু নাই.\nOriginal owner-ke remove করা যায় না.', tgAdminKeyboard()); return 'tgadmin-remove-empty'; }
            const rows = added.map((id, i) => [{ text: `➖ ${i + 1}. ${maskTelegramId(id)}`, callback_data: 'tgadmindel:' + id }]);
            rows.push([{ text: '❌ Cancel', callback_data: 'tgadmins' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
            await send('➖ কোন Bot Admin remove করবা? Button tap করো (original owner এখানে নাই, take remove করা যাবে না):', { inline_keyboard: rows });
            return 'tgadmin-remove-picker';
        }
        if (action === 'owner') {
            let lockdown = false, takeoverCount = 0;
            try { lockdown = !!require('./dynamicOwners').getState().lockdown; } catch {}
            try { takeoverCount = Object.keys(readJsonFile('data/takeover_prefs.json').chats || {}).length; } catch {}
            await send(`👑 Owner Commands\n🔐 Lockdown: ${lockdown ? 'ON' : 'OFF'} | 🎭 Takeover inbox: ${takeoverCount}`, categoryKeyboard(OWNER_CATS, 'owncat:', '⬅️ Main Menu', 'menu'));
            return 'owner-menu';
        }
        if (action === 'ownerlist') {
            try {
                const st = require('./dynamicOwners').getState();
                const owners = Array.isArray(st?.owners) ? st.owners : [];
                const rows = [];
                const ownerPersons = [];
                for (let i = 0; i < owners.length; i++) {
                    const pr = await resolvePerson(owners[i] || {});
                    const nm = pr.name || owners[i]?.name;
                    ownerPersons.push({ ...pr, name: nm });
                    rows.push([isBotOwnerPerson({ ...pr, name: nm })
                        ? { text: `${i + 1}. 👑 @${OWNER_TG_USERNAME}`.slice(0, 60), url: `https://t.me/${OWNER_TG_USERNAME}` }
                        : { text: `${i + 1}. 👑 ${ownerTagPlain(nm, pr)}`.slice(0, 60), callback_data: 'ownerlist' }]);
                }
                rows.push([{ text: '➕ Add Owner', callback_data: 'addowner' }, { text: '➖ Remove Owner', callback_data: 'delowner' }]);
                rows.push([{ text: '⬅️ Owner Commands', callback_data: 'owner' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
                await send(`👑 Owner List (${owners.length}ta) — Lockdown ${st?.lockdown ? 'ON' : 'OFF'}`, { inline_keyboard: rows },
                    { richHtml: richListHtml(`👑 Owner List (${owners.length}ta)`, [{ text: `🔐 Lockdown: ${st?.lockdown ? 'ON' : 'OFF'}` },
                        { items: ownerPersons.map((pr, i) => `${i + 1}. 👑 ${ownerTagText(pr.name, pr)}`) }]) });
            } catch (e) {
                console.error('[TG CONTROL] ownerlist failed:', e.message);
                await send(`❌ Owner List আনা যায়নি: ${e.message}`, mainKeyboard());
            }
            return 'ownerlist';
        }
        // Per-sub-bot Sudo (Msk 2026-12-14 21:10): sub owner shudhu
        // nijer bot-er alada sudo list; main Bot Owner sob slot-ei
        // dekhte/muchte parbe; Bot Admin parbe na (owner command).
        if (/^subsudo:\d+$/.test(action) || /^subsudoadd:\d+$/.test(action) || /^subsudodel:\d+:\d+$/.test(action)) {
            const slot = Number(action.split(':')[1]);
            const canManage = (role === 'sub' && ownedSlots.includes(slot)) || (role === 'main' && isOwner);
            if (!canManage) {
                await send('🔒 এই Sudo list শুধু এই Bot-এর মালিক আর Bot Owner manage করতে পারবে।', homeKb());
                return 'subsudo-denied';
            }
            const subSudo = require('./subSudo');
            const backRows = [[{ text: '⬅️ Back', callback_data: 'subctx:' + slot + ':menu' }, { text: '🏠 Main Menu', callback_data: 'menu' }]];
            if (action.startsWith('subsudoadd:')) {
                pendingInput = { kind: 'sub-sudo-add', slot };
                await send('🛡️ কারে এই Bot-এর Sudo বানাবা? WhatsApp number (01..., +8801... ba 8801...) অথবা LID (…@lid) লিখে পাঠাও.\nএই Sudo শুধু এই Bot-এই চলবে — main Bot / অন্য Bot-এ না, system command-ও চলবে না.',
                    { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'subsudo:' + slot }], ...backRows] });
                return 'subsudo-add-prompt';
            }
            if (action.startsWith('subsudodel:')) {
                const idx = Number(action.split(':')[2]);
                const list = subSudo.listSubSudo(slot);
                const target = list[idx];
                if (!target) { await send('❌ List expire হয়েছে, আবার খোলো.', { inline_keyboard: [[{ text: '🛡️ Sudo List', callback_data: 'subsudo:' + slot }], ...backRows] }); return 'subsudo-del-expired'; }
                subSudo.removeSubSudo(slot, target);
                await send('✅ এই Bot-এর Sudo remove হয়েছে.', { inline_keyboard: [[{ text: '🛡️ Sudo List', callback_data: 'subsudo:' + slot }], ...backRows] });
                return 'subsudo-del-ok';
            }
            const list = subSudo.listSubSudo(slot);
            const persons = [];
            for (const jid of list) persons.push(await resolvePerson({ jid: String(jid) }));
            const rows = persons.map((pr, i) => [{ text: `${i + 1}. 🛡️ ${ownerTagPlain(pr.name, pr)}`.slice(0, 60), callback_data: 'subsudo:' + slot },
                { text: '❌ Remove', callback_data: `subsudodel:${slot}:${i}`, style: 'danger' }]);
            rows.push([{ text: '➕ Add Sudo', callback_data: 'subsudoadd:' + slot, style: 'success' }]);
            rows.push(...backRows);
            await send(`🛡️ ${role === 'sub' ? 'আমার Bot' : subLabel(slot)} Sudo List (${persons.length}টা)\nএই Sudo শুধু এই Bot-এই চলবে — main Bot / অন্য Bot-এ না, system command-ও না. WhatsApp-এ .sudo add/del/list দিয়াও manage করা যাবে.`,
                { inline_keyboard: rows },
                { richHtml: richListHtml(`🛡️ Sudo List (${persons.length}টা)`, [{ items: persons.length ? persons.map((pr, i) => `${i + 1}. 🛡️ ${ownerTagText(pr.name, pr)}`) : ['কোনো Sudo নাই'] }]) });
            return 'subsudo-list';
        }

        // Temporary Admin (Msk 2026-12-15): group admin NA, shudhu
        // bot-er admin nirdishto somoyer jonno — WhatsApp (.tempadmin)
        // ar Telegram duijayga thekei add/remove/list/time control.
        // Main: shudhu Bot Owner. Sub: sub-owner nijer bot + Bot Owner.
        if (action === 'tempadmin' || action === 'tempadminadd' || /^tempadmindel:\d+$/.test(action) ||
            /^subtemp:\d+$/.test(action) || /^subtempadd:\d+$/.test(action) || /^subtempdel:\d+:\d+$/.test(action)) {
            const tempAdmin = require('./tempAdmin');
            const isSubTemp = action.startsWith('subtemp');
            const slot = isSubTemp ? Number(action.split(':')[1]) : null;
            const scope = isSubTemp ? 'sub-' + slot : 'main';
            const canManage = isSubTemp
                ? ((role === 'sub' && ownedSlots.includes(slot)) || (role === 'main' && isOwner))
                : (role === 'main' && isOwner);
            if (!canManage) {
                await send('🔒 Temporary Admin শুধু Bot Owner' + (isSubTemp ? ' আর এই Bot-এর মালিক' : '') + ' manage করতে পারবে।', homeKb());
                return 'tempadmin-denied';
            }
            const listAction = isSubTemp ? 'subtemp:' + slot : 'tempadmin';
            const backRows = isSubTemp
                ? [[{ text: '⬅️ Back', callback_data: 'subctx:' + slot + ':menu' }, { text: '🏠 Main Menu', callback_data: 'menu' }]]
                : [[{ text: '⬅️ Owner Commands', callback_data: 'owner' }, { text: '🏠 Main Menu', callback_data: 'menu' }]];
            if (action === 'tempadminadd' || action.startsWith('subtempadd:')) {
                pendingInput = isSubTemp ? { kind: 'sub-temp-add', slot } : { kind: 'temp-admin-add' };
                await send('⏳ Temporary Admin — ধাপ 1/2\n\nকারে বানাবা? WhatsApp number লিখো:\nউদাহরণ: 8801XXXXXXXXX\nশুধু Bot admin হবে — group admin না। মেয়াদ শেষে নিজে নিজে remove হয়ে যাবে.' +
                    (isSubTemp ? '\nশুধু এই Bot-এই চলবে — main Bot / অন্য Bot-এ না, system command-ও চলবে না.' : ''),
                    { inline_keyboard: [[{ text: '❌ Cancel', callback_data: listAction }], ...backRows] });
                return 'tempadmin-add-prompt';
            }
            if (action.startsWith('tempadmindel:') || action.startsWith('subtempdel:')) {
                const idx = Number(action.split(':').pop());
                const target = tempAdmin.listTempAdmins(scope)[idx];
                if (!target) { await send('❌ List expire হয়েছে, আবার খোলো.', { inline_keyboard: [[{ text: '⏳ Temporary Admin', callback_data: listAction }], ...backRows] }); return 'tempadmin-del-expired'; }
                tempAdmin.removeTempAdmin(scope, target.jid);
                await send('✅ Temporary Admin remove হয়েছে.', { inline_keyboard: [[{ text: '⏳ Temporary Admin List', callback_data: listAction }], ...backRows] });
                return 'tempadmin-del-ok';
            }
            const list = tempAdmin.listTempAdmins(scope);
            const persons = [];
            for (const e of list) persons.push(await resolvePerson({ jid: String(e.jid) }));
            const rows = persons.map((pr, i) => [{ text: `${i + 1}. ⏳ ${ownerTagPlain(pr.name, pr)} — ${tempAdmin.formatRemaining(list[i].expiresAt)}`.slice(0, 60), callback_data: listAction },
                { text: '❌ Remove', callback_data: isSubTemp ? `subtempdel:${slot}:${i}` : `tempadmindel:${i}`, style: 'danger' }]);
            rows.push([{ text: '➕ Add Temporary Admin', callback_data: isSubTemp ? 'subtempadd:' + slot : 'tempadminadd', style: 'success' }]);
            rows.push(...backRows);
            await send(`⏳ ${isSubTemp ? (role === 'sub' ? 'আমার Bot' : subLabel(slot)) + ' ' : ''}Temporary Admin (${persons.length}টা)\nশুধু Bot admin — group admin না। সময় মনমতো fix করা যায়, মেয়াদ শেষে auto remove + alert. WhatsApp-এ .tempadmin add <number/@mention/reply> <30m/3h/1d> দিয়াও manage করা যাবে.`,
                { inline_keyboard: rows },
                { richHtml: richListHtml(`⏳ Temporary Admin (${persons.length}টা)`, [{ items: persons.length ? persons.map((pr, i) => `${i + 1}. ⏳ ${ownerTagText(pr.name, pr)} — ${tempAdmin.formatRemaining(list[i].expiresAt)}`) : ['কোনো Temporary Admin নাই'] }]) });
            return 'tempadmin-list';
        }
        if (action === 'sudolist') {
            try {
                const list = await require('./index').getSudoList();
                const arr = (Array.isArray(list) ? list : []).filter(Boolean);
                const persons = [];
                for (const jid of arr) {
                    const pr = await resolvePerson({ jid: String(jid) });
                    if (persons.some(x => (pr.phone && x.phone === pr.phone) || (pr.lid && x.lid === pr.lid))) continue;
                    persons.push(pr);
                }
                const rows = persons.map((pr, i) => [isBotOwnerPerson(pr)
                    ? { text: `${i + 1}. 🛡️ @${OWNER_TG_USERNAME}`.slice(0, 60), url: `https://t.me/${OWNER_TG_USERNAME}` }
                    : { text: `${i + 1}. 🛡️ ${ownerTagPlain(pr.name, pr)}`.slice(0, 60), callback_data: 'sudolist' }]);
                rows.push([{ text: '➕ Add Sudo', callback_data: 'addsudo' }, { text: '➖ Remove Sudo', callback_data: 'delsudo' }]);
                rows.push([{ text: '⬅️ Owner Commands', callback_data: 'owner' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
                await send(`🛡️ Sudo List (${persons.length}ta)`, { inline_keyboard: rows },
                    { richHtml: richListHtml(`🛡️ Sudo List (${persons.length}ta)`, [{ items: persons.map((pr, i) => `${i + 1}. 🛡️ ${ownerTagText(pr.name, pr)}`) }]) });
            } catch (e) {
                console.error('[TG CONTROL] sudolist failed:', e.message);
                await send(`❌ Sudo List আনা যায়নি: ${e.message}`, mainKeyboard());
            }
            return 'sudolist';
        }
        if (action.startsWith('pickpage:')) {
            const [, kind, pg, unk] = action.split(':');
            const titles = { addowner:'👑 কোন user-ke Owner banaba?', addsudo:'🛡️ কোন user-ke Sudo banaba?', block:'🚫 কোন user-ke block করবা?', 'subbot-number':'🤖 কোন number দিয়ে Sub-Bot pair করবা?' };
            return userPicker(kind, titles[kind] || '👤 User select করো', { page: Number(pg) || 0, showUnknown: unk === '1', refresh: false });
        }
        if (action.startsWith('picksearch:')) {
            pendingInput = { kind: 'pick-search', pickKind: action.split(':')[1] };
            await send('🔍 কার name search করবা? Name-এর ongsho লিখে পাঠাও.', cancelBack('menu'));
            return 'pick-search-prompt';
        }
        if (action.startsWith('pick:')) {
            const [, kind, idx] = action.split(':');
            const u = lastUserPick[Number(idx)];
            if (!u) { await send('❌ List expire হয়েছে, আবার select করো.', mainKeyboard()); return 'pick-expired'; }
            return applyNumberAction(kind, u);
        }
        if (action.startsWith('typenum:')) {
            const kind = action.split(':')[1];
            pendingInput = { kind };
            await send(kind === 'pair-number' || kind === 'subbot-number'
                ? '✍️ WhatsApp number-ta লিখে পাঠাও — 01XXXXXXXXX, +8801XXXXXXXXX ba 8801XXXXXXXXX, যেকোনো format-এই চলবে (space/dash/Bangla songkhya-ও চলবে). Text pairing code এখানেই আসবে, QR না.'
                : '✍️ WhatsApp number (01..., +8801... ba 8801... যেকোনো format) অথবা LID (যেমন 123456789012345@lid) লিখে পাঠাও.', cancelBack('owner'));
            return 'type-number-prompt';
        }
        if (action === 'delowner' || action === 'delsudo') {
            const isOwner = action === 'delowner';
            let items = [];
            try {
                if (isOwner) { lastOwnerList = require('./dynamicOwners').getState().owners || []; for (const o of lastOwnerList) items.push(await resolvePerson(o || {})); lastOwnerList = items; }
                else { const raw = (await require('./index').getSudoList()||[]).filter(Boolean); for (const j of raw) { const pr = await resolvePerson({ jid: String(j) }); if (!items.some(x => (pr.phone && x.phone === pr.phone) || (pr.lid && x.lid === pr.lid))) items.push(pr); } lastSudoList = items; }
            } catch {}
            if (!items.length) { await send(isOwner?'👑 কোনো Dynamic Owner নাই, remove করার কিছু নাই.':'🛡️ কোনো Sudo নাই, remove করার কিছু নাই.', { inline_keyboard: [[{ text:'⬅️ Owner Commands', callback_data:'owner' }]] }); return 'remove-empty'; }
            const rows = items.map((it,i)=>[{ text:`${i + 1}. 👤 ${it.name || 'WhatsApp User'}`.slice(0,60), callback_data:`rm:${action}:${i}` }]);
            rows.push([{ text:'❌ Cancel', callback_data:'menu' },{ text:'⬅️ Back', callback_data:'owner' }]);
            await send((isOwner?'👑 কোন Owner remove করবা?':'🛡️ কোন Sudo remove করবা?')+' Button tap করো:', { inline_keyboard: rows });
            return 'remove-picker';
        }
        if (action.startsWith('rm:')) {
            const [, kind, idx] = action.split(':');
            const ident = kind==='delowner' ? lastOwnerList[Number(idx)] : lastSudoList[Number(idx)];
            if (!ident) { await send('❌ List expire হয়েছে.', mainKeyboard()); return 'remove-expired'; }
            return applyNumberAction(kind, ident);
        }
        if (action === 'unblock') {
            let blocked = [];
            try { const sock=deps.getSock?.(); if (sock?.fetchBlocklist) blocked = await sock.fetchBlocklist() || []; } catch {}
            if (!blocked.length) { try { const d=readJsonFile(scopedDataRel('banned.json'),[]); blocked = Array.isArray(d)?d:Object.keys(d||{}); } catch {} }
            lastUserPick = [];
            for (const j of blocked.slice(0, 30)) lastUserPick.push(await resolvePerson({ jid: String(j) }));
            const rows = lastUserPick.map((u,i)=>[{ text:`${i + 1}. 👤 ${u.name || 'WhatsApp User'}`.slice(0,60), callback_data:`pick:unblock:${i}` }]);
            rows.push([{ text:'✍️ নতুন Number (type)', callback_data:'typenum:unblock' }]);
            rows.push([{ text:'❌ Cancel', callback_data:'menu' },{ text:'⬅️ Back', callback_data:'owner' }]);
            await send('✅ Kake unblock করবা?'+(lastUserPick.length?' Button tap করো:':' Blocked list খালি.'), { inline_keyboard: rows });
            return 'unblock-picker';
        }
        if (['addowner', 'block', 'addsudo'].includes(action)) {
            const titles = { addowner:'👑 কোন user-ke Owner banaba?', addsudo:'🛡️ কোন user-ke Sudo banaba?', block:'🚫 কোন user-ke block করবা?' };
            return userPicker(action, titles[action]);
        }
        if (action === 'lockdown') {
            let lockdown = false;
            try { lockdown = !!require('./dynamicOwners').getState().lockdown; } catch {}
            await send(`⚠️ Lockdown ${lockdown ? 'OFF' : 'ON'} করবা?`, confirmKeyboard('lockdown_yes', '✅ হ্যাঁ'));
            return 'lockdown-confirm';
        }
        if (action === 'lockdown_yes') {
            try {
                const cur = !!require('./dynamicOwners').getState().lockdown;
                require('./dynamicOwners').setLockdown(!cur);
                await send(`✅ Lockdown এখন ${!cur ? 'ON 🔐' : 'OFF 🔓'}`, mainKeyboard());
                return 'lockdown-ok';
            } catch (e) { await send(`❌ ${e.message}`, mainKeyboard()); return 'lockdown-failed'; }
        }
        if (action === 'cleantmp') { await send('⚠️ Temp/cache clean করবা?', confirmKeyboard('cleantmp_yes', '✅ হ্যাঁ, Clean')); return 'clean-confirm'; }
        if (action === 'cleantmp_yes') {
            let removed = 0;
            for (const dir of ['temp', 'tmp']) {
                try {
                    for (const f of fs.readdirSync(path.join(ROOT, dir))) {
                        try { fs.rmSync(path.join(ROOT, dir, f), { recursive: true, force: true }); removed++; } catch {}
                    }
                } catch {}
            }
            await send(`✅ Temp clean done (${removed} item).`, mainKeyboard());
            return 'clean-ok';
        }
        if (action === 'cleartakeover') { await send('⚠️ সব takeover inbox clear করবা?', confirmKeyboard('cleartakeover_yes', '✅ হ্যাঁ')); return 'takeover-confirm'; }
        if (action === 'cleartakeover_yes') {
            writeJsonFile('data/takeover_prefs.json', { chats: {} });
            await send('✅ Takeover clear হয়েছে. (Bot restart-এ পুরোপুরি apply হবে)', mainKeyboard());
            return 'takeover-ok';
        }
        if (action === 'clearsession') {
            await send(['🚨 Clear Session করবে?', '', '• Main bot-এর local session মুছে যাবে, আবার QR/pairing লাগবে।', '• ⚠️ একই session অন্য bot-এ (sub) restore করা থাকলে, ওই bot connect হলেই এই session-এর সঙ্গে সংঘর্ষ হতে পারে — আগে সেটা Full OFF বা তালিকা থেকে সরিয়ে রাখো।'].join('\n'), confirmKeyboard('clearsession_yes', '🚨 হ্যাঁ, Clear Session'));
            return 'clearsession-confirm';
        }
        if (action === 'clearsession_yes') {
            await rememberRestart('restart', await send(centralLoadingText('Session Clear + Restart', 50, '🚨', 'হচ্ছে...')));
            try { fs.rmSync(path.join(ROOT, 'session'), { recursive: true, force: true }); } catch {}
            restartExit(deps, 'telegram-restart')(0);
            return 'clearsession-ok';
        }
        if (action === 'subbots' || action.startsWith('subcat:') || action.startsWith('subremove:') || action.startsWith('sublogout:') || action.startsWith('subresend:') || action.startsWith('subedit:') || action.startsWith('substatus:') || action.startsWith('subrestart:') || action.startsWith('subrename:') || action.startsWith('subpower:') || action.startsWith('subhide:') || action.startsWith('subunhide:') || action === 'hiddenbots' || action.startsWith('subadmin') || action.startsWith('subbind:') || action.startsWith('subtransfer:') || action === 'subadd' || action === 'guestlist' || action.startsWith('sublimitmenu') || action.startsWith('sublimitdef:') || action.startsWith('sublimituser:') || action.startsWith('sublimitset:')) {
            if (role !== 'main' && (action === 'subbots' || action === 'subcat:list' || action === 'guestlist')) {
                const subBots = deps.subBots || require('./subBots');
                const mine = subBots.listSubBots().filter(b => ownedSlots.includes(b.slot) && b.status !== 'empty' && !b.hidden);
                const rows = [];
                for (let i = 0; i < mine.length; i++) {
                    const b = mine[i];
                    const pr = await resolvePerson({ phone: b.number || '', name: b.name || '' });
                    rows.push([{ text: `${i + 1}. 🤖 ${pr?.name || b.name || 'Sub-Bot ' + b.slot} — ${b.status === 'off' ? '🔴 OFF' : subStatusLabel(b)}`.slice(0, 60), callback_data: 'subctx:' + b.slot + ':menu' }]);
                    rows.push([{ text: `🚪 Logout ${i + 1}`, callback_data: 'sublogout:' + b.slot, style: 'danger' }]);
                }
                rows.push([addSubBotButton()]);
                rows.push([{ text: '📦 সংরক্ষিত Bot', callback_data: 'hiddenbots' }]);
                rows.push([{ text: '🏠 Menu', callback_data: 'guestmenu' }]);
                await send([`🤖 আমার Bot List (${mine.length}টা)`, ...mine.map(b => subBotNumberLine(b))].join('\n'), { inline_keyboard: rows }, { richHtml: richListHtml(`🤖 আমার Bot List (${mine.length}টা)`, [{ items: rows.filter(r => r[0].callback_data?.startsWith('subctx:')).map(r => r[0].text) }]) });
                return 'my-subbots';
            }
            if (action === 'subbots') {
                const _ri = (deps.subBots || require('./subBots')).ramInfo();
                await send(`🤖 Sub-Bots\n📌 Slot: ${_ri.current}টা use, ${_ri.freeSlots}টা খালি, মোট ${_ri.maxSubBots}টা পারবে (RAM ${_ri.usedMb}MB/${_ri.limitMb}MB অনুযায়ী)${_ri.overLimit ? '\n⚠️ RAM কমে গেছে — existing Bot চলবে, নতুন add বন্ধ।' : ''}`, { inline_keyboard: [
                    [{ text: '1. 📋 Sub-Bot List & Status', callback_data: 'subcat:list' }],
                    [addSubBotButton('2. ➕ Add Sub-Bot (Pairing)')],
                    [{ text: '3. 🗑️ Remove Sub-Bot', callback_data: 'subcat:remove' }],
                    [{ text: '📦 সংরক্ষিত Bot (session থাকবে)', callback_data: 'hiddenbots' }],
                    ...(isOwner ? [[{ text: '4. 👤 User Limit (Per User)', callback_data: 'sublimitmenu', style: 'primary' }]] : []),
                    [{ text: '⬅️ Main Menu', callback_data: 'menu' }]] });
                return 'subbots-menu';
            }
            const subBots = deps.subBots || require('./subBots');
            const subButtons = (slot, code) => ({ inline_keyboard: [
                ...(code ? [[copyCodeButton(code)]] : []),
                [{ text: '✏️ Edit Number', callback_data: 'subedit:' + slot }, { text: '🔁 Resend / New Code', callback_data: 'subresend:' + slot }],
                [{ text: '❌ Cancel', callback_data: 'subbots' }, { text: '⬅️ Back', callback_data: 'menu' }]] });
            if (action.startsWith('sublimitmenu') || action.startsWith('sublimitdef:') || action.startsWith('sublimituser:') || action.startsWith('sublimitset:')) {
                // Owner only: global default + per-user override limit.
                if (!isOwner) return denyAdminManage();
                let settings = getSubBotUserLimitSettings();
                const ownersMap = deps.subAdmins || getSubAdmins();
                const usedOf = (id) => {
                    const mine = slotsForSubAdmin(id, ownersMap);
                    try { return subBots.listSubBots().filter(b => mine.includes(b.slot) && b.status !== 'empty').length; }
                    catch { return mine.length; }
                };
                const userIds = [...new Set([...Object.values(ownersMap).map(String), ...Object.keys(settings.overrides)])].filter(id => /^\d{5,15}$/.test(id));
                const limitMenu = async () => {
                    settings = getSubBotUserLimitSettings();
                    const rows = [
                        [{ text: '➖ Default Komao', callback_data: 'sublimitdef:-1', style: 'danger' }, { text: '➕ Default Barao', callback_data: 'sublimitdef:1', style: 'success' }],
                    ];
                    const userBtns = userIds.map((id, i) => ({ text: `${i + 1}. 👤 ${maskTelegramId(id)} — ${usedOf(id)}/${subBotUserLimit.limitForUser(settings, id)}${settings.overrides[id] != null ? ' (আলাদা)' : ''}`, callback_data: 'sublimituser:' + id }));
                    for (let i = 0; i < userBtns.length; i += 2) rows.push(userBtns.slice(i, i + 2));
                    rows.push([{ text: '⬅️ Back', callback_data: 'subbots' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
                    const lines = userIds.map((id, i) => `${i + 1}. 👤 ${maskTelegramId(id)} — ${usedOf(id)}/${subBotUserLimit.limitForUser(settings, id)}${settings.overrides[id] != null ? ' (আলাদা limit)' : ' (default)'}`);
                    await send(`👤 User Limit (Per User)\n\n🌐 সব user-এর default limit: ${settings.default}ta Sub-Bot\n${lines.length ? lines.join('\n') : 'এখনো কোনো user Sub-Bot add করে নাই.'}\n\nDefault ➖/➕ দিয়ে sobar limit change করো. নির্দিষ্ট user-এর button tap করে tar আলাদা limit barao/komao.`, { inline_keyboard: rows });
                    return 'sublimit-menu';
                };
                if (action.startsWith('sublimitdef:')) {
                    const delta = Number(action.split(':')[1]) || 0;
                    saveSubBotUserLimitSettings(subBotUserLimit.setDefaultLimit(settings, settings.default + delta));
                    return limitMenu();
                }
                if (action.startsWith('sublimitset:')) {
                    const [, id, op] = action.split(':');
                    if (op === 'reset') saveSubBotUserLimitSettings(subBotUserLimit.clearUserLimit(settings, id));
                    else saveSubBotUserLimitSettings(subBotUserLimit.setUserLimit(settings, id, subBotUserLimit.limitForUser(settings, id) + (Number(op) || 0)));
                    action = 'sublimituser:' + id;
                }
                if (action.startsWith('sublimituser:')) {
                    const id = action.split(':')[1];
                    settings = getSubBotUserLimitSettings();
                    const lim = subBotUserLimit.limitForUser(settings, id);
                    await send(`👤 User ${maskTelegramId(id)}\n\n🤖 Sub-Bot: ${usedOf(id)}/${lim}ta\n📌 Limit: ${lim}ta${settings.overrides[id] != null ? ' (আলাদা limit)' : ` (default ${settings.default}ta)`}\n\n➖/➕ দিয়ে এই user-এর limit komao/barao. Reset দিলে default limit-এ fire যাবে. Limit komale existing Sub-Bot delete হবে না, শুধু নতুন add বন্ধ হবে.`, { inline_keyboard: [
                        [{ text: '➖ Komao', callback_data: `sublimitset:${id}:-1`, style: 'danger' }, { text: '➕ Barao', callback_data: `sublimitset:${id}:1`, style: 'success' }],
                        [{ text: '♻️ Reset (Default)', callback_data: `sublimitset:${id}:reset` }],
                        [{ text: '⬅️ Back', callback_data: 'sublimitmenu' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                    return 'sublimit-user';
                }
                return limitMenu();
            }
            if (action.startsWith('subadmin') || action.startsWith('subbind:') || action.startsWith('subtransfer:')) {
                // Bind/Full Transfer (Msk 2026-12-17): original owner only.
                // Bind = owner change/unbind korte parbe; Full Transfer =
                // malikana permanent, binder ar bind bodlate parbe na
                // (main owner global host power safety-r jonno thake).
                if (!isOwner) return denyAdminManage();
                // Callback shape alada: subadmin:<slot> / subadminset:<slot>
                // kintu subtransfer:set:<slot> / subbind:yes:<slot>:<id> —
                // split(':')[1] nile 'set'/'yes' -> slot NaN, bind record
                // sub-NaN-e jay, notice jay kintu notun owner control pay na
                // (Msk 2026-12-17 live). Numeric part-tai slot.
                const slot = Number(action.split(':').find(x => /^\d+$/.test(x)));
                if (!Number.isInteger(slot) || slot < 1) return denyAdminManage();
                const current = (deps.subAdmins || getSubAdmins())[slot];
                const rec = subBind.readBind(slot);
                const transferred = rec?.mode === 'transfer';
                const applyBind = async (tgId, mode) => {
                    setSubAdmin(slot, tgId);
                    subBind.setBind(slot, tgId, mode, auth.senderId, getTgUsers()[String(tgId)] || {});
                    let dmNote = 'Take বলো এই bot-এ /start দিতে, তাহলে se শুধু এই Sub-Bot-এর menu পাবে.';
                    try {
                        await sendRichNotice(fetchImpl, token, tgId, mode === 'transfer'
                            ? `👑 Mahiru Sub-Bot ${slot} full transfer হয়ে তুমি permanent owner হয়েছো.\n/start দিলে শুধু এই Sub-Bot-এর status + control menu পাবা.`
                            : `🤖 Tumi Mahiru Sub-Bot ${slot}-er Sub-Bot Owner হয়েছো.\n/start দিলে শুধু এই Sub-Bot-এর status + control menu পাবা.`);
                        dmNote = 'Take Telegram-এ notice পাঠানো হয়েছে; /start দিলেই se শুধু এই Sub-Bot-এর menu পাবে.';
                    } catch { dmNote = 'Se এখনো bot start করে নাই বলে notice যায়নি — take বলো এই bot-এ /start দিতে.'; }
                    await send(mode === 'transfer'
                        ? `👑 ${subLabel(slot)} Full Transfer সম্পন্ন: ${maskTelegramId(tgId)}\n${dmNote}\nএখন থেকে bind change/unbind করা যাবে না — malikana permanent. Main owner-এর global host power (remove/power/system) safety-র জন্য থাকবে, slot control না.`
                        : `✅ ${subLabel(slot)} Bind হয়েছে: ${maskTelegramId(tgId)}\n${dmNote}\nতুমি চাইলে যেকোনো সময় bind change/unbind করতে পারবা. Main bot / অন্য Sub-Bot se access করতে পারবে না.`, subManageKeyboard(slot));
                    return mode === 'transfer' ? 'subtransfer-done' : 'subbind-done';
                };
                if (action.startsWith('subbind:yes:') || action.startsWith('subtransfer:yes:')) {
                    if (transferred) { await send('🔒 এই Sub-Bot full transfer হয়ে গেছে — bind আর change করা যাবে না.', subManageKeyboard(slot)); return 'subbind-transferred-locked'; }
                    const tgId = action.split(':')[3];
                    if (!/^\d{5,15}$/.test(tgId || '')) return handleAction('subadmin:' + slot);
                    return applyBind(tgId, action.startsWith('subtransfer:') ? 'transfer' : 'bind');
                }
                if (action.startsWith('subadminset:') || action.startsWith('subtransfer:set:')) {
                    if (transferred) { await send('🔒 এই Sub-Bot full transfer হয়ে গেছে — bind আর change করা যাবে না.', subManageKeyboard(slot)); return 'subbind-transferred-locked'; }
                    const mode = action.startsWith('subtransfer:') ? 'transfer' : 'bind';
                    pendingInput = { kind: 'subbot-owner-id', slot, bindMode: mode };
                    await send(mode === 'transfer'
                        ? `👑 ${subLabel(slot)} Full Transfer\n\nযে Telegram user-কে permanent malikana দিতে চাও, tar user ID বা @username type করে পাঠাও.\n⚠️ Transfer-এর পর bind change/unbind আর করা যাবে না.`
                        : `🔗 ${subLabel(slot)} Bind\n\nযে Telegram user-কে এই Sub-Bot control দিতে চাও, tar user ID বা @username type করে পাঠাও.\nSe শুধু এই Sub-Bot-এর menu পাবে; তুমি চাইলে পরে bind change/unbind করতে পারবা.`,
                        { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'subadmin:' + slot }]] });
                    return mode === 'transfer' ? 'subtransfer-type-id' : 'subbind-type-id';
                }
                if (action.startsWith('subadmindel_yes:')) {
                    if (transferred) { await send('🔒 Full transfer হয়ে গেছে — unbind করা যাবে না.', subManageKeyboard(slot)); return 'subbind-transferred-locked'; }
                    setSubAdmin(slot, null); subBind.clearBind(slot);
                    await send(`✅ ${subLabel(slot)} Unbind হয়েছে. ওই ID এখন ar ei bot use করতে পারবে না.`, subManageKeyboard(slot));
                    return 'subadmin-removed';
                }
                if (action.startsWith('subadmindel:')) {
                    if (transferred) { await send('🔒 Full transfer হয়ে গেছে — unbind করা যাবে না.', subManageKeyboard(slot)); return 'subbind-transferred-locked'; }
                    await send(`⚠️ ${subLabel(slot)}-er bind (${maskTelegramId(current)}) unbind করবা?`, confirmKeyboard('subadmindel_yes:' + slot, '✅ হ্যাঁ, Unbind'));
                    return 'subadmin-remove-confirm';
                }
                await send(`🔗 ${subLabel(slot)} — Bind / Full Transfer\n\n${current
                    ? (transferred
                        ? `👑 Full Transfer হয়েছে: ${maskTelegramId(current)}\nMalikana permanent — bind change/unbind বন্ধ. Main owner global host power safety-র জন্য আছে.`
                        : `🔗 Bind করা আছে: ${maskTelegramId(current)}\nSe শুধু এই Sub-Bot control করে. তুমি bind change/unbind করতে পারবা, বা Full Transfer দিতে পারবা.`)
                    : 'এখনো kauke bind করা নাই. Bind করলে ওই Telegram user শুধু এই Sub-Bot control করবে; Full Transfer দিলে malikana permanent হয়ে যাবে.'}`,
                    { inline_keyboard: transferred
                        ? [[{ text: '⬅️ Back', callback_data: 'substatus:' + slot }]]
                        : [
                            [{ text: current ? '🔗 Change Bind' : '🔗 Bind করো', callback_data: 'subadminset:' + slot }],
                            ...(current ? [[{ text: '🔓 Unbind', callback_data: 'subadmindel:' + slot }]] : []),
                            [{ text: '👑 Full Transfer', callback_data: 'subtransfer:set:' + slot, style: 'danger' }],
                            [{ text: '⬅️ Back', callback_data: 'substatus:' + slot }]] });
                return 'subadmin-menu';
            }
            if (action.startsWith('substatus:') || action.startsWith('subrestart:') || action.startsWith('subrename:') || action.startsWith('subpower:')) {
                const slot = Number(action.split(':')[1]);
                const b = subBots.listSubBots().find(x => x.slot === slot);
                if (action.startsWith('subpower:')) {
                    const parts = action.split(':');
                    const target = parts[2];
                    const curMode = b?.mode || (b?.status === 'off' ? 'off' : 'on');
                    const botName = role === 'main' ? subLabel(slot) : 'তোমার Bot';
                    const powerScreen = (note) => {
                        const bb = subBots.listSubBots().find(x => x.slot === slot) || b || {};
                        const mode = bb.mode || curMode;
                        const text = [
                            `⏻ ${botName} Power — 3 Mode`, '',
                            `1. 🟢 ON — ${mode === 'on' ? 'ON ✅' : 'OFF ❌'}${mode === 'on' ? ' ◀ এখন এই mode' : ''}`,
                            `2. 🔇 Silent ON — ${mode === 'silent' ? 'ON ✅' : 'OFF ❌'}${mode === 'silent' ? ' ◀ এখন এই mode' : ''}`,
                            `3. 🔴 Full OFF — ${mode === 'off' ? 'ON ✅' : 'OFF ❌'}${mode === 'off' ? ' ◀ এখন এই mode' : ''}`,
                            '',
                            `• WhatsApp: ${bb.connected ? 'Connected ✅' : 'Not connected ❌'}`,
                            '• Silent ON: connected থাকবে, normal user-এর জন্য complete silence — কিন্তু Bot-এর মালিক নিজের command use করতে পারবে.',
                            '• Full OFF: পুরোপুরি বন্ধ, session সংরক্ষিত — ON করলেই re-pair ছাড়া reconnect.',
                            ...(note ? ['', note] : [])
                        ].join('\n');
                        return { text, keyboard: { inline_keyboard: [
                            [{ text: '🟢 ON (Normal)', callback_data: `subpower:${slot}:on`, style: 'success' },
                             { text: '🔇 Silent ON', callback_data: `subpower:${slot}:silent` }],
                            [{ text: '🔴 Full OFF', callback_data: `subpower:${slot}:off`, style: 'danger' }],
                            [{ text: '📦 তালিকা থেকে সরাও (session থাকবে)', callback_data: 'subhide:' + slot }],
                            [{ text: '⬅️ Back', callback_data: 'substatus:' + slot }, { text: '🏠 Main Menu', callback_data: 'menu' }]
                        ] } };
                    };
                    if (!target) {
                        const sc = powerScreen();
                        await send(sc.text, sc.keyboard, { flow: { step: 1, total: 1, title: 'Bot Power', chips: { Mode: curMode } } });
                        return 'subbot-power-menu';
                    }
                    if (!['on', 'silent', 'off'].includes(target)) return handleAction('subpower:' + slot);
                    try {
                        await (subBots.setSubBotMode ? subBots.setSubBotMode(slot, target)
                            : subBots.setSubBotEnabled(slot, target !== 'off'));
                        const note = target === 'off'
                            ? `🔴 ${botName} Full OFF হয়েছে. Session সংরক্ষিত আছে — ON করলেই re-pair ছাড়া reconnect হবে.`
                            : target === 'silent'
                            ? `🔇 ${botName} Silent ON হয়েছে — connected থাকবে, normal user-এর জন্য silence, Bot-এর মালিক নিজের command use করতে পারবে. Normal করতে 🟢 ON চাপ দাও.`
                            : `🟢 ${botName} ON করা হয়েছে, same session দিয়ে reconnect হচ্ছে (re-pair লাগবে না).`;
                        const sc = powerScreen(note);
                        await send(sc.text, sc.keyboard);
                        return 'subbot-' + target;
                    } catch (e) { await send(`❌ Mode change failed: ${e.message}`, subManageKeyboard(slot)); return 'subbot-power-failed'; }
                }
                if (action.startsWith('subrename:')) {
                    pendingInput = { kind: 'subbot-rename', slot };
                    await send(`✏️ ${subLabel(slot)}-er নতুন নাম type করে পাঠাও:`, { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'substatus:' + slot }]] });
                    return 'subbot-rename-prompt';
                }
                if (action.startsWith('subrestart:')) {
                    try { await subBots.restartSubBot(slot); await send(centralLoadingText(subLabel(slot) + ' Restart', 50, '🔁', 'restart/reconnect হচ্ছে, Connected হলে এখানে ✅ Connected দেখাবে...'), subManageKeyboard(slot)); return 'subbot-restarting'; }
                    catch (e) { await send(`❌ Restart failed: ${e.message}`, subManageKeyboard(slot)); return 'subbot-restart-failed'; }
                }
                // Status button = বিস্তারিত status card (Msk
                // 2026-12-17 live: manage screen theke Status
                // chaple ek-i chhoto Connected screen abar asto,
                // kichhui ashe na mone hoto). Main Status-er motoi
                // Connection/Mode/Bot Info soho buildSubStatusText;
                // sub-owner system/number pabe na (isOwner false).
                const pr = b && b.status !== 'empty' ? await resolvePerson({ phone: b.number || '', name: b.name || '' }) : null;
                const stLabel = role === 'main' ? subLabel(slot) : 'আমার Bot';
                await send(b && b.status !== 'empty'
                    ? buildSubStatusText(b, personText(pr?.name || b.name, pr?.phone || b.number), isOwner)
                        + (role === 'main' && (deps.subAdmins || getSubAdmins())[slot] ? '\n👤 Sub-Bot Owner: ' + maskTelegramId((deps.subAdmins || getSubAdmins())[slot]) : '')
                    : `🤖 ${stLabel} — Empty slot, pair করা নাই.`, subManageKeyboard(slot), { richOpen: true });
                return 'subbot-status';
            }
            if (action === 'subadd' || action.startsWith('subedit:')) {
                // Sub-Bot pairing is type-number only (no member picker list).
                if (action === 'subadd' && role !== 'main') {
                    const ev = myUserLimit();
                    if (!ev.canAdd) { await send(userLimitText(ev), homeKb()); return 'subbot-user-limit'; }
                }
                const ri = subBots.ramInfo();
                if (action === 'subadd' && ri.canAdd < 1) {
                    await send(role === 'main' ? `🚫 জায়গা খালি নাই (No slot available) — slot used ${ri.current}/${ri.maxSubBots}, server RAM limit full (RAM ${ri.usedMb}MB/${ri.limitMb}MB). Pairing start করা যাবে না. কোনো Sub-Bot remove হলে বা RAM বাড়লে আবার try করো.` : '🚫 জায়গা খালি নাই — এখন নতুন Bot pair করা যাচ্ছে না. কিছুক্ষণ পরে আবার try করো.', homeKb());
                    return 'subbot-ram-limit';
                }
                if (action.startsWith('subedit:')) { const es = Number(action.split(':')[1]); try { await subBots.removeSubBot(es); } catch {} if (role === 'main') { setSubAdmin(es, null); subBind.clearBind(es); } }
                pendingInput = { kind: 'subbot-number' };
                await send(role === 'main'
                    ? `🤖 Sub-Bot add — RAM limit: মোট ${ri.maxSubBots}টা slot, ভরা ${ri.current}/${ri.maxSubBots}, খালি ${ri.freeSlots}টা, আরো ${ri.canAdd}টা add করা যাবে.\n\n✍️ যে WhatsApp number দিয়ে Sub-Bot pair করবা, ওই number-ta type করে পাঠাও.\nযেমন: 01712345678 (country code না dileo হবে, auto 880 বসবে)`
                    : `🤖 আমার Bot Add (${myUserLimit().used}/${myUserLimit().limit})\n\n✍️ যে WhatsApp number দিয়ে Bot pair করবা, ওই number-ta type করে পাঠাও.\nযেমন: 01712345678 (country code না dileo হবে, auto 880 বসবে)\n\nএই Bot-ta তোমার নিজের হবে — শুধু tumi-ই দেখতে/control করতে পারবা.`,
                    { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'subbots' }, { text: '⬅️ Back', callback_data: role === 'main' ? 'subbots' : 'guestmenu' }]] });
                return 'subbot-type-number-prompt';
            }
            if (action.startsWith('subresend:')) {
                const slot = Number(action.split(':')[1]);
                try {
                    const trackedNumber = subPairState()[slot]?.number || subBots.listSubBots().find(b=>b.slot===slot)?.number;
                    const gen = await pairingGenerate(centralLoadingText('Pairing Code', 20, '🔑', 'নতুন code generate হচ্ছে...'), trackedNumber);
                    const r = await subBots.resendSubBotCode(slot, trackedNumber, gen);
                    const resendNumber = r.number || trackedNumber;
                    rememberSubPairMessage(r.slot, await send(`🔑 ${role === 'main' ? subLabel(r.slot) : 'তোমার Bot'} Pairing Code (code-এ tap করলেই copy হবে):\n${pairingCodeText(r.code)}\n${pairingNumberLine(resendNumber)}\n\nওই number-এর WhatsApp &gt; Linked Devices &gt; Link a Device &gt; code-ta দাও.\n⏳ Code-টা ২-৩ minute-এর মধ্যে দাও — expire হলে Resend চাপ দাও, পুরানো code আর কাজ করবে না.\nConnected হলে এই message-তাই edit হয়ে 🏠 home screen-এ চলে যাবে.`, subPairKeyboard(r.slot, r.code, RESEND_COOLDOWN_MS / 1000)), resendNumber, '', replyChatId, r.code);
                    return 'subbot-code-resent';
                } catch (e) { await send(pairingFailureText(e, subPairState()[slot]?.number || subBots.listSubBots().find(b=>b.slot===slot)?.number), pairingRetryKb(slot)); return 'subbot-resend-failed'; }
            }
            // Sub-Bot Logout (Msk 2026-12-14 18:08): user nijer bot,
            // owner jekono sub-bot. Existing removeSubBot-i upgrade
            // (WhatsApp notice -> sock.logout() -> session delete).
            // Logout != Full OFF/Silent: OFF session preserve.
            if (action === 'hiddenbots') {
                const all = subBots.listSubBots().filter(b => b.hidden && b.status !== 'empty' && (role === 'main' || ownedSlots.includes(b.slot)));
                const rows = [];
                const power = deps.mainBotPower || require('./mainBotPower');
                if (role === 'main' && power.isHidden?.())
                    rows.push([{ text: '📦 Main Bot — ফিরিয়ে আনো', callback_data: 'mainunhide', style: 'success' }]);
                for (const b of all)
                    rows.push([{ text: `📦 ${role === 'main' ? subLabel(b.slot) : (b.name || 'আমার Bot')} — ফিরিয়ে আনো`.slice(0, 60), callback_data: 'subunhide:' + b.slot, style: 'success' }]);
                rows.push([{ text: '⬅️ Back', callback_data: 'subbots' }, { text: '🏠 Main Menu', callback_data: role === 'main' ? 'menu' : 'guestmenu' }]);
                await send(rows.length > 1
                    ? '📦 সংরক্ষিত Bot\n\n• এগুলো Telegram তালিকায় দেখায় না, socket বন্ধ।\n• Session ও data সংরক্ষিত আছে — ফিরিয়ে আনলে re-pair ছাড়া reconnect হবে।'
                    : '📦 সংরক্ষিত Bot নাই।', { inline_keyboard: rows });
                return 'hidden-bots';
            }
            if (action.startsWith('subhide:') && !action.endsWith('_yes')) {
                const slot = Number(action.split(':')[1]);
                await send([`📦 ${role === 'main' ? subLabel(slot) : 'আমার Bot'} তালিকা থেকে সরাবে?`, '',
                    '• Telegram তালিকায় এই bot দেখাবে না, socket বন্ধ থাকবে।',
                    '• Session file ও data মুছবে না — সংরক্ষিত তালিকা থেকে ফিরিয়ে আনলে re-pair ছাড়া reconnect হবে।'].join('\n'),
                    { inline_keyboard: [
                        [{ text: '✅ হ্যাঁ, তালিকা থেকে সরাও', callback_data: 'subhide:' + slot + '_yes' }],
                        [{ text: '⬅️ Back', callback_data: 'subpower:' + slot }, { text: '🏠 Main Menu', callback_data: role === 'main' ? 'menu' : 'guestmenu' }]] });
                return 'subbot-hide-confirm';
            }
            if (action.startsWith('subhide:') && action.endsWith('_yes')) {
                const slot = Number(action.split(':')[1].replace('_yes', ''));
                try {
                    await subBots.hideSubBot(slot);
                    await send('✅ Bot সংরক্ষিত তালিকায় সরানো হয়েছে। Session সংরক্ষিত আছে — ফিরিয়ে আনতে 📦 সংরক্ষিত Bot।',
                        { inline_keyboard: [[{ text: '📦 সংরক্ষিত Bot', callback_data: 'hiddenbots' }], [{ text: '🏠 Main Menu', callback_data: role === 'main' ? 'menu' : 'guestmenu' }]] });
                    return 'subbot-hidden';
                } catch (e) { await send(`❌ সরানো যায়নি: ${e.message}`, homeKb()); return 'subbot-hide-failed'; }
            }
            if (action.startsWith('subunhide:')) {
                const slot = Number(action.split(':')[1]);
                try {
                    await subBots.unhideSubBot(slot);
                    await send('✅ Bot ফিরিয়ে আনা হয়েছে, একই session দিয়ে reconnect হচ্ছে (re-pair লাগবে না)।', homeKb());
                    return 'subbot-unhidden';
                } catch (e) { await send(`❌ ফিরিয়ে আনা যায়নি: ${e.message}`, homeKb()); return 'subbot-unhide-failed'; }
            }
            if (action.startsWith('sublogout:') && !action.endsWith('_yes')) {
                const slot = Number(action.split(':')[1]);
                if (!Number.isInteger(slot) || slot < 1) { await send('❌ Bot slot ঠিক নাই.', homeKb()); return 'subbot-logout-bad-slot'; }
                const label = role === 'main' ? subLabel(slot) : 'আমার Bot';
                await send([
                    `🚪 ${label} Logout`,
                    '',
                    '• Logout করলে WhatsApp session শেষ হয়ে যাবে — আবার চালু করতে নতুন করে pairing করতে হবে।',
                    '• Full OFF / Silent ON-এ session থাকে, ON করলেই re-pair ছাড়া reconnect হয়। Logout-এ তা হবে না।',
                    '• ⚠️ সতর্কতা: Logout WhatsApp থেকেও session শেষ করবে। একই session অন্য bot-এ (main/sub) restore করা থাকলে সেটাও নষ্ট হবে। শুধু এই bot-এর local copy মুছতে Remove ব্যবহার করো — Remove WhatsApp logout পাঠায় না।',
                    '• চাইলে আগে Backup নিয়ে নাও (জোর না)।',
                ].join('\n'), { inline_keyboard: [
                    [role === 'main'
                        ? { text: '💾 Backup', callback_data: 'backup' }
                        : { text: '💾 আমার Bot Backup', callback_data: 'mybackup:' + slot }],
                    [{ text: '🚪 হ্যাঁ, Logout করো', callback_data: 'sublogout:' + slot + '_yes', style: 'danger' }],
                    [{ text: '⬅️ Back', callback_data: 'substatus:' + slot },
                     role === 'main' ? { text: '🏠 Main Menu', callback_data: 'menu' } : { text: '🏠 Menu', callback_data: 'guestmenu' }],
                ] });
                return 'subbot-logout-confirm';
            }
            if (action.startsWith('sublogout:') && action.endsWith('_yes')) {
                const slot = Number(action.split(':')[1].replace('_yes', ''));
                try {
                    await (subBots.logoutSubBot ? subBots.logoutSubBot(slot) : subBots.removeSubBot(slot)); clearSubPair(slot); setSubAdmin(slot, null); subBind.clearBind(slot);
                    const label = role === 'main' ? subLabel(slot) : 'তোমার Bot';
                    await send(`✅ ${label} Logout হয়েছে.\nSession শেষ — আবার চালু করতে Pair button দিয়ে pairing করো.`,
                        { inline_keyboard: [
                            [addSubBotButton(role === 'main' ? '➕ Add Sub-Bot (Pairing)' : '➕ আমার Bot Pair করো')],
                            [{ text: '⬅️ Back', callback_data: role === 'main' ? 'subbots' : 'guestmenu' },
                             role === 'main' ? { text: '🏠 Main Menu', callback_data: 'menu' } : { text: '🏠 Menu', callback_data: 'guestmenu' }],
                        ] });
                    return 'subbot-logout-ok';
                } catch (e) {
                    await send(`❌ Logout failed: ${e.message}`, homeKb());
                    return 'subbot-logout-failed';
                }
            }
            if (action.startsWith('subremove:') && !action.endsWith('_yes')) {
                const slot = action.split(':')[1];
                await send([`🗑️ ${subLabel(slot)} Remove করবে?`, '',
                    '• শুধু এই bot-এর local session copy মুছে যাবে।',
                    '• WhatsApp-এ logout পাঠানো হবে না — একই session main বা অন্য bot-এ থাকলে সেটা নষ্ট হবে না।',
                    '• Session রেখে শুধু তালিকা থেকে সরাতে চাইলে “তালিকা থেকে সরাও (session থাকবে)” ব্যবহার করো।'].join('\n'),
                    { inline_keyboard: [
                        [{ text: '✅ হ্যাঁ, Remove', callback_data: action + '_yes', style: 'danger' }],
                        [{ text: '📦 তালিকা থেকে সরাও (session থাকবে)', callback_data: 'subhide:' + slot }],
                        [{ text: '⬅️ Back', callback_data: 'subbots' }, { text: '🏠 Main Menu', callback_data: 'menu' }],
                    ] });
                return 'subbot-remove-confirm';
            }
            if (action.startsWith('subremove:') && action.endsWith('_yes')) {
                const slot = Number(action.split(':')[1].replace('_yes',''));
                try { await subBots.removeSubBot(slot); clearSubPair(slot); setSubAdmin(slot, null); subBind.clearBind(slot); await send(`✅ ${subLabel(slot)} remove হয়েছে। শুধু local copy মুছেছে, WhatsApp logout পাঠানো হয়নি.`, { inline_keyboard: [[{ text: '⬅️ Back to Sub-Bots', callback_data: 'subbots' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] }); return 'subbot-removed'; }
                catch (e) { await send(`❌ Remove failed: ${e.message}`, mainKeyboard()); return 'subbot-remove-failed'; }
            }
            const list = subBots.listSubBots();
            if (action === 'subcat:remove') {
                const rrows = list.filter(b => b.status !== 'empty' && !b.hidden).map((b, i) => [{ text: `${i + 1}. 🤖 ${subLabel(b.slot)}${b.name && subLabel(b.slot) !== b.name ? ' — ' + b.name : ''}`.slice(0, 60), callback_data: 'subremove:' + b.slot }]);
                rrows.push([{ text: '⬅️ Sub-Bots', callback_data: 'subbots' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
                await send(rrows.length > 1 ? '🗑️ কোন Sub-Bot remove করবা? Button tap করো:' : '🗑️ Remove করার মতো Sub-Bot নাই.', { inline_keyboard: rrows });
                return 'subbots-remove-menu';
            }
            const rows = [];
            const ri = subBots.ramInfo(); let text = `🤖 Sub-Bots\n${(() => { try { const r = require('./hostingResources').getResourceLines(); return r.ram + '\n' + r.disk; } catch { return `🧠 RAM: ${ri.usedMb}MB / ${ri.limitMb}MB (${ri.percent}%), free ${Math.max(0, ri.limitMb - ri.usedMb)}MB`; } })()}\n📌 Slot: ${ri.current}টা use, ${ri.freeSlots}টা খালি, মোট ${ri.maxSubBots}টা পারবে (RAM অনুযায়ী), আরো ${ri.canAdd}টা add করা যাবে${ri.overLimit ? '\n⚠️ RAM কমে গেছে, existing চলবে কিন্তু নতুন add বন্ধ.' : ''}\nMain bot আলাদা session-এ চলে.\n${botLineForViewer('Main Bot', deps.getSock?.())}\n${list.filter(b => b.status !== 'empty' && !b.hidden).map(b => subBotNumberLine(b)).join('\n')}${list.some(b => b.status !== 'empty' && !b.hidden) ? '\n' : ''}`;
            let sn = 0;
            for (const b of list) {
                if (b.status === 'empty') continue;
                sn++;
                const pr = await resolvePerson({ phone: b.number || '', name: b.name || '' });
                rows.push([{ text: `${sn}. 🤖 ${subBindName(b.slot) || pr?.name || b.name || 'Sub-Bot ' + b.slot} — ${b.status === 'off' ? '🔴 OFF' : subStatusLabel(b)}`.slice(0, 60), callback_data: 'subctx:' + b.slot + ':menu' }]);
                rows.push([{ text: `🗑️ Remove ${sn}`, callback_data: 'subremove:' + b.slot }]);
            }
            rows.push([addSubBotButton('➕ Add Sub-Bot (Pairing)')]);
            rows.push([{ text: '⬅️ Sub-Bots', callback_data: 'subbots' }, { text: '🏠 Main Menu', callback_data: 'menu' }]);
            await send(text, { inline_keyboard: rows });
            return 'subbots';
        }
        // 📱 Pairing Mode (Msk 2026-12-13): web vs Android companion pairing.
        // Android pairing receives view-once media; web does not. Default
        // is Web for every new pairing (Msk 2026-12-14 20:20); a connected
        // session keeps its paired identity until owner confirms re-pair.
        // Confirm flow: safety backup to Telegram FIRST (abort on failure),
        // old session ARCHIVED (renamed, never deleted) for rollback, mode
        // saved, bot restarts into pairing-code flow (code comes here).
        if (action === 'pairmode' || action.startsWith('pairmode:') || action.startsWith('subpairmode:')) {
            const pm = deps.pairingMode || require('./pairingMode');
            const isSub = action.startsWith('subpairmode:');
            const slot = isSub ? Number(action.split(':')[1]) : null;
            if (!isSub && role !== 'main') { await send('🔒 Pairing Mode শুধু main admin-এর জন্য.', homeKb()); return 'pairmode-denied'; }
            if (isSub && (!Number.isInteger(slot) || slot < 1)) { await send('❌ Bot slot ঠিক নাই.', homeKb()); return 'pairmode-bad-slot'; }
            const who = isSub ? (role === 'main' ? subLabel(slot) : 'আমার Bot') : 'Main Bot';
            const screenKb = () => { const cur = pm.getPairingMode(slot); return { inline_keyboard: [
                [{ text: '🤖 Android Pairing', callback_data: isSub ? `subpairmode:${slot}:android` : 'pairmode:android', style: cur === 'android' ? 'success' : 'primary' },
                 { text: '🌐 Web Pairing', callback_data: isSub ? `subpairmode:${slot}:web` : 'pairmode:web', style: cur === 'web' ? 'success' : 'primary' }],
                [{ text: '🔄 Re-pair Now', callback_data: isSub ? `subpairmode:${slot}:repair` : 'pairmode:repair', style: 'danger' }]
            ] }; };
            const screenText = (note) => { const cur = pm.getPairingMode(slot); return [
                `📱 Pairing Mode — ${who}`,
                `1. 🤖 Android Pairing — ${cur === 'android' ? 'ON ✅' : 'OFF'}`,
                `2. 🌐 Web Pairing — ${cur === 'web' ? 'ON ✅' : 'OFF'}`,
                '',
                '• Web (Default): নতুন Bot Web mode-এই pair হবে। view-once media আসবে না, শুধু notice আসবে।',
                '• Android: চাইলে select করো, choice save থাকবে — view-once ছবি/video আসল media সহ আসবে।',
                '• Mode বদলালে পরের pairing/re-pair থেকে কাজ করবে — এখন connected থাকলে session ভাঙবে না। এখনই নতুন করে pair করতে চাইলে Re-pair Now চাপ দাও।',
                ...(note ? ['', note] : [])
            ].join('\n'); };
            const parts = action.split(':');
            const verb = isSub ? parts[2] : parts[1]; // undefined | android | web | repair | confirm
            if (!verb) { await send(screenText(), screenKb()); return isSub ? 'subpairmode-menu' : 'pairmode-menu'; }
            if (verb === 'android' || verb === 'web') {
                if (pm.getPairingMode(slot) === verb) {
                    await send(screenText(`✅ ${who} ইতিমধ্যে ${pm.modeLabel(verb)} mode-এ আছে। নতুন করে pair করতে চাইলে 🔄 Re-pair Now চাপ দাও।`), screenKb());
                    return 'pairmode-already';
                }
                pm.setPairingMode(verb, slot);
                await send(screenText(`✅ ${pm.modeLabel(verb)} mode save হয়েছে — পরের pairing/re-pair থেকে এই mode-এ হবে। এখন connected থাকলে session আগের মতোই চলবে।`), screenKb());
                return 'pairmode-saved';
            }
            if (verb === 'repair') {
                const plan = pm.planPairingChange(pm.getPairingMode(slot), pm.getPairingMode(slot), true);
                const confirmData = isSub ? `subpairmode:${slot}:confirm:${plan.target}` : `pairmode:confirm:${plan.target}`;
                await send([
                    `⚠️ ${who} ${pm.modeLabel(plan.target)} mode-এ re-pair করবা?`,
                    '',
                    '• আগে safety backup Telegram-এ পাঠানো হবে; backup fail হলে কিছুই হবে না.',
                    '• পুরানো session delete হবে না — archive করে রাখা হবে (rollback possible).',
                    isSub ? `• ${who} offline থাকবে যতক্ষণ না আবার link করো।${role === 'main' ? ' Main Bot চলতে থাকবে।' : ''}`
                          : '• Bot offline থাকবে যতক্ষণ না আবার link করো।',
                    '• Phone থেকে WhatsApp > Settings > Linked Devices > Link a Device > "Link with phone number" দিয়ে link করতে হবে.',
                    '• Confirm-এর পর WhatsApp number type করে দিলে তবেই pairing code এই chat-এ আসবে।',
                    plan.target === 'android'
                        ? '• Android mode-এ view-once media আসবে. ⚠️ কিছু WhatsApp Business account Android pairing reject করতে পারে — reject হলে archive থেকে পুরানো session ফেরত আনা যাবে।'
                        : '• Web mode-এ view-once media আসবে না, শুধু notice আসবে.',
                    '',
                    'Sure হলে Confirm চাপ দাও.'
                ].join('\n'), { inline_keyboard: [[
                    { text: '✅ Confirm, Re-pair করো', callback_data: confirmData, style: 'danger' },
                    { text: '❌ Cancel', callback_data: isSub ? `subpairmode:${slot}` : 'pairmode' }
                ]] });
                return 'pairmode-confirm';
            }
            if (verb === 'confirm') {
                const target = pm.normalizeMode(isSub ? parts[3] : parts[2]);
                if (!target) { await send('❌ Mode ঠিক নাই.', screenKb()); return 'pairmode-bad-mode'; }
                // 1) Safety backup first — abort everything if it fails.
                try { await doBackup({ source: 're-pair', scope: isSub ? 'sub:' + slot : 'main' }); }
                catch (e) {
                    await send(`❌ Safety backup fail হয়েছে (${e.message}) — re-pair বন্ধ রাখা hoilo, session-এ haat দেওয়া হয়নি.`, screenKb());
                    return 'pairmode-backup-failed';
                }
                if (isSub) {
                    try {
                        const subBots = deps.subBots || require('./subBots');
                        const r = await subBots.repairSubBot(slot, target);
                        pendingInput = { kind: 'subbot-repair-number', slot };
                        const repairPrompt = await send(`🔑 ${role === 'main' ? subLabel(slot) : 'আমার Bot'} re-pair ready (${pm.modeLabel(target)} mode)${r.archived ? `
🗄️ পুরানো session archive: ${escCode(r.archived)}` : ''}
✍️ এখন ওই WhatsApp number-টা type করে দাও — number দেওয়ার আগে কোনো pairing code আসবে না.`,
                            { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'subbots' }]] });
                        if (repairPrompt?.message_id) saveSubPair(slot, { ...(subPairState()[slot] || {}), messageId: repairPrompt.message_id, chatId: String(replyChatId), pairing: true, awaitingNumber: true });
                        return 'subpairmode-repairing';
                    } catch (e) {
                        await send(`❌ ${who} re-pair start হয়নি: ${e.message}\nপুরানো session archive-এ আছে, দরকার হলে rollback করা যাবে.`, screenKb());
                        return 'subpairmode-failed';
                    }
                }
                // 2) In-process re-pair (index.js hook): teardown socket,
                //    archive session, fresh socket, text pairing code here.
                //    NEVER process.exit on hosting — bot-hosting/Wispbyte do
                //    not auto-restart a clean exit, the deployment just stops
                //    and the owner is left silent with no code (2026-12-13).
                const repairHook = deps.repairMainBot || global.__mahiruRepairMainBot;
                if (repairHook) {
                    await send(`✅ Safety backup হয়েছে. 🔄 ${pm.modeLabel(target)} mode-এ re-pair ready হচ্ছে — এরপর WhatsApp number-টা type করে দিলে তবেই pairing code আসবে।`);
                    try {
                        const r = await repairHook(target);
                        pendingInput = { kind: 'pair-number' };
                        await send(`🔑 Re-pair ready${r?.archived ? `\n🗄️ পুরানো session archive: ${r.archived} (reject হলে rollback possible)` : ''}\n✍️ এখন WhatsApp number-টা type করে দাও — number দেওয়ার আগে কোনো pairing code আসবে না।`,
                            { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'pair_cancel' }]] });
                    } catch (e) {
                        await send(`❌ Re-pair start হয়নি: ${e.message}\nআবার try করতে নিচে button চাপ দাও (backup আবার নেওয়া হবে, session archive-এ থাকবে).`,
                            { inline_keyboard: [[
                                { text: '🔄 আবার Re-pair try করো', callback_data: `pairmode:confirm:${target}`, style: 'danger' },
                                { text: '❌ Cancel', callback_data: 'pairmode' }]] });
                        return 'pairmode-failed';
                    }
                    return 'pairmode-repairing';
                }
                // Fallback (no hook, e.g. tests): archive + exit. Hosting may
                // NOT restart the process — owner must Start it manually.
                try {
                    pm.setPairingMode(target);
                    const archived = pm.archiveSessionDir(path.join(ROOT, 'session'), ROOT, 'session');
                    setPairingInfo({ code: null, qr: null, registered: false, codeMessageId: null, sentCode: null });
                    await send(`🔄 ${pm.modeLabel(target)} mode save হয়েছে. Bot restart হচ্ছে — restart-এর por Pair button চাপ দিয়ে WhatsApp number type করে দিলে tobei code আসবে.${archived ? `\n🗄️ পুরানো session archive: ${path.basename(archived)} (reject হলে rollback possible)` : ''}`);
                } catch (e) {
                    await send(`❌ Re-pair start হয়নি: ${e.message}`, screenKb());
                    return 'pairmode-failed';
                }
                restartExit(deps, 'telegram-restart')(0);
                return 'pairmode-repairing';
            }
            await send(screenText(), screenKb());
            return 'pairmode-menu';
        }
        if (action === 'pair' || action === 'pair_edit') {
            const sock = deps.getSock?.();
            if (isWaAuthenticated(sock)) { await send(`✅ WhatsApp connected আছে, pairing লাগবে না.\n${botLineForViewer('Main Bot', sock)}`, mainKeyboard()); return 'pair-connected'; }
            pendingInput = { kind: 'pair-number' };
            await send('🔑 Pairing — যে WhatsApp number দিয়ে pair করবা, ওই number-ta type করে পাঠাও. Number দেওয়ার আগে কোনো pairing code আসবে না.', { inline_keyboard: [[
                { text: '❌ Cancel', callback_data: 'pair_cancel' }, { text: '⬅️ Back', callback_data: 'menu' }]] });
            return 'pair-menu';
        }
        if (action === 'pair_saved') {
            pendingInput = { kind: 'pair-number' };
            await send('🔑 Saved number দিয়ে auto pair হবে না — WhatsApp number-ta type করে দাও, তারপর code আসবে.', { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'pair_cancel' }]] });
            return 'pair-type-number';
        }
        if (action === 'pair_cancel') {
            stopResendCountdown('main');
            pendingInput = null;
            try { require('./pairingGate').clearPairing('main'); } catch {}
            setPairingInfo({ code: null, qr: null, number: null, codeMessageId: null, sentCode: null });
            await send('❌ Pairing cancel করা হয়েছে.', mainKeyboard());
            return 'pair-cancelled';
        }
        if (action === 'pair_resend') {
            // Resend = eki number-e notun code, number abar chaibe na
            // (Msk 2026-12-14 18:43). Restart/first-attempt-fail-e gate
            // khali thakleo stored number diye reauthorize hoy.
            const gate = require('./pairingGate');
            const number = gate.reauthorizeResend('main', pairingInfo.number);
            if (!number) {
                pendingInput = { kind: 'pair-number' };
                await send('🔑 আগে WhatsApp number-ta type করে দাও — number দেওয়ার আগে কোনো pairing code হবে না.', { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'pair_cancel' }]] });
                return 'pair-resend-needs-number';
            }
            return requestPairingForNumber(number, { explicitNumber: true });
        }
        return null;
    };

    // Inline button callback
    if (update?.callback_query) {
        const cb = update.callback_query;
        // Defense in depth: re-check chat + sender at the callback entry too.
        const cbAuth = isAuthorizedTelegramUpdate(update, config, deps.subAdmins, deps.mainAdmins, deps.subBotAdmins);
        if (!cbAuth.ok) { logUnauthorizedAttempt(cbAuth, update); return { handled: false, reason: cbAuth.reason }; }
        // Resend cooldown: toast with remaining seconds, NO new code.
        const cbData = String(cb.data || '');
        const cooldownKey = cbData === 'pair_resend' ? 'main'
            : cbData.startsWith('subresend:') ? 'sub:' + cbData.split(':')[1] : null;
        const cooldownLeft = cooldownKey ? resendRemainingSec(cooldownKey) : 0;
        if (cooldownLeft > 0) {
            try { await tgApi(fetchImpl, token, 'answerCallbackQuery', {
                callback_query_id: cb.id,
                text: `⏳ Resend ${cooldownLeft}s por active হবে. Code-ta দিয়ে আগে try করো.` }); } catch {}
            return { handled: true, action: 'pair-resend-cooldown' };
        }
        try { await tgApi(fetchImpl, token, 'answerCallbackQuery', { callback_query_id: cb.id }); } catch {}
        try {
            const action = await handleAction(String(cb.data || ''));
            if (!action) {
                console.warn('[TG CONTROL] Unknown callback:', String(cb.data || ''));
                await send('⚠️ এই button-ta পুরানো/unknown. নতুন menu থেকে try করো.', homeKb());
                return { handled: true, action: 'unknown-callback' };
            }
            return { handled: true, action };
        } catch (e) {
            console.error('[TG CONTROL] Callback failed:', String(cb.data || ''), e.message);
            try { await send(`❌ Button কাজ করে নাই: ${e.message}`, homeKb()); } catch {}
            return { handled: true, action: 'callback-failed' };
        }
    }

    // Telegram Broadcast content (text/media+caption): preview +
    // confirm, pathano confirm-er porei. Permission abar check —
    // toggle OFF hoye gele admin content dite parbe na, owner parbe.
    if (pendingInput?.kind === 'tg-broadcast' && pendingInput.stage === 'await-content'
        && (msg.text || msg.photo || msg.video || msg.voice || msg.audio || msg.sticker || msg.document || msg.animation)) {
        if (!canTgBroadcast()) {
            pendingInput = null;
            await send('🔒 Telegram Broadcast তোমার জন্য না।', homeKb());
            return { handled: true, action: 'tgbroadcast-denied' };
        }
        const textIn = String(msg.text || '').trim();
        if (textIn.startsWith('/')) { /* slash command niche jabe */ }
        else {
            const content = msg.photo?.length
                ? { type: 'photo', fileId: msg.photo[msg.photo.length - 1].file_id, caption: msg.caption || '' }
                : msg.video ? { type: 'video', fileId: msg.video.file_id, caption: msg.caption || '' }
                : msg.animation ? { type: 'animation', fileId: msg.animation.file_id, caption: msg.caption || '' }
                : msg.document ? { type: 'document', fileId: msg.document.file_id, caption: msg.caption || '', fileName: msg.document.file_name || 'file' }
                : msg.voice ? { type: 'voice', fileId: msg.voice.file_id, caption: msg.caption || '' }
                : msg.audio ? { type: 'audio', fileId: msg.audio.file_id, caption: msg.caption || '' }
                : msg.sticker ? { type: 'sticker', fileId: msg.sticker.file_id }
                : { type: 'text', text: textIn };
            if (content.type === 'text' && !content.text) {
                await send('❌ খালি message broadcast হবে না — text ba media পাঠাও।');
                return { handled: true, action: 'tgbroadcast-empty-content' };
            }
            pendingInput = { kind: 'tg-broadcast', stage: 'await-confirm', content };
            const count = tgBroadcastRecipients(config, deps).length;
            const preview = content.type === 'text' ? escHtml(content.text.slice(0, 1000))
                : `${{ photo: '🖼️ Photo', video: '🎬 Video', document: '📎 File', voice: '🎙️ Voice', audio: '🎵 Audio', animation: '🎞️ Animation', sticker: '🏷️ Sticker' }[content.type] || content.type}${content.fileName ? ' — ' + escHtml(content.fileName) : ''}${content.caption ? '\n' + escHtml(String(content.caption).slice(0, 500)) : ''}`;
            await send(`📣 Telegram Broadcast preview (${count} জন Telegram user পাবে):\n\n${preview}\n\nপাঠাবা?`,
                { inline_keyboard: [
                    [{ text: '✅ হ্যাঁ, সবাইকে পাঠাও', callback_data: 'tgbroadcast_yes', style: 'success' },
                     { text: '❌ Cancel', callback_data: 'broadcast', style: 'danger' }],
                    [{ text: '⬅️ Back', callback_data: 'broadcast' },
                     { text: '🏠 Main Menu', callback_data: 'menu' }]] },
                { flow: { step: 2, total: 2, title: 'Telegram Broadcast confirm', chips: { Users: count } } });
            return { handled: true, action: 'tgbroadcast-preview' };
        }
    }
    // Session gate for typed/media pending flows: session na thakle
    // WhatsApp-e pathano/run kora pending kaj cholbe na, pairing bolbe.
    {
        const sg = require('./sessionGate');
        const pendKind = pendingBroadcast?.stage === 'await-text' ? 'broadcast' : pendingInput?.kind;
        if (role !== 'guest' && sg.isWhatsAppDependentPending(pendKind) && !String(msg.text || '').trim().startsWith('/') && (msg.text || msg.photo || msg.video || msg.voice || msg.audio || msg.sticker || msg.document || msg.animation || msg.video_note)) {
            const sessDir = activeSubSlot ? path.join(ROOT, 'session-sub' + activeSubSlot) : path.join(ROOT, 'session');
            let gateSock = null; try { gateSock = deps.getSock?.(); } catch {}
            if (!sg.isAuthenticated(gateSock, sessDir)) {
                pendingInput = null; pendingBroadcast = null;
                if (require('./noticeThrottle').shouldSend(sg.pairingPromptText())) await send(sg.pairingPromptText(), sg.pairingPromptKeyboard());
                return { handled: true, action: 'session-gate' };
            }
        }
    }
    // Extra media upload (status/profile/chat media) — before backup restore
    if (role !== 'main' && pendingInput?.kind?.startsWith('x-media') && !SUB_ADMIN_PENDING_KINDS.has(pendingInput.kind)) {
        pendingInput = null;
        await send('🔒 এই media option-ta শুধু main admin-এর জন্য.', homeKb());
        return { handled: true, action: 'sub-admin-denied' };
    }
    if (pendingInput?.kind?.startsWith('x-media') && (msg.photo || msg.video || msg.voice || msg.audio || msg.sticker || msg.document || msg.animation || msg.video_note)) {
        const pend = pendingInput;
        const r = await withActiveBotScope(() => handleExtraMedia(msg, pend));
        // Keep the send context on failure so resending the same
        // document/media retries the same chat (Msk 2026-12-13 07:35).
        const failed = !r || ['x-no-sock', 'x-media-invalid', 'x-media-too-big', 'x-media-failed'].includes(r);
        pendingInput = failed ? pend : (pendingInput === pend ? null : pendingInput);
        return { handled: true, action: r || 'x-media' };
    }
    // Same-type media in reply/send/broadcast pending flows (voice->voice,
    // image->image...). Must run before the no-pending transcribe/held
    // handlers and before document-restore, or media gets misrouted.
    if (tgMediaOf(msg) && (MEDIA_REPLY_KINDS.has(pendingInput?.kind) || pendingBroadcast?.stage === 'await-text')) {
        if (role === 'guest') { await send('🔒 এই input-টা তোমার জন্য না।', homeKb()); return { handled: true, action: 'guest-denied' }; }
        // Sub-owner media gate text gate-er-i talika manbe (Msk
        // 2026-12-25: nijer Bot-er Reply to Chat-e file dile
        // 'shudhu main admin' asto — text cholto, media cholto na).
        // SUB_ADMIN_PENDING_KINDS-e inbox-reply/chat/msg, wa-send,
        // x-fwd-reply, wa-status ache; scope activeSubSlot-ei thake,
        // onner bot-e jabe na. Guest uporei denied.
        if (role === 'sub' && !(SUB_ADMIN_PENDING_KINDS.has(pendingInput?.kind) || pendingBroadcast?.stage === 'await-text')) {
            await send('🔒 এই input-টা শুধু main admin-এর জন্য।', homeKb());
            return { handled: true, action: 'sub-admin-denied' };
        }
        const mediaPend = pendingBroadcast?.stage === 'await-text' && !pendingInput ? { kind: 'broadcast' } : pendingInput;
        {
            // Batching (Msk 2026-12-13 07:50-07:52): Telegram album max is
            // 10 per media_group_id, so 11-12 files arrive as TWO media
            // groups (or rapid sequential single files). Collect by
            // sender + target context (not media_group_id) within a short
            // debounce window, merging consecutive groups / rapid sends
            // into ONE batch; caption preserved wherever it appears.
            // A lone single file flushes through the normal single path.
            const key = auth.senderId + ':' + (mediaPend.kind || '') + ':' + (mediaPend.chatId || '');
            let entry = mediaGroupCollectors.get(key);
            if (!entry) {
                entry = { msgs: [], pend: mediaPend, timer: null, flush: null, firstAt: Date.now() };
                mediaGroupCollectors.set(key, entry);
                entry.flush = async () => {
                    mediaGroupCollectors.delete(key);
                    try {
                        const r = entry.msgs.length === 1
                            ? await handleMediaReply(entry.msgs[0], entry.pend)
                            : await handleMediaReplyGroup(entry.msgs, entry.pend);
                        const savedSess = tgSessions.get('user:' + auth.senderId);
                        if (savedSess) {
                            // Flush async: customize-button draft / broadcast
                            // preview session-e sync na korle porer tap-e
                            // context hariye jeto.
                            savedSess.pendingInput = pendingInput;
                            savedSess.pendingBroadcast = pendingBroadcast;
                            if (['media-group-sent', 'media-reply-sent', 'media-status-ok'].includes(r)) savedSess.pendingInput = null;
                        }
                    } catch (e) { console.warn('[TG CONTROL] media batch flush failed:', e.message); }
                };
            }
            entry.msgs.push(msg);
            clearTimeout(entry.timer);
            const windowMs = deps.mediaGroupDelayMs ?? 1500;
            const waited = Date.now() - entry.firstAt;
            entry.timer = setTimeout(entry.flush, waited > 8000 ? 50 : windowMs);
            entry.timer.unref?.();
            return { handled: true, action: 'media-group-collecting' };
        }
        const r = await handleMediaReply(msg, mediaPend);
        if (r) return { handled: true, action: r };
    }
    if (role === 'guest' && (msg.voice || msg.audio || msg.photo || msg.video || msg.sticker) && !pendingInput) {
        await send('🌸 Mahiru-তে welcome! নিজের Sub-Bot add করতে নিচে button tap করো.', homeKb());
        return { handled: true, action: 'guest-menu' };
    }
    if ((msg.voice || msg.audio) && !pendingInput) {
        const r = await withActiveBotScope(() => handleExtraMedia(msg, { kind: 'x-media-transcribe' }));
        return { handled: true, action: r || 'x-transcribe' };
    }
    // Screenshot Error Doctor (Msk 2026-12-15): pending thakle photo
    // WhatsApp-e na giye doctor-e jabe.
    if ((pendingInput?.kind === 'shop-delivery' || pendingInput?.kind === 'shop-item-delivery' || pendingInput?.kind === 'shop-biz-image' || pendingInput?.kind === 'shop-item-image') &&
        (msg.photo?.length || msg.video || msg.document || msg.audio || msg.voice || msg.animation || msg.video_note)) {
        if (role === 'guest') { await send('🔒 এই input-টা তোমার জন্য না।', homeKb()); return { handled: true, action: 'guest-denied' }; }
        const pend = pendingInput; pendingInput = null;
        const shop = require('./shop');
        const homeData = activeSubSlot ? 'subctx:' + activeSubSlot + ':menu' : 'menu';
        try {
            const media = msg.photo?.length ? { id: msg.photo[msg.photo.length - 1].file_id, mime: 'image/jpeg', name: 'delivery.jpg' }
                : msg.video ? { id: msg.video.file_id, mime: msg.video.mime_type || 'video/mp4', name: msg.video.file_name || 'delivery.mp4' }
                : msg.animation ? { id: msg.animation.file_id, mime: msg.animation.mime_type || 'video/mp4', name: msg.animation.file_name || 'delivery.mp4' }
                : msg.document ? { id: msg.document.file_id, mime: msg.document.mime_type || 'application/octet-stream', name: msg.document.file_name || 'delivery' }
                : msg.audio ? { id: msg.audio.file_id, mime: msg.audio.mime_type || 'audio/mpeg', name: msg.audio.file_name || 'delivery.mp3' }
                : msg.video_note ? { id: msg.video_note.file_id, mime: 'video/mp4', name: 'delivery.mp4' }
                : { id: msg.voice.file_id, mime: msg.voice.mime_type || 'audio/ogg', name: 'delivery.ogg' };
            const declared = msg.document?.file_size || msg.video?.file_size || msg.animation?.file_size ||
                msg.audio?.file_size || msg.voice?.file_size || msg.video_note?.file_size || 0;
            if (declared > 20 * 1024 * 1024) throw new Error('file 20 MB-এর বেশি (Telegram bot limit 20 MB)');
            const file = await tgApi(fetchImpl, token, 'getFile', { file_id: media.id });
            const res = await fetchImpl(`https://api.telegram.org/file/bot${token}/${file.file_path}`, { signal: AbortSignal.timeout(60000) });
            const buffer = Buffer.from(await res.arrayBuffer());
            if (!buffer.length || buffer.length > 20 * 1024 * 1024) throw new Error('file 20 MB-এর বেশি (Telegram bot limit 20 MB)');

            if (pend.kind === 'shop-biz-image') {
                if (!String(media.mime || '').startsWith('image/')) throw new Error('শুধু ছবি পাঠাও');
                const savedImg = withActiveBotScope(() => shop.saveBizImage(buffer, media.name || 'catalog.jpg', media.mime));
                if (!savedImg) throw new Error('ছবি save হয়নি');
                withActiveBotScope(() => shop.setItemBizImage(pend.shopIndex, savedImg));
                const sock = activeSubSlot
                    ? require('./subBots').getSubBotSocket(activeSubSlot)
                    : deps.getSock?.();
                if (!sock) throw new Error('ছবি set হয়েছে, কিন্তু WhatsApp connected না — connect করে Sync চাপো');
                const results = await withActiveBotScope(() => require('../commands/shop')
                    .syncBusinessCatalog(sock, pend.shopIndex, buffer));
                await send('🖼️ ছবি set হয়েছে ✅\n\n' + require('../commands/shop').bizResultsText(results),
                    { inline_keyboard: [[{ text: '🛍️ Business Catalog', callback_data: 'shop:biz', style: 'success' }, { text: '🏠 Main Menu', callback_data: homeData }]] }, { rich: true });
                return { handled: true, action: 'shop-biz-image-sync' };
            }
            if (pend.kind === 'shop-item-image') {
                if (!String(media.mime || '').startsWith('image/')) throw new Error('শুধু ছবি পাঠাও');
                const savedImg = withActiveBotScope(() => shop.saveBizImage(buffer, media.name || 'catalog.jpg', media.mime));
                if (!savedImg) throw new Error('ছবি save হয়নি');
                const item = withActiveBotScope(() => shop.setItemBizImage(pend.shopIndex, savedImg));
                const allImg = withActiveBotScope(() => shop.listItems(true).every(i => i.bizImage));
                await send(`🖼️ ছবি set হয়েছে ✅ — ${item ? item.name : 'Item'}\n${allImg ? 'সব item-এ ছবি আছে — WhatsApp catalog এখন carousel হবে।' : 'বাকি item-গুলোতেও ছবি দিলে পুরো catalog carousel হবে; ততদিন আগের list catalog যাবে।'}`,
                    { inline_keyboard: [[{ text: '🛒 Catalog Item', callback_data: 'shop:items', style: 'success' }, { text: '🏠 Main Menu', callback_data: homeData }]] }, { rich: true });
                return { handled: true, action: 'shop-item-image-set' };
            }
            if (pend.kind === 'shop-item-delivery') {
                const delivery = withActiveBotScope(() => shop.saveDeliveryFile(buffer, media.name, media.mime));
                delivery.caption = msg.caption || '';
                const item = withActiveBotScope(() => shop.setItemDelivery(pend.shopIndex, delivery));
                await send(`📦 Delivery file set হয়েছে ✅ — ${item ? item.name : 'Item'}\nPaid হইলেই auto buyer-এর কাছে যাবে।`,
                    { inline_keyboard: [[{ text: '⬅️ Back — Catalog Item', callback_data: 'shop:items', style: 'primary' }, { text: '🏠 Main Menu', callback_data: homeData }]] }, { rich: true });
                return { handled: true, action: 'shop-item-delivery-file' };
            }
            const order = withActiveBotScope(() => shop.getOrder(pend.shopOrderId));
            if (!order) throw new Error('order আর নাই');
            const sock = order.slot ? require('./subBots').getSubBotSocket(order.slot) : deps.getSock?.();
            if (!sock) throw new Error('WhatsApp connected না');
            const delivery = withActiveBotScope(() => shop.saveDeliveryFile(buffer, media.name, media.mime));
            delivery.caption = msg.caption || '';
            const r = await withActiveBotScope(() => require('../commands/shop').deliverOrder(sock, order, delivery));
            await send('📦 Delivery গেছে ✅\n\n' + shop.orderTelegramText(r.order), shop.orderKeyboard(r.order), { rich: true });
            return { handled: true, action: 'shop-delivery-file' };
        } catch (e) {
            pendingInput = pend;
            await send('❌ Delivery হয়নি: ' + e.message + '\nআবার file/media পাঠাও, অথবা Skip চাপো।',
                { inline_keyboard: [[{ text: '⏭️ Skip', callback_data: pend.kind === 'shop-biz-image' ? 'shop:biz' : pend.kind === 'shop-item-image' ? 'shop:item:image:' + pend.shopIndex : pend.kind === 'shop-delivery' ? 'shop:deliveryskip:' + pend.shopOrderId : 'shop:item:deliveryclear:' + pend.shopIndex, style: 'primary' }]] });
            return { handled: true, action: 'shop-delivery-failed' };
        }
    }
    if (pendingInput?.kind === 'payverify-photo' && msg.photo?.length) {
        if (role === 'guest') { await send('🔒 এই input-টা তোমার জন্য না।', homeKb()); return { handled: true, action: 'guest-denied' }; }
        pendingInput = null;
        await send('💳 Payment check করতাছি...');
        try {
            const file = await tgApi(fetchImpl, token, 'getFile', { file_id: msg.photo[msg.photo.length - 1].file_id });
            const res = await fetchImpl(`https://api.telegram.org/file/bot${token}/${file.file_path}`, { signal: AbortSignal.timeout(60000) });
            const buffer = Buffer.from(await res.arrayBuffer());
            const f12 = require('./features1215');
            const parsed = await f12.extractPayment(buffer, 'image/jpeg', msg.caption || '');
            const rec = withActiveBotScope(() => f12.createPayment({ senderLabel: 'Telegram', senderJid: '', chatId: 'telegram',
                ...parsed, imageHash: require('crypto').createHash('sha256').update(buffer).digest('hex'),
                slot: activeSubSlot || null, raw: msg.caption || '' }));
            await send(f12.paymentCardText(rec), f12.paymentKeyboard(rec), { rich: true });
            return { handled: true, action: 'payverify-done' };
        } catch (e) {
            await send('❌ Payment check করা যায়নি: ' + e.message, { inline_keyboard: [[{ text: '💳 Payment Verify', callback_data: 'payments', style: 'primary' }]] });
            return { handled: true, action: 'payverify-failed' };
        }
    }
    // Prize Vault file (Msk 2026-12-15): Giveaway flow-r JE KONO
    // step-e (Prize select / prize / time / winners / Vault name /
    // content) file/media dile sorasori Vault-e add hobe, group-e
    // jabe na, generic media picker-eo na. Select step-e oi prize
    // select hoiya Start screen asbe; ager step-e flow agabe.
    if (['giveaway-vault-content', 'giveaway-vault-name', 'giveaway-select',
        'giveaway-prize', 'giveaway-time', 'giveaway-winners'].includes(pendingInput?.kind) &&
        (msg.photo?.length || msg.video || msg.document || msg.audio || msg.voice || msg.animation || msg.video_note)) {
        if (role === 'guest') { await send('🔒 এই input-টা তোমার জন্য না।', homeKb()); return { handled: true, action: 'guest-denied' }; }
        const pend = pendingInput; pendingInput = null;
        if (!pend.vaultName) pend.vaultName = String(pend.prize || msg.caption || msg.document?.file_name ||
            msg.video?.file_name || msg.audio?.file_name || 'Prize').trim().slice(0, 100) || 'Prize';
        try {
            const media = msg.photo?.length ? { id: msg.photo[msg.photo.length - 1].file_id, mime: 'image/jpeg', name: pend.vaultName + '.jpg' }
                : msg.video ? { id: msg.video.file_id, mime: msg.video.mime_type || 'video/mp4', name: msg.video.file_name || pend.vaultName + '.mp4' }
                : msg.animation ? { id: msg.animation.file_id, mime: msg.animation.mime_type || 'video/mp4', name: msg.animation.file_name || pend.vaultName + '.mp4' }
                : msg.document ? { id: msg.document.file_id, mime: msg.document.mime_type || 'application/octet-stream', name: msg.document.file_name || 'prize' }
                : msg.audio ? { id: msg.audio.file_id, mime: msg.audio.mime_type || 'audio/mpeg', name: msg.audio.file_name || pend.vaultName + '.mp3' }
                : msg.video_note ? { id: msg.video_note.file_id, mime: 'video/mp4', name: pend.vaultName + '.mp4' }
                : { id: msg.voice.file_id, mime: msg.voice.mime_type || 'audio/ogg', name: pend.vaultName + '.ogg' };
            const declared = msg.document?.file_size || msg.video?.file_size ||
                msg.animation?.file_size || msg.audio?.file_size || msg.voice?.file_size ||
                msg.video_note?.file_size || 0;
            if (declared > 20 * 1024 * 1024) throw new Error('file 20 MB-এর বেশি (Telegram bot limit 20 MB)');
            const file = await tgApi(fetchImpl, token, 'getFile', { file_id: media.id });
            const res = await fetchImpl(`https://api.telegram.org/file/bot${token}/${file.file_path}`, { signal: AbortSignal.timeout(60000) });
            const buffer = Buffer.from(await res.arrayBuffer());
            if (!buffer.length || buffer.length > 20 * 1024 * 1024) throw new Error('file 20 MB-এর বেশি (Telegram bot limit 20 MB)');
            const rec = withActiveBotScope(() => require('./groupFeatures5').addPrize({
                name: pend.vaultName, type: 'file', mime: media.mime,
                caption: msg.caption || '',
                fileName: media.name, data: buffer.toString('base64') }));
            const gaCancel = { inline_keyboard: [[
                { text: '❌ Cancel', callback_data: 'giveaway:group:' + (pend.groupIdx ?? 0), style: 'danger' }]] };
            // Prize select step: ei prize-i select, Start chaplei cholbe.
            if (pend.kind === 'giveaway-select') {
                pendingInput = { ...pend, vaultPrizeId: rec.id };
                await send(['✅ Prize Vault-এ add হয়েছে',
                    `• Prize: ${pend.prize || rec.name}`,
                    `• File: ${media.name}`,
                    `• Winner: ${pend.winners || 1} জন`,
                    '• Group-এ file যাবে না, winner private-এ পাবে।'].join('\n'),
                    { inline_keyboard: [
                        [{ text: '🎁 এই Prize দিয়া Start', callback_data: 'giveaway:selprize:' + (pend.groupIdx ?? 0) + ':' + rec.id, style: 'success' }],
                        [{ text: '❌ Cancel', callback_data: 'giveaway:group:' + (pend.groupIdx ?? 0), style: 'danger' },
                         { text: '🏠 Main Menu', callback_data: activeSubSlot ? 'subctx:' + activeSubSlot + ':menu' : 'menu' }]] },
                    { rich: true });
                return { handled: true, action: 'giveaway-select-file-added' };
            }
            // Prize step: file-i prize, ekhon time step.
            if (pend.kind === 'giveaway-prize') {
                pendingInput = { ...pend, kind: 'giveaway-time', prize: rec.name, vaultPrizeId: rec.id };
                await send(['✅ Prize Vault-এ add হয়েছে',
                    `• Prize: ${rec.name}`,
                    `• File: ${media.name}`,
                    '• Group-এ file যাবে না, winner private-এ পাবে।',
                    '', '⏱️ কত minute চলবে? Number লিখো (0 = Admin end না করা পর্যন্ত):'].join('\n'),
                    gaCancel, { rich: true });
                return { handled: true, action: 'giveaway-prize-file-added' };
            }
            // Time / winners step: Vault-e rekhe oi step-i abar chaibe.
            if (pend.kind === 'giveaway-time' || (pend.kind === 'giveaway-winners' && pend.startFlow)) {
                pendingInput = { ...pend, vaultPrizeId: rec.id };
                await send(['✅ Prize Vault-এ add হয়েছে',
                    `• Prize: ${pend.prize || rec.name}`,
                    `• File: ${media.name}`,
                    '', pend.kind === 'giveaway-time'
                        ? '⏱️ কত minute চলবে? Number লিখো (0 = Admin end না করা পর্যন্ত):'
                        : '🏆 Winner কয়জন হইবো? Number লিখো (যেমন 1, 2, 3):'].join('\n'),
                    gaCancel, { rich: true });
                return { handled: true, action: 'giveaway-flow-file-added' };
            }
            await send(['✅ Prize Vault-এ রাখা হয়েছে',
                `• Prize: ${rec.name}`,
                `• File: ${media.name}`].join('\n'), { inline_keyboard: [[
                { text: '🗄️ Prize Vault', callback_data: 'giveaway:vault:' + (pend.groupIdx ?? 0), style: 'primary' },
                { text: '🏠 Main Menu', callback_data: activeSubSlot ? 'subctx:' + activeSubSlot + ':menu' : 'menu' }]] }, { rich: true });
            return { handled: true, action: 'giveaway-vault-file-added' };
        } catch (e) {
            pendingInput = pend; // step-ei thakbe, abar file/text dewa jabe
            await send(['❌ Prize file রাখা যায়নি',
                `• কারণ: ${e.message}`,
                '• আবার file পাঠাও, বা লেখা দাও।'].join('\n'), { inline_keyboard: [[
                { text: '❌ Cancel', callback_data: 'giveaway:group:' + (pend.groupIdx ?? 0), style: 'danger' }]] }, { rich: true });
            return { handled: true, action: 'giveaway-vault-file-failed' };
        }
    }
    // Giveaway flow-te sticker dile generic picker/group-e jabe na.
    if (String(pendingInput?.kind || '').startsWith('giveaway-') && msg.sticker) {
        await send(['🎁 Sticker prize হইবো না',
            '• File/photo/video পাঠাও, Vault-এ add হইবো।',
            '• বা এই step-এর লেখা দাও।'].join('\n'),
            { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'giveaway:group:' + (pendingInput.groupIdx ?? 0), style: 'danger' }]] },
            { rich: true });
        return { handled: true, action: 'giveaway-media-blocked' };
    }
    if (pendingInput?.kind === 'errdoctor-photo' && msg.photo?.length) {
        if (role === 'guest') { await send('🔒 এই input-টা তোমার জন্য না।', homeKb()); return { handled: true, action: 'guest-denied' }; }
        pendingInput = null;
        await send('🩺 Screenshot দেখতাছি...');
        try {
            const file = await tgApi(fetchImpl, token, 'getFile', { file_id: msg.photo[msg.photo.length - 1].file_id });
            const res = await fetchImpl(`https://api.telegram.org/file/bot${token}/${file.file_path}`, { signal: AbortSignal.timeout(60000) });
            const buffer = Buffer.from(await res.arrayBuffer());
            const f28 = require('./features2815');
            const text = await withActiveBotScope(() => f28.diagnoseScreenshot(buffer, 'image/jpeg', msg.caption || ''));
            await send(text.replace(/\*/g, ''), { inline_keyboard: [[
                { text: '🩺 আরেকটা Screenshot', callback_data: 'errdoctor', style: 'success' },
                { text: '🏠 Main Menu', callback_data: activeSubSlot ? 'subctx:' + activeSubSlot + ':menu' : 'menu' }]] }, { rich: true });
            return { handled: true, action: 'errdoctor-done' };
        } catch (e) {
            await send('❌ Screenshot check করা যায়নি: ' + e.message + '\nআবার পাঠাও।',
                { inline_keyboard: [[{ text: '🩺 Error Doctor', callback_data: 'errdoctor', style: 'primary' }]] });
            return { handled: true, action: 'errdoctor-failed' };
        }
    }
    // Boro backup part collector (Msk 2026-12-25): part file ele
    // jomao, sob ele jora diye asol backup file hishebe niche pathao.
    // Kom/bhul part-e restore shuru-i hobe na.
    if (msg.document && require('./fileParts').isPartFileName(msg.document.file_name) &&
        (!pendingInput || ['restore-file', 'full-restore-file', 'my-restore-file'].includes(pendingInput.kind))) {
        const fp = require('./fileParts');
        if (!pendingInput) {
            pendingInput = role === 'sub' && activeSubSlot
                ? { kind: 'my-restore-file', slot: activeSubSlot, at: Date.now() }
                : { kind: 'restore-file', at: Date.now() };
        }
        try {
            const partBuf = await downloadTgFileBuffer(fetchImpl, token, msg.document.file_id);
            const parsed = fp.parsePart(partBuf);
            if (!parsed) throw new Error('Part file-er header thik nai');
            const bag = pendingInput.__parts || (pendingInput.__parts = []);
            if (bag.some(b => { const q = fp.parsePart(b); return q && q.meta.id === parsed.meta.id && q.meta.index === parsed.meta.index; })) {
                await send('📦 Part ' + parsed.meta.index + '/' + parsed.meta.total + ' আগেই পেয়েছি — বাকি part পাঠাও।');
                return { handled: true, action: 'backup-part-duplicate' };
            }
            bag.push(partBuf);
            const got = new Set(bag.map(b => fp.parsePart(b)?.meta.index).filter(Boolean));
            if (got.size < parsed.meta.total) {
                await send('📦 Part পেয়েছি: ' + got.size + '/' + parsed.meta.total + ' — বাকি part-গুলোও এই chat-এ পাঠাও, সব এলে bot নিজে জোড়া দেবে।');
                return { handled: true, action: 'backup-part-collecting' };
            }
            const joined = fp.joinParts(bag);
            delete pendingInput.__parts;
            msg.document = { file_id: stashJoinedBuffer(joined.buffer),
                file_name: joined.fileName, file_size: joined.buffer.length,
                mime_type: 'application/octet-stream' };
            await send('📦 সব part (' + joined.total + 'টা) জোড়া দেওয়া হয়েছে — আসল backup file তৈরি।');
            // niche restore flow-tei jabe asol file hishebe
        } catch (e) {
            await send('❌ Part জোড়া দেওয়া যায়নি: ' + e.message + '\nএকই backup-এর সব part আবার পাঠাও।');
            return { handled: true, action: 'backup-part-failed' };
        }
    }
    if ((msg.photo || msg.video || msg.sticker || msg.animation || msg.document) && !pendingInput) {
        // Document+caption with no reply context (e.g. right after a
        // restart cleared pendingInput) must offer the WhatsApp chat
        // picker like photo/video — NOT fall into backup-restore and
        // vanish (Msk 2026-12-13 07:35). Only a Mahiru backup file
        // (sob backup format) goes to restore.
        const isBackupDoc = msg.document && require('./backupFormats').isBackupFileName(msg.document.file_name);
        if (!isBackupDoc) {
            if (msg.document?.file_size && msg.document.file_size > MAX_RESTORE_BYTES) {
                await send('❌ File 20 MB-এর বেশি — Telegram bot এত বড় file download-ই করতে পারে না, তাই compress করেও পাঠানো যাবে না। 20 MB-এর ছোট file পাঠাও।', homeKb());
                return { handled: true, action: 'held-media-too-big' };
            }
            const held = msg.photo?.length
                ? { type: 'image', fileId: msg.photo[msg.photo.length - 1].file_id, caption: msg.caption || '' }
                : msg.video ? { type: 'video', fileId: msg.video.file_id, caption: msg.caption || '' }
                : msg.animation ? { type: 'video', fileId: msg.animation.file_id, caption: msg.caption || '' }
                : msg.document ? { type: 'document', fileId: msg.document.file_id, caption: msg.caption || '', fileName: msg.document.file_name || 'file', mimetype: msg.document.mime_type || 'application/octet-stream' }
                : { type: 'sticker', fileId: msg.sticker.file_id };
            pendingInput = { kind: 'x-held-media', heldMedia: held };
            const r = await handleAction('x:pick:mediasend:0');
            return { handled: true, action: r || 'x-held-media' };
        }
    }
    // Amar Bot Restore file (.bin) — shudhu oi Bot-er malik.
    if (msg.document && pendingInput?.kind === 'my-restore-file') {
        const slot = pendingInput.slot ? Number(pendingInput.slot) : null;
        const assigned = slot ? (deps.subAdmins || getSubAdmins())[slot] : null;
        if (!pendingInput.guestRestore && (role !== 'sub' || String(assigned) !== String(auth.senderId))) {
            pendingInput = null; await send('🔒 এই restore শুধু ওই Bot-এর malik-এর জন্য.', homeKb());
            return { handled: true, action: 'mybackup-denied' };
        }
        const name = String(msg.document.file_name || '');
        if (msg.document.file_size && msg.document.file_size > MAX_RESTORE_BYTES && !String(msg.document.file_id).startsWith('joined:') && !require('./mtprotoSend').mtprotoAvailable()) {
            await send('❌ File 20 MB-এর বেশি, download করা যাবে না.');
            return { handled: true, action: 'mybackup-restore-rejected-size' };
        }
        // Sob format (Msk 2026-12-14 17:44): extension na, content dekhe.
        // .bin encrypted hole key, plain (.json.gz/.json/.gz/.zip) hole
        // key charai confirm screen.
        let detected;
        try {
            const buffer = await downloadTgFileBuffer(fetchImpl, token, msg.document.file_id);
            detected = require('./backupFormats').detectBackup(buffer);
            if (detected.kind === 'plain') {
                const ub = require('./userBotBackup');
                const info = (deps.inspectUserBotPlainBackup || ub.inspectUserBotPlainBackup)(buffer, { slot });
                let targetSlot = slot;
                if (!targetSlot) {
                    const ev = myUserLimit();
                    if (!ev.canAdd) throw new Error(`তোমার Bot limit শেষ — ${ev.used}/${ev.limit}ta use করেছো`);
                    const sb = deps.subBots || require('./subBots');
                    const list = sb.listSubBots(); const maxSlot = sb.ramInfo().maxSubBots;
                    const ownersMap = deps.subAdmins || getSubAdmins();
                    const free = (sl) => { const b = list.find(x => x.slot === sl); const a = ownersMap[sl] ?? ownersMap[String(sl)];
                        return (!b || b.status === 'empty') && (!a || String(a) === String(auth.senderId)); };
                    targetSlot = free(Number(info.sourceSlot)) ? Number(info.sourceSlot)
                        : Array.from({ length: maxSlot }, (_, i) => i + 1).find(free) || null;
                    if (!targetSlot) throw new Error('🚫 জায়গা খালি নাই — এখন restore-এর slot নাই, পরে আবার try করো');
                }
                pendingInput = { kind: 'my-restore-confirm', slot: targetSlot, guestRestore: Boolean(pendingInput.guestRestore), plain: true, fileId: msg.document.file_id, fileName: name, fileSize: msg.document.file_size || 0, at: Date.now() };
                await send(`♻️ Restore confirm\n\n📁 File: ${name}\n📦 Format: ${info.format} (key লাগবে না)\n🕒 Backup-এর তারিখ: ${fmtBackupDate(info.createdAt)}\n\n⚠️ Confirm দিলে আগে safety backup নিয়ে শুধু তোমার Bot-এই restore হবে। ${info.includeSession ? 'Session সহ connect হবে, pairing লাগবে না।' : 'Normal Backup — restore-এর পর Pair button দিয়ে pair করতে হবে।'}\n\nRestore করবে?`,
                    { inline_keyboard: [[
                        { text: '✅ Confirm Restore', callback_data: 'mybackup:' + targetSlot + ':restore_yes', style: 'success' },
                        { text: '❌ Cancel', callback_data: 'mybackup:' + targetSlot + ':cancel', style: 'danger' }]] });
                return { handled: true, action: 'mybackup-restore-confirm-prompt' };
            }
        } catch (e) {
            await send(`❌ Backup file ঠিক নাই: ${e.message}\nসঠিক backup file (${'.bin / .json.gz / .json / .gz / .zip'}) Document হিসেবে আবার পাঠাও।`);
            return { handled: true, action: 'mybackup-restore-rejected-format' };
        }
        pendingInput = { kind: 'my-restore-key', slot, guestRestore: Boolean(pendingInput.guestRestore), fileId: msg.document.file_id, fileName: name, fileSize: msg.document.file_size || 0, at: Date.now() };
        await send('🔑 Backup file পেয়েছি: ' + name + '\n\nএখন backup-এর key-টা এই private chat-এ লিখে দাও।\nKey check করে Confirm screen আসবে — Confirm না দিলে কিছু restore হবে না।',
            { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'mybackup:' + slot + ':cancel', style: 'danger' }]] });
        return { handled: true, action: 'mybackup-restore-awaiting-key' };
    }
    // Full Restore file (.bin) — original owner only, key asked next.
    if (msg.document && pendingInput?.kind === 'full-restore-file') {
        if (!isOwner) { pendingInput = null; await send('🔒 Full Restore শুধু original owner করতে পারবে.', homeKb()); return { handled: true, action: 'full-restore-denied' }; }
        const name = String(msg.document.file_name || '');
        if (msg.document.file_size && msg.document.file_size > MAX_RESTORE_BYTES && !String(msg.document.file_id).startsWith('joined:') && !require('./mtprotoSend').mtprotoAvailable()) {
            await send('❌ File 20 MB-এর বেশি, Telegram bot দিয়ে download করা যাবে না.');
            return { handled: true, action: 'full-restore-rejected-size' };
        }
        // Sob format: plain hole normal restore confirm, .bin hole key.
        try {
            const buffer = await downloadTgFileBuffer(fetchImpl, token, msg.document.file_id);
            const detected = require('./backupFormats').detectBackup(buffer);
            if (detected.kind === 'plain') {
                pendingInput = { kind: 'restore-confirm', fileId: msg.document.file_id, fileName: name, fileSize: msg.document.file_size || 0, at: Date.now() };
                await send(`♻️ Restore confirm\n\n📁 File: ${name}\n📦 Format: ${detected.format} (key লাগবে না)\n🕒 Backup-এর তারিখ: ${fmtBackupDate(detected.payload.createdAt)}\n\n⚠️ Confirm দিলে safety backup নিয়ে restore হবে, তারপর bot restart হবে।\n\nRestore করবে?`,
                    { inline_keyboard: [[
                        { text: '✅ Confirm Restore', callback_data: 'restore_yes', style: 'success' },
                        { text: '❌ Cancel', callback_data: 'restore_cancel', style: 'danger' }]] });
                return { handled: true, action: 'restore-confirm-prompt' };
            }
        } catch (e) {
            await send(`❌ Backup file ঠিক নাই: ${e.message}\nসঠিক backup file (${'.bin / .json.gz / .json / .gz / .zip'}) Document হিসেবে আবার পাঠাও।`);
            return { handled: true, action: 'full-restore-rejected-format' };
        }
        pendingInput = { kind: 'full-restore-key', fileId: msg.document.file_id, fileName: name, fileSize: msg.document.file_size || 0, at: Date.now() };
        await send('🔑 Full Backup file পেয়েছি: ' + name + '\n\nএখন backup-এর key-টা এই private chat-এ লিখে দাও।\nKey দেওয়ার পর Confirm screen আসবে — Confirm না দিলে কিছু restore হবে না।',
            { inline_keyboard: [[{ text: '❌ Cancel Restore', callback_data: 'restore_cancel', style: 'danger' }]] });
        return { handled: true, action: 'full-restore-awaiting-key' };
    }
    // Backup file restore — Bot Owner only (admin-o na, sub-bot admin-o na)
    if (msg.document && role === 'main' && !isOwner && require('./backupFormats').isBackupFileName(msg.document.file_name)) {
        pendingInput = null;
        await send('🔒 Backup/restore শুধু Bot Owner-এর জন্য.', homeKb());
        return { handled: true, action: 'owner-only-denied' };
    }
    if (msg.document && role !== 'main') {
        await send('🔒 Backup/restore শুধু main admin-এর জন্য. Tumi শুধু তোমার Sub-Bot control করতে পারবা.', homeKb());
        return { handled: true, action: 'sub-admin-denied' };
    }
    if (msg.document) {
        const name = String(msg.document.file_name || '');
        const bf = require('./backupFormats');
        if (!bf.isRestoreFileName(name)) {
            if (pendingInput?.kind === 'restore-file' || pendingInput?.kind === 'restore-confirm') {
                await send('❌ এই format-এর file restore করা যাবে না।\nসব format চলবে: .bin / .json.gz / .json / .gz / .zip — Document হিসেবে পাঠাও।');
                return { handled: true, action: 'restore-rejected-name' };
            }
            // A normal document+caption is WhatsApp media, not a restore
            // attempt: hold it and offer the chat picker.
            if (msg.document.file_size && msg.document.file_size > MAX_RESTORE_BYTES && !String(msg.document.file_id).startsWith('joined:') && !require('./mtprotoSend').mtprotoAvailable()) {
                await send('❌ File 20 MB-এর বেশি — Telegram bot এত বড় file download-ই করতে পারে না, তাই compress করেও পাঠানো যাবে না। 20 MB-এর ছোট file পাঠাও।', homeKb());
                return { handled: true, action: 'held-media-too-big' };
            }
            pendingInput = { kind: 'x-held-media', heldMedia: { type: 'document', fileId: msg.document.file_id, caption: msg.caption || '', fileName: name || 'file', mimetype: msg.document.mime_type || 'application/octet-stream' } };
            const r = await handleAction('x:pick:mediasend:0');
            return { handled: true, action: r || 'x-held-media' };
        }
        if (msg.document.file_size && msg.document.file_size > MAX_RESTORE_BYTES && !String(msg.document.file_id).startsWith('joined:') && !require('./mtprotoSend').mtprotoAvailable()) {
            await send('❌ File 20 MB-এর বেশি, Telegram bot দিয়ে download করা যাবে না।\n20 MB-এর ছোট Mahiru backup file পাঠাও।');
            return { handled: true, action: 'restore-rejected-size' };
        }
        // Sob format content diye check (Msk 2026-12-14 17:44): .bin
        // encrypted hole key step, plain hole confirm. Confirm-er age
        // kichu restore na.
        let detectedInfo = null;
        try {
            const buffer = await downloadTgFileBuffer(fetchImpl, token, msg.document.file_id);
            detectedInfo = bf.detectBackup(buffer);
        } catch (e) {
            if (pendingInput?.kind === 'restore-file' || bf.isBackupFileName(name)) {
                await send(`❌ Backup file ঠিক নাই: ${e.message}\nসঠিক backup file (.bin / .json.gz / .json / .gz / .zip) Document হিসেবে আবার পাঠাও।`);
                return { handled: true, action: 'restore-rejected-format' };
            }
            // Backup na hole normal document media hishebe jabe niche.
            pendingInput = { kind: 'x-held-media', heldMedia: { type: 'document', fileId: msg.document.file_id, caption: msg.caption || '', fileName: name || 'file', mimetype: msg.document.mime_type || 'application/octet-stream' } };
            const r = await handleAction('x:pick:mediasend:0');
            return { handled: true, action: r || 'x-held-media' };
        }
        if (detectedInfo.kind === 'encrypted') {
            if (!isOwner) { pendingInput = null; await send('🔒 Encrypted Full Restore শুধু Bot Owner করতে পারবে।', homeKb()); return { handled: true, action: 'full-restore-denied' }; }
            pendingInput = { kind: 'full-restore-key', fileId: msg.document.file_id, fileName: name, fileSize: msg.document.file_size || 0, at: Date.now() };
            await send('🔑 Encrypted backup file পেয়েছি: ' + name + '\n\nএখন backup-এর key-টা এই private chat-এ লিখে দাও।\nKey দেওয়ার পর Confirm screen আসবে — Confirm না দিলে কিছু restore হবে না।',
                { inline_keyboard: [[{ text: '❌ Cancel Restore', callback_data: 'restore_cancel', style: 'danger' }]] });
            return { handled: true, action: 'full-restore-awaiting-key' };
        }
        pendingInput = { kind: 'restore-confirm', fileId: msg.document.file_id, fileName: name, fileSize: msg.document.file_size || 0, at: Date.now() };
        const sizeTxt = msg.document.file_size ? (msg.document.file_size >= 1048576 ? (msg.document.file_size / 1048576).toFixed(2) + ' MB' : Math.max(1, Math.round(msg.document.file_size / 1024)) + ' KB') : 'unknown';
        const dateTxt = msg.date ? formatDhaka(msg.date * 1000) : 'unknown';
        await send(`♻️ Restore confirm\n\n📁 File: ${name}\n📦 Format: ${detectedInfo.format} (key লাগবে না)\n📏 Size: ${sizeTxt}\n🕒 Backup-এর তারিখ: ${detectedInfo.payload.createdAt ? fmtBackupDate(detectedInfo.payload.createdAt) : dateTxt}\n\n⚠️ Confirm দিলে বর্তমান অবস্থার safety backup নিয়ে এই file দিয়ে restore হবে, তারপর bot restart হবে।\n\nRestore করবে?`,
            { inline_keyboard: [[
                { text: '✅ Confirm Restore', callback_data: 'restore_yes', style: 'success' },
                { text: '❌ Cancel', callback_data: 'restore_cancel', style: 'danger' }
            ]] });
        return { handled: true, action: 'restore-confirm-prompt' };
    }
    const text = String(msg.text || '').trim();
    const cmd = (text.split(/\s+/)[0] || '').toLowerCase().replace(/@.*$/, '');
    // Deep link ?start=tgid (WhatsApp pair TG ID button): TG ID card,
    // Home-e gele ager home-i (Pairing option shoho). Payload chara
    // normal /start status home ekdom ager moto.
    if (cmd === '/start' && (text.split(/\s+/)[1] || '').toLowerCase() === 'tgid') {
        pendingInput = null; pendingBroadcast = null;
        await send(tgIdCardText(msg.from, auth.senderId), { inline_keyboard: [
            [copyButton('TG ID', auth.senderId)],
            [{ text: '🏠 Home', callback_data: role === 'main' ? 'menu' : 'guestmenu' }]] }, { rich: true });
        return { handled: true, action: 'tgid-card' };
    }
    if (cmd === '/cancel') { pendingBroadcast = null; pendingInput = null; await send('❌ Cancel করা হয়েছে.', homeKb()); return { handled: true, action: 'cancel' }; }
    if (pendingInput?.kind === 'my-restore-key' && text && !text.startsWith('/')) {
        let slot = pendingInput.slot ? Number(pendingInput.slot) : null;
        const assigned = slot ? (deps.subAdmins || getSubAdmins())[slot] : null;
        if (!pendingInput.guestRestore && (role !== 'sub' || String(assigned) !== String(auth.senderId))) {
            pendingInput = null; await send('🔒 এই restore শুধু ওই Bot-এর malik-এর জন্য.', homeKb());
            return { handled: true, action: 'mybackup-denied' };
        }
        try { await tgApi(fetchImpl, token, 'deleteMessage', { chat_id: msg.chat.id, message_id: msg.message_id }); } catch {}
        const pend = pendingInput;
        try {
            // Confirm-er AGEI verify: onner backup/bhul key ekhanei reject.
            const buffer = await downloadTgFileBuffer(fetchImpl, token, pend.fileId);
            // Kind nije chine thik poth (Msk 2026-12-26): Full Backup
            // file Amar Bot restore-e ele owner-ke Full pothe niye jao.
            const peek = require('./backupFormats').encryptedKind(
                require('./backupFormats').detectBackup(buffer).buffer || buffer, text.trim());
            if (peek.kind === 'full-backup' || peek.kind === 'session') {
                if (!isOwner) throw new Error('এটা Full Backup file — শুধু Bot Owner Full Restore করতে পারবে');
                pendingInput = { kind: 'full-restore-confirm', fileId: pend.fileId, fileName: pend.fileName, fileSize: pend.fileSize, key: text.trim(), at: Date.now() };
                await send('🔐 এটা Full Backup file — Full Restore পথেই নিয়ে গেছি।\n\n📁 File: ' + pend.fileName +
                    '\n📦 ফাইল: ' + require('./backupCard').fmtCount(peek.fileCount) + 'টি' +
                    '\n🕒 Backup-এর তারিখ: ' + fmtBackupDate(peek.createdAt) +
                    '\n\n⚠️ Confirm দিলে safety Normal Backup নিয়ে session + সব data restore হবে, তারপর bot restart হবে।\n\nFull Restore করবে?',
                    { inline_keyboard: [[
                        { text: '✅ Confirm Full Restore', callback_data: 'fullrestore_yes', style: 'success' },
                        { text: '❌ Cancel', callback_data: 'restore_cancel', style: 'danger' }]] });
                return { handled: true, action: 'mybackup-routed-full-restore' };
            }
            const inspect = deps.inspectUserBotBackup || require('./userBotBackup').inspectUserBotBackup;
            const info = inspect(require('./backupFormats').detectBackup(buffer).buffer || buffer, text.trim(), { ownerTgId: auth.senderId, assignedOwnerTgId: assigned, isBotOwner: isOwner }); // malik verify; slot remap restore-e
            if (!slot) {
                const ev = myUserLimit();
                if (!ev.canAdd) throw new Error(`তোমার Bot limit শেষ — ${ev.used}/${ev.limit}ta use করেছো`);
                const sb = deps.subBots || require('./subBots');
                const list = sb.listSubBots(); const maxSlot = sb.ramInfo().maxSubBots;
                const ownersMap = deps.subAdmins || getSubAdmins();
                const free = (sl) => { const b = list.find(x => x.slot === sl); const a = ownersMap[sl] ?? ownersMap[String(sl)];
                    return (!b || b.status === 'empty') && (!a || String(a) === String(auth.senderId)); };
                slot = free(Number(info.meta?.slot)) ? Number(info.meta.slot)
                    : Array.from({ length: maxSlot }, (_, i) => i + 1).find(free) || null;
                if (!slot) throw new Error('🚫 জায়গা খালি নাই — এখন restore-এর slot নাই, pore আবার try করো');
            }
            pendingInput = { kind: 'my-restore-confirm', slot, guestRestore: Boolean(pend.guestRestore), fileId: pend.fileId, fileName: pend.fileName, fileSize: pend.fileSize, key: text.trim(), at: Date.now() };
            await send(['♻️ *Restore Confirm*', '',
                `• 📁 File: ${pend.fileName}`,
                `• 📦 ফাইল: ${require('./backupCard').fmtCount(info.fileCount)}টি`,
                `• 🕒 Backup-এর তারিখ: ${fmtBackupDate(info.createdAt)}`,
                `• 🔐 Session: ${info.meta?.includeSession ? 'সহ আছে — pairing লাগবে না' : 'নাই — restore-এর পর pair করতে হবে'}`,
                '', '⚠️ Confirm দিলে আগে safety backup নিয়ে শুধু তোমার Bot-এই restore হবে।'].join('\n'),
                { inline_keyboard: [[
                    { text: '✅ Confirm Restore', callback_data: 'mybackup:' + slot + ':restore_yes', style: 'success' },
                    { text: '❌ Cancel', callback_data: 'mybackup:' + slot + ':cancel', style: 'danger' }]] }, { rich: true });
            return { handled: true, action: 'mybackup-restore-confirm-prompt' };
        } catch (e) {
            pendingInput = { kind: 'my-restore-file', slot: pend.slot || null, guestRestore: Boolean(pend.guestRestore), at: Date.now() };
            await send(['❌ *Backup Verify হয়নি*', '',
                `• 📌 কারণ: ${e.message}`,
                '• সঠিক file + key দিয়ে আবার try করো।'].join('\n'),
                { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'mybackup:' + slot + ':cancel', style: 'danger' }]] }, { rich: true });
            return { handled: true, action: 'mybackup-restore-rejected' };
        }
    }
    if (pendingInput?.kind === 'full-restore-key' && text && !text.startsWith('/')) {
        if (!isOwner) { pendingInput = null; await send('🔒 Full Restore শুধু original owner করতে পারবে.', homeKb()); return { handled: true, action: 'full-restore-denied' }; }
        if (String(msg.chat.id) !== auth.senderId) {
            await send('🔒 Key শুধু bot-এর private chat-এ দাও, group-এ না.');
            return { handled: true, action: 'full-restore-key-group-denied' };
        }
        // Key message delete kore dao (best effort) — chat-e pore thakbe na.
        try { await tgApi(fetchImpl, token, 'deleteMessage', { chat_id: msg.chat.id, message_id: msg.message_id }); } catch {}
        try { require('./sessionTransfer').parseKey(text); }
        catch {
            await send('❌ Key-এর format ঠিক নেই। পুরো key-টা copy করে আবার দাও।',
                { inline_keyboard: [[{ text: '❌ Cancel Restore', callback_data: 'restore_cancel', style: 'danger' }]] });
            return { handled: true, action: 'full-restore-key-invalid' };
        }
        const pend = pendingInput;
        // Kind nije chine thik poth (Msk 2026-12-26): Amar Bot
        // backup Full Restore-e ele fail na kore oi Bot-er restore
        // pothe confirm screen asbe. Key bhul hole sohoj card,
        // error report na.
        let peek;
        try {
            const buffer = await downloadTgFileBuffer(fetchImpl, token, pend.fileId);
            peek = require('./backupFormats').encryptedKind(
                require('./backupFormats').detectBackup(buffer).buffer || buffer, text.trim());
        } catch (e) {
            await send('❌ Backup file/key মিলল না।\n\nসঠিক backup file-এর সঠিক key-টা আবার দাও।',
                { inline_keyboard: [[{ text: '❌ Cancel Restore', callback_data: 'restore_cancel', style: 'danger' }]] });
            return { handled: true, action: 'full-restore-key-rejected' };
        }
        if (peek.kind === 'user-bot-backup') {
            const slot = Number(peek.meta?.slot);
            if (!slot) {
                await send('❌ এই আমার Bot backup-এর Bot চেনা গেল না।\n\nআবার backup নিয়ে restore করো।', homeKb());
                pendingInput = null;
                return { handled: true, action: 'full-restore-routed-no-slot' };
            }
            pendingInput = { kind: 'my-restore-confirm', slot, ownerRouted: true, fileId: pend.fileId, fileName: pend.fileName, fileSize: pend.fileSize, key: text.trim(), at: Date.now() };
            await send('💾 এটা আমার Bot backup file — ওই Bot-এর restore পথেই নিয়ে গেছি।\n\n📁 File: ' + pend.fileName +
                '\n📦 ফাইল: ' + require('./backupCard').fmtCount(peek.fileCount) + 'টি' +
                '\n🕒 Backup-এর তারিখ: ' + fmtBackupDate(peek.createdAt) +
                '\n🔐 Session: ' + (peek.meta?.includeSession ? 'সহ আছে — pairing লাগবে না' : 'ছাড়া — restore-এর পর pair করতে হবে') +
                '\n\n⚠️ Confirm দিলে আগে safety backup নিয়ে শুধু ওই Bot-এই restore হবে।\n\nRestore করবে?',
                { inline_keyboard: [[
                    { text: '✅ Confirm Restore', callback_data: 'mybackup:' + slot + ':restore_yes', style: 'success' },
                    { text: '❌ Cancel', callback_data: 'mybackup:' + slot + ':cancel', style: 'danger' }]] });
            return { handled: true, action: 'full-restore-routed-mybackup' };
        }
        if (peek.kind !== 'full-backup' && peek.kind !== 'session') {
            await send('❌ এই file Mahiru backup বলে চেনা গেল না।\n\nসঠিক backup file দিয়ে আবার restore করো।', homeKb());
            pendingInput = null;
            return { handled: true, action: 'full-restore-unknown-kind' };
        }
        pendingInput = { kind: 'full-restore-confirm', fileId: pend.fileId, fileName: pend.fileName, fileSize: pend.fileSize, key: text.trim(), at: Date.now() };
        const sizeTxt = pend.fileSize ? (pend.fileSize / 1048576).toFixed(2) + ' MB' : 'unknown';
        await send(`🔐 Full Restore confirm\n\n📁 File: ${pend.fileName}\n📏 Size: ${sizeTxt}\n📦 ফাইল: ${require('./backupCard').fmtCount(peek.fileCount)}টি\n🕒 Backup-এর তারিখ: ${fmtBackupDate(peek.createdAt)}\n\n⚠️ Confirm দিলে safety Normal Backup নিয়ে session + সব data এই file দিয়ে restore হবে, তারপর bot restart হবে। Backup-এর পরের নতুন data সরে যাবে (safety backup-এ থাকবে)।\n\nFull Restore করবে?`,
            { inline_keyboard: [[
                { text: '✅ Confirm Full Restore', callback_data: 'fullrestore_yes', style: 'success' },
                { text: '❌ Cancel', callback_data: 'restore_cancel', style: 'danger' }
            ]] });
        return { handled: true, action: 'full-restore-confirm-prompt' };
    }
    if (pendingInput && text && !text.startsWith('/') && (pendingInput.kind === 'restore-file' || pendingInput.kind === 'restore-confirm')) {
        await send(pendingInput.kind === 'restore-file'
            ? '📁 Restore-এর জন্য Mahiru backup file-টা Document হিসেবে পাঠাও। সব format চলবে: .bin / .json.gz / .json / .gz / .zip। Text দিয়ে restore হবে না।'
            : '♻️ উপরের file-ta restore করতে ✅ Confirm Restore button tap করো, না চাইলে ❌ Cancel.',
            { inline_keyboard: [[{ text: '❌ Cancel Restore', callback_data: 'restore_cancel', style: 'danger' }]] });
        return { handled: true, action: 'restore-awaiting-file' };
    }
    if (pendingInput && text && !text.startsWith('/')) {
        const kind = pendingInput.kind; const pendingSlot = pendingInput.slot;
        const ownRepairInput = kind === 'subbot-repair-number' && Number(pendingSlot) >= 1 && (
            ownedSlots.includes(Number(pendingSlot)) ||
            String((deps.subAdmins || getSubAdmins())[pendingSlot] ?? '') === String(auth.senderId) ||
            String(subPairState()[pendingSlot]?.chatId || '') === String(auth.senderId));
        if (role === 'guest' && kind !== 'subbot-number' && !ownRepairInput) {
            pendingInput = null;
            await send('🔒 এই input-টা তোমার জন্য না।', homeKb());
            return { handled: true, action: 'guest-denied' };
        }
        if (role === 'sub' && !(SUB_ADMIN_PENDING_KINDS.has(kind) || kind === 'subbot-number' || ownRepairInput ||
            (kind === 'subbot-rename' && ownedSlots.includes(Number(pendingSlot))) ||
            (kind === 'sub-sudo-add' && ownedSlots.includes(Number(pendingSlot))) ||
            ((kind === 'sub-temp-add' || kind === 'sub-temp-duration') && ownedSlots.includes(Number(pendingSlot))) ||
            kind === 'wa-send')) {
            pendingInput = null;
            await send('🔒 এই input-টা শুধু main admin-এর জন্য।', homeKb());
            return { handled: true, action: 'sub-admin-denied' };
        }
        // Sub-owner nijer bot-er chanwa mapping input parbe (Msk
        // 2026-12-25: Mapping add-e channel ID dile 'shudhu Bot
        // Owner' asto — chanwa action sub-er jonno allowed, kintu
        // pending kind owner-only chilo). Scope activeSubSlot-ei,
        // main mapping sub diye hobe na. Bot Admin (main, owner na)
        // ager motoi blocked.
        if (!isOwner && isOwnerOnlyPendingKind(kind) &&
            !(role === 'sub' && SUB_ADMIN_PENDING_KINDS.has(kind))) {
            pendingInput = null;
            await send('🔒 এই command-ta শুধু Bot Owner-এর জন্য.', homeKb());
            return { handled: true, action: 'owner-only-denied' };
        }
        if (kind === 'chanwa-channel') {
            const cw = require('./channelToWhatsApp');
            const parsed = cw.normalizeChannelInput(text);
            if (!parsed) {
                await send('❌ Channel বুঝতে পারি নাই. @channelname, https://t.me/channelname, ba -100... ID দাও.', { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'chanwa', style: 'danger' }]] });
                return { handled: true, action: 'chanwa-channel-invalid' };
            }
            pendingInput = { kind: 'chanwa-group', ...parsed };
            return { handled: true, action: await handleAction('chanwa:groups:0') };
        }
        if (kind === 'main-admin-id') {
            pendingInput = null;
            if (!isOwner) { await send('🔒 Telegram admin add/remove শুধু original owner করতে পারবে.', mainKeyboard()); return { handled: true, action: 'tgadmin-owner-only' }; }
            return { handled: true, action: await addMainAdminById(text) };
        }
        if (kind === 'subbot-admin-id') {
            pendingInput = null;
            if (!isOwner) { await send('🔒 Sub-Bot Admin add শুধু original owner করতে পারবে.', mainKeyboard()); return { handled: true, action: 'subbotadmin-owner-only' }; }
            return { handled: true, action: await addSubBotAdminById(text) };
        }
        if (kind === 'main-transfer-id') {
            pendingInput = null;
            if (!isOwner) { await send('🔒 Main Full Transfer shudhu Bot Owner korte parbe.', mainKeyboard()); return { handled: true, action: 'maintransfer-owner-only' }; }
            let tgId = text.replace(/\D/g, '');
            if (!/^\d{5,15}$/.test(tgId)) {
                const uname = text.trim().replace(/^@/, '').replace(/^https?:\/\/t\.me\//i, '');
                tgId = /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(uname) ? (getTgUsernameId(uname) || '') : '';
            }
            if (!/^\d{5,15}$/.test(tgId) || tgId === String(auth.senderId)) {
                pendingInput = { kind: 'main-transfer-id' };
                await send('❌ Telegram user ID (shudhu number) ba @username dao. @username tokhoni resolve hobe jodi se age ei bot-e /start diye thake; na hole numeric ID dao. Nijer ID dile hobe na.',
                    { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'maintransfer' }]] });
                return { handled: true, action: 'maintransfer-invalid-id' };
            }
            await send(`👑 Main Bot Full Transfer confirm (1/2)\n\nNotun main owner: ${maskTelegramId(tgId)}\n⚠️ Sob control, report, Sub-Bot tar kache jabe. Tomar ID normal user hoye jabe.`,
                { inline_keyboard: [[
                    { text: '👑 Hya, egiye jao', callback_data: 'maintransfer:yes1:' + tgId, style: 'danger' },
                    { text: '❌ Cancel', callback_data: 'maintransfer' }]] });
            return { handled: true, action: 'maintransfer-confirm1' };
        }
        if (kind === 'subbot-owner-id') {
            if (!isOwner) { pendingInput = null; await send('🔒 Sub-Bot bind/transfer শুধু original owner করতে পারবে.', mainKeyboard()); return { handled: true, action: 'subadmin-owner-only' }; }
            const slot = Number(pendingSlot);
            const mode = pendingInput.bindMode === 'transfer' ? 'transfer' : 'bind';
            pendingInput = null;
            if (subBind.isTransferred(slot)) { await send('🔒 এই Sub-Bot full transfer হয়ে গেছে — bind আর change করা যাবে না.', subManageKeyboard(slot)); return { handled: true, action: 'subbind-transferred-locked' }; }
            let tgId = text.replace(/\D/g, '');
            if (!/^\d{5,15}$/.test(tgId)) {
                const uname = text.trim().replace(/^@/, '').replace(/^https?:\/\/t\.me\//i, '');
                tgId = /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(uname) ? (getTgUsernameId(uname) || '') : '';
            }
            if (!/^\d{5,15}$/.test(tgId)) {
                pendingInput = { kind: 'subbot-owner-id', slot, bindMode: mode };
                await send('❌ Telegram user ID (শুধু number) বা @username দাও. @username তখনই resolve হবে যদি se age ei bot-e /start দিয়ে থাকে; na hole numeric ID dao.', { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'subadmin:' + slot }]] });
                return { handled: true, action: 'subadmin-invalid-id' };
            }
            if ((mainAdminIds(config) || []).includes(tgId) || getMainAdmins().includes(tgId) || tgId === String(chatId)) {
                await send('⚠️ এই ID-ta main admin-এর নিজের ID — main admin emnitei সব control করতে পারে, আলাদা bind লাগবে না.', subManageKeyboard(slot));
                return { handled: true, action: 'subadmin-is-main' };
            }
            await send(mode === 'transfer'
                ? `👑 ${subLabel(slot)} Full Transfer confirm\n\nনতুন permanent owner: ${maskTelegramId(tgId)}\n⚠️ Transfer-এর পর bind change/unbind আর করা যাবে না. Main owner global host power safety-র জন্য থাকবে.`
                : `🔗 ${subLabel(slot)} Bind confirm\n\nBind হবে: ${maskTelegramId(tgId)}\nSe শুধু এই Sub-Bot control করবে; তুমি পরে bind change/unbind করতে পারবা.`,
                { inline_keyboard: [[
                    { text: mode === 'transfer' ? '👑 হ্যাঁ, Full Transfer' : '✅ হ্যাঁ, Bind করো', callback_data: `${mode === 'transfer' ? 'subtransfer' : 'subbind'}:yes:${slot}:${tgId}` },
                    { text: '❌ Cancel', callback_data: 'subadmin:' + slot }]] });
            return { handled: true, action: mode === 'transfer' ? 'subtransfer-confirm' : 'subbind-confirm' };
        }
        const pendingIndex = pendingInput.index;
        const pendingChatId = pendingInput.chatId;
        const pendingMsgId = pendingInput.msgId;
        const pendingAll = pendingInput;
        pendingInput = null;
        if (kind === 'replyopt-add') {
            if (role === 'guest') { await send('🔒 Reply Options নিজের Bot থাকলেই manage করতে পারবা.', homeKb()); return { handled: true, action: 'replyopts-denied' }; }
            const opt = text.trim().slice(0, 200);
            const custom = loadCustomReplyPresets();
            if (!opt) { pendingInput = { kind: 'replyopt-add' }; await send('❌ খালি text হবে না, option-এর text লিখে পাঠাও.', { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'replyopts' }]] }); return { handled: true, action: 'replyopt-empty' }; }
            if (custom.includes(opt) || DEFAULT_REPLY_PRESETS.some(d => d.text === opt)) { await send('ℹ️ এই option-ta already আছে.', { inline_keyboard: [[{ text: '💬 Reply Options', callback_data: 'replyopts' }]] }); return { handled: true, action: 'replyopt-exists' }; }
            if (custom.length >= MAX_CUSTOM_REPLY_PRESETS) { await send(`⚠️ Custom option limit ${MAX_CUSTOM_REPLY_PRESETS}ta full.`, { inline_keyboard: [[{ text: '💬 Reply Options', callback_data: 'replyopts' }]] }); return { handled: true, action: 'replyopt-full' }; }
            saveCustomReplyPresets([...custom, opt]);
            await send(`✅ নতুন reply option add হয়েছে:\n💬 ${escHtml(opt)}\n\nএখন থেকে সব reply screen-এ preset button হিসেবে দেখবা.`, { inline_keyboard: [[{ text: '➕ Aro add করো', callback_data: 'replyoptadd', style: 'success' }, { text: '💬 Reply Options', callback_data: 'replyopts' }]] });
            return { handled: true, action: 'replyopt-added' };
        }

        if (kind.startsWith('giveaway-')) {
            // 🎁 Giveaway input flow: prize -> time (minute) -> winner count.
            const gf = require('./groupFeatures5');
            const gaKb = { inline_keyboard: [[
                { text: '❌ Cancel', callback_data: 'giveaway:group:' + (pendingAll.groupIdx ?? 0), style: 'danger' }]] };
            if (kind === 'giveaway-vault-name') {
                const name = text.trim().slice(0, 100);
                if (!name) { pendingInput = pendingAll; await send('❌ নাম খালি হবে না, লিখো:', gaKb); return { handled: true, action: 'giveaway-vault-name-invalid' }; }
                pendingInput = { ...pendingAll, kind: 'giveaway-vault-content', vaultName: name };
                await send(`🗄️ ${name}\nএখন prize-টা পাঠাও — text/link লিখো, বা file/photo/video পাঠাও:`, gaKb);
                return { handled: true, action: 'giveaway-vault-content-prompt' };
            }
            if (kind === 'giveaway-vault-content') {
                const t = text.trim().slice(0, 4000);
                if (!t) { pendingInput = pendingAll; await send('❌ Text/link লিখো, বা file/media পাঠাও:', gaKb); return { handled: true, action: 'giveaway-vault-content-invalid' }; }
                const rec = withActiveBotScope(() => gf.addPrize({ name: pendingAll.vaultName,
                    type: /^https?:\/\//i.test(t) ? 'link' : 'text', text: t }));
                await send(`✅ Prize Vault-এ রাখা হয়েছে: ${rec.name}`, { inline_keyboard: [[
                    { text: '🗄️ Prize Vault', callback_data: 'giveaway:vault:' + (pendingAll.groupIdx ?? 0), style: 'primary' },
                    { text: '🏠 Main Menu', callback_data: activeSubSlot ? 'subctx:' + activeSubSlot + ':menu' : 'menu' }]] }, { rich: true });
                return { handled: true, action: 'giveaway-vault-added' };
            }
            if (kind === 'giveaway-prize') {
                const prize = text.trim().slice(0, 100);
                if (!prize) { pendingInput = pendingAll; await send('❌ Prize খালি হবে না, লিখো:', gaKb); return { handled: true, action: 'giveaway-prize-invalid' }; }
                pendingInput = { ...pendingAll, kind: 'giveaway-time', prize };
                await send(`🎁 Prize: ${prize}\nকত minute চলবে? Number লিখো (0 = Admin end না করা পর্যন্ত):`, gaKb);
                return { handled: true, action: 'giveaway-time-prompt' };
            }
            if (kind === 'giveaway-time') {
                const mins = Math.min(10080, Math.max(0, parseInt(text) || 0));
                pendingInput = { ...pendingAll, kind: 'giveaway-winners', mins, startFlow: true };
                await send(`⏱️ সময়: ${mins ? mins + ' minute' : 'Admin end না করা পর্যন্ত'}\n🏆 Winner কয়জন হইবো? Number লিখো (যেমন 1, 2, 3):`, gaKb);
                return { handled: true, action: 'giveaway-winners-prompt' };
            }
            if (kind === 'giveaway-winners') {
                const winners = gf.clampWinners(text);
                if (pendingAll.startFlow) {
                    pendingInput = { ...pendingAll, kind: 'giveaway-select', winners };
                    const list = withActiveBotScope(() => gf.listPrizes());
                    const rows = list.map((it, i) => [{ text: `${it.id === pendingAll.vaultPrizeId ? '✅' : '🎁'} ${i + 1}. ${it.name}`.slice(0, 60),
                        callback_data: 'giveaway:selprize:' + (pendingAll.groupIdx ?? 0) + ':' + it.id,
                        style: it.id === pendingAll.vaultPrizeId ? 'success' : 'primary' }]);
                    rows.push([{ text: '🚫 Prize Vault ছাড়া Start',
                        callback_data: 'giveaway:selprize:' + (pendingAll.groupIdx ?? 0) + ':none', style: 'success' }]);
                    rows.push([{ text: '❌ Cancel', callback_data: 'giveaway:group:' + (pendingAll.groupIdx ?? 0), style: 'danger' }]);
                    await send(['🎁 Prize select করো', `• Prize: ${pendingAll.prize}`,
                        `• Winner: ${winners} জন`, '',
                        pendingAll.vaultPrizeId ? '✅ File Vault-এ add হয়েছে — ✅ prize tap করলেই Start।'
                            : list.length ? 'Vault থেকে একটা বাছো, বা file/media এখানেই পাঠাও — Vault-এ add হয়ে select হইবো। Winner private-এ পাবে, group-এ যাবে না।'
                            : 'Prize Vault খালি — file/media এখানেই পাঠাও, Vault-এ add হয়ে select হইবো। বা ছাড়াই Start করো।'].join('\n'),
                        { inline_keyboard: rows }, { rich: true });
                    return { handled: true, action: 'giveaway-select-prize' };
                }
                const n = withActiveBotScope(() => {
                    let v; gf.setCfg(pendingAll.groupJid, c => v = gf.giveawaySetWinners(c, winners)); return v;
                });
                await send(n ? `🏆 Winner সংখ্যা এখন ${n} জন।` : '🎁 এখন কোনো Giveaway চলতাছে না।',
                    { inline_keyboard: [[
                        { text: '🎁 Giveaway', callback_data: 'giveaway:group:' + (pendingAll.groupIdx ?? 0), style: 'primary' },
                        { text: '🏠 Main Menu', callback_data: activeSubSlot ? 'subctx:' + activeSubSlot + ':menu' : 'menu' }]] },
                    { rich: true });
                return { handled: true, action: 'giveaway-winners-set' };
            }
        }

        if (kind === 'apk-name') {
            // 📱 APK naam -> search (fallback chain) -> group picker
            const apkLib = require('./apkDownloader');
            const q = text.trim().slice(0, 80);
            const homeData = activeSubSlot ? 'subctx:' + activeSubSlot + ':menu' : 'menu';
            if (!q) {
                pendingInput = { kind: 'apk-name' };
                await send('❌ APK-র নাম খালি হবে না, লিখো:', { inline_keyboard: [[
                    { text: '❌ Cancel', callback_data: homeData, style: 'danger' }]] });
                return { handled: true, action: 'apkdl-name-invalid' };
            }
            await send(`📱 *${q}* খুঁজতাছি...`, { inline_keyboard: [[
                { text: '❌ Cancel', callback_data: homeData, style: 'danger' }]] }, { rich: true });
            let r = null;
            try { r = await apkLib.searchApk(q); } catch { r = null; }
            if (!r) {
                pendingInput = { kind: 'apk-name' };
                await send(`❌ *${q}* নামে কোনো APK পাওয়া যায়নি।\nনামটা ঠিক করে আবার লিখো:`,
                    { inline_keyboard: [[{ text: '❌ Cancel', callback_data: homeData, style: 'danger' }]] },
                    { rich: true });
                return { handled: true, action: 'apkdl-not-found' };
            }
            pendingInput = { kind: 'apk-pick', apkResult: r };
            return { handled: true, action: await handleAction('apkdl:pick') };
        }
        if (kind === 'custnote-add' || kind === 'shadow-add') {
            const f12 = require('./features1215');
            const homeData = activeSubSlot ? 'subctx:' + activeSubSlot + ':menu' : 'menu';
            const m = text.trim().match(/^\+?(\d[\d\s-]{8,}\d)\s*([\s\S]*)$/);
            if (!m) { pendingInput = { kind }; await send('❌ Number ঠিক করে লিখো:', { inline_keyboard: [[{ text: '❌ Cancel', callback_data: kind === 'custnote-add' ? 'custnotes' : 'shadowadmin', style: 'danger' }]] }); return { handled: true, action: kind + '-invalid' }; }
            const jid = m[1].replace(/\D/g, '') + '@s.whatsapp.net';
            if (kind === 'custnote-add') {
                // ধাপে ধাপে (Msk): আগে number, তারপর note। পুরানো একলাইন
                // (number + note একসাথে) দিলেও চলবে।
                if (!m[2].trim()) {
                    pendingInput = { kind: 'custnote-add-note', custJid: jid };
                    await send('📝 ধাপ 2/2 — এবার note-এর লেখাটা লিখো:\nযেমন: 100MB কিনছে #vip', { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'custnotes', style: 'danger' }]] }, { rich: true });
                    return { handled: true, action: 'custnote-note-prompt' };
                }
                const tagM = m[2].match(/#(\S+)/);
                withActiveBotScope(() => f12.setNote(jid, 'Customer', m[2].trim(), tagM ? tagM[1] : ''));
                pendingInput = null;
                await send('📝 Note save হয়েছে ✅\nCustomer message দিলেই card আসবে।', { inline_keyboard: [[{ text: '📝 Customer Note', callback_data: 'custnotes', style: 'primary' }, { text: '🏠 Main Menu', callback_data: homeData }]] }, { rich: true });
                return { handled: true, action: 'custnote-added' };
            }
            withActiveBotScope(() => f12.addShadow(jid, 'Shadow Admin'));
            pendingInput = null;
            await send('👤 Shadow Admin add হয়েছে ✅\nওর kick/delete-এ তোমার approval লাগবে।', { inline_keyboard: [[{ text: '👤 Shadow Admin', callback_data: 'shadowadmin', style: 'primary' }, { text: '🏠 Main Menu', callback_data: homeData }]] }, { rich: true });
            return { handled: true, action: 'shadow-added' };
        }

        if (kind === 'custnote-add-note') {
            const f12 = require('./features1215');
            const homeData = activeSubSlot ? 'subctx:' + activeSubSlot + ':menu' : 'menu';
            const note = text.trim();
            if (!note) { pendingInput = pendingAll; await send('❌ Note-এর লেখাটা দাও:', { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'custnotes', style: 'danger' }]] }); return { handled: true, action: 'custnote-note-empty' }; }
            const tagM = note.match(/#(\S+)/);
            withActiveBotScope(() => f12.setNote(pendingAll.custJid, 'Customer', note, tagM ? tagM[1] : ''));
            pendingInput = null;
            await send('📝 Note save হয়েছে ✅\nCustomer message দিলেই card আসবে।', { inline_keyboard: [[{ text: '📝 Customer Note', callback_data: 'custnotes', style: 'primary' }, { text: '🏠 Main Menu', callback_data: homeData }]] }, { rich: true });
            return { handled: true, action: 'custnote-added' };
        }

        if (kind.startsWith('shop-item-add-') || kind.startsWith('shop-item-edit-')) {
            // ধাপে ধাপে (Msk 2026-12-15): নাম -> দাম -> Time (মাস/দিন/ঘণ্টা) -> details (Skip আছে)।
            // আগের একলাইন নাম | দাম | details format-ও নামের ধাপে দিলে চলবে।
            const shop = require('./shop');
            const homeData = activeSubSlot ? 'subctx:' + activeSubSlot + ':menu' : 'menu';
            const isAdd = kind.startsWith('shop-item-add-');
            const stage = kind.split('-').pop();
            const cancelKb = { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'shop:items', style: 'danger' }]] };
            const val = text.trim();
            if (stage === 'name') {
                if (!val) { pendingInput = pendingAll; await send('❌ Item-এর নাম খালি হবে না, নাম লিখো:', cancelKb); return { handled: true, action: kind + '-invalid' }; }
                if (val.includes('|')) {
                    const it = withActiveBotScope(() => isAdd ? shop.addItem(val) : shop.editItem(pendingAll.shopIndex, val));
                    pendingInput = null;
                    await send(it ? `🛒 Item ${isAdd ? 'add' : 'বদলানো'} হয়েছে ✅\n• ${it.name} — ${it.price} টাকা${it.duration ? ' • ⏰ ' + it.duration : ''}` : '❌ হয়নি — নামটা আবার দাও।',
                        { inline_keyboard: [[{ text: '⬅️ Back — Catalog Item', callback_data: 'shop:items', style: 'primary' }, { text: '🏠 Main Menu', callback_data: homeData }]] }, { rich: true });
                    return { handled: true, action: kind + '-oneline-done' };
                }
                pendingInput = { kind: isAdd ? 'shop-item-add-price' : 'shop-item-edit-price', shopIndex: pendingAll.shopIndex, shopName: val.slice(0, 120) };
                await send(`🛒 ${isAdd ? 'Catalog Item Add' : 'Catalog Item Edit'} — ধাপ 2/4\n\n• নাম: ${val.slice(0, 120)}\n\n💰 দাম কত টাকা? শুধু number লিখো (যেমন 100):`, cancelKb, { rich: true });
                return { handled: true, action: kind + '-price-prompt' };
            }
            if (stage === 'price') {
                const price = Number(val.replace(/[০-৯]/g, d => '০১২৩৪৫৬৭৮৯'.indexOf(d)).replace(/[^0-9.]/g, ''));
                if (!Number.isFinite(price) || price < 0 || price > 1e7 || !/\d/.test(val)) {
                    pendingInput = pendingAll;
                    await send('❌ দামটা number-এ দাও, যেমন 100:', cancelKb);
                    return { handled: true, action: kind + '-invalid' };
                }
                pendingInput = { kind: isAdd ? 'shop-item-add-time' : 'shop-item-edit-time', shopIndex: pendingAll.shopIndex, shopName: pendingAll.shopName, shopPrice: price };
                await send(`🛒 ${isAdd ? 'Catalog Item Add' : 'Catalog Item Edit'} — ধাপ 3/4\n\n• নাম: ${pendingAll.shopName}\n• দাম: ${price} টাকা\n\n⏰ Time কত? কয় মাস/দিন/ঘণ্টা/মিনিট লিখো — যেমন 1 মাস, 7 দিন, 12 ঘণ্টা, 30 মিনিট (না থাকলে Skip চাপো):`,
                    { inline_keyboard: [[{ text: '⏭️ Skip', callback_data: 'shop:item:skiptime', style: 'primary' }, { text: '❌ Cancel', callback_data: 'shop:items', style: 'danger' }]] }, { rich: true });
                return { handled: true, action: kind + '-time-prompt' };
            }
            if (stage === 'time') {
                const duration = /^(skip|বাদ দাও|নাই)$/i.test(val) ? '' : shop.parseDuration(val);
                if (val && !duration && !/^(skip|বাদ দাও|নাই)$/i.test(val)) {
                    pendingInput = pendingAll;
                    await send('❌ Time এমনভাবে লিখো: 1 মাস / 7 দিন / 12 ঘণ্টা — না থাকলে Skip চাপো:',
                        { inline_keyboard: [[{ text: '⏭️ Skip', callback_data: 'shop:item:skiptime', style: 'primary' }, { text: '❌ Cancel', callback_data: 'shop:items', style: 'danger' }]] });
                    return { handled: true, action: kind + '-invalid' };
                }
                pendingInput = { kind: isAdd ? 'shop-item-add-desc' : 'shop-item-edit-desc', shopIndex: pendingAll.shopIndex, shopName: pendingAll.shopName, shopPrice: pendingAll.shopPrice, shopDuration: duration };
                await send(`🛒 ${isAdd ? 'Catalog Item Add' : 'Catalog Item Edit'} — ধাপ 4/4\n\n• নাম: ${pendingAll.shopName}\n• দাম: ${pendingAll.shopPrice} টাকা${duration ? '\n• ⏰ Time: ' + duration : ''}\n\n📝 Details লিখো (না থাকলে Skip চাপো):`,
                    { inline_keyboard: [[{ text: '⏭️ Skip', callback_data: 'shop:item:skipdesc', style: 'primary' }, { text: '❌ Cancel', callback_data: 'shop:items', style: 'danger' }]] }, { rich: true });
                return { handled: true, action: kind + '-desc-prompt' };
            }
            const desc = /^(skip|বাদ দাও|নাই)$/i.test(val) ? '' : val.slice(0, 300);
            const full = `${pendingAll.shopName} | ${pendingAll.shopPrice} | ${pendingAll.shopDuration || '-'}${desc ? ' | ' + desc : ''}`;
            const it = withActiveBotScope(() => isAdd ? shop.addItem(full) : shop.editItem(pendingAll.shopIndex, full));
            pendingInput = null;
            await send(it ? `🛒 Item ${isAdd ? 'add' : 'বদলানো'} হয়েছে ✅\n• ${it.name} — ${it.price} টাকা${it.duration ? ' • ⏰ ' + it.duration : ''}${it.desc ? '\n• ' + it.desc : ''}` : '❌ Item save হয়নি।',
                { inline_keyboard: [[{ text: '⬅️ Back — Catalog Item', callback_data: 'shop:items', style: 'primary' }, { text: '🏠 Main Menu', callback_data: homeData }]] }, { rich: true });
            return { handled: true, action: kind + '-done' };
        }


        if (kind === 'shop-item-image-url') {
            const shop = require('./shop');
            const homeData = activeSubSlot ? 'subctx:' + activeSubSlot + ':menu' : 'menu';
            const url = text.trim();
            try {
                const u = new URL(url);
                if (!/^https?:$/.test(u.protocol)) throw new Error('http/https URL দাও');
                if (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[::1\])/.test(u.hostname)) throw new Error('এই URL চলবে না');
                const res = await fetchImpl(url, { signal: AbortSignal.timeout(30000), redirect: 'follow' });
                if (!res.ok) throw new Error('URL থেকে ছবি আসেনি (' + res.status + ')');
                const mime = String(res.headers?.get?.('content-type') || '').split(';')[0].trim();
                if (!mime.startsWith('image/')) throw new Error('URL-টা ছবির না');
                const buffer = Buffer.from(await res.arrayBuffer());
                if (!buffer.length || buffer.length > 10 * 1024 * 1024) throw new Error('ছবি 10 MB-এর বেশি বা খালি');
                const isImg = (buffer[0] === 0xff && buffer[1] === 0xd8) || buffer[0] === 0x89
                    || buffer.toString('ascii', 0, 4) === 'RIFF' || buffer.toString('ascii', 0, 3) === 'GIF';
                if (!isImg) throw new Error('URL-এর file ছবি না');
                const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : mime.includes('gif') ? 'gif' : 'jpg';
                const savedImg = withActiveBotScope(() => shop.saveBizImage(buffer, 'catalog.' + ext, mime));
                if (!savedImg) throw new Error('ছবি save হয়নি');
                const item = withActiveBotScope(() => shop.setItemBizImage(pendingAll.shopIndex, savedImg));
                pendingInput = null;
                const allImg = withActiveBotScope(() => shop.listItems(true).every(i => i.bizImage));
                await send(`🖼️ URL থেকে ছবি set হয়েছে ✅ — ${item ? item.name : 'Item'}\n${allImg ? 'সব item-এ ছবি আছে — WhatsApp catalog এখন carousel হবে।' : 'বাকি item-গুলোতেও ছবি দিলে পুরো catalog carousel হবে; ততদিন আগের list catalog যাবে।'}`,
                    { inline_keyboard: [[{ text: '🛒 Catalog Item', callback_data: 'shop:items', style: 'success' }, { text: '🏠 Main Menu', callback_data: homeData }]] }, { rich: true });
                return { handled: true, action: 'shop-item-image-url-set' };
            } catch (e) {
                pendingInput = pendingAll;
                await send('❌ ছবি set হয়নি: ' + e.message + '\nআবার সরাসরি image URL দাও, অথবা Cancel চাপো।',
                    { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'shop:item:image:' + pendingAll.shopIndex, style: 'danger' }]] }, { rich: true });
                return { handled: true, action: 'shop-item-image-url-failed' };
            }
        }
        if (kind === 'shop-item-image') {
            pendingInput = pendingAll;
            await send('🖼️ লেখা না, item-এর ছবিটা photo হিসেবে পাঠাও।',
                { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'shop:item:image:' + pendingAll.shopIndex, style: 'danger' }]] }, { rich: true });
            return { handled: true, action: 'shop-item-image-needs-photo' };
        }
        if (kind === 'shop-biz-image') {
            pendingInput = pendingAll;
            await send('🖼️ লেখা না, item-এর ছবিটা পাঠাও — set হয়েই sync হবে।',
                { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'shop:biz', style: 'danger' }]] }, { rich: true });
            return { handled: true, action: 'shop-biz-image-needs-photo' };
        }
        if (kind === 'shop-delivery' || kind === 'shop-item-delivery') {
            const shop = require('./shop');
            const homeData = activeSubSlot ? 'subctx:' + activeSubSlot + ':menu' : 'menu';
            const val = text.trim();
            if (!val) { pendingInput = pendingAll; await send('❌ Delivery text/link লিখো, অথবা file/media পাঠাও, না হইলে Skip চাপো:', { inline_keyboard: [[{ text: '⏭️ Skip', callback_data: kind === 'shop-delivery' ? 'shop:deliveryskip:' + pendingAll.shopOrderId : 'shop:item:deliveryclear:' + pendingAll.shopIndex, style: 'primary' }]] }); return { handled: true, action: kind + '-invalid' }; }
            pendingInput = null;
            if (kind === 'shop-item-delivery') {
                const item = withActiveBotScope(() => shop.setItemDelivery(pendingAll.shopIndex, { kind: 'text', text: val }));
                await send(`📦 Delivery set হয়েছে ✅ — ${item ? item.name : 'Item'}\nPaid হইলেই auto buyer-এর কাছে যাবে।`,
                    { inline_keyboard: [[{ text: '⬅️ Back — Catalog Item', callback_data: 'shop:items', style: 'primary' }, { text: '🏠 Main Menu', callback_data: homeData }]] }, { rich: true });
                return { handled: true, action: 'shop-item-delivery-text' };
            }
            const order = withActiveBotScope(() => shop.getOrder(pendingAll.shopOrderId));
            const sock = order?.slot ? require('./subBots').getSubBotSocket(order.slot) : deps.getSock?.();
            if (!order || !sock) { await send('❌ Delivery হয়নি — order/WhatsApp পাওয়া যায়নি।', { inline_keyboard: [[{ text: '🧾 Order Book', callback_data: 'shop:orders', style: 'primary' }]] }); return { handled: true, action: 'shop-delivery-failed' }; }
            const r = await withActiveBotScope(() => require('../commands/shop').deliverOrder(sock, order, { kind: 'text', text: val }));
            await send('📦 Delivery গেছে ✅\n\n' + shop.orderTelegramText(r.order), shop.orderKeyboard(r.order), { rich: true });
            return { handled: true, action: 'shop-delivery-text' };
        }
        if (kind.startsWith('shop-orderbtn-')) {
            const shop = require('./shop');
            const homeData = activeSubSlot ? 'subctx:' + activeSubSlot + ':menu' : 'menu';
            const val = text.trim();
            const cancelKb = { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'shop:orderbtn', style: 'danger' }]] };
            const doneKb = { inline_keyboard: [[{ text: '🔘 Order Button', callback_data: 'shop:orderbtn', style: 'primary' }, { text: '🏠 Main Menu', callback_data: homeData }]] };
            if (!val) { pendingInput = pendingAll; await send('❌ খালি হবে না, আবার লিখো:', cancelKb); return { handled: true, action: kind + '-invalid' }; }
            const d = pendingAll;
            if (kind === 'shop-orderbtn-add-text') {
                const t = val.slice(0, 40);
                if (withActiveBotScope(() => shop.listOrderButtons()).some(b => b.text.toLowerCase() === t.toLowerCase())) {
                    pendingInput = pendingAll;
                    await send('⚠️ এই text-এর button আগেই আছে।', cancelKb, { rich: true });
                    return { handled: true, action: 'shop-orderbtn-duplicate' };
                }
                pendingInput = { kind: 'shop-orderbtn-add-value', shopBtnType: d.shopBtnType, shopBtnText: t };
                await send(d.shopBtnType === 'link'
                    ? `🔗 \"${t}\" button-এ tap করলে কোন link খুলবে, ওইটা লিখো:`
                    : `↩️ \"${t}\" button-এ tap করলে কোন লেখা reply যাবে, ওইটা লিখো:`, cancelKb, { rich: true });
                return { handled: true, action: kind + '-done' };
            }
            if (kind === 'shop-orderbtn-edit-text' &&
                withActiveBotScope(() => shop.listOrderButtons()).some((b, n) => n !== d.shopIndex && b.text.toLowerCase() === val.slice(0, 40).toLowerCase())) {
                pendingInput = pendingAll;
                await send('⚠️ এই text-এর button আগেই আছে।', cancelKb, { rich: true });
                return { handled: true, action: 'shop-orderbtn-duplicate' };
            }
            pendingInput = null;
            const b = withActiveBotScope(() => kind === 'shop-orderbtn-add-value'
                ? shop.addOrderButton(d.shopBtnType, d.shopBtnText, val)
                : kind === 'shop-orderbtn-edit-text'
                    ? shop.editOrderButton(d.shopIndex, { text: val })
                    : shop.editOrderButton(d.shopIndex, { value: val }));
            await send(b
                ? `✅ Order Button ${kind === 'shop-orderbtn-add-value' ? 'add' : 'update'} হয়েছে — 🛒 Catalog\n${b.type === 'link' ? '🔗' : '↩️'} ${b.text} — ${b.on === false ? 'OFF ❌' : 'ON ✅'}\n${String(b.value).slice(0, 80)}\n\nOrder card-এর ভিতরে এই button থাকবে।`
                : (kind === 'shop-orderbtn-add-value' && withActiveBotScope(() => shop.listOrderButtons()).length >= 6
                    ? '❌ Order Button list full (6টা)। আগে একটা delete করো।'
                    : '❌ Save হয়নি — link হইলে https:// সহ ঠিক link দাও।'),
                doneKb, { rich: true });
            return { handled: true, action: kind + '-done' };
        }
        if (kind.startsWith('shop-copybtn-')) {
            // Group Button System-er motoi flow (Msk 2026-12-16):
            // text -> copy text, Text/Copy Text alada ek-input edit.
            const shop = require('./shop');
            const homeData = activeSubSlot ? 'subctx:' + activeSubSlot + ':menu' : 'menu';
            const val = text.trim();
            const cancelKb = { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'shop:copybtn', style: 'danger' }]] };
            const doneKb = { inline_keyboard: [[{ text: '📋 Copy Button', callback_data: 'shop:copybtn', style: 'primary' }, { text: '🏠 Main Menu', callback_data: homeData }]] };
            if (!val) { pendingInput = pendingAll; await send('❌ খালি হবে না, আবার লিখো:', cancelKb); return { handled: true, action: kind + '-invalid' }; }
            if (kind === 'shop-copybtn-add-text') {
                const t = val.slice(0, 40);
                if (withActiveBotScope(() => shop.listCopyButtons()).some(b => b.text.toLowerCase() === t.toLowerCase())) {
                    pendingInput = pendingAll;
                    await send('⚠️ Catalog-এ এই text-এর entry আগেই আছে.', cancelKb, { rich: true });
                    return { handled: true, action: 'shop-copybtn-duplicate' };
                }
                pendingInput = { kind: 'shop-copybtn-add-copy', shopBtnText: t };
                await send(`📋 "${t}" button-এ tap করলে কোন text copy হবে, ওইটা লিখো:`, cancelKb, { rich: true });
                return { handled: true, action: kind + '-done' };
            }
            const d = pendingAll;
            if (kind === 'shop-copybtn-edit-text') {
                const t = val.slice(0, 40);
                if (withActiveBotScope(() => shop.listCopyButtons()).some((b, n) => n !== d.shopIndex && b.text.toLowerCase() === t.toLowerCase())) {
                    pendingInput = pendingAll;
                    await send('⚠️ Catalog-এ এই text-এর entry আগেই আছে.', cancelKb, { rich: true });
                    return { handled: true, action: 'shop-copybtn-duplicate' };
                }
            }
            pendingInput = null;
            const b = withActiveBotScope(() => kind === 'shop-copybtn-add-copy'
                ? shop.addCopyButton(d.shopBtnText, val)
                : kind === 'shop-copybtn-edit-text'
                    ? shop.editCopyButton(d.shopIndex, { text: val })
                    : shop.editCopyButton(d.shopIndex, { copy: val }));
            await send(b
                ? (kind === 'shop-copybtn-add-copy'
                    ? `✅ Copy Button add হয়েছে — 🛒 Catalog\n📋 ${b.text} — ON ✅\n\nTap করলেই copy text-টা copy হবে। Order card-এ এই button থাকবে।`
                    : `✅ Button update হয়েছে — 🛒 Catalog\n📋 ${b.text} — ${b.on === false ? 'OFF ❌' : 'ON ✅'}\n📋 Copy: ${String(b.copy).slice(0, 80)}`)
                : (kind === 'shop-copybtn-add-copy' && withActiveBotScope(() => shop.listCopyButtons()).length >= 6
                    ? '❌ Copy Button list full (6টা)। আগে একটা delete করো।'
                    : '❌ Copy Button save হয়নি।'),
                doneKb, { rich: true });
            return { handled: true, action: kind + '-done' };
        }
        if (kind === 'shop-trigger-add' || kind === 'shop-trigger-edit' || kind === 'shop-payinfo') {
            const shop = require('./shop');
            const homeData = activeSubSlot ? 'subctx:' + activeSubSlot + ':menu' : 'menu';
            const val = text.trim();
            if (!val) { pendingInput = { kind, shopIndex: pendingInput?.shopIndex }; await send('❌ খালি হবে না, আবার লিখো:', { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'shop', style: 'danger' }]] }); return { handled: true, action: kind + '-invalid' }; }
            const idx = pendingInput?.shopIndex;
            pendingInput = null;
            let msg = '✅ Save হয়েছে।';
            if (kind === 'shop-trigger-add') { const w = withActiveBotScope(() => shop.addTrigger(val)); msg = `🔤 Trigger add হয়েছে ✅\n*${w}* লিখলেই catalog আসবে।`; }
            if (kind === 'shop-trigger-edit') { const w = withActiveBotScope(() => shop.editTrigger(idx, val)); msg = w ? `🔤 Trigger বদলাইছে ✅\n*${w}*` : '❌ Trigger বদলানো যায়নি।'; }
            if (kind === 'shop-payinfo') { const saved = withActiveBotScope(() => shop.setPayInfo(val)); msg = '💳 Payment নিয়ম save হয়েছে ✅\n\n' + saved; }
            await send(msg, { inline_keyboard: [[{ text: '🛒 Catalog / Order', callback_data: 'shop', style: 'primary' }, { text: '🏠 Main Menu', callback_data: homeData }]] }, { rich: true });
            return { handled: true, action: kind + '-done' };
        }
        if (kind === 'postsajano-text' || kind === 'logdoctor-text' ||
            kind === 'srvstatus-name' || kind === 'srvstatus-target' ||
            kind === 'learn-q' || kind === 'learn-a') {
            const f45 = require('./features451117');
            const homeData = activeSubSlot ? 'subctx:' + activeSubSlot + ':menu' : 'menu';
            const kb45 = (rows) => ({ inline_keyboard: rows });
            if (kind === 'postsajano-text') {
                const raw = text.trim().slice(0, 3000);
                if (!raw) { pendingInput = { kind }; await send('❌ লেখা খালি হবে না, post-এর লেখাটা পাঠাও:', kb45([[{ text: '❌ Cancel', callback_data: homeData, style: 'danger' }]])); return { handled: true, action: 'postsajano-empty' }; }
                await send('✨ Post সাজাইতাছি...', kb45([[{ text: '❌ Cancel', callback_data: 'postsajano:cancel', style: 'danger' }]]), { rich: true });
                const sajano = await withActiveBotScope(() => f45.sajanoPost(raw));
                pendingInput = { kind: 'postsajano-preview', sajanoText: sajano };
                await send('✨ Post Sajano — Preview\n\n' + sajano + '\n\n✅ ঠিক থাকলে Approve, তারপর group select করো।',
                    kb45([[{ text: '✅ Approve', callback_data: 'postsajano:approve', style: 'success' },
                        { text: '❌ Cancel', callback_data: 'postsajano:cancel', style: 'danger' }],
                        [{ text: '⬅️ Back', callback_data: 'postsajano' }, { text: '🏠 Main Menu', callback_data: homeData }]]), { rich: true });
                return { handled: true, action: 'postsajano-preview' };
            }
            if (kind === 'logdoctor-text') {
                const raw = text.trim().slice(0, 2500);
                if (!raw) { pendingInput = { kind }; await send('❌ Error-এর লেখাটা পাঠাও:', kb45([[{ text: '❌ Cancel', callback_data: homeData, style: 'danger' }]])); return { handled: true, action: 'logdoctor-empty' }; }
                await send((await f45.diagnoseLog(raw)).replace(/\*/g, ''),
                    kb45([[{ text: '🩺 আরেকটা Error', callback_data: 'logdoctor', style: 'primary' }],
                        [{ text: '⬅️ Back', callback_data: 'logdoctor' }, { text: '🏠 Main Menu', callback_data: homeData }]]), { rich: true });
                return { handled: true, action: 'logdoctor-done' };
            }
            if (kind === 'srvstatus-name') {
                const name = text.trim().slice(0, 60);
                if (!name) { pendingInput = { kind }; await send('❌ নাম খালি হবে না, server-এর নাম লিখো:', kb45([[{ text: '❌ Cancel', callback_data: 'srvstatus', style: 'danger' }]])); return { handled: true, action: 'srvstatus-name-invalid' }; }
                pendingInput = { kind: 'srvstatus-target', serverName: name };
                await send(`🖥️ ${name}\nএবার server-এর link বা host:port লিখো (যেমন https://example.com বা example.com:8080):`,
                    kb45([[{ text: '❌ Cancel', callback_data: 'srvstatus', style: 'danger' }]]), { rich: true });
                return { handled: true, action: 'srvstatus-target-prompt' };
            }
            if (kind === 'srvstatus-target') {
                const r = withActiveBotScope(() => f45.addServer(pendingAll.serverName, text.trim()));
                if (!r.ok) {
                    pendingInput = pendingAll;
                    await send(r.error === 'full' ? '❌ Server list full (20টা)। আগে একটা delete করো।'
                        : '❌ সঠিক public server link/host দাও (localhost/private IP চলবে না):',
                        kb45([[{ text: '❌ Cancel', callback_data: 'srvstatus', style: 'danger' }]]), { rich: true });
                    return { handled: true, action: 'srvstatus-target-invalid' };
                }
                pendingInput = null;
                await send('✅ Server add হয়েছে\n' + f45.serverStatusText(r.server)
                    + '\n\n🔄 Check button-এ এখনই অবস্থা দেখো। Down হইলে Telegram alert যাবে।',
                    kb45([[{ text: '🖥️ Server Status', callback_data: 'srvstatus', style: 'primary' },
                        { text: '🏠 Main Menu', callback_data: homeData }]]), { rich: true });
                return { handled: true, action: 'srvstatus-added' };
            }
            if (kind === 'learn-q') {
                const q = text.trim().slice(0, 500);
                if (!q) { pendingInput = { kind }; await send('❌ প্রশ্ন খালি হবে না, লিখো:', kb45([[{ text: '❌ Cancel', callback_data: 'learn', style: 'danger' }]])); return { handled: true, action: 'learn-q-invalid' }; }
                pendingInput = { kind: 'learn-a', learnQuestion: q };
                await send(`🧠 প্রশ্ন: ${q}\nএবার সঠিক উত্তরটা লিখো:`,
                    kb45([[{ text: '❌ Cancel', callback_data: 'learn', style: 'danger' }]]), { rich: true });
                return { handled: true, action: 'learn-a-prompt' };
            }
            if (kind === 'learn-a') {
                const a = text.trim().slice(0, 1500);
                if (!a) { pendingInput = pendingAll; await send('❌ উত্তর খালি হবে না, সঠিকটা লিখো:', kb45([[{ text: '❌ Cancel', callback_data: 'learn', style: 'danger' }]])); return { handled: true, action: 'learn-a-invalid' }; }
                withActiveBotScope(() => f45.addCorrection(pendingAll.learnQuestion, a, ''));
                pendingInput = null;
                await send('🧠 শিখে রাখলাম ✅\nপরেরবার একই প্রশ্নে এই সঠিক উত্তরটাই যাবে।',
                    kb45([[{ text: '🧠 ভুল থেকে শেখে', callback_data: 'learn', style: 'primary' },
                        { text: '🏠 Main Menu', callback_data: homeData }]]), { rich: true });
                return { handled: true, action: 'learn-added' };
            }
        }
        if (kind === 'chanwa-wm-text') return withActiveBotScope(async () => {
            const gf = require('./groupFeatures5');
            const c = gf.setCfg(pendingAll.groupJid, c => { c.wm.text = text.trim().slice(0, 40) || c.wm.text; });
            await send(`✅ Watermark text এখন: ${c.wm.text}`, { inline_keyboard: [[{ text: '⚙️ Duplicate / Watermark', callback_data: 'chanwa:set' }]] }, { rich: true });
            return { handled: true, action: 'chanwa-wm-text-set' };
        });
        if (kind.startsWith('chanwa-btn-')) return withActiveBotScope(async () => {
            const cw = require('./channelToWhatsApp');
            const scope = pendingAll.mappingId || '';
            const scopeCb = scope ? 'chanwa:btnmap:' + scope : 'chanwa:btnglobal';
            const mapping = scope ? cw.listMappings().find(m => m.id === scope) : null;
            const scopeLabel = scope ? `👥 ${mapping?.groupName || 'Group'}` : '🌍 Global';
            const btnKb = { inline_keyboard: [[{ text: '🔘 Button System', callback_data: scopeCb }],
                [{ text: '❌ Cancel', callback_data: scopeCb, style: 'danger' }]] };
            const errText = (e) => e === 'duplicate' ? '⚠️ এই scope-এ এই text-এর entry আগেই আছে.'
                : e === 'copy' ? '❌ Copy text খালি হবে না, সর্বোচ্চ 4000 character.'
                : e === 'url' ? '❌ সঠিক link দাও (https:// দিয়ে শুরু).'
                : e === 'mapping' ? '⚠️ Mapping আর নাই, Button System থেকে আবার বাছো.'
                : '❌ Text খালি হবে না, সর্বোচ্চ 40 character.';
            if (kind === 'chanwa-btn-add-text') {
                const t = cw.validButtonText(text);
                if (!t) { pendingInput = { kind, mappingId: scope }; await send(errText('text'), btnKb); return { handled: true, action: 'chanwa-btn-text-invalid' }; }
                if (cw.listButtons(undefined, scope).some(b => b.text.toLowerCase() === t.toLowerCase())) {
                    pendingInput = { kind, mappingId: scope }; await send(errText('duplicate'), btnKb);
                    return { handled: true, action: 'chanwa-btn-duplicate' };
                }
                pendingInput = { kind: 'chanwa-btn-add-link', text: t, mappingId: scope };
                await send(`🔗 "${t}" button-এ tap করলে কোন link খুলবে, ওইটা লিখো:`, btnKb);
                return { handled: true, action: 'chanwa-btn-add-link-prompt' };
            }
            if (kind === 'chanwa-btn-add-link') {
                const r = cw.addButton({ text: pendingAll.text, url: text, mappingId: scope });
                if (!r.ok) { pendingInput = { kind, text: pendingAll.text, mappingId: scope }; await send(errText(r.error), btnKb); return { handled: true, action: 'chanwa-btn-add-invalid' }; }
                await send(`✅ Button add হয়েছে — ${scopeLabel}\n🔘 ${r.entry.text} — ON ✅\n🔗 ${r.entry.url}\n\nএখন channel post-এ "${r.entry.text}" থাকলেই ${scope ? 'এই group-এর' : 'সব group-এর'} WhatsApp post-এর নিচে এই button আসবে.`, btnKb, { rich: true });
                return { handled: true, action: 'chanwa-btn-added' };
            }
            if (kind === 'chanwa-btn-addcopy-text') {
                const t = cw.validButtonText(text);
                if (!t) { pendingInput = { kind, mappingId: scope }; await send(errText('text'), btnKb); return { handled: true, action: 'chanwa-btn-text-invalid' }; }
                if (cw.listButtons(undefined, scope).some(b => b.text.toLowerCase() === t.toLowerCase())) {
                    pendingInput = { kind, mappingId: scope }; await send(errText('duplicate'), btnKb);
                    return { handled: true, action: 'chanwa-btn-duplicate' };
                }
                pendingInput = { kind: 'chanwa-btn-addcopy-copy', text: t, mappingId: scope };
                await send(`📋 "${t}" button-এ tap করলে কোন text copy হবে, ওইটা লিখো:`, btnKb);
                return { handled: true, action: 'chanwa-btn-addcopy-copy-prompt' };
            }
            if (kind === 'chanwa-btn-addcopy-copy') {
                const r = cw.addButton({ text: pendingAll.text, type: 'copy', copyText: text, mappingId: scope });
                if (!r.ok) { pendingInput = { kind, text: pendingAll.text, mappingId: scope }; await send(errText(r.error), btnKb); return { handled: true, action: 'chanwa-btn-addcopy-invalid' }; }
                await send(`✅ Copy Button add হয়েছে — ${scopeLabel}\n📋 ${r.entry.text} — ON ✅\n\nTap করলেই copy text-টা copy হবে। ${scope ? 'এই group-এর সব post-এই থাকবে।' : 'Post-এ ওই text থাকলে সব group-এ আসবে।'}`, btnKb, { rich: true });
                return { handled: true, action: 'chanwa-btn-copy-added' };
            }
            if (kind === 'chanwa-btn-edit-text' || kind === 'chanwa-btn-edit-link' || kind === 'chanwa-btn-edit-copy') {
                const patch = kind.endsWith('copy') ? { copyText: text } : kind.endsWith('text') ? { text } : { url: text };
                const r = cw.updateButton(pendingAll.id, patch);
                if (!r.ok) { pendingInput = { kind, id: pendingAll.id, mappingId: scope }; await send(errText(r.error), btnKb); return { handled: true, action: 'chanwa-btn-edit-invalid' }; }
                await send(`✅ Button update হয়েছে — ${scopeLabel}\n🔘 ${r.entry.text} — ${r.entry.enabled ? 'ON ✅' : 'OFF ❌'}\n${cw.isCopyButton(r.entry) ? '📋 Copy: ' + String(r.entry.copyText).slice(0, 80) : '🔗 ' + r.entry.url}`, btnKb, { rich: true });
                return { handled: true, action: 'chanwa-btn-edited' };
            }
        });
        if (kind.startsWith('x-')) { const r = await withActiveBotScope(() => handleExtraText(kind, text, pendingAll)); if (r) return { handled: true, action: r }; }
        if (kind === 'pick-search') {
            const pk = pendingAll.pickKind || 'subbot-number';
            const titles = { addowner:'👑 কোন user-ke Owner banaba?', addsudo:'🛡️ কোন user-ke Sudo banaba?', block:'🚫 কোন user-ke block করবা?', 'subbot-number':'🤖 কোন number দিয়ে Sub-Bot pair করবা?' };
            return { handled: true, action: await userPicker(pk, titles[pk] || '👤 User select করো', { query: text, refresh: false }) };
        }
        if (kind === 'custbtn-input') {
            const draft = pendingAll.draft;
            if (!draft) { await send('❌ Message context expire হয়েছে, আবার message লিখে পাঠাও।', mainKeyboard()); return { handled: true, action: 'custbtn-expired' }; }
            const step = pendingAll.step;
            if (step === 'link-text' || step === 'copy-text') {
                const btnText = text.trim().slice(0, 40);
                if (!btnText) { pendingInput = pendingAll; await send('❌ Button-এর লেখা খালি হবে না, লিখো:', { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'custbtn:back', style: 'danger' }]] }); return { handled: true, action: 'custbtn-text-empty' }; }
                pendingInput = { kind: 'custbtn-input', step: step === 'link-text' ? 'link-url' : 'copy-value', draft, btnText };
                await send(step === 'link-text'
                    ? `🔗 “${escHtml(btnText)}” — এখন link-টা পাঠাও:\nযেমন: https://example.com`
                    : `📋 “${escHtml(btnText)}” — এখন copy হওয়ার text-টা পাঠাও:\nযেমন: 01XXXXXXXXX`,
                    { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'custbtn:back', style: 'danger' }]] });
                return { handled: true, action: 'custbtn-value-prompt' };
            }
            if (step === 'link-url' || step === 'copy-value') {
                const btn = custBtn.normalizeButton(step === 'link-url'
                    ? { text: pendingAll.btnText, url: text.trim() }
                    : { text: pendingAll.btnText, copyCode: text.trim() });
                if (!btn) {
                    pendingInput = pendingAll;
                    await send(step === 'link-url' ? '❌ Link ঠিক নাই — https:// দিয়ে শুরু হওয়া পুরো link পাঠাও:' : '❌ Copy text খালি হবে না, পাঠাও:',
                        { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'custbtn:back', style: 'danger' }]] });
                    return { handled: true, action: 'custbtn-value-invalid' };
                }
                draft.buttons = [...(draft.buttons || []), btn].slice(0, custBtn.MAX_BUTTONS);
                return { handled: true, action: await custbtnScreen(draft, `✅ Button যোগ হয়েছে: ${custBtn.buttonLabel(btn)}`) };
            }
            if (step === 'set-name') {
                const r = custBtn.saveSet(activeSubSlot, text.trim(), draft.buttons);
                return { handled: true, action: await custbtnScreen(draft,
                    r.ok ? `💾 “${escHtml(text.trim().slice(0, 40))}” নামে set save হয়েছে। পরে “Save করা Button” থেকে বেছে নিতে পারবা।`
                         : '❌ ' + escHtml(r.error)) };
            }
            return { handled: true, action: await custbtnScreen(draft) };
        }
        if (kind === 'inbox-reply' || kind === 'inbox-chat-reply' || kind === 'inbox-msg-reply') {
            // Typed custom reply. Root causes of the old failure (Msk
            // 2026-12-13 06:26): (1) auto-added group chats are listed from
            // WhatsApp groups but may have no stored inbox thread yet, so
            // getChat(chatId) was null even though the chatId was known;
            // (2) right after a restart/deploy the WhatsApp socket can
            // still be reconnecting (getSock() null). Fix: send straight
            // to the remembered chatId when the thread/item expired, and
            // if WhatsApp is not connected yet, keep the pending reply so
            // retyping after reconnect works, with a clear message.
            const inbox = scopedInbox();
            const sock = deps.getSock?.();
            const body = text.slice(0, 3000);
            const chat = pendingChatId ? inbox.getChat(pendingChatId) : null;
            const item = kind === 'inbox-reply'
                ? (inbox.get(Number(pendingIndex)) || chat?.messages?.find(m => m.msgId === pendingMsgId) || null)
                : kind === 'inbox-msg-reply'
                    ? (chat?.messages?.find(m => m.msgId === pendingMsgId) || null)
                    : null;
            const targetChatId = item?.chatId || chat?.chatId || pendingChatId || null;
            if (!sock?.sendMessage) {
                pendingInput = pendingAll; // keep context; retype once connected
                await send('⏳ WhatsApp এখনো connected হয়নি (bot restart/reconnect হইতেছে)। একটু পরে একই reply-টা আবার লিখে পাঠাও, chat context ধরে রাখছি।', { inline_keyboard: [[{ text: '📥 Chat List', callback_data: 'inbox' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                return { handled: true, action: 'inbox-reply-waiting-wa' };
            }
            if (!targetChatId) {
                await send('❌ কোন chat-এ reply যাবে বুঝতে পারি নাই (context expire)। 📥 Chat List থেকে chat-টা আবার open করে reply দাও।', { inline_keyboard: [[{ text: '📥 Chat List', callback_data: 'inbox' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                return { handled: true, action: 'inbox-reply-no-chat' };
            }
            // Customize button dhap (Msk 2026-12-17): pathanor age
            // preview — button chara ba link/copy button shoho.
            return { handled: true, action: await custbtnScreen({
                flow: 'chat', chatId: targetChatId, text: body, buttons: [], backCb: 'inbox',
                quoteKey: item ? { remoteJid: targetChatId, id: item.msgId, fromMe: Boolean(item.fromMe), ...(item.participant ? { participant: item.participant } : {}) } : null,
                quoteText: item?.text || '', quote: (item || pendingAll.quote) ? replyQuoteOf(item || pendingAll.quote) : null
            }) };
            try {
                await waPending('reply');
                let result;
                try {
                    result = item
                        ? await waSendVerified(sock, targetChatId, { text: body }, { quoted: { key: { remoteJid: targetChatId, id: item.msgId, fromMe: Boolean(item.fromMe), ...(item.participant ? { participant: item.participant } : {}) }, message: { conversation: item.text || '' } } })
                        : await waSendVerified(sock, targetChatId, { text: body });
                } catch (quotedErr) {
                    // Quoted original may be gone; plain send to same chat.
                    // Ack timeout/no-key must NOT retry (may already landed).
                    if (!item || quotedErr.code === 'WA_ACK_TIMEOUT' || quotedErr.code === 'WA_ACK_NO_KEY') throw quotedErr;
                    result = await waSendVerified(sock, targetChatId, { text: body });
                }
                try { inbox.record({ chatId: targetChatId, msgId: result.key.id, senderName: 'Me', isGroup: chat?.isGroup ?? String(targetChatId).endsWith('@g.us'), fromMe: true, text: body, quote: (item || pendingAll.quote) ? replyQuoteOf(item || pendingAll.quote) : null, time: Date.now() }); } catch {}
                await send(withReplyQuote('✅ WhatsApp confirm দিছে — reply পাঠানো হয়েছে।', item || pendingAll.quote), { inline_keyboard: [[{ text: '📥 Chat List', callback_data: 'inbox' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                return { handled: true, action: 'inbox-reply-sent' };
            } catch (e) {
                pendingInput = pendingAll;
                await send(withReplyQuote(`❌ Reply confirm হয়নি: ${e.message}`, item || pendingAll.quote, 'একই লেখাটা আবার পাঠাও:'), { inline_keyboard: [[{ text: '📥 Chat List', callback_data: 'inbox' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                return { handled: true, action: 'inbox-reply-failed' };
            }
        }
        if (kind === 'wa-send') {
            return { handled: true, action: await custbtnScreen({
                flow: 'chat', chatId: pendingChatId, text: text.slice(0, 3000), buttons: [], backCb: 'wa'
            }) };
        }
        if (kind.startsWith('wa-')) {
            const sock = deps.getSock?.();
            const inbox = scopedInbox();
            if (!sock) { await send('❌ WhatsApp connected না.', mainKeyboard()); return { handled: true, action: 'wa-failed' }; }
            try {
                if (kind === 'wa-status') await waSendConfirmed(sock, 'status@broadcast', { text: text.slice(0, 700), backgroundColor: '#25D366', font: 1 }, { broadcast: true }, 'status');
                else if (kind === 'wa-profile-name') await sock.updateProfileName(text.slice(0, 25));
                else if (kind === 'wa-profile-about') await sock.updateProfileStatus(text.slice(0, 139));
                else if (kind === 'wa-group-name') await sock.groupUpdateSubject(pendingChatId, text.slice(0, 100));
                else if (kind === 'wa-group-desc') await sock.groupUpdateDescription(pendingChatId, text.slice(0, 512));
                else if (kind === 'wa-send') {
                    const result = await waSendConfirmed(sock, pendingChatId, { text: text.slice(0, 3000) }, undefined, 'message');
                    try { inbox.record({ chatId: pendingChatId, msgId: result?.key?.id || ('tg-' + Date.now()), senderName: 'Me', isGroup: String(pendingChatId).endsWith('@g.us'), fromMe: true, text: text.slice(0, 3000), time: Date.now() }); } catch {}
                }
                await send(['wa-status', 'wa-send'].includes(kind) ? '✅ WhatsApp confirm দিছে — পাঠানো হয়েছে।' : '✅ হয়েছে.', { inline_keyboard: [[{ text: '📱 WA Control', callback_data: 'wa' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
                return { handled: true, action: kind + '-ok' };
            } catch (e) { pendingInput = pendingAll; await send(`❌ Confirm হয়নি: ${e.message}\nএকইটা আবার পাঠাও, context ধরে রাখছি।`, mainKeyboard()); return { handled: true, action: 'wa-failed' }; }
        }
        if (kind === 'subbot-rename') {
            const slot = pendingSlot;
            try {
                const subBots = deps.subBots || require('./subBots');
                const r = subBots.renameSubBot(slot, text);
                const b = subBots.listSubBots().find(x => x.slot === slot);
                await send(`✅ ${subLabel(slot)}-er নাম এখন: ${escHtml(r.name)}\n${b?.connected ? '✅ Connected' : 'Status: ' + escHtml(b?.status || 'unknown')}`, subManageKeyboard(slot));
                return { handled: true, action: 'subbot-renamed' };
            } catch (e) { await send(`❌ Rename failed: ${e.message}`, subManageKeyboard(slot)); return { handled: true, action: 'subbot-rename-failed' }; }
        }
        if (kind === 'subbot-repair-number') {
            const slot = pendingSlot;
            const digits = normalizeWhatsAppNumber(text);
            if (!digits || !isValidWhatsAppNumber(digits)) {
                pendingInput = { kind: 'subbot-repair-number', slot };
                await send(numberFormatHelp(text), cancelBack('menu'));
                return { handled: true, action: 'subbot-repair-invalid-number' };
            }
            const subBots = deps.subBots || require('./subBots');
            try {
                const gen = await pairingGenerate(centralLoadingText('Sub-bot Pairing Code', 20, '🔑', 'generate হচ্ছে...'), digits);
                const r = await subBots.pairSubBotWithNumber(slot, digits, gen);
                rememberSubPairMessage(r.slot, await send(`🔑 ${subLabel(r.slot)} Pairing Code (code-এ tap করলেই copy হবে):\n${pairingCodeText(r.code)}\n${pairingNumberLine(digits)}\n\nওই WhatsApp &gt; Linked Devices &gt; Link a Device &gt; code-ta দাও.\n⏳ Code-টা ২-৩ minute-এর মধ্যে দাও — expire হলে Resend চাপ দাও, পুরানো code আর কাজ করবে না.\nConnected হলে এই message-তাই edit হয়ে 🏠 home screen-এ চলে যাবে.`,
                    subPairKeyboard(r.slot, r.code, RESEND_COOLDOWN_MS / 1000)), digits, '', replyChatId, r.code);
                return { handled: true, action: 'subbot-repair-code-sent' };
            } catch (e) { await send(pairingFailureText(e, digits), pairingRetryKb(slot)); return { handled: true, action: 'subbot-repair-failed' }; }
        }
        if (kind === 'subbot-number') {
            const digits = normalizeWhatsAppNumber(text);
            let valid = !!digits && isValidWhatsAppNumber(digits);
            if (!valid) {
                pendingInput = { kind: 'subbot-number' };
                await send(numberFormatHelp(text), cancelBack('menu'));
                return { handled: true, action: 'subbot-invalid-number' };
            }
            const subBots = deps.subBots || require('./subBots');
            if (role !== 'main') {
                const ev = myUserLimit();
                if (!ev.canAdd) { await send(userLimitText(ev), homeKb()); return { handled: true, action: 'subbot-user-limit' }; }
            }
            let gen = null;
            try {
                gen = await pairingGenerate(centralLoadingText(role === 'main' ? 'Sub-bot Pairing Code' : 'তোমার Bot-এর Pairing Code', 20, '🔑', 'generate হচ্ছে...'), digits);
                const r = role === 'main' ? await subBots.addSubBot(digits, gen) : await pairOwnBot(digits, gen);
                if (!r) { await send('🚫 জায়গা খালি নাই — এখন নতুন Bot pair করা যাচ্ছে না. কিছুক্ষণ পরে আবার try করো.', homeKb()); return { handled: true, action: 'no-slot' }; }
                rememberSubPairMessage(r.slot, await send(`🔑 ${role === 'main' ? subLabel(r.slot) : 'তোমার Bot'} Pairing Code (code-এ tap করলেই copy হবে):\n${pairingCodeText(r.code)}\n${pairingNumberLine(digits)}${r.warning ? '\n' + escCode(r.warning) : ''}\n\nওই WhatsApp &gt; Settings &gt; Linked Devices &gt; Link a Device &gt; "Link with phone number" &gt; code-ta দাও.\n⏳ Code-টা ২-৩ minute-এর মধ্যে দাও — expire হলে Resend চাপ দাও, পুরানো code আর কাজ করবে না.\nConnected হলে এই message-তাই edit হয়ে 🏠 home screen-এ চলে যাবে.`,
subPairKeyboard(r.slot, r.code, RESEND_COOLDOWN_MS / 1000)), digits, '', replyChatId, r.code);
                return { handled: true, action: 'subbot-code-sent' };
            } catch (e) { await send(pairingFailureText(e, digits), pairingRetryKb(gen?.slot)); return { handled: true, action: 'subbot-add-failed' }; }
        }
        if (kind === 'pair-number') {
            let number = normalizeWhatsAppNumber(text);
            let valid = !!number && isValidWhatsAppNumber(number);
            if (!valid) {
                pendingInput = { kind: 'pair-number' };
                await send(numberFormatHelp(text), cancelBack('menu'));
                return { handled: true, action: 'pair-invalid-number' };
            }
            const action = await requestPairingForNumber(number, { explicitNumber: true });
            return { handled: true, action };
        }

        if (kind === 'temp-admin-add' || kind === 'sub-temp-add' || kind === 'temp-admin-duration' || kind === 'sub-temp-duration') {
            const tempAdmin = require('./tempAdmin');
            const slot = kind.startsWith('sub-temp') ? Number(pendingSlot) : null;
            const scope = slot ? 'sub-' + slot : 'main';
            const canManage = slot
                ? ((role === 'sub' && ownedSlots.includes(slot)) || (role === 'main' && isOwner))
                : (role === 'main' && isOwner);
            if (!canManage) { await send('🔒 Temporary Admin শুধু Bot Owner' + (slot ? ' আর এই Bot-এর মালিক' : '') + ' manage করতে পারবে।', homeKb()); return { handled: true, action: 'tempadmin-denied' }; }
            const listAction = slot ? 'subtemp:' + slot : 'tempadmin';
            const isDurationStep = kind.endsWith('duration');
            const durMatch = /(\d+(?:\.\d+)?)\s*(m|min|minute|minutes|h|hr|hour|hours|d|day|days|w|week|weeks|মিনিট|ঘণ্টা|দিন|সপ্তাহ)\s*$/i.exec(text.trim());
            const durationMs = durMatch ? tempAdmin.parseDuration(durMatch[0]) : 0;
            if (isDurationStep && !durationMs) {
                pendingInput = pendingAll;
                await send('❌ সময়টা ঠিকমতো দাও: 30m / 3h / 1d / 7d',
                    { inline_keyboard: [[{ text: '❌ Cancel', callback_data: listAction }]] });
                return { handled: true, action: 'tempadmin-duration-invalid' };
            }
            const identText = isDurationStep ? (pendingAll.tempIdent || '')
                : (durMatch ? text.slice(0, durMatch.index).trim() : text.trim());
            const ident2 = await parseTypedIdentity(identText);
            if (!ident2 || (!ident2.phone && !ident2.lid)) {
                pendingInput = slot ? { kind: 'sub-temp-add', slot } : { kind: 'temp-admin-add' };
                await send('❌ WhatsApp number ঠিকমতো দাও.\nউদাহরণ: 8801XXXXXXXXX',
                    { inline_keyboard: [[{ text: '❌ Cancel', callback_data: listAction }]] });
                return { handled: true, action: 'tempadmin-add-invalid' };
            }
            if (!durationMs) {
                // ধাপে ধাপে: আগে number, এবার সময়। একলাইন number+সময়ও চলে।
                pendingInput = slot ? { kind: 'sub-temp-duration', slot, tempIdent: identText } : { kind: 'temp-admin-duration', tempIdent: identText };
                await send('⏳ Temporary Admin — ধাপ 2/2\n\nকত সময়ের জন্য? লিখো: 30m / 3h / 1d / 7d',
                    { inline_keyboard: [[{ text: '❌ Cancel', callback_data: listAction }]] }, { rich: true });
                return { handled: true, action: 'tempadmin-duration-prompt' };
            }
            const jid = ident2.phone ? ident2.phone + '@s.whatsapp.net' : ident2.lid;
            const entry = tempAdmin.addTempAdmin(scope, jid, durationMs);
            await send(entry
                ? `✅ Temporary Admin add হয়েছে: ${ownerTagText(ident2.name)}\n⏳ ${tempAdmin.formatRemaining(entry.expiresAt)} — শুধু Bot admin, group admin না. মেয়াদ শেষে auto remove হবে.`
                : '❌ Temporary Admin add করা যায়নি.',
                { inline_keyboard: [[{ text: '⏳ Temporary Admin List', callback_data: listAction }],
                    slot ? [{ text: '⬅️ Back', callback_data: 'subctx:' + slot + ':menu' }, { text: '🏠 Main Menu', callback_data: 'menu' }]
                         : [{ text: '⬅️ Owner Commands', callback_data: 'owner' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
            return { handled: true, action: 'tempadmin-add-ok' };
        }
        if (kind === 'sub-sudo-add') {
            const slot = Number(pendingSlot);
            const canManage = (role === 'sub' && ownedSlots.includes(slot)) || (role === 'main' && isOwner);
            if (!canManage) { await send('🔒 এই Sudo list শুধু এই Bot-এর মালিক আর Bot Owner manage করতে পারবে।', homeKb()); return { handled: true, action: 'subsudo-denied' }; }
            const ident2 = await parseTypedIdentity(text);
            if (!ident2 || (!ident2.phone && !ident2.lid)) {
                pendingInput = { kind: 'sub-sudo-add', slot };
                await send('❌ সঠিক WhatsApp number (8801...) অথবা LID (…@lid) দাও.', { inline_keyboard: [[{ text: '❌ Cancel', callback_data: 'subsudo:' + slot }]] });
                return { handled: true, action: 'subsudo-add-invalid' };
            }
            const jid = ident2.phone ? ident2.phone + '@s.whatsapp.net' : ident2.lid;
            require('./subSudo').addSubSudo(slot, jid);
            await send(`✅ এই Bot-এর Sudo add হয়েছে: ${ownerTagText(ident2.name)}\nশুধু এই Bot-এই চলবে, system command চলবে না.`,
                { inline_keyboard: [[{ text: '🛡️ Sudo List', callback_data: 'subsudo:' + slot }], [{ text: '⬅️ Back', callback_data: 'subctx:' + slot + ':menu' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] });
            return { handled: true, action: 'subsudo-add-ok' };
        }
        const ident = await parseTypedIdentity(text);
        if (!ident || (!ident.phone && !ident.lid)) {
            pendingInput = { kind };
            await send('❌ সঠিক WhatsApp number (8801...) অথবা LID (…@lid) দাও.', cancelBack('owner'));
            return { handled: true, action: 'owner-input-invalid' };
        }
        const action = await applyNumberAction(kind, ident);
        return { handled: true, action };
    }
    if (pendingBroadcast?.stage === 'await-text' && text && !text.startsWith('/')) {
        pendingBroadcast = { stage: 'await-confirm', text: text.slice(0, 3000) };
        const sock = deps.getSock?.();
        let count = '?';
        try { if (sock?.groupFetchAllParticipating) count = Object.keys(await sock.groupFetchAllParticipating() || {}).length; } catch {}
        await send(`📢 Broadcast preview (${count} group-এ যাবে):\n\n${pendingBroadcast.text}\n\nPathaba?`,
            broadcastConfirmKb(), { flow: { step: 2, total: 2, title: 'Broadcast confirm করো', chips: { Groups: count } } });
        return { handled: true, action: 'broadcast-confirm' };
    }
    if (['/admins', '/addadmin', '/removeadmin', '/deladmin', '/botadmins', '/addbotadmin', '/removebotadmin', '/subadmins', '/addsubadmin', '/removesubadmin', '/delsubadmin', '/subowners', '/addsubowner', '/removesubowner'].includes(cmd)) {
        if (role !== 'main') { await send('🔒 এই command শুধু main admin-এর জন্য.', homeKb()); return { handled: true, action: 'tgadmin-denied' }; }
        if (!isOwner) { return { handled: true, action: await denyAdminManage() }; }
        const arg = text.split(/\s+/)[1] || '';
        if (cmd === '/subadmins') return { handled: true, action: await handleAction('subadmins') };
        if (cmd === '/subowners') return { handled: true, action: await handleAction('subowners') };
        if (cmd === '/addsubadmin') {
            if (!arg) return { handled: true, action: await handleAction('subadminadd') };
            return { handled: true, action: await addSubBotAdminById(arg) };
        }
        if (cmd === '/removesubadmin' || cmd === '/delsubadmin') {
            if (!arg) return { handled: true, action: await handleAction('subadmindelglobal') };
            const tgId = arg.replace(/\D/g, '');
            if (!getSubBotAdmins().includes(tgId)) { await send('❌ এই ID Sub-Bot Admin list-এ নাই.', subAdminKeyboard()); return { handled: true, action: 'subbotadmin-not-found' }; }
            await send(`⚠️ Sub-Bot Admin ${maskTelegramId(tgId)} remove করবা?`, confirmKeyboard('subadmindelglobal_yes:' + tgId, '✅ হ্যাঁ, Remove'));
            return { handled: true, action: 'subbotadmin-remove-confirm' };
        }
        if (cmd === '/addsubowner') {
            const slot = Number(arg), tgId = String(text.split(/\s+/)[2] || '').replace(/\D/g, '');
            if (!slot || !/^\d{5,15}$/.test(tgId)) { await send('❌ Format: /addsubowner <slot> <Telegram ID>', mainKeyboard()); return { handled: true, action: 'subowner-invalid' }; }
            if ((mainAdminIds(config) || []).includes(tgId) || getMainAdmins().includes(tgId)) { await send('⚠️ এই ID Bot Admin (Main+Sub).', mainKeyboard()); return { handled: true, action: 'subowner-is-main' }; }
            if (subBind.isTransferred(slot)) { await send('🔒 এই Sub-Bot full transfer হয়ে গেছে — bind আর change করা যাবে না.', mainKeyboard()); return { handled: true, action: 'subbind-transferred-locked' }; }
            setSubAdmin(slot, tgId); subBind.setBind(slot, tgId, 'bind', auth.senderId, getTgUsers()[String(tgId)] || {});
            try { await sendRichNotice(fetchImpl, token, tgId, `🏠 Tumi Mahiru Sub-Bot ${slot}-er Sub-Bot Owner হয়েছো.\n/start দিলে শুধু এই Sub-Bot-এর status + control menu পাবা.`); } catch {}
            await send(`✅ ${subLabel(slot)}-er Sub-Bot Owner assign হয়েছে: ${maskTelegramId(tgId)} (শুধু এই Sub-Bot)`, mainKeyboard());
            return { handled: true, action: 'subowner-assigned' };
        }
        if (cmd === '/removesubowner') {
            const slot = Number(arg);
            if (!slot) { await send('❌ Format: /removesubowner <slot>', mainKeyboard()); return { handled: true, action: 'subowner-invalid' }; }
            const current = (deps.subAdmins || getSubAdmins())[slot];
            if (!current) { await send(`🏠 ${subLabel(slot)}-er কোনো Sub-Bot Owner নাই.`, mainKeyboard()); return { handled: true, action: 'subowner-not-found' }; }
            await send(`⚠️ ${subLabel(slot)}-er Sub-Bot Owner (${maskTelegramId(current)}) remove করবা?`, confirmKeyboard('subadmindel_yes:' + slot, '✅ হ্যাঁ, Remove'));
            return { handled: true, action: 'subowner-remove-confirm' };
        }
        if (cmd === '/admins' || cmd === '/botadmins') { await send(tgAdminListText(), tgAdminKeyboard()); return { handled: true, action: 'tgadmins' }; }
        if (cmd === '/addadmin' || cmd === '/addbotadmin') {
            if (!arg) return { handled: true, action: await handleAction('tgadminadd') };
            return { handled: true, action: await addMainAdminById(arg) };
        }
        if (!arg) return { handled: true, action: await handleAction('tgadmindel') };
        const tgId = arg.replace(/\D/g, '');
        if ((mainAdminIds(config) || []).includes(tgId)) { await send('🚫 Original owner-ke remove করা যাবে না.', tgAdminKeyboard()); return { handled: true, action: 'tgadmin-owner-protected' }; }
        if (!getMainAdmins().includes(tgId)) { await send('❌ এই ID added Bot Admin list-এ নাই.', tgAdminKeyboard()); return { handled: true, action: 'tgadmin-not-found' }; }
        await send(`⚠️ Main admin ${maskTelegramId(tgId)} remove করবা?`, confirmKeyboard('tgadmindel_yes:' + tgId, '✅ হ্যাঁ, Remove'));
        return { handled: true, action: 'tgadmin-remove-confirm' };
    }
    const map = { '/start': 'menu', '/help': 'help', '/menu': 'menu', '/status': 'status',
        '/details': 'details', '/backup': 'backup', '/restore': 'restore',
        '/ping': 'ping', '/groups': 'groups', '/logs': 'logs', '/mode': 'mode', '/restart': 'restart',
        '/update': 'update', '/inbox': 'inbox', '/tools': 'tools', '/health': 'health', '/apitest': 'apitest', '/api': 'apitest', '/broadcast': 'broadcast', '/tgbroadcast': 'tgbroadcast', '/chanwa': 'chanwa', '/channel': 'chanwa', '/topcmd': 'topcmd', '/banlist': 'banlist', '/anticall': 'anticall',
        '/toggles': 'toggles', '/subbots': 'subbots', '/subbot': 'subbots', '/owner': 'owner', '/ownerlist': 'ownerlist', '/sudolist': 'sudolist', '/sudo': 'sudolist', '/lockdown': 'lockdown', '/pair': 'pair', '/extra': 'x:menu', '/daily': 'x:daily', '/calls': 'x:calls', '/contacts': 'x:contacts:0' };
    if (map[cmd]) {
        // /start /menu pending prompt clear agei (Msk 2026-12-16): payment
        // prompt atke thakto, owner view-mode branch clear-er age return korto.
        if (cmd === '/start' || cmd === '/menu') { pendingInput = null; pendingBroadcast = null; }
        // Owner Normal/Sub-Bot Mode-e typed command mode onujayi thakbe,
        // main bot-e jabe na (Msk 2026-12-15 /restore question).
        if (isOwner && getOwnerViewMode() !== 'admin') {
            const vm = getOwnerViewMode();
            if (cmd === '/restore' || cmd === '/backup') return { handled: true, action: await handleAction('ownmode:restore') };
            if (cmd === '/help') return { handled: true, action: await handleAction(vm === 'normal' ? 'ownmode:normalhelp' : 'guesthelp') };
            return { handled: true, action: await handleAction('ownmode:' + vm) };
        }
        // /start /menu sobsomoy home (Msk 2026-12-14 20:51): ager
        // pending flow / Silent state jai thakuk, home screen-i asbe.
        if (cmd === '/start' || cmd === '/menu') { pendingInput = null; pendingBroadcast = null; }
        const liveMine = role === 'sub' ? myLiveSlots() : [];
        const action = await handleAction(cmd === '/help' ? 'help'
            : role === 'guest' && ['/start','/menu'].includes(cmd)
            ? 'guestmenu'
            // /restore pair/connect charai cholbe (Msk 2026-12-14 17:35):
            // slash routing guest/sub-ke subadd (pair screen)-e pathaito,
            // handleAction('restore')-er guest restore path-e pouchaitoi na.
            : role !== 'main' && cmd === '/restore'
            ? 'restore'
            : role !== 'main' && ['/backup','/pair'].includes(cmd)
            ? (liveMine.length && cmd !== '/pair' ? 'mybackup:' + (liveMine.includes(subSlot) ? subSlot : liveMine[0]) : 'subadd')
            : role === 'sub' && ['/start','/menu'].includes(cmd)
            ? (!liveMine.length ? 'guestmenu' : liveMine.length !== 1 ? 'subbots' : 'subctx:' + liveMine[0] + ':menu')
            : role === 'sub' && cmd === '/status' ? (liveMine.length ? 'substatus:' + (liveMine.includes(subSlot) ? subSlot : liveMine[0]) : 'guestmenu')
            : map[cmd]);
        return { handled: true, action };
    }
    const replyLabels = { '📊 status':'status','👥 groups':'groups','🔐 mode':'mode','👑 owner':'owner','🤖 sub-bots':'subbots','🔑 pairing':'pair','💾 backup':'backup','📢 broadcast':'broadcast','🏠 menu':'menu' };
    if (replyLabels[text.toLowerCase()]) { const action = await handleAction(replyLabels[text.toLowerCase()]); return { handled: true, action }; }
    if (text) { await send('🤖 Button tap করো — type লাগবে না:', homeKb()); return { handled: true, action: 'menu-fallback' }; }
    return { handled: false, reason: 'unknown-command' };
}

async function pollLoop(getSock) {
    if (polling) return;
    polling = true;
    const { token, chatId } = tgConfig();
    let offset = Number(readState().offset) || 0;
    console.log('[TG CONTROL] Telegram control bot polling started (owner chat only).');
    while (true) {
        try {
            const updates = await tgApi(fetch, token, 'getUpdates',
                { offset, timeout: 25, allowed_updates: ['message', 'callback_query', 'channel_post', 'edited_channel_post'] }, 35000);
            for (const update of updates || []) {
                // Persist offset BEFORE handling so a restore-restart never replays it.
                offset = Math.max(offset, (update.update_id || 0) + 1);
                writeState({ ...readState(), offset });
                try { await handleTelegramUpdate(update, { getSock }); }
                catch (e) { console.error('[TG CONTROL] Update error:', e.message); }
            }
        } catch (error) {
            // 409 = another poller/webhook on same token; back off, don't crash bot.
            console.warn('[TG CONTROL] Polling error:', String(error.message).slice(0, 200));
            await new Promise(r => setTimeout(r, 10000));
        }
    }
}

const BOT_COMMANDS = [
    { command: 'start', description: '🏠 Main Menu (button)' }, { command: 'help', description: '❓ Help — সব command কিভাবে কাজ করে' }, { command: 'status', description: '📊 Status' },
    { command: 'groups', description: '👥 Groups' }, { command: 'mode', description: '🔐 Mode' },
    { command: 'broadcast', description: '📢 Broadcast' }, { command: 'backup', description: '💾 Backup' },
    { command: 'owner', description: '👑 Owner Commands' }, { command: 'subbots', description: '🤖 Sub-Bots' },
    { command: 'pair', description: '🔑 Pairing' }, { command: 'toggles', description: '⚙️ All Toggles' },
    { command: 'inbox', description: '📥 WhatsApp Inbox' }, { command: 'tools', description: '🛠️ More Tools' }, { command: 'health', description: '🩺 Health Check' }, { command: 'apitest', description: '🧪 API Test — কোনটা চালু/বন্ধ (owner only)' },
    { command: 'extra', description: '✨ Extra Control' }, { command: 'daily', description: '📅 Daily Report' },
    { command: 'calls', description: '📞 Calls' }, { command: 'contacts', description: '👥 Contacts' },
    { command: 'admins', description: '👑 Bot Admin (Main+Sub) (owner only)' },
    { command: 'addadmin', description: '➕ Add Main Admin (owner only)' },
    { command: 'removeadmin', description: '➖ Remove Main Admin (owner only)' },
    { command: 'cancel', description: '❌ Cancel' }
];
async function setupBotMenu(fetchImpl = fetch) {
    const { token, chatId } = tgConfig();
    if (!token) return false;
    try {
        await tgApi(fetchImpl, token, 'setMyCommands', { commands: BOT_COMMANDS });
        await tgApi(fetchImpl, token, 'setChatMenuButton', { chat_id: chatId, menu_button: { type: 'commands' } });
        return true;
    } catch (e) { console.warn('[TG CONTROL] setMyCommands failed:', e.message); return false; }
}

const groupNoticeThrottle = new Map();
// --- Group metadata/settings notices (name/desc/announce/restrict) ---
// Baileys fires 'groups.update' with the FULL metadata for every group on
// restart/initial sync, not only on real changes. Treating "field present"
// as "field changed" flooded Telegram with one notice per group at 4:56 AM
// (Msk screenshot 2026-12-13). Fix: keep the last known metadata per group
// (persisted in telegram-state.json), notify ONLY when a value actually
// differs from the stored one, treat the first sighting as a silent
// baseline, and suppress notices during a short startup grace period while
// still updating the baseline. Genuine later changes still notify.
const GROUP_META_GRACE_MS = 3 * 60 * 1000;
const descHash = (d) => d === undefined || d === null ? undefined
    : crypto.createHash('sha1').update(String(d)).digest('hex');
function groupMetaSnapshot(update) {
    const snap = {};
    if (update?.subject !== undefined) snap.subject = String(update.subject);
    if (update?.desc !== undefined) snap.descHash = descHash(update.desc);
    if (update?.announce !== undefined) snap.announce = Boolean(update.announce);
    if (update?.restrict !== undefined) snap.restrict = Boolean(update.restrict);
    return snap;
}
// Pure diff: notice lines only for fields present in `update` whose value
// differs from the stored snapshot. No stored snapshot = baseline, no lines.
function diffGroupMetadata(prev, update) {
    if (!prev || typeof prev !== 'object') return [];
    const parts = [];
    if (update?.subject !== undefined && prev.subject !== undefined && String(update.subject) !== prev.subject)
        parts.push(`📛 Group name change: ${update.subject}`);
    if (update?.desc !== undefined && prev.descHash !== undefined && descHash(update.desc) !== prev.descHash)
        parts.push('📝 Group description change হয়েছে');
    if (update?.announce !== undefined && prev.announce !== undefined && Boolean(update.announce) !== prev.announce)
        parts.push(update.announce ? '📣 Announce-only ON' : '🔊 Announce-only OFF');
    if (update?.restrict !== undefined && prev.restrict !== undefined && Boolean(update.restrict) !== prev.restrict)
        parts.push(update.restrict ? '🔒 Group settings admin-only ON' : '🔓 Group settings admin-only OFF');
    return parts;
}
const groupMetaNoticeSeen = new Map(); // jid+text -> ts (identical-notice dedupe)
async function handleGroupMetadataUpdate(update, opts = {}) {
    try {
        const jid = update?.id;
        if (!jid || !String(jid).endsWith('@g.us')) return false;
        const now = opts.now ?? Date.now();
        const startedAt = opts.startedAt ?? PROCESS_STARTED_AT;
        const st = readState();
        const all = (st.groupMeta && typeof st.groupMeta === 'object') ? st.groupMeta : {};
        const prev = all[jid];
        const parts = diffGroupMetadata(prev, update);
        // Always refresh the baseline with whatever fields arrived.
        all[jid] = { ...(prev || {}), ...groupMetaSnapshot(update), updatedAt: now };
        st.groupMeta = all;
        writeState(st);
        if (!parts.length) return false; // baseline or no real change
        if (now - startedAt < GROUP_META_GRACE_MS) return false; // startup sync
        const text = parts.join('\n');
        const key = jid + ':' + text;
        if (now - (groupMetaNoticeSeen.get(key) || 0) < 10 * 60 * 1000) return false;
        groupMetaNoticeSeen.set(key, now);
        const notify = opts.notify || notifyGroupActivity;
        return await notify(text + '\n⏰ ' + formatDhaka(now), jid, opts.slot);
    } catch { return false; }
}

// --- New-group join notice (bot added to a WhatsApp group) ---
// Root cause of missing notice (Msk 2026-12-13 06:48): bot-added flow only
// sent WhatsApp group/owner-inbox notices; the generic Telegram join notice
// is skipped for groups.upsert (the Baileys v7 path for a newly joined
// group), and groupMetadata() can throw 'forbidden' right after joining.
// This notice is independent of metadata success and carries approval
// buttons addressed by group JID (not list index, so it never expires).
// Pending groups are never permanently suppressed: see notifyNewGroupJoined.
const newGroupNoticeSeenAt = new Map(); // jid -> ts (duplicate-event dedupe)
function newGroupNoticeKeyboard(groupJid, slot = 0) {
    const enc = encodeURIComponent(String(groupJid || ''));
    // Callback-e slot bosano (Msk 2026-12-25): sub-bot-er group
    // hole Active/Deactive/Leave oi sub-er data/socket-ei hobe,
    // main-er file-e na. Slot 0 = main.
    const slotPart = (Number(slot) || 0) + ':';
    return { inline_keyboard: [
        [{ text: '✅ Active', callback_data: 'ngact:' + slotPart + enc + ':on', style: 'success' },
         { text: '⏸️ Deactive', callback_data: 'ngact:' + slotPart + enc + ':off', style: 'danger' }],
        [{ text: '🎛️ Group Toggles', callback_data: 'gtoggles', style: 'primary' },
         { text: '👥 Group Controls', callback_data: 'wagroups:0', style: 'primary' }],
        [{ text: '🗑️ Delete / Leave Group', callback_data: 'ngleave:' + slotPart + enc, style: 'danger' }],
        [{ text: '🏠 Main Menu', callback_data: 'menu' }]
    ] };
}
function buildNewGroupNotice(info = {}) {
    const name = require('./groupNotice').cleanGroupName(info.name);
    const count = Number.isFinite(Number(info.memberCount)) && Number(info.memberCount) > 0
        ? String(Number(info.memberCount)) : 'জানা যায়নি';
    const lines = [
        '🆕 Mahiru নতুন Group-এ Add হয়েছে',
        `Group Name: ${name}`,
        `Members: ${count}`,
        `Status: ${info.active ? 'Active ✅' : 'Pending — Activate করা হয়নি'}`,
        // Adder is always name (+ wa.me link), never raw LID/ID/number.
        // Sanitize legacy addedBy values that are @<digits> tags.
        ...(() => {
            const rawName = String(info.addedByName || '').trim();
            const rawLink = String(info.addedByLink || '').trim();
            const legacy = String(info.addedBy || '').trim();
            const legacyIsId = /^@?\d{6,}(@\S+)?$/.test(legacy);
            // Clickable tag: visible @name, tap opens their WhatsApp.
            // Bot Owner adder hole wa.me link na (href-e number thake).
            const linkDigits = rawLink.replace(/\D/g, '');
            const ownerDigits = String(settings.ownerNumber || settings.botOwnerNumber || '').replace(/\D/g, '');
            const safeLink = /^https:\/\/wa\.me\/[0-9]+$/.test(rawLink)
                && !(ownerDigits && linkDigits === ownerDigits)
                && !isBotOwnerPerson({ name: rawName, phone: linkDigits }) ? rawLink : '';
            const display = rawName
                ? (safeLink ? `<a href="${safeLink}">@${escCode(rawName.replace(/^@+/, ''))}</a>` : '@' + escCode(rawName.replace(/^@+/, '')))
                : (legacy && !legacyIsId ? legacy : 'একজন member');
            return [`Added By: ${display}`];
        })(),
        `Time: ${formatDhaka(info.now ?? Date.now())}`,
        'নিচের button দিয়ে Active, Deactive বা Delete করো।'
    ];
    const text = lines.join('\n');
    return { text, keyboard: newGroupNoticeKeyboard(info.jid, info.slot || 0), richHtml: richFromText(text) };
}
// Pending-group notice state: dedupe is a SHORT window after a SUCCESSFUL
// send only, and pending groups are re-notified once per process start.
// Root cause of the repeat miss (Msk 2026-12-13 07:02): groups.upsert was
// suppressed during startup grace / for known groups, but the group was
// recorded as known BEFORE the suppression check, so a group added right
// after a restart (pull) never got a Telegram notice, ever. Send failures
// also marked the dedupe timestamp, silently swallowing retries.
const newGroupNoticeSentThisProcess = new Set();
let pendingGroupNoticesThisProcess = 0;
const PENDING_GROUP_NOTICE_CAP = 25; // flood cap per process start
async function notifyNewGroupJoined(info = {}, opts = {}) {
    const jid = String(info.jid || '');
    if (!jid.endsWith('@g.us')) return false;
    // Auto-add to chat list right away with its real name (Msk
    // 2026-12-13), before any message and regardless of notice dedupe.
    try { require('./telegramInbox').ensureChat({ chatId: jid, isGroup: true, groupName: info.name || '', time: opts.now ?? Date.now() }); } catch {}
    const now = opts.now ?? Date.now();
    const startedAt = opts.startedAt ?? PROCESS_STARTED_AT;
    const source = String(info.source || 'group-participants.update');
    const pending = !info.active;
    let decided = info.decided;
    if (decided === undefined) {
        try { decided = require('./groupAccess').hasDecision(jid); } catch { decided = false; }
    }
    try {
        let wasKnown = Boolean(opts.wasKnown);
        if (opts.persist !== false) {
            const st = readState();
            const known = (st.knownGroups && typeof st.knownGroups === 'object') ? st.knownGroups : {};
            wasKnown = Boolean(known[jid]);
            known[jid] = now;
            st.knownGroups = known;
            writeState(st);
        }
        // Short-window dedupe: only after a successful send (see below).
        if (now - (newGroupNoticeSeenAt.get(jid) || 0) < 10 * 60 * 1000) {
            console.log('[TG CONTROL] new-group notice deduped (sent <10min ago):', jid, source);
            return false;
        }
        if (source === 'groups.upsert') {
            if (pending && !decided) {
                // Pending + never decided: ALWAYS notify once per process,
                // even during startup grace / known group. This is both the
                // missed-join path and the startup resend for pending groups.
                if (newGroupNoticeSentThisProcess.has(jid)) return false;
                if (pendingGroupNoticesThisProcess >= PENDING_GROUP_NOTICE_CAP) {
                    console.warn('[TG CONTROL] pending-group notice cap reached, skipping:', jid);
                    return false;
                }
            } else if (pending && decided) {
                return false; // owner deliberately deactivated; do not nag
            } else if (wasKnown || now - startedAt < GROUP_META_GRACE_MS) {
                return false; // active group replayed by initial sync
            }
        }
        if (source === 'inactive-trigger' && decided) return false;
        const { text, keyboard, richHtml } = buildNewGroupNotice({ ...info, now });
        const sleep = opts.sleep || (ms => new Promise(r => setTimeout(r, ms)));
        let lastError = null;
        for (let attempt = 1; attempt <= 3; attempt++) {
            try {
                let ok = false;
                if (opts.notifyImpl) {
                    ok = Boolean(await opts.notifyImpl(text, keyboard, richHtml));
                    if (!ok) throw new Error('notifyImpl returned false');
                } else {
                    const config = tgConfig();
                    if (!config.token || !config.chatId) throw new Error('Telegram token/chatId not configured');
                    for (const chatId of reportChatIds({ slot: info.slot, subReport: Boolean(info.slot) }, config)) {
                        try {
                            await tgApi(opts.fetchImpl || fetch, config.token, 'sendRichMessage', {
                                chat_id: chatId,
                                rich_message: { html: String(richHtml).slice(0, 30000), skip_entity_detection: true },
                                reply_markup: keyboard
                            });
                            ok = true;
                        } catch (richError) {
                            // Rich rejected: HTML keeps the clickable adder
                            // tag; if HTML parse fails (odd group name),
                            // plain text still delivers the notice.
                            try {
                                await tgApi(opts.fetchImpl || fetch, config.token, 'sendMessage', {
                                    chat_id: chatId, parse_mode: 'HTML',
                                    text: sanitizeLog(text, 3500), reply_markup: keyboard
                                });
                                ok = true;
                            } catch (htmlError) {
                                try {
                                    await tgApi(opts.fetchImpl || fetch, config.token, 'sendMessage', {
                                        chat_id: chatId,
                                        text: sanitizeLog(text.replace(/<[^>]+>/g, ''), 3500),
                                        reply_markup: keyboard
                                    });
                                    ok = true;
                                } catch (plainError) { lastError = plainError; }
                            }
                        }
                    }
                    if (!ok) throw lastError || new Error('all Telegram chats failed');
                }
                // Mark dedupe/process state ONLY after a successful send.
                newGroupNoticeSeenAt.set(jid, now);
                newGroupNoticeSentThisProcess.add(jid);
                if (pending) pendingGroupNoticesThisProcess++;
                console.log('[TG CONTROL] new-group notice SENT:', jid, source, pending ? 'pending' : 'active');
                return true;
            } catch (e) {
                lastError = e;
                console.warn('[TG CONTROL] new-group notice attempt ' + attempt + '/3 failed:', jid, source, e?.message || e);
                if (attempt < 3) await sleep(attempt * 1000);
            }
        }
        console.error('[TG CONTROL] new-group notice FAILED after retries:', jid, source, lastError?.message || lastError);
        return false;
    } catch (e) {
        console.error('[TG CONTROL] new-group notice error:', jid, source, e?.message || e);
        return false;
    }
}
async function notifyGroupActivity(text, groupJid, slot) {
    try {
        const extra = require('./telegramExtra');
        // Group notice setting oi bot-er nijer telegramExtra file-e.
        const muted = require('./botScope').runWithScope(slot ? 'sub:' + slot : 'main',
            () => (groupJid && extra.isGroupNoticeMuted(groupJid)) || !extra.getGroupNotices().enabled);
        if (muted) return false;
        const key = String(groupJid || '') + ':' + String(text).replace(/\n⏰[^\n]*$/, '').slice(0, 120);
        if (Date.now() - (groupNoticeThrottle.get(key) || 0) < 60000) return false;
        groupNoticeThrottle.set(key, Date.now());
        const keyboard = { inline_keyboard: [[
            { text: '👥 Open Group Control', callback_data: 'wagroups:0' },
            ...(groupJid ? [{ text: '🔇 Mute এই Group', callback_data: 'x:gnmute:' + encodeURIComponent(groupJid) }] : []),
            { text: '⚙️ Notice Settings', callback_data: 'x:groupnotices' }
        ]] };
        return sendTelegramNotice(text, keyboard, { slot, subReport: Boolean(slot) });
    } catch { return false; }
}

let offlineSinceAt = 0;
let lastBirthdayNoticeDate = '';
async function extraSchedulerTick(getSock) {
    const extra = require('./telegramExtra');
    const sock = getSock?.();
    // Temporary Admin meyad shesh: auto remove + alert (main ->
    // Bot Owner, sub -> sub-owner report route).
    try {
        const tempAdmin = require('./tempAdmin');
        for (const e of tempAdmin.sweepExpired()) {
            const slot = tempAdmin.slotOfScope(e.scope);
            const pr = await resolvePerson({ jid: String(e.jid) }).catch(() => null);
            await sendTelegramNotice(
                `⏳ Temporary Admin মেয়াদ শেষ — auto remove হয়েছে\n• কে: ${pr ? ownerTagText(pr.name, pr) : 'WhatsApp User'}\n• Bot: ${slot ? subLabel(slot) : 'Main Bot'}\n🕒 ${formatDhaka()}`,
                null, slot ? { slot, subReport: true } : {});
        }
    } catch (e) { console.warn('[TG CONTROL] temp admin sweep failed:', e.message); }

    // Due scheduled messages + reminders
    for (const item of extra.dueSchedules()) {
        try {
            if (item.chatId === 'reminder') {
                await sendTelegramNotice(`⏰ Reminder: ${item.text}`);
            } else if (sock) {
                await sendWithAck(sock, item.chatId, { text: item.text });
                await sendTelegramNotice(`✅ WhatsApp confirm দিছে — Scheduled message পাঠানো হয়েছে: ${item.label || 'Chat'}`);
            } else continue;
            extra.removeSchedule(item.id);
        } catch (e) {
            extra.removeSchedule(item.id);
            await sendTelegramNotice(`❌ Scheduled message confirm হয়নি: ${item.label || 'Chat'} (${e.message})`);
        }
    }
    // Sub-bot scheduled message + birthday (Chunk C): prottek
    // slot-er nijer data/sub-<slot>/telegramExtra.json theke, nijer
    // socket diye, report sub-owner-er kache. Main loop upore.
    try {
        const botScope = require('./botScope');
        const slots = [...new Set([...botScope.discoverSubSlots(),
            ...Object.keys(getSubAdmins()).map(Number).filter(Boolean)])];
        for (const slot of slots) {
            const subSock = require('./subBots').getSubBotSocket?.(slot);
            await botScope.runWithScope('sub:' + slot, async () => {
                for (const item of extra.dueSchedules()) {
                    try {
                        if (item.chatId === 'reminder') {
                            await sendTelegramNotice(`⏰ Reminder: ${item.text}`, null, { slot, subReport: true });
                        } else if (subSock) {
                            await sendWithAck(subSock, item.chatId, { text: item.text });
                            await sendTelegramNotice(`✅ WhatsApp confirm দিছে — Scheduled message পাঠানো হয়েছে: ${item.label || 'Chat'}`, null, { slot, subReport: true });
                        } else continue;
                        extra.removeSchedule(item.id);
                    } catch (e) {
                        extra.removeSchedule(item.id);
                        await sendTelegramNotice(`❌ Scheduled message confirm হয়নি: ${item.label || 'Chat'} (${e.message})`, null, { slot, subReport: true });
                    }
                }
                if (extra.dhakaHour() >= 6) {
                    const todayBd = extra.dhakaDate();
                    for (const b of extra.birthdaysToday()) {
                        if (!b.chatId || !subSock || b.lastWish === todayBd) continue;
                        try {
                            const tag = b.jid ? '@' + String(b.jid).split('@')[0].split(':')[0] + ' ' : '';
                            await sendWithAck(subSock, b.chatId, {
                                text: `🎂 শুভ জন্মদিন ${tag}${b.name}! 🎉\nতোমার দিনটা হোক হাসি আর আনন্দে ভরা। 💗`,
                                ...(b.jid ? { mentions: [b.jid] } : {})
                            });
                            extra.markBirthdayWished(b.id, todayBd);
                            await sendTelegramNotice(`✅ WhatsApp confirm দিছে — 🎂 Birthday wish পাঠানো হয়েছে: ${b.name}`, null, { slot, subReport: true });
                        } catch (e) {
                            await sendTelegramNotice(`❌ Birthday wish confirm হয়নি: ${b.name} (${e.message})`, null, { slot, subReport: true });
                        }
                    }
                }
            });
        }
    } catch (e) { console.warn('[TG CONTROL] sub scheduler tick failed:', e.message); }
    // Daily report
    if (extra.dailyReportDue()) {
        const chats = require('./telegramInbox').listChats('all');
        const today = extra.dhakaDate();
        let msgsToday = 0, unread = 0;
        for (const c of chats) { unread += c.unread || 0; for (const m of c.messages || []) if (extra.dhakaDate(new Date(m.time)) === today) msgsToday++; }
        await sendTelegramNotice([
            `📅 Mahiru Daily Report — ${today}`,
            `📶 WhatsApp: ${isWaAuthenticated(sock) ? 'Connected ✅' : 'Not connected ❌'}`,
            `💬 Chats stored: ${chats.length} | 📩 Messages today: ${msgsToday} | 🔴 Unread: ${unread}`,
            `⏰ Scheduled pending: ${extra.listSchedules().length}`
        ].join('\n'));
        extra.setDailyReport({ lastDate: today });
    }
    // Sub-owner Daily Report (Chunk A): nijer slot-er config/inbox-i,
    // report shudhu oi sub-owner-er Telegram-e (owner fallback na).
    try {
        const today = extra.dhakaDate();
        for (const slotRaw of Object.keys(getSubAdmins())) {
            const slot = Number(slotRaw);
            if (!slot) continue;
            const cfg = getSubDailyReport(slot);
            if (!cfg.enabled || extra.dhakaHour() < cfg.hour || cfg.lastDate === today) continue;
            const chats = require('./telegramInbox').listChats('all', 'sub:' + slot);
            let msgsToday = 0, unread = 0;
            for (const c of chats) { unread += c.unread || 0; for (const m of c.messages || []) if (extra.dhakaDate(new Date(m.time)) === today) msgsToday++; }
            let groups = '?';
            try {
                const subSock = require('./subBots').getSubBotSocket?.(slot);
                if (subSock?.groupFetchAllParticipating) groups = Object.keys(await Promise.race([subSock.groupFetchAllParticipating(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]) || {}).length;
            } catch {}
            const ownLogs = ownRecentLogs(slot);
            await sendTelegramNotice([
                `📅 Mahiru Daily Report — ${today}`,
                `👥 Groups: ${groups} | 💬 Chats stored: ${chats.length}`,
                `📩 Messages today: ${msgsToday} | 🔴 Unread: ${unread}`,
                `🧾 Recent errors: ${ownLogs.length ? ownLogs.slice(-3).join(' | ') : 'নাই ✅'}`
            ].join('\n'), null, { slot, subReport: true });
            setSubDailyReport(slot, { lastDate: today });
        }
    } catch (e) { console.warn('[TG CONTROL] sub daily report failed:', e.message); }
    // Prayer/weather
    if (extra.prayerWeatherDue()) {
        const lines = ['🕌 Prayer Times + Weather — Dhaka'];
        try {
            const r = await fetch('https://api.aladhan.com/v1/timingsByCity?city=Dhaka&country=Bangladesh&method=1', { signal: AbortSignal.timeout(15000) });
            const t = (await r.json())?.data?.timings || {};
            lines.push(`🌅 Fajr: ${t.Fajr || '?'} | ☀️ Dhuhr: ${t.Dhuhr || '?'} | 🌤️ Asr: ${t.Asr || '?'} | 🌇 Maghrib: ${t.Maghrib || '?'} | 🌙 Isha: ${t.Isha || '?'}`);
        } catch {}
        try {
            const r = await fetch('https://wttr.in/Dhaka?format=j1', { signal: AbortSignal.timeout(15000) });
            const c = (await r.json())?.current_condition?.[0] || {};
            lines.push(`🌡️ ${c.temp_C || '?'}°C, ${c.weatherDesc?.[0]?.value || ''}, humidity ${c.humidity || '?'}%`);
        } catch {}
        const bds = extra.birthdaysToday();
        if (bds.length) lines.push('🎂 Aaj birthday: ' + bds.map(b => b.name).join(', '));
        await sendTelegramNotice(lines.join('\n'));
        extra.setPrayerWeather({ lastDate: extra.dhakaDate() });
    }
    // Birthday reminder (once/day, morning)
    const today = extra.dhakaDate();
    if (extra.dhakaHour() >= 6) {
        const bds = extra.birthdaysToday();
        for (const b of bds) {
            if (b.chatId && sock && b.lastWish !== today) {
                try {
                    const tag = b.jid ? '@' + String(b.jid).split('@')[0].split(':')[0] + ' ' : '';
                    await sendWithAck(sock, b.chatId, {
                        text: `🎂 শুভ জন্মদিন ${tag}${b.name}! 🎉\nতোমার দিনটা হোক হাসি আর আনন্দে ভরা। 💗`,
                        ...(b.jid ? { mentions: [b.jid] } : {})
                    });
                    extra.markBirthdayWished(b.id, today);
                    await sendTelegramNotice(`✅ WhatsApp confirm দিছে — 🎂 Birthday wish পাঠানো হয়েছে: ${b.name}`);
                } catch (e) {
                    await sendTelegramNotice(`❌ Birthday wish confirm হয়নি: ${b.name} (${e.message})`);
                }
            }
        }
        if (lastBirthdayNoticeDate !== today && bds.length) {
            lastBirthdayNoticeDate = today;
            await sendTelegramNotice('🎂 Birthday Reminder: aaj ' + bds.map(b => b.name).join(', ') + '-er birthday!');
        }
    }
    // Backup schedule = Normal backup only (Msk 2026-12-14), never Full/session.
    // (separate from existing midnight backup; only when hour != 0 to avoid double)
    // Scheduled daily exempt (Msk 2026-12-15): age automatic backup
    // hoileo scheduled time-e backup ashbei — once-per-day gate nai.
    if (extra.backupDue() && extra.getBackupSchedule().hour !== 0) {
        try {
            const { buffer, fileName } = await require('../commands/backup').createTelegramBackup();
            const { token, chatId } = tgConfig();
            const fp = require('./fileParts');
            let mtSent = false;
            if (buffer.length > fp.BACKUP_PART_BYTES) {
                const mt = await require('./mtprotoSend').sendDocumentMtproto({ token, chatId, buffer, fileName,
                    caption: require('./backupCard').backupCaption('💾 Scheduled Backup', buffer) });
                mtSent = mt.ok;
                if (!mt.ok) console.warn('[TG CONTROL] scheduled MTProto fail, part fallback:', mt.error);
            }
            for (const part of mtSent ? [] : fp.splitBuffer(buffer, fileName, { maxPartBytes: fp.BACKUP_PART_BYTES })) {
                const cap = require('./backupCard').backupCaption('💾 Scheduled Backup', buffer) +
                    (part.total > 1 ? '\n📦 Part ' + part.index + '/' + part.total + '\nRestore-এর সময় সব part একসাথে পাঠাও, bot নিজে জোড়া দেবে।' : '');
                try { await sendRichMedia(fetch, token, chatId, { buffer: part.buffer, type: 'document',
                    caption: cap, fileName: part.fileName, mimetype: 'application/gzip' }); }
                catch (e) { console.warn('[TG CONTROL] rich scheduled backup rejected, classic fallback:', e.message);
                await tgForm(fetch, token, 'sendDocument', (premium) => {
                    const form = new FormData();
                    form.append('chat_id', chatId);
                    formCaption(form, cap, premium);
                    form.append('document', new Blob([part.buffer], { type: 'application/gzip' }), part.fileName);
                    return form;
                }); }
            }
            require('./autoBackupGate').markAutoBackupSent('main', 'scheduled');
        } catch (e) { console.warn('[TG CONTROL] scheduled backup failed:', e.message); }
        extra.setBackupSchedule({ lastDate: today });
    } else if (extra.backupDue()) {
        extra.setBackupSchedule({ lastDate: today });
    }
    // Auto health alerts: offline / RAM / disk / repeated errors (throttled)
    try {
        const ha = extra.getHealthAlert();
        if (ha.enabled) {
            const health = require('./healthAlert');
            const connected = isWaAuthenticated(sock);
            if (connected) offlineSinceAt = 0;
            else if (!offlineSinceAt) offlineSinceAt = Date.now();
            let ramPercent = null, diskPercent = null;
            try {
                const res = require('./hostingResources').getResourceSnapshot();
                ramPercent = res?.ram?.percent ?? null;
                diskPercent = res?.disk?.percent ?? null;
            } catch {}
            const ra = extra.getRamAlert();
            const alerts = health.evaluate({
                connected, offlineSince: offlineSinceAt, uptimeSec: process.uptime(),
                ramPercent, ramLimit: ra.enabled ? ra.percent : null,
                diskPercent, diskLimit: ha.diskPercent,
                errors: health.errorCount(), errorThreshold: ha.errorThreshold
            });
            for (const alert of alerts) {
                if (!health.shouldAlert(alert.type, alert.throttleMs)) continue;
                await sendTelegramNotice(alert.text + `\n🕒 ${formatDhaka()}`,
                    { inline_keyboard: [
                        [{ text: '🔄 One-Tap Restart', callback_data: 'restart_yes' }, { text: '🧹 Clean tmp', callback_data: 'cleantmp_yes' }],
                        [{ text: '📊 Status', callback_data: 'status' }, { text: '🧾 Error Logs', callback_data: 'logs20' }]
                    ] });
            }
        }
    } catch (e) { console.warn('[TG CONTROL] health alert tick failed:', e.message); }
    // 11 Server Live Status + Down Alert (Msk 2026-12-15): main + sub
    // nijer server list, transition-ei Telegram alert + group notice.
    try {
        const f45 = require('./features451117');
        const tickOne = async (slot, botSock) => {
            await f45.runWithScope(slot ? 'sub:' + slot : 'main', () => f45.tickServers({
                notify: async (text) => { await sendTelegramNotice(text, null, { sock: botSock, force: true }); },
                sendGroup: async (jid, text) => { if (botSock) await botSock.sendMessage(jid, { text }); } }));
        };
        await tickOne(null, sock);
        try {
            for (const b of require('./subBots').listSubBots()) {
                if (!b.slot || b.status === 'empty' || b.status === 'off') continue;
                await tickOne(b.slot, require('./subBots').getSubBotSocket(b.slot));
            }
        } catch {}
    } catch (e) { console.warn('[TG CONTROL] server status tick failed:', e.message); }
}

function startTelegramControl(getSock) {
    if (started) return false;
    const { token, chatId, adminIds } = tgConfig();
    if (!token || !chatId) {
        console.log('[TG CONTROL] Disabled: BACKUP_TG_BOT_TOKEN / BACKUP_TG_CHAT_ID not set.');
        return false;
    }
    if (adminIds.length) console.log(`[TG CONTROL] 🔒 Admin lock ON: only admin sender id(s) ${adminIds.join(', ')} in the configured chat can use this bot.`);
    else if (Number(chatId) > 0) console.log('[TG CONTROL] 🔒 Admin lock ON: only the configured admin id (private chat) can use this bot; everyone else is ignored.');
    else console.warn('[TG CONTROL] ⚠️ BACKUP_TG_CHAT_ID is a group and no TELEGRAM_ADMIN_ID is set — anyone in that group could control the bot. Set TELEGRAM_ADMIN_ID to your user id to lock it to you only.');
    started = true;
    hookLogs();
    try {
        const health = require('./healthAlert');
        const boot = health.recordBoot();
        if (boot.loop && require('./telegramExtra').getHealthAlert().enabled && health.shouldAlert('restart-loop', 30 * 60 * 1000)) {
            sendTelegramNotice(`🚨 Health Alert: Restart loop detected! Last 10 minute-এ ${boot.bootsInWindow}bar bot start হয়েছে.\n🕒 ${formatDhaka()}`,
                { inline_keyboard: [
                    [{ text: '📊 Status', callback_data: 'status' }, { text: '🧾 Error Logs', callback_data: 'logs20' }],
                    [{ text: '🧹 Clean tmp', callback_data: 'cleantmp_yes' }, { text: '🩺 Health Check', callback_data: 'health' }]
                ] }).catch(() => {});
        }
    } catch {}
    setupBotMenu().catch(()=>{});
    // Poll loop must never stay dead: if it ever exits (error before the
    // inner try, e.g. state read), reset the guard and restart it —
    // a dead loop = Telegram bot gives no response at all.
    const runPoll = () => pollLoop(getSock)
        .catch(e => console.error('[TG CONTROL] Poll loop stopped:', e.message))
        .finally(() => { polling = false; setTimeout(runPoll, 5000).unref?.(); });
    runPoll();
    const tickTimer = setInterval(() => extraSchedulerTick(getSock).catch(e => console.warn('[TG CONTROL] scheduler tick failed:', e.message)), 30000);
    if (tickTimer.unref) tickTimer.unref();
    // Channel post delete sync (Msk 2026-12-16): Telegram deleted
    // post-er update pathay na, tai 1 minute por por probe kore
    // channel post na thakle WhatsApp post-o delete.
    const chanDelTick = () => {
        try {
            const cwMod = require('./channelToWhatsApp');
            cwMod.checkChannelPostDeletes({
                getSock,
                // Delete-o shudhu nijer bot diye (Msk 2026-12-24):
                // main file-e main socket, sub-<slot> file-e oi
                // sub-er socket; onno bot diye delete na.
                getSockForFile: (file) => {
                    const m = String(file || '').match(/sub-(\d+)[\\/]channelToWhatsApp\.json$/);
                    if (!m) return getSock?.();
                    try { return require('./subBots').getSubBotSocket?.(Number(m[1])); }
                    catch { return null; }
                },
                fetchImpl: fetch, token, tgApi,
                notify: (t) => sendRichNotice(fetch, token, chatId, t)
            }).catch(e => console.warn('[CHANWA] delete check failed:', e.message));
        } catch (e) { console.warn('[CHANWA] delete check failed:', e.message); }
    };
    const chanDelTimer = setInterval(chanDelTick, 60000);
    if (chanDelTimer.unref) chanDelTimer.unref();
    setTimeout(chanDelTick, 15000).unref?.();
    return true;
}

async function notifyConnectionEvent(event = {}) {
    const { token, chatId } = tgConfig();
    if (!token || !chatId) return false;
    const key = 'main';
    const st = connNoticeState.get(key) || { state: 'unknown', timer: null, notifiedDown: false };
    connNoticeState.set(key, st);
    const kb = (rows) => ({ inline_keyboard: rows });
    if (event.type === 'open') {
        // Pairing connect (Msk 2026-12-14 19:14): pairing message-tai
        // edit hoye Main Menu home screen-e chole jabe, alada Connected
        // card na. Pairing fail hole error+Resend oi message-ei thake
        // (close/401 path niche).
        const pairingMessageId = (pairingInfo.requesting || pairingInfo.code) ? pairingInfo.codeMessageId : null;
        let pendingRestart = (() => { try { return require('./restartNotice').readRestartNotice(Date.now(), 'telegram'); } catch { return null; } })();
        if (pairingMessageId && pendingRestart) { // pairing edit age, restart pending clear
            try { require('./restartNotice').clearRestartNotice('telegram'); } catch {}
            pendingRestart = null;
        }
        if (pairingMessageId) stopResendCountdown('main');
        setPairingInfo({ code: null, qr: null, registered: true, codeMessageId: null, sentCode: null, requesting: false });
        clearTimeout(st.timer);
        const wasDown = st.notifiedDown || st.state === 'logged-out';
        const first = st.state === 'unknown' || !st.notifiedConnected;
        const already = st.state === 'connected' && st.notifiedConnected;
        st.state = 'connected'; st.notifiedDown = false;
        if (!pairingMessageId && !pendingRestart && (already || (!wasDown && !first))) return false; // duplicate / quick flap: silent
        st.notifiedConnected = true;
        const restartLine = pendingRestart
            ? (pendingRestart.kind === 'update' ? '✅ Update সম্পন্ন, Restart সম্পন্ন, Bot Connected!\n' : '✅ Restart সম্পন্ন, Bot Connected!\n') : '';
        const homeText = `${restartLine}✅ Main Bot (Mahiru) WhatsApp ${wasDown && !pairingMessageId ? 'আবার ' : ''}connected!\n📱 Main Bot Number: ${formatBotNumber(event.number) || 'unknown'}\n⚙️ Version: ${settings.version || ''}\n🕒 ${connTime()}\n🏠 Main Menu`;
        if (pendingRestart) {
            try { require('./restartNotice').clearRestartNotice('telegram'); } catch {}
            if (pendingRestart.messageId) {
                try {
                    await editRichNotice(fetch, token, pendingRestart.chatId || chatId, pendingRestart.messageId, homeText,
                        kb([[{ text: '📊 Status', callback_data: 'status' }, { text: '🏠 Main Menu', callback_data: 'menu' }]]));
                    return true;
                } catch (e) { if (/message is not modified/i.test(e.message)) return true; /* edit fail: fresh confirm niche */ }
            }
        }
        if (pairingMessageId) {
            try {
                await editRichNotice(fetch, token, chatId, pairingMessageId, homeText, mainHomeKeyboard());
                return true;
            } catch (e) { if (/message is not modified/i.test(e.message)) return true; /* edit fail: niche fresh home notice */ }
        }
        // force: first/authenticated connect notice must never be eaten
        // by notice-throttle dedupe (owner reported connect, no message).
        return sendTelegramNotice(homeText,
            pairingMessageId ? mainHomeKeyboard()
                : kb([[{ text: '📊 Status', callback_data: 'status' }, { text: '🏠 Main Menu', callback_data: 'menu' }]]),
            { allowBotNumber: true, force: true });
    }
    if (event.type === 'close') {
        const code = Number(event.statusCode) || 0;
        // Logout/401: IMMEDIATE, distinct, never debounced (Msk emphasized).
        if (event.isLoggedOut || code === 401) {
            clearTimeout(st.timer);
            if (st.state === 'logged-out') return false;
            st.state = 'logged-out'; st.notifiedDown = true; st.notifiedConnected = false;
            // 401 DURING pairing (generate/code message live): edit THAT
            // message into the clear error + Resend/Edit buttons — no
            // separate LOGGED OUT card covering the code (Msk 18:49).
            // Number stays stored so Resend = same number, new code.
            if ((pairingInfo.requesting || pairingInfo.code) && pairingInfo.codeMessageId) {
                stopResendCountdown('main');
                const mid = pairingInfo.codeMessageId;
                setPairingInfo({ code: null, qr: null, sentCode: null });
                try {
                    await editRichNotice(fetch, token, chatId, mid,
                        `❌ Pairing হয়নি (401).\n🕒 ${connTime()}\n\nWhatsApp আগের session-টা accept করে নাই — পুরানো code আর কাজ করবে না. নিচের Resend চাপ দিলে একই number-এ নতুন code এই message-এই আসবে.`,
                        pairCodeKeyboard(null, 0));
                    return true;
                } catch { /* fall through to the normal card */ }
            }
            // Retry-401 (registered session, bounded retry cholche)
            // logout na — prompt-o na, number-o clear na. Genuine
            // logout (archive) holei automatic re-login prompt;
            // Silent ON / Full OFF-e prompt na (Msk 2026-12-14 20:16).
            if (!event.isLoggedOut) { st.state = 'disconnected'; return false; }
            let mainMode = 'on';
            try { mainMode = require('./mainBotPower').getMode(); } catch {}
            if (mainMode !== 'on') {
                setPairingInfo({ code: null, qr: null, number: null, registered: false });
                return false;
            }
            const sent = await sendTelegramNotice(`🚨 Mahiru WhatsApp LOGGED OUT (401)!\n📌 কারণ: WhatsApp session logout করে dise, আবার pair করতে হবে.\n🕒 ${connTime()}\nআবার login করতে Pair button চাপ দিয়ে WhatsApp number-ta type করে দাও — number দেওয়ার আগে কোনো pairing code আসবে না.`,
                kb([[{ text: '🔑 Pair করো', callback_data: 'pair' }, { text: '📊 Status', callback_data: 'status' }]]));
            try { require('./pairingGate').clearPairing('main'); } catch {}
            setPairingInfo({ code: null, qr: null, number: null });
            return sent;
        }
        if (st.state === 'disconnected' || st.state === 'logged-out') return false;
        st.state = 'disconnected'; st.notifiedConnected = false;
        clearTimeout(st.timer);
        // Transient disconnect: notify only if still down after 45s.
        st.timer = setTimeout(() => {
            if (st.state !== 'disconnected') return;
            st.notifiedDown = true;
            sendTelegramNotice(`🔴 Mahiru WhatsApp disconnected\n📌 কারণ: ${connReason(code)}\n🕒 ${connTime()}\nAuto-reconnect চেষ্টা চলছে.`,
                kb([[{ text: '🔌 Reconnect', callback_data: 'reconnect' }, { text: '🔄 One-Tap Restart', callback_data: 'restart_yes' }], [{ text: '📊 Status', callback_data: 'status' }]])).catch(() => {});
        }, 45000);
        st.timer.unref?.();
        return true;
    }
    return false;
}

// Notice recipients: configured chat, owner/admin private id(s) (so the
// notice reaches Msk's private Telegram even if the configured chat is a
// group), and added main admins.
const mainNoticeChatIds = (config = tgConfig()) => [...new Set([
    mainTransfer.effectiveOwnerChatId(config.chatId), ...(mainAdminIds(config) || []), ...getMainAdmins()
].filter(Boolean))];
// Report routing (Msk 2026-12-14 21:59): error report ONLY Bot Owner;
// sub-bot-er onno sob report shudhu oi sub-owner-er Telegram-e (Bot
// Owner/admin-er kache na); main bot-er report owner-er kache ager motoi.
// Unassigned sub hole report jabe na/log hobe — owner fallback na.
const ownerOnlyChatIds = (config = tgConfig()) => [...new Set([
    mainTransfer.effectiveOwnerChatId(config.chatId), ...(mainAdminIds(config) || [])
].filter(Boolean))];
function reportChatIds(opts = {}, config = tgConfig(), deps = {}) {
    const errorReport = Boolean(opts.errorReport) || /MAHIRU ERROR REPORT/i.test(String(opts.text || ''));
    if (errorReport) return ownerOnlyChatIds(config);
    // Scope signal: caller sock/slot na dileo sub message handling-er
    // AsyncLocalStorage scope theke slot pawa jay — sub report kokhono
    // main bole owner-er kache jabe na.
    let scopeSlot = null;
    try { scopeSlot = require('./botScope').slotOfScope(); } catch {}
    const slot = opts.slot || opts.sock?.__mahiruSlot || scopeSlot || null;
    const isSub = opts.botKind === 'sub' || opts.sock?.__mahiruBotKind === 'sub' || Boolean(slot && opts.subReport) || Boolean(scopeSlot);
    if (isSub) {
        // Sub-owner resolve na hole owner fallback NA (Msk 2026-12-14
        // 22:40): report jabe na, caller log korbe. Unassigned slot-o
        // Bot Owner-er kache automatic push na.
        if (!slot) return [];
        const subOwner = String((deps.subAdmins || getSubAdmins())[slot] ?? (deps.subAdmins || getSubAdmins())[String(slot)] ?? '');
        return subOwner ? [subOwner] : [];
    }
    return mainNoticeChatIds(config);
}
async function sendTelegramNotice(text, keyboard, opts = {}) {
    const config = tgConfig();
    const { token } = config;
    if (!token || !config.chatId || !text) return false;
    // Same-notice flood guard: max 1 per 10 min; repeat edits existing.
    const nt = require('./noticeThrottle');
    const body = sanitizeLog(String(text).replace(/\*/g, ''), 3500);
    if (!opts.force && !nt.shouldSend(body)) {
        const ex = nt.existingMessage(body);
        if (ex) { try { await editRichNotice(fetch, token, ex.chatId, ex.messageId, body, keyboard); } catch {} }
        return false;
    }
    let any = false;
    const ownerChats = new Set(ownerOnlyChatIds(config));
    const recipients = reportChatIds({ ...opts, text }, config);
    if (!recipients.length) {
        console.warn('[TG CONTROL] report recipient resolve hoy nai (sub-owner nai) — report pathano holo na, owner fallback na.');
        return false;
    }
    // Owner copy-te Sub-Bot <slot>-er bodle bind kora Telegram naam
    // (Msk 2026-12-17, sob jaygay); sub-owner copy ager motoi.
    let noticeSlot = opts.slot || opts.sock?.__mahiruSlot || null;
    if (!noticeSlot) { try { noticeSlot = require('./botScope').slotOfScope(); } catch {} }
    const ownerBody = noticeSlot && subBindName(noticeSlot)
        ? body.replace(new RegExp('Sub-Bot\\s+' + noticeSlot + '\\b', 'g'), subBindName(noticeSlot)) : body;
    for (const chatId of recipients) {
        try {
            // Bot number shudhu original owner-er chat-e; added
            // Bot Admin copy-te number line thakbe na.
            const rcptBody = ownerChats.has(String(chatId)) ? ownerBody : stripBotNumber(body);
            const sent = await sendRichNotice(fetch, token, chatId, rcptBody, keyboard);
            if (sent?.message_id) nt.recordMessage(body, chatId, sent.message_id);
            any = true;
        } catch {}
    }
    return any;
}

// Error report recipients (Msk 2026-12-14 21:58): sub-bot error
// report oi sub-bot owner-er Telegram-e jabe (nijer bot-er error
// shudhu), Bot Owner-er Telegram-eo sob error ager motoi. Onno
// user/admin onner sub error pabe na — tai slot thakle main admin /
// sub-bot admin list-e jabe na. Slot na thakle ager main list-i.
function errorReportChatIds(slot, config = tgConfig(), subAdmins = getSubAdmins()) {
    const { errorRecipients } = require('./errorRouting');
    return errorRecipients({
        slot: slot || null,
        subOwnerId: slot ? (subAdmins?.[slot] ?? subAdmins?.[String(slot)]) : null,
        ownerChatIds: [mainTransfer.effectiveOwnerChatId(config.chatId), ...(mainAdminIds(config) || [])],
        mainNoticeIds: mainNoticeChatIds(config),
    });
}
async function sendErrorReportNotice(text, opts = {}) {
    const config = tgConfig();
    const { token } = config;
    if (!token || !config.chatId || !text) return false;
    const slot = Number(opts.slot) >= 1 ? Number(opts.slot) : null;
    const nt = require('./noticeThrottle');
    const body = sanitizeLog(String(text).replace(/\*/g, ''), 3500);
    // Flood guard ager motoi (10 min), kintu key slot onujayi alada —
    // ek sub-er error onno sub/main-er eki error-ke atke dibe na.
    const throttleKey = (slot ? 'sub' + slot + ' ' : '') + body;
    if (!opts.force && !nt.shouldSend(throttleKey)) {
        const ex = nt.existingMessage(throttleKey);
        if (ex) { try { await editRichNotice(fetch, token, ex.chatId, ex.messageId, body, opts.keyboard); } catch {} }
        return false;
    }
    let any = false;
    const ownerChats = new Set([mainTransfer.effectiveOwnerChatId(config.chatId), ...(mainAdminIds(config) || [])]);
    for (const chatId of errorReportChatIds(slot, config)) {
        try {
            // Sub owner copy-te internal slot label na ('Sub-Bot N'),
            // shudhu 'tomar Bot'; bot number line-o na.
            const rcptBody = ownerChats.has(String(chatId))
                ? (slot && subBindName(slot) ? body.replace(new RegExp('Sub-Bot\\s+' + slot + '\\b', 'g'), subBindName(slot)) : body)
                : stripBotNumber(body.replace(/Sub-Bot\s+\d+/g, 'তোমার Bot'));
            const sent = await sendRichNotice(fetch, token, chatId, rcptBody, opts.keyboard);
            if (sent?.message_id) nt.recordMessage(throttleKey, chatId, sent.message_id);
            any = true;
        } catch {}
    }
    return any;
}

// Forward a WhatsApp media buffer to Telegram with Reply/React/Delete buttons.
async function sendMediaToTelegram({ buffer, type, caption, chatId: waChatId, msgId, participant, fromMe, fileName, mimetype, senderName, text, slot, sock, botKind, keyboard: kbOverride }) {
    const { token } = tgConfig();
    const chatId = reportChatIds({ slot, sock, botKind })[0] || '';
    if (!chatId) console.warn('[TG CONTROL] media report recipient resolve hoy nai (sub-owner nai) — owner fallback na.');
    if (!token || !chatId || !buffer) return false;
    if (buffer.length > 49 * 1024 * 1024) {
        // Age MTProto diye ek file-e (Msk 2026-12-25), na hole part.
        const mtName = fileName || ('mahiru-media.' + (type === 'video' ? 'mp4' : type === 'image' ? 'jpg' : 'bin'));
        const mt = await require('./mtprotoSend').sendDocumentMtproto(
            { token, chatId, buffer, fileName: mtName, caption: String(caption || '').slice(0, 900) });
        if (mt.ok) return true;
        console.warn('[TG CONTROL] media MTProto fail, part fallback:', mt.error);
        // Fail na — part kore pathao (Msk 2026-12-25, sob file).
        const fp = require('./fileParts');
        const name = fileName || ('mahiru-media.' + (type === 'video' ? 'mp4' : type === 'image' ? 'jpg' : 'bin'));
        let okParts = 0;
        for (const part of fp.splitBuffer(buffer, name, { maxPartBytes: fp.SEND_PART_BYTES })) {
            try {
                await tgForm(fetch, token, 'sendDocument', (mode) => {
                    const form = new FormData();
                    form.append('chat_id', chatId);
                    formCaption(form, String(caption || '').slice(0, 800) + '\n📦 Part ' + part.index + '/' + part.total + '\nসব part bot-কে পাঠালে bot জোড়া দিয়ে আসল file বানাবে।', mode);
                    form.append('document', new Blob([part.buffer], { type: 'application/octet-stream' }), part.fileName);
                    return form;
                }, 180000);
                okParts++;
            } catch (e) { console.warn('[TG CONTROL] media part send failed:', e.message); }
        }
        return okParts > 0;
    }
    const extra = require('./telegramExtra');
    const fid = extra.saveForwardedMedia({ slot: slot || sock?.__mahiruSlot || null, chatId: waChatId, msgId, participant, fromMe, type, senderName, text: text || '' });
    const keyboard = kbOverride || { inline_keyboard: [[
        { text: '↩️ Reply', callback_data: 'fwd:reply:' + fid },
        { text: '❤️ React', callback_data: 'fwd:react:' + fid },
        { text: '🗑️ Delete', callback_data: 'fwd:delete:' + fid },
        ...((type === 'voice' || type === 'audio') ? [{ text: '🎙️ Transcribe', callback_data: 'fwd:transcribe:' + fid }] : [])
    ]] };
    const method = type === 'image' ? 'sendPhoto' : type === 'video' ? 'sendVideo'
        : type === 'voice' ? 'sendVoice' : type === 'audio' ? 'sendAudio'
        : type === 'sticker' ? 'sendSticker' : 'sendDocument';
    const field = type === 'image' ? 'photo' : type === 'video' ? 'video'
        : type === 'voice' ? 'voice' : type === 'audio' ? 'audio'
        : type === 'sticker' ? 'sticker' : 'document';
    try {
        // File/media inside rich card first; classic send below is fallback.
        if (type !== 'sticker') {
            try {
                await sendRichMedia(fetch, token, chatId, { buffer, type,
                    caption: (String(caption || '').slice(0, 900)),
                    fileName, mimetype, keyboard });
                return true;
            } catch (e) { console.warn('[TG CONTROL] rich media rejected, classic fallback:', e.message); }
        }
        await tgForm(fetch, token, method, (mode) => {
            const form = new FormData();
            form.append('chat_id', chatId);
            if (caption && type !== 'sticker') formCaption(form, (String(caption).slice(0, 900)), mode);
            form.append(field, new Blob([buffer], { type: mimetype || 'application/octet-stream' }),
                fileName || ('mahiru-media.' + (type === 'image' ? 'jpg' : type === 'video' ? 'mp4' : type === 'voice' ? 'ogg' : type === 'sticker' ? 'webp' : 'bin')));
            form.append('reply_markup', JSON.stringify(mode === 'nostyle' ? pairSerialKeyboard(keyboard) : (mode === 'full' || mode === 'buttons') ? premiumKeyboard(pairSerialKeyboard(keyboard)) : styleKeyboard(pairSerialKeyboard(keyboard))));
            return form;
        }, 120000);
        if (type === 'sticker' && caption) await sendTelegramNotice(caption, keyboard, { slot, sock, botKind });
        return true;
    } catch (e) {
        console.warn('[TG CONTROL] media forward failed:', e.message);
        return sendTelegramNotice(`📎 Media forward failed (${type}).\n${caption || ''}`, keyboard, { slot, sock, botKind });
    }
}


// Incoming WhatsApp TEXT notice (Msk 2026-12-13 08:58: group/inbox-e text
// message dile Telegram-e notice asto na, shudhu chobi/file asto — media
// forward chilo, text-er kono path-i chilo na). Text now notifies exactly
// like media: sender name/tag (never raw LID/number), group/chat name,
// message text, Reply/React/Delete buttons via the same fwd: handler.
function isPlainTextMessage(unwrapped) {
    return Boolean(String(unwrapped?.conversation || '').trim() ||
        String(unwrapped?.extendedTextMessage?.text || '').trim());
}
function buildIncomingTextNotice({ senderName, isOwner, isGroup, groupName, text, time } = {}) {
    const who = isOwner ? '@MSKBro0' : (String(senderName || '').trim() || 'WhatsApp User');
    return [
        `💬 Message — ${who}`,
        isGroup ? `👥 ${String(groupName || '').trim() || 'Group'}` : '📥 Inbox',
        `💬 ${String(text || '').slice(0, 1500)}`,
        `🕒 ${formatDhaka(time || Date.now())}`
    ].join('\n');
}
async function sendTextToTelegram({ caption, chatId: waChatId, msgId, participant, fromMe, senderName, text, slot, sock, botKind }) {
    const { token, chatId } = tgConfig();
    if (!token || !chatId || !caption) return false;
    const extra = require('./telegramExtra');
    const fid = extra.saveForwardedMedia({ slot: slot || sock?.__mahiruSlot || null, chatId: waChatId, msgId, participant, fromMe, type: 'text', senderName, text: text || '' });
    const keyboard = { inline_keyboard: [[
        { text: '↩️ Reply', callback_data: 'fwd:reply:' + fid },
        { text: '❤️ React', callback_data: 'fwd:react:' + fid },
        { text: '🗑️ Delete', callback_data: 'fwd:delete:' + fid }
    ]] };
    return sendTelegramNotice(caption, keyboard, { slot, sock, botKind });
}

// AI reply notice (Msk 2026-12-14 16:56): inbox/group-e AI/chatbot
// auto-reply gele sei reply Telegram-eo asbe — Msk dekhte parbe bot
// ki reply dilo. Rich card: group/inbox real name, kar message-er
// reply (tag/name, number na), AI reply full text, Dhaka time.
// Sub-bot-er AI reply tar owner-er Telegram-e jay (Main/Sub label
// chara); unassigned sub-bot hole main notice-e jay, hariye jay na.
// Silent ON / Full OFF-e AI reply hoy na, notice-o na. Exact same
// reply 60s-er moddhe repeat hole dedupe (spam control), kintu
// alada AI reply kokhono throttle-e atke na.
const aiReplyNoticeSeen = new Map(); // chatId|reply -> ts
function aiReplySenderLabel(senderName) {
    const name = String(senderName || '').trim().replace(/^@+/, '');
    if (!name || /^\+?\d[\d\s-]{5,}$/.test(name) || /@lid$/i.test(name)) return '@WhatsApp User';
    return '@' + name.slice(0, 60);
}
function buildAiReplyNotice({ isGroup, groupName, senderName, userText, replyText, time, voice } = {}) {
    const where = isGroup
        ? '👥 ' + (String(groupName || '').trim() || 'Group')
        : '📥 Inbox';
    const lines = [
        `🤖 AI Reply — ${where}`,
        `👤 ${aiReplySenderLabel(senderName)}`,
    ];
    const user = String(userText || '').trim();
    if (user) lines.push(`💬 ${user.slice(0, 500)}`);
    lines.push(`${voice ? '🎙️' : '🤖'} ${String(replyText || '').trim().slice(0, 2500)}`);
    lines.push(`🕒 ${formatDhaka(time || Date.now())}`);
    return lines.join('\n');
}
function aiReplyKeyboard({ chatId, slot, forSubOwner } = {}) {
    if (forSubOwner && slot) {
        return { inline_keyboard: [[
            { text: '🎛️ আমার Bot Control', callback_data: 'subctx:' + slot + ':menu' },
            { text: '🏠 Main Menu', callback_data: 'menu' }
        ]] };
    }
    return { inline_keyboard: [[
        { text: '💬 Chat Thread', callback_data: 'aireplychat:' + encodeURIComponent(String(chatId || '')) },
        { text: '🏠 Main Menu', callback_data: 'menu' }
    ]] };
}
async function notifyAiReply(opts = {}) {
    try {
        const replyText = String(opts.replyText || '').trim();
        const chatId = String(opts.chatId || '');
        if (!replyText || !chatId || chatId === 'status@broadcast') return false;
        if (opts.sock) {
            try { if (require('./botMode').isWhatsAppSilentSock(opts.sock)) return false; } catch {}
        }
        const now = opts.now ?? Date.now();
        const dedupeKey = chatId + '|' + replyText.slice(0, 300);
        if (now - (aiReplyNoticeSeen.get(dedupeKey) || 0) < 60000) return false;
        aiReplyNoticeSeen.set(dedupeKey, now);
        if (aiReplyNoticeSeen.size > 200) {
            for (const [k, v] of aiReplyNoticeSeen) if (now - v >= 60000) aiReplyNoticeSeen.delete(k);
        }
        const isGroup = opts.isGroup ?? chatId.endsWith('@g.us');
        let groupName = String(opts.groupName || '').trim();
        if (isGroup && (!groupName || groupName === 'Group')) {
            try { groupName = require('./telegramInbox').getChat(chatId)?.groupName || groupName; } catch {}
        }
        // Thread-e AI reply-tao thakuk — Chat Thread button khulle
        // incoming + AI reply dutai dekha jabe.
        try {
            require('./telegramInbox').record({
                chatId, msgId: 'ai-' + now + '-' + Math.random().toString(36).slice(2, 8),
                senderName: 'Mahiru AI', isGroup, groupName, fromMe: true,
                text: replyText.slice(0, 1000), time: now
            });
        } catch {}
        const text = buildAiReplyNotice({ ...opts, isGroup, groupName, replyText, time: now });
        let scopeSlot = null;
        try { scopeSlot = require('./botScope').slotOfScope(); } catch {}
        const slot = opts.slot || opts.sock?.__mahiruSlot || scopeSlot || null;
        const isSub = opts.botKind === 'sub' || opts.sock?.__mahiruBotKind === 'sub' || Boolean(scopeSlot) || Boolean(slot && opts.subReport);
        const subOwnerId = isSub && slot ? String(getSubAdmins()[slot] ?? getSubAdmins()[String(slot)] ?? '') : '';
        const config = tgConfig();
        if (!config.token) return false;
        // Sub AI card sub-owner na pele owner fallback NA.
        const recipients = isSub ? (subOwnerId ? [subOwnerId] : []) : mainNoticeChatIds(config);
        if (isSub && !recipients.length) console.warn('[TG AI REPLY] sub-owner resolve hoy nai — card pathano holo na, owner fallback na.');
        if (!recipients.length) return false;
        const keyboard = aiReplyKeyboard({ chatId, slot, forSubOwner: Boolean(subOwnerId) });
        const body = subOwnerId
            ? require('./subBotUserLimit').guestSafeText(text)
            : sanitizeLog(text.replace(/\*/g, ''), 3500);
        let any = false;
        for (const rcpt of recipients) {
            try {
                if (opts.sendImpl) { any = Boolean(await opts.sendImpl(rcpt, body, keyboard)) || any; }
                else { await sendRichNotice(opts.fetchImpl || fetch, config.token, rcpt, body, keyboard); any = true; }
            } catch (e) { console.warn('[TG AI REPLY] notice failed:', e?.message || e); }
        }
        return any;
    } catch (e) {
        console.warn('[TG AI REPLY] notify failed:', e?.message || e);
        return false;
    }
}

module.exports = { replyQuoteOf, replyQuoteLines, replyQuoteText, withReplyQuote, DEFAULT_REPLY_PRESETS, loadCustomReplyPresets, saveCustomReplyPresets, allReplyPresets, replyPresetRows, replyPresetText, richFromText, cleanNoticeText, richButtonsHtml, choiceTagHtml, RICH_FULL_WIDTH_LINE, detailsHtml, stripFiller, richListHtml, richInline, pairingCodeText, pairingNumberLine, pairingFailureText, copyButton, copyCodeButton, stripCopyButtons, startTelegramControl, setupBotMenu, BOT_COMMANDS, handleTelegramUpdate, isAuthorizedTelegramUpdate, isSubAdminActionAllowed, getSubAdmins, setSubAdmin, getMainAdmins, setMainAdmins, getSubBotAdmins, setSubBotAdmins, getSubBotUserLimitSettings, saveSubBotUserLimitSettings, mainNoticeChatIds, ownerOnlyChatIds, reportChatIds, slotForSubAdmin, slotsForSubAdmin, isGuestActionAllowed, guestOwnPairingSlot, isOwnerOnlyAction, maskTelegramId, buildStatusText, buildSubStatusText, helpTgCats, EXTRA_CATS, MAIN_CATS, WA_CATS, TOOLS_CATS, OWNER_CATS, buildShortStatusText, buildStartStatusText, buildStartSubStatusText, expandableStatusText, richCaptionHtml, plainTextFromHtml, sendRichNotice, editRichNotice, sendRichMedia, RICH_FOOTER, tgConfig, mainKeyboard, pushLog, recentLogs, sendTelegramNotice, sendErrorReportNotice, errorReportChatIds, sendMediaToTelegram, sendTextToTelegram, isPlainTextMessage, buildIncomingTextNotice, buildAiReplyNotice, aiReplyKeyboard, notifyAiReply, extraSchedulerTick, notifyGroupActivity, notifyNewGroupJoined, buildNewGroupNotice, newGroupNoticeKeyboard, handleGroupMetadataUpdate, diffGroupMetadata, setPairingInfo, sendPairingToTelegram, waitForPairingSocket, pairCodeKeyboard, subPairKeyboard, resendRemainingSec, startResendCountdown, stopResendCountdown, RESEND_COOLDOWN_MS, notifyConnectionEvent, notifySubBotEvent, getTgUsers, recordTgUser, getTgUsernameId, tgIdCardText, tgBroadcastRecipients, adminBroadcastEnabled, setAdminBroadcast, subBotNumberLine, subLabel, subBindName, allBotNumberLines, stripBotNumber, botLineForViewer, mainNeedsPairing, subNeedsPairing, subManageKeyboard, subHomeKeyboard, subHomeCats, subCatKeyboard, mainHomeKeyboard, scopedDataRel, ownRecentLogs, getSubDailyReport, setSubDailyReport, tgApi, tgForm, pairSerialKeyboard, toggleStateLines, withToggleStateList, premiumRenderState, learnAdminPremium };
