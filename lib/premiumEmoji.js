/**
 * Telegram Premium (custom) emoji, ported from the Ryze bot source
 * (PREMIUM_EMOJI_MAP + apply_premium_emojis + pbtn).
 * Text: mapped emoji -> <tg-emoji emoji-id="...">alt</tg-emoji> (HTML mode),
 * idempotent, never inside <code>/<pre>/existing <tg-emoji>/tags.
 * Buttons: leading (or trailing) mapped emoji -> icon_custom_emoji_id,
 * stripped from the label like Ryze pbtn. Callers retry plain on rejection.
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
    if (!PREMIUM_EMOJI_MAP[em] && PREMIUM_EMOJI_MAP[pool]) PREMIUM_EMOJI_MAP[em] = [PREMIUM_EMOJI_MAP[pool][0], em];
}

// --- Fresh IDs searched from public catalogs (not invented) ---
// Sources: github.com/crubly/bftg-skill (ID table), github.com/abbosahmad/
// telegram-premium-emojis (status/home/back), telegram-bot-ui.hlixli.com
// TgPremiumIcons pack (heart/mic/chat/tag/paint). Function-matched overrides;
// anything not listed keeps the Ryze-pool curated icon above. Plain retry in
// tgApi/tgForm covers rejection (e.g. bot owner without Premium).
const FRESH = {
    '⚙️':['5870982283724328568','⚙️'],'⚙':['5870982283724328568','⚙️'],
    '👤':['5870994129244131212','👤'],'👥':['5870772616305839506','👥'],
    '📁':['5870528606328852614','📁'],'📊':['5870930636742595124','📊'],
    '🏠':['5807868868886009920','🏠'],'⬅️':['5877536313623711363','⬅️'],'⬅':['5877536313623711363','⬅️'],
    '🔒':['6037249452824072506','🔒'],'🔓':['6037496202990194718','🔓'],
    '📣':['6039422865189638057','📣'],'📢':['6039422865189638057','📢'],
    '✅':['5870633910337015697','✅'],'❌':['5870657884844462243','❌'],
    '✏️':['5870676941614354370','✏️'],'✏':['5870676941614354370','✏️'],
    '🗑️':['5870875489362513438','🗑️'],'🗑':['5870875489362513438','🗑️'],
    '📎':['6039451237743595514','📎'],'🔗':['5769289093221454192','🔗'],
    'ℹ️':['6028435952299413210','ℹ️'],'ℹ':['6028435952299413210','ℹ️'],
    '🤖':['6030400221232501136','🤖'],'👁️':['6037397706505195857','👁️'],'👁':['6037397706505195857','👁️'],
    '⬆️':['5963103826075456248','⬆️'],'⬆':['5963103826075456248','⬆️'],
    '⬇️':['6039802767931871481','⬇️'],'⬇':['6039802767931871481','⬇️'],
    '🔔':['6039486778597970865','🔔'],'🎁':['6032644646587338669','🎁'],
    '⏰':['5983150113483134607','⏰'],'🎉':['6041731551845159060','🎉'],
    '✍️':['5870753782874246579','✍️'],'✍':['5870753782874246579','✍️'],
    '🖼️':['6035128606563241721','🖼️'],'🖼':['6035128606563241721','🖼️'],
    '📍':['6042011682497106307','📍'],'📦':['5884479287171485878','📦'],
    '📅':['5890937706803894250','📅'],'🏷️':['5886285355279193209','🏷️'],'🏷':['5886285355279193209','🏷️'],
    '🖌️':['6050679691004612757','🖌️'],'🎨':['6050679691004612757','🎨'],
    '🔄':['5345906554510012647','🔄'],'🪙':['5904462880941545555','🪙'],
    '⚠️':['5258474669769497337','⚠️'],'⚠':['5258474669769497337','⚠️'],
    '⏳':['5258419835922030550','⏳'],'❤️':['5789762858724102293','❤️'],'❤':['5789762858724102293','❤️'],
    '🎙️':['5789408596936626626','🎙️'],'🎙':['5789408596936626626','🎙️'],
    '💬':['5789724345752358924','💬'],'🔕':['5789559036756104168','🔕']
};
for (const [em, pair] of Object.entries(FRESH)) {
    if (/^\d{15,20}$/.test(pair[0])) PREMIUM_EMOJI_MAP[em] = pair;
}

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
// Telegram silently strips custom emoji (no error) when the bot owner has
// no Premium / Fragment username, so eligibility is learned from the
// round-trip entities of a sent message. Until proven eligible, keep the
// normal emoji in the label so buttons never lose their icon.
let premiumEligible = null;
const setPremiumEligible = (v) => { premiumEligible = v; };
const getPremiumEligible = () => premiumEligible;
function premiumButton(btn) {
    if (!btn || typeof btn !== 'object' || btn.icon_custom_emoji_id || typeof btn.text !== 'string') return btn;
    let s = btn.text;
    const stripped = s.replace(/^\s+/, '');
    // Serial lists: "1. 📊 Label" / "1) 📊 Label" — keep serial, icon from emoji after it.
    const serial = stripped.match(/^(\d+[.)]\s*)/);
    const rest0 = serial ? stripped.slice(serial[1].length) : stripped;
    const lead = rest0.match(LEADING_RE);
    if (lead) {
        const first = lead[1];
        let rest = rest0.slice(lead[0].length).replace(/^\s+/, '');
        let m2;
        while ((m2 = rest.match(LEADING_RE))) rest = rest.slice(m2[0].length).replace(/^\s+/, '');
        return { ...btn, text: premiumEligible === true ? ((serial ? serial[1] : '') + (rest || first)) : btn.text, icon_custom_emoji_id: PREMIUM_EMOJI_MAP[first][0] };
    }
    const trail = s.replace(/\s+$/, '').match(TRAILING_RE);
    if (trail) {
        const base = s.replace(/\s+$/, '').slice(0, trail.index).replace(/\s+$/, '');
        return { ...btn, text: premiumEligible === true ? (base || trail[1]) : btn.text, icon_custom_emoji_id: PREMIUM_EMOJI_MAP[trail[1]][0] };
    }
    return btn;
}
function premiumKeyboard(keyboard) {
    if (!keyboard?.inline_keyboard) return keyboard;
    return { ...keyboard, inline_keyboard: keyboard.inline_keyboard.map(row => row.map(premiumButton)) };
}
const hasPremium = (body) => /tg-emoji|icon_custom_emoji_id/.test(JSON.stringify(body || {}));
// Transform an outgoing Bot API JSON body. Returns null when nothing applies.
function premiumBody(method, body) {
    if (!body || typeof body !== 'object') return null;
    if (!['sendMessage', 'editMessageText', 'sendPhoto', 'sendVideo', 'sendDocument', 'sendAudio', 'sendVoice', 'sendAnimation', 'editMessageCaption'].includes(method)) return null;
    const out = { ...body };
    let changed = false;
    for (const field of ['text', 'caption']) {
        if (typeof out[field] !== 'string' || !out[field]) continue;
        if (out.parse_mode === 'HTML') out[field] = applyPremiumEmojis(out[field]);
        else if (!out.parse_mode) { out[field] = premiumHtml(out[field]); out.parse_mode = 'HTML'; }
        else continue;
        changed = true;
    }
    if (out.reply_markup?.inline_keyboard) { out.reply_markup = premiumKeyboard(out.reply_markup); changed = true; }
    return changed && hasPremium(out) ? out : null;
}
module.exports = { PREMIUM_EMOJI_MAP, applyPremiumEmojis, premiumHtml, premiumButton, premiumKeyboard, premiumBody, escHtml, setPremiumEligible, getPremiumEligible };
