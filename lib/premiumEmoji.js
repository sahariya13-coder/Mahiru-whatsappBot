/**
 * Telegram Premium (custom) emoji, ported from the Ryze bot source
 * (PREMIUM_EMOJI_MAP + apply_premium_emojis + pbtn).
 * Text: mapped emoji -> <tg-emoji emoji-id="...">alt</tg-emoji> (HTML mode),
 * idempotent, never inside <code>/<pre>/existing <tg-emoji>/tags.
 * Buttons: leading (or trailing) mapped emoji -> icon_custom_emoji_id,
 * stripped from the label like Ryze pbtn. Callers retry staged/plain on
 * rejection. Rendering is attempted for everyone; Telegram eligibility
 * (bot creator Premium / Fragment username) decides, see below.
 */
const PREMIUM_EMOJI_MAP = {
    "🎁": [
        "5875180111744995604",
        "🎁"
    ],
    "📊": [
        "5877485980901971030",
        "📊"
    ],
    "🛒": [
        "5983399041197675256",
        "🏪"
    ],
    "⏰": [
        "5985616167740379273",
        "⏰"
    ],
    "⏱️": [
        "5897490345133872272",
        "⏱"
    ],
    "⏱": [
        "5897490345133872272",
        "⏱"
    ],
    "⏳": [
        "5960751816084820359",
        "⏲️"
    ],
    "🕒": [
        "5778605968208170641",
        "🕒"
    ],
    "🕛": [
        "5778605968208170641",
        "🕒"
    ],
    "🚪": [
        "5877341274863832725",
        "🚪"
    ],
    "🔑": [
        "6005570495603282482",
        "🔑"
    ],
    "📱": [
        "6035206109248098882",
        "📱"
    ],
    "📲": [
        "5931250188239770853",
        "📲"
    ],
    "🔥": [
        "6008118472066732010",
        "🔥"
    ],
    "🪙": [
        "5996797032763760544",
        "🪙"
    ],
    "✅": [
        "6183748906094953994",
        "✅"
    ],
    "❌": [
        "5778527486270770928",
        "❌"
    ],
    "🟢": [
        "6084839855127267936",
        "🟢"
    ],
    "🔴": [
        "5967333011652350314",
        "🔴"
    ],
    "⚪": [
        "5994324703559290598",
        "⚪️"
    ],
    "⚠️": [
        "5881702736843511327",
        "⚠️"
    ],
    "⚠": [
        "5881702736843511327",
        "⚠️"
    ],
    "⚡️": [
        "5843553939672274145",
        "⚡️"
    ],
    "⚡": [
        "5843553939672274145",
        "⚡️"
    ],
    "⛔️": [
        "5872829476143894491",
        "🚫"
    ],
    "⛔": [
        "5872829476143894491",
        "🚫"
    ],
    "🚫": [
        "5872829476143894491",
        "🚫"
    ],
    "🔒": [
        "5879895758202735862",
        "🔒"
    ],
    "🔓": [
        "6034962180875490251",
        "🔓"
    ],
    "🛡️": [
        "5926783847453692661",
        "🛡"
    ],
    "🛡": [
        "5926783847453692661",
        "🛡"
    ],
    "🏠": [
        "5967822972931542886",
        "🏠"
    ],
    "⬅️": [
        "5875082500023258804",
        "⬅️"
    ],
    "⬅": [
        "5875082500023258804",
        "⬅️"
    ],
    "➡️": [
        "5877468380125990242",
        "➡️"
    ],
    "➡": [
        "5877468380125990242",
        "➡️"
    ],
    "🔄": [
        "5839200986022812209",
        "🔄"
    ],
    "▶️": [
        "6084704202880191624",
        "▶️"
    ],
    "▶": [
        "6084704202880191624",
        "▶️"
    ],
    "⏸️": [
        "5042036407137207122",
        "⏸"
    ],
    "⏸": [
        "5042036407137207122",
        "⏸"
    ],
    "🔔": [
        "5909201569898827582",
        "🔔"
    ],
    "🔕": [
        "5909123362839335003",
        "🔕"
    ],
    "✨": [
        "5848021027782661221",
        "🌟"
    ],
    "🎉": [
        "5994502837327892086",
        "🎉"
    ],
    "💰": [
        "5811989245761426317",
        "💰"
    ],
    "💸": [
        "5967390100357648692",
        "💵"
    ],
    "🏆": [
        "5961051261204696786",
        "🥇"
    ],
    "💎": [
        "5963312935148195483",
        "💎"
    ],
    "💡": [
        "5042264341051605743",
        "💡"
    ],
    "💣": [
        "6084620910579420585",
        "💣"
    ],
    "💬": [
        "5886666250158870040",
        "💬"
    ],
    "📞": [
        "5897567714674741148",
        "📞"
    ],
    "📢": [
        "5771695636411847302",
        "📢"
    ],
    "📣": [
        "5771695636411847302",
        "📢"
    ],
    "📦": [
        "5924720918826848520",
        "📦"
    ],
    "🌐": [
        "5879585266426973039",
        "🌐"
    ],
    "👉": [
        "5877468380125990242",
        "➡️"
    ],
    "🔍": [
        "5874960879434338403",
        "🔎"
    ],
    "📌": [
        "5908961403917570106",
        "📌"
    ],
    "📅": [
        "5967412305338568701",
        "📅"
    ],
    "🗓️": [
        "5967412305338568701",
        "📅"
    ],
    "🗓": [
        "5967412305338568701",
        "📅"
    ],
    "✍️": [
        "5879841310902324730",
        "✏️"
    ],
    "✍": [
        "5879841310902324730",
        "✏️"
    ],
    "📝": [
        "6008090211181923982",
        "📝"
    ],
    "📋": [
        "5839323457015256759",
        "📄"
    ],
    "📄": [
        "5839323457015256759",
        "📄"
    ],
    "⚙️": [
        "5877260593903177342",
        "⚙"
    ],
    "⚙": [
        "5877260593903177342",
        "⚙"
    ],
    "ℹ️": [
        "5879785854284599288",
        "ℹ️"
    ],
    "ℹ": [
        "5879785854284599288",
        "ℹ️"
    ],
    "🆔": [
        "5936017305585586269",
        "🪪"
    ],
    "👤": [
        "5771887475421090729",
        "👤"
    ],
    "👥": [
        "5915556996215476302",
        "👥"
    ],
    "🤖": [
        "5983582264502523326",
        "🤖"
    ],
    "🎡": [
        "5785326857587003471",
        "🪄"
    ],
    "🎯": [
        "6192697165513492134",
        "⭐"
    ],
    "📺": [
        "5836749569014109509",
        "📺"
    ],
    "🌙": [
        "5041906342642582678",
        "🌙"
    ],
    "🌅": [
        "6005924903419646424",
        "🌞"
    ],
    "☀️": [
        "6005924903419646424",
        "🌞"
    ],
    "☀": [
        "6005924903419646424",
        "🌞"
    ],
    "🌆": [
        "6005928962163742139",
        "🌝"
    ],
    "🌃": [
        "5041906342642582678",
        "🌙"
    ],
    "👋": [
        "5994750571041525522",
        "👋"
    ],
    "🚀": [
        "6147654280112248427",
        "🚀"
    ],
    "0️⃣": [
        "6118457393081749065",
        "0️⃣"
    ],
    "1️⃣": [
        "5780689203440390462",
        "1️⃣"
    ],
    "2️⃣": [
        "6084472459329800521",
        "2️⃣"
    ],
    "3️⃣": [
        "6084542458706791202",
        "3️⃣"
    ],
    "4️⃣": [
        "6084822481984555965",
        "4️⃣"
    ],
    "5️⃣": [
        "6084727812315416934",
        "5️⃣"
    ],
    "6️⃣": [
        "6084475976908016761",
        "6️⃣"
    ],
    "7️⃣": [
        "6084737347142814416",
        "7️⃣"
    ],
    "8️⃣": [
        "6084508854882667246",
        "8️⃣"
    ],
    "9️⃣": [
        "6120529628902721739",
        "9️⃣"
    ]
};

// --- Mahiru curated layer (own arrangement, Ryze IDs as the pool) ---
// Mahiru UI emoji not in the Ryze map get a semantically matching premium
// icon from the pool, so every category/button/message looks consistent:
// people=👤, admin=🏆, safety=🛡/🔒, tools=⚙, media=🎡, alerts=⚠, add=✨.
const CURATED = {
    '👥':'👤','👑':'🏆','➕':'✨','➖':'🚫','🗑️':'💣','🗑':'💣','✏️':'✍️','✏':'✍️',
    '📥':'💬','🔗':'🌐','🛠️':'⚙️','🛠':'⚙️','💾':'📦','♻️':'🔄','♻':'🔄','🎛️':'⚙️','🎛':'⚙️',
    '🔐':'🔒','🧾':'📄','🧠':'📊','🩺':'🛡️','📸':'🎡','🖼️':'🎡','🖼':'🎡','🚨':'⚠️',
    '🔊':'📢','🎨':'🎡','❤️':'💎','❤':'💎','🧹':'✨','📎':'📌','📜':'📄','🎂':'🎉',
    '🎙️':'📞','🎙':'📞','🧮':'📊','❓':'ℹ️','👁️':'🔍','👁':'🔍','💗':'💎','😀':'👋',
    '🏓':'⚡','📶':'📊','🕌':'🌙','💤':'🌙','🎵':'🔔','🔇':'🔕','🔌':'⚡','📁':'📦',
    '📩':'💬','🗳️':'📊','🗳':'📊','🙈':'🔒','🔤':'✍️','👍':'✅','✉️':'💬','✉':'💬',
    '🧩':'🎡','🎭':'🎡','📵':'🚫','📍':'📌','🎮':'🎯','🌸':'✨','⏻':'⚡','↩️':'⬅️','↩':'⬅️',
    '⬆️':'🚀','⬆':'🚀','🗄️':'📦','🗄':'📦','🌤️':'☀️','🌤':'☀️','🌡️':'☀️','🌡':'☀️',
    '👀':'🔍','🏷️':'📌','🏷':'📌','👢':'🚫','😂':'👋','😮':'👋','🧑':'👤','🙋':'👤'
};
for (const [em, pool] of Object.entries(CURATED)) {
    if (!PREMIUM_EMOJI_MAP[em] && PREMIUM_EMOJI_MAP[pool]) PREMIUM_EMOJI_MAP[em] = [PREMIUM_EMOJI_MAP[pool][0], PREMIUM_EMOJI_MAP[pool][1]];
}

// NOTE (2026-12-13 audit): a "FRESH" override layer with 40 IDs copied from
// public catalogs was REMOVED. Those IDs are not in the Ryze map and were
// silently stripped by Telegram even for a Premium bot owner, so buttons
// showed no emoji. Every ID below now comes from the Ryze bot's working
// PREMIUM_EMOJI_MAP (75 unique IDs); CURATED only re-points Mahiru UI emoji
// at the closest real Ryze ID (Admin crown->trophy, Inbox->chat, etc.).
const KEYS = Object.keys(PREMIUM_EMOJI_MAP).sort((a, b) => b.length - a.length);
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ALT = KEYS.map(escRe).join('|');
const PREMIUM_RE = new RegExp(`<tg-emoji\\b[^>]*>[\\s\\S]*?</tg-emoji>|<code\\b[^>]*>[\\s\\S]*?</code>|<pre\\b[^>]*>[\\s\\S]*?</pre>|<[^>]+>|(${ALT})`, 'g');
const LEADING_RE = new RegExp(`^(${ALT})`);
const TRAILING_RE = new RegExp(`\\s+(${ALT})$`);
const escHtml = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function applyPremiumEmojis(text) {
    if (!text || typeof text !== 'string') return text;
    return text.replace(PREMIUM_RE, (m, em) => {
        if (!em) return m;
        const [cid, fb] = PREMIUM_EMOJI_MAP[em];
        return `<tg-emoji emoji-id="${cid}">${fb}</tg-emoji>`;
    });
}
// Plain text -> safe HTML with premium emoji (escapes user <>& first).
const premiumHtml = (text) => applyPremiumEmojis(escHtml(text));
// Verified Telegram rule (Bot API docs, Bot API 9.4): custom emoji in bot
// messages/buttons are allowed only if (1) the bot OWNER (BotFather creator
// account) has Telegram Premium — then in private/group/supergroup chats ALL
// viewers see them — or (2) the bot has a Fragment-purchased additional
// username — everywhere. An admin added in code having Premium does NOT
// entitle the bot, and viewer Premium is irrelevant. So rendering is
// attempted for EVERYONE, and Telegram's own response decides: API
// rejection or silent stripping (ok:true, entities removed — the failure
// mode for an ineligible bot) downgrades the persisted render mode
// full -> text/buttons -> plain (normal emoji), retried after
// ELIGIBLE_RETRY_MS or when the owner interacts with is_premium true.
// adminPremium is tracked for diagnostics only and never gates rendering.
let adminPremium = null;
let premiumEligible = null;
let premiumEligibleAt = 0;
let renderMode = 'full'; // 'full' | 'text' | 'buttons' | 'plain'
let renderModeAt = 0;
const ELIGIBLE_RETRY_MS = 6 * 60 * 60 * 1000;
const setAdminPremium = (v) => { adminPremium = (v === null || v === undefined) ? null : !!v; };
const getAdminPremium = () => adminPremium;
const setPremiumEligible = (v, at = Date.now()) => { premiumEligible = (v === null || v === undefined) ? null : !!v; premiumEligibleAt = premiumEligible === null ? 0 : at; };
const getPremiumEligible = () => premiumEligible;
const getPremiumEligibleAt = () => premiumEligibleAt;
const setRenderMode = (mode, at = Date.now()) => { renderMode = ['full','text','buttons','plain'].includes(mode) ? mode : 'full'; renderModeAt = at; };
const getRenderMode = () => renderMode;
const getRenderModeAt = () => renderModeAt;
// Effective mode now: a downgrade older than the retry window re-tests full.
function effectiveRenderMode() {
    if (renderMode !== 'full' && Date.now() - renderModeAt >= ELIGIBLE_RETRY_MS) return 'full';
    return renderMode;
}
const premiumRenderEnabled = () => effectiveRenderMode() !== 'plain';
// --- Button colors (Msk 2026-12-13, redesigned after screenshots):
// "সুন্দর করে কালার সাজানো থাকবে, দেখতে যেন সুন্দর লাগে ইউনিক লাগে" —
// the old scheme made chat lists a wall of blue (keyword rule) and grids
// a random blue/dark mix. Bot API `style` only allows 'primary' (blue) /
// 'success' (green) / 'danger' (red) / omitted (default dark), so the
// design is a coordinated pattern system on those four:
//   SEMANTIC (always wins): success = ON/activate/add/approve/confirm-yes,
//     danger = OFF/delete/remove/ban/kick/leave/restart/reset/revoke,
//     Main Menu + Next = blue, Back/Prev/Cancel = default dark.
//   SERIAL LISTS ("1. Name", "2. Name", chat/group/member/sub-bot lists):
//     blue/green checkerboard by serial number — vibrant, never a wall of
//     one color, no dull dark cells; 👥/👤 icon tells group vs personal.
//   CATEGORY rows (full-width "1. 📊 Status & Info (6)"): alternate
//     blue/green down the list.
//   COMMAND GRIDS (Automation, WA Control, More Tools, Owner, Toggles,
//     Extra Control...): diagonal stripes (row+col) % 3 ->
//     blue / green / dark, balanced on every screen, neighbours always
//     differ, same pattern everywhere so it looks designed, not random.
//   SINGLE full-width action rows: blue (key action), unless semantic.
// Explicit btn.style from a caller always wins ('default' = force dark).
// Returns null for default.
const GRID_PATTERN = ['primary', 'success', null];
function buttonStyle(btn, row = 0, col = 0, rowLen = 2) {
    if (!btn || typeof btn !== 'object') return null;
    if (btn.style) return btn.style === 'default' ? null : btn.style;
    const text = String(btn.text || '');
    const cb = String(btn.callback_data || '');
    const serialMatch = text.match(/^\s*(\d+)[.)]\s*/);
    const t = text.replace(/^\s*\d+[.)]\s*/, ''); // label without serial
    const low = t.toLowerCase();
    // Navigation footer: Back/Prev/Cancel neutral, Main Menu/Next blue.
    if (/^(⬅️|⬅|↩️|↩)\s*(back|prev)/i.test(t) || /^❌\s*cancel$/i.test(t)) return null;
    if (/main menu|🏠\s*menu|sub-bot \d+ menu/i.test(t) || cb === 'menu' || cb === 'guestmenu') return 'primary';
    if (/^next\b/i.test(t)) return 'primary';
    // Filter tabs (All/Groups/Inbox): selected green, others neutral.
    if (/^inboxchats:/.test(cb)) return /^✅/.test(t) ? 'success' : null;
    // Toggle state labels ("X: ON ✅" / "X: OFF ❌") color by current state.
    if (/:\s*on\s*✅?\s*$/i.test(t) || /\bon ✅\s*$/.test(t)) return 'success';
    if (/:\s*off\s*❌?\s*$/i.test(t) || /\boff ❌\s*$/.test(t)) return 'danger';
    // Neutral/positive exceptions that merely contain a danger word:
    // preset replies (callback "...preset:..." contains "reset"),
    // RemoveBG tool, unmute-all, cache cleanup. Never red.
    if (/preset:/i.test(cb) && !/xpreset/i.test(cb)) return GRID_PATTERN[(row + col) % 3];
    if (/removebg/i.test(cb) || /unmuteall/i.test(cb)) return /unmuteall/i.test(cb) ? 'success' : 'primary';
    if (/\bclear\b/i.test(t) && /cache/i.test(t)) return null;
    // Destructive / OFF actions first, so "✅ Hya, Delete" is red, not green.
    if (/\b(delete|remove|kick|leave|logout|restart|reset|revoke|demote|reject|decline|lockdown|deactivate|disable)\b/i.test(t)
        || /\bban\b(?!\s+list)/i.test(t) || /^🔴/.test(t) || /\boffline\b/i.test(t)
        || /^(⛔|🚫|👢|🗑️|🗑|➖)/.test(t) && !/ban list|spam/i.test(t)
        || /\b(clear|block)\b/i.test(t) && !/unblock/i.test(t)
        || /\boff\b/i.test(t) && !/\bon\s*\/\s*off\b/i.test(t)
        || /(_off|:off|off_yes|clearsession|ban:)/i.test(cb) && !/banlist/.test(cb)
        || /(?:^|[:_-])(delete|remove|restart|reset|revoke|leave|kick|demote|reject)(?:[:_-]|$)/i.test(cb)) return 'danger';
    if (/⚠️?\s*(action:\s*)?warn\b/i.test(t) || /^🔇\s*mute/i.test(t)) return 'danger';
    // Positive actions.
    if (/^✅/.test(t) || /^➕/.test(t) || /^🟢/.test(t) || /\bonline\b/i.test(t) || /\b(add|activate|enable|approve|connect|unblock|promote|start|unmute|unarchive)\b/i.test(t)
        || /\bon koro\b/i.test(t) || /⬆️|⬆/.test(t) || /(_on|:on|activate|approve|promote|unblock)/i.test(cb)) return 'success';
    // Category rows alternate blue/green (full-width, vibrant).
    if (/cat:/.test(cb) && serialMatch) {
        return Number(serialMatch[1]) % 2 === 1 ? 'primary' : 'success';
    }
    // Serial list items: blue/green checkerboard by serial number.
    if (serialMatch) return Number(serialMatch[1]) % 2 === 1 ? 'primary' : 'success';
    // Single full-width action row = key action, blue.
    if (rowLen === 1) return 'primary';
    // Command grids: diagonal blue/green/dark stripes.
    return GRID_PATTERN[(row + col) % 3];
}
function styleButton(btn, row = 0, col = 0, rowLen = 2) {
    if (!btn || typeof btn !== 'object' || typeof btn.text !== 'string') return btn;
    const style = buttonStyle(btn, row, col, rowLen);
    if (!style) { const { style: _drop, ...rest } = btn; return btn.style ? rest : btn; }
    return btn.style === style ? btn : { ...btn, style };
}
function styleKeyboard(keyboard) {
    if (!keyboard?.inline_keyboard) return keyboard;
    return { ...keyboard, inline_keyboard: keyboard.inline_keyboard.map((row, r) => row.map((btn, c) => styleButton(btn, r, c, row.length))) };
}
// Last-resort fallback if Telegram ever rejects `style` itself.
function stripStyleKeyboard(keyboard) {
    if (!keyboard?.inline_keyboard) return keyboard;
    return { ...keyboard, inline_keyboard: keyboard.inline_keyboard.map(row => row.map(btn => {
        if (!btn || typeof btn !== 'object' || !btn.style) return btn;
        const { style: _drop, ...rest } = btn; return rest;
    })) };
}
const hasButtonStyle = (keyboard) => !!keyboard?.inline_keyboard?.some(row => row.some(btn => btn?.style));
function premiumButton(btn, row = 0, col = 0, rowLen = 2) {
    if (!btn || typeof btn !== 'object' || typeof btn.text !== 'string') return btn;
    const style = buttonStyle(btn, row, col, rowLen);
    const withStyle = (b) => style ? { ...b, style } : (() => { const { style: _d, ...rest } = b; return rest; })();
    if (btn.icon_custom_emoji_id) return withStyle(btn);
    const stripped = btn.text.replace(/^\s+/, '');
    // Serial lists: "1. 📊 Label" — keep serial, icon from emoji after it.
    const serial = stripped.match(/^(\d+[.)]\s*)/);
    const rest0 = serial ? stripped.slice(serial[1].length) : stripped;
    const lead = rest0.match(LEADING_RE);
    if (lead) {
        const first = lead[1];
        let rest = rest0.slice(lead[0].length).replace(/^\s+/, '');
        let m2;
        while ((m2 = rest.match(LEADING_RE))) rest = rest.slice(m2[0].length).replace(/^\s+/, '');
        // Ryze pbtn: label emoji stripped, premium icon shown before text.
        // Normal-emoji fallback happens only if Telegram API errors (tgApi retry plain).
        return withStyle({ ...btn, text: (serial ? serial[1] : '') + (rest || first), icon_custom_emoji_id: PREMIUM_EMOJI_MAP[first][0] });
    }
    const trail = btn.text.replace(/\s+$/, '').match(TRAILING_RE);
    if (trail) {
        const base = btn.text.replace(/\s+$/, '').slice(0, trail.index).replace(/\s+$/, '');
        return withStyle({ ...btn, text: base || trail[1], icon_custom_emoji_id: PREMIUM_EMOJI_MAP[trail[1]][0] });
    }
    return withStyle(btn);
}
function premiumKeyboard(keyboard) {
    if (!keyboard?.inline_keyboard) return keyboard;
    return { ...keyboard, inline_keyboard: keyboard.inline_keyboard.map((row, r) => row.map((btn, c) => premiumButton(btn, r, c, row.length))) };
}
const hasPremium = (body) => /tg-emoji|icon_custom_emoji_id/.test(JSON.stringify(body || {}));
// Transform an outgoing Bot API JSON body. Returns null when the persisted
// render mode is 'plain' (Telegram rejected/stripped custom emoji) or
// nothing applies — caller then sends the original body with normal emoji.
// mode: 'full' (text+buttons), 'text' (tg-emoji only, plain buttons) or
// 'buttons' (icon buttons only, plain text) for staged API-error fallback;
// defaults to the effective persisted mode.
function premiumBody(method, body, mode) {
    if (!body || typeof body !== 'object') return null;
    mode = mode || effectiveRenderMode();
    if (mode === 'plain') return null;
    if (!['sendMessage', 'editMessageText', 'sendPhoto', 'sendVideo', 'sendDocument', 'sendAudio', 'sendVoice', 'sendAnimation', 'editMessageCaption', 'sendRichMessage', 'editEphemeralMessageText'].includes(method)) return null;
    const out = { ...body };
    let changed = false;
    // Rich Messages: tg-emoji is supported inside rich HTML; button icons
    // ride reply_markup as usual. Never touch text/caption when a
    // rich_message is present (editMessageText takes one or the other).
    if (mode !== 'buttons' && typeof out.rich_message?.html === 'string' && out.rich_message.html) {
        out.rich_message = { ...out.rich_message, html: applyPremiumEmojis(out.rich_message.html) };
        changed = true;
    }
    if (mode !== 'buttons' && !out.rich_message) {
        for (const field of ['text', 'caption']) {
            if (typeof out[field] !== 'string' || !out[field]) continue;
            if (out.parse_mode === 'HTML') out[field] = applyPremiumEmojis(out[field]);
            else if (!out.parse_mode) { out[field] = premiumHtml(out[field]); out.parse_mode = 'HTML'; }
            else continue;
            changed = true;
        }
    }
    if (mode !== 'text' && out.reply_markup?.inline_keyboard) { out.reply_markup = premiumKeyboard(out.reply_markup); changed = true; }
    return changed && hasPremium(out) ? out : null;
}
module.exports = { PREMIUM_EMOJI_MAP, applyPremiumEmojis, premiumHtml, premiumButton, premiumKeyboard, premiumBody, escHtml, setPremiumEligible, getPremiumEligible, getPremiumEligibleAt, setAdminPremium, getAdminPremium, premiumRenderEnabled, setRenderMode, getRenderMode, getRenderModeAt, effectiveRenderMode, buttonStyle, styleButton, styleKeyboard, stripStyleKeyboard, hasButtonStyle };
