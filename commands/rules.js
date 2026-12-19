// Group rules: welcome Rules button / .rules shows them.
// Admins set them with: .rules set <text>   (.rules reset to clear)
const fs = require('fs');
const path = require('path');
const settings = require('../settings');
const { sendInteractiveCard } = require('../lib/buttonEngine');

const rulesFile = () => require('../lib/botScope').scopedDataPath('groupRules.json');

const DEFAULT_RULES = `📢 গ্রুপের সকল সদস্যদের প্রতি বিশেষ অনুরোধ 📢\n\nএই গ্রুপটি সবার জন্য একটি সুন্দর আলাপ-আলোচনার স্থান।\n\nতাই গ্রুপের পরিবেশ সুন্দর ও বন্ধুত্বপূর্ণ রাখতে সবাইকে কিছু বিষয় মেনে চলার অনুরোধ করা হচ্ছে। 🤝\n\n✅ সবার সাথে ভদ্র ও সম্মানজনক আচরণ করুন।\n✅ শালীন ও সুন্দর ভাষায় কথা বলুন।\n✅ একে অপরের মতামতকে সম্মান করুন।\n\n🚫 যা সম্পূর্ণ নিষিদ্ধ: ❌ খারাপ বা অশালীন ভাষা ব্যবহার।\n\n❌ কাউকে অপমান বা খারাপ আচরণ করা।\n❌ কোনো ধরনের লিংক শেয়ার করা।\n❌ অপ্রয়োজনীয় স্প্যাম বা ঝামেলা সৃষ্টি করা।\n\n⚠️ নিয়ম ভঙ্গ করলে প্রয়োজনীয় ব্যবস্থা নেওয়া হতে পারে।\n\n🌸 আসুন, সবাই মিলে একটি সুন্দর, ভদ্র ও বন্ধুত্বপূর্ণ কমিউনিটি গড়ে তুলি। ❤️✨`;

function loadAll() {
    const data = require('../lib/botScope').readScopedJson('groupRules.json', {});
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
}

function saveAll(all) {
    fs.mkdirSync(path.dirname(rulesFile()), { recursive: true });
    const tempFile = rulesFile() + '.tmp';
    fs.writeFileSync(tempFile, JSON.stringify(all, null, 2), 'utf8');
    fs.renameSync(tempFile, rulesFile());
}

function normalizeJid(jid) {
    return String(jid || '').replace(/:\d+(?=@)/, '');
}

async function isGroupAdmin(sock, chatId, message) {
    if (message?.key?.fromMe) return true;
    const sender = normalizeJid(message?.key?.participant || message?.key?.remoteJid);
    if (!sender) return false;
    try {
        const metadata = await sock.groupMetadata(chatId);
        const participant = (metadata.participants || []).find(p =>
            [p.id, p.lid, p.phoneNumber].map(normalizeJid).includes(sender)
        );
        return participant?.admin === 'admin' || participant?.admin === 'superadmin';
    } catch {
        return false;
    }
}

// Exact / near-exact rules trigger only: 'rules', 'RULES 📜',
// '.rules', '📜 Group Rules' (welcome button label) etc. A normal
// sentence that merely contains
// the word rules ("group er rules ki?") must NOT trigger.
function isRulesTriggerText(text) {
    const cleaned = String(text || '')
        .trim()
        .toLowerCase()
        .replace(/[\u200b-\u200f\ufe0f]/g, '')
        .replace(/\s+/g, ' ');
    return /^(?:📜\s*)?(?:group\s+)?\.?rules\s*(?:📜|📋)?[.!]?$/.test(cleaned);
}

// Button taps do not arrive as conversation text. WhatsApp sends an
// interactiveResponseMessage whose body text is the button label
// ('📜 Group Rules', age chilo 'RULES 📜'); the command id lives in paramsJson and extraction can
// miss on some clients, leaving rawText empty and the tap ignored
// (owner screenshot 2026-12-13 14:50, LM Discussion). Read every
// display-text field a tap can carry so the label itself triggers.
function extractTapDisplayText(message) {
    let m = message?.message || message || {};
    for (let depth = 0; depth < 8; depth++) {
        const nested = m.ephemeralMessage?.message ||
            m.viewOnceMessage?.message ||
            m.viewOnceMessageV2?.message ||
            m.viewOnceMessageV2Extension?.message ||
            m.deviceSentMessage?.message ||
            m.documentWithCaptionMessage?.message;
        if (!nested) break;
        m = nested;
    }
    const candidates = [
        m.interactiveResponseMessage?.body?.text,
        m.buttonsResponseMessage?.selectedDisplayText,
        m.templateButtonReplyMessage?.selectedDisplayText,
        m.listResponseMessage?.title,
        m.listResponseMessage?.singleSelectReply?.selectedRowId
    ];
    for (const candidate of candidates) {
        if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
    }
    return '';
}

function isButtonTapMessage(message) {
    let m = message?.message || message || {};
    for (let depth = 0; depth < 8; depth++) {
        const nested = m.ephemeralMessage?.message ||
            m.viewOnceMessage?.message ||
            m.viewOnceMessageV2?.message ||
            m.viewOnceMessageV2Extension?.message ||
            m.deviceSentMessage?.message ||
            m.documentWithCaptionMessage?.message;
        if (!nested) break;
        m = nested;
    }
    return Boolean(m.interactiveResponseMessage || m.buttonsResponseMessage ||
        m.templateButtonReplyMessage || m.listResponseMessage);
}

async function rulesCommand(sock, chatId, message, rawText = '', options = {}) {
    const send = text => sock.sendMessage(chatId, { text }, { quoted: message });
    const isGroupChat = String(chatId || '').endsWith('@g.us');

    const args = String(rawText || '').trim().replace(/^\.rules\s*/i, '');
    const [actionRaw = '', ...rest] = args.split(/\s+/);
    const action = actionRaw.toLowerCase();
    const all = loadAll();

    // Editing is group-admin only; viewing works everywhere (group
    // and private inbox, any mode, any user — owner rule).
    if (!isGroupChat && ['set', 'add', 'reset', 'del', 'delete', 'clear'].includes(action)) {
        return send('❌ Rules set/reset শুধু গ্রুপে Group Admin-রা করতে পারবে।');
    }

    if (action === 'set' || action === 'add') {
        if (!(await isGroupAdmin(sock, chatId, message))) {
            return send('❌ শুধু Group Admin-রা rules add/set করতে পারবে।');
        }
        const text = rest.join(' ').trim();
        if (!text) return send('ব্যবহার: .rules set <rules text>');
        all[chatId] = text;
        saveAll(all);
        return send('✅ Group rules set হয়েছে। এখন welcome-এর RULES button চাপলেই এটা দেখাবে।');
    }

    if (action === 'reset' || action === 'del' || action === 'delete' || action === 'clear') {
        if (!(await isGroupAdmin(sock, chatId, message))) {
            return send('❌ শুধু Group Admin-রা rules মুছতে পারবে।');
        }
        delete all[chatId];
        saveAll(all);
        return send('✅ Group rules মুছে ফেলা হয়েছে।');
    }

    let groupName = 'Group';
    if (isGroupChat) {
        try {
            const metadata = await sock.groupMetadata(chatId);
            groupName = metadata.subject || groupName;
        } catch {}
    }
    // Rules display: interactive card (proven to render on the
    // owner's WhatsApp, full rules text, no radio/Select). Classic
    // listMessage does NOT render there (proven 2026-12-13: welcome
    // list invisible, rules list reply vanished), so never use it.
    // When invoked from the RULES button tap, send unquoted so the
    // card stands on its own. Msk (2026-12-14): clicker-er tap /
    // .rules command message-tao muche jabe — kintu card pathano
    // nishchit howar POREI (below), age na, jate rules na eshe
    // message clear howar purono bug fira na ashe. Card nije
    // 2 minute por auto-delete hoy.
    let sent;
    try {
        sent = await sendRulesCard(sock, chatId, {
            groupName,
            quoted: options.quoted === false ? null : message
        });
    } catch (error) {
        console.error('[RULES] card failed, text fallback:', error?.message || error);
        sent = await sock.sendMessage(chatId, { text: getGroupRules(chatId) });
    }
    // Owner request: the rules message itself auto-deletes after
    // 2 minutes (button tap and .rules alike).
    scheduleRulesAutoDelete(sock, chatId, sent);
    // Card eshe geche nishchit — ekhon clicker-er tap bubble /
    // .rules command message-ta muche dao (shudhu ei trigger
    // message-tai, onno karo kono message na). Delete fail hole
    // rules card thakbe, error chupchap log hobe.
    if (message?.key?.remoteJid === chatId && shouldDeleteTapBubble(message.key, sent?.key)) {
        try {
            await sock.sendMessage(chatId, { delete: message.key });
        } catch (error) {
            console.error('[RULES] tap message delete failed:', error?.message || error);
        }
    }
    return sent;
}

function getGroupRules(chatId) {
    const custom = String(loadAll()[chatId] || '').trim();
    return custom || DEFAULT_RULES;
}

// Rules display. WhatsApp options checked (2026-12-13):
// - native-flow single_select sheet: renders, but WhatsApp always adds
//   radio circles + green Select button; no parameter hides them.
// - cta_copy/cta_url/open_webview/flow: copy/open-link/form only, none
//   shows a readable text sheet (flow needs a Meta business flow_id).
// - classic listMessage: the ONLY sheet with no radio/Select; opening
//   it sends no message. Baileys 7.2.1 sendMessage({list}) adds the
//   hosted <biz><list type="single_select" v="2"/></biz> node Android
//   needs to render it. The earlier invisible welcome-list broke
//   WhatsApp's list limits (12 rows; max 10 total, row title <=24,
//   description <=72, button <=20, section title <=24) — exceeding a
//   limit fails at delivery/render, silently. Keep strictly inside.
// - interactive card kept as fallback if the list send throws.
async function sendRulesCard(sock, chatId, options = {}) {
    const { groupName = 'Group', quoted = null } = options;
    const body = [
        `📜 *${groupName} — Group Rules*`,
        '',
        getGroupRules(chatId)
    ].join('\n');
    const sent = await sendInteractiveCard(sock, chatId, {
        body,
        headerTitle: 'RULES 📜',
        footer: `Powered By MSK • মাহিরু v${settings.version || '3.0.11'}`,
        buttons: [{ text: '📋 MENU', id: '.menu', type: 'quick_reply' }],
        quoted
    });
    console.log(`[RULES] sent to ${chatId} via ${sent?.mode || 'interactive'}`);
    return sent;
}

// Split rules text into <=10 list rows inside WhatsApp limits
// (title <=24 chars, description <=72), at word boundaries, so the
// full text stays readable in order inside the sheet.
function buildRulesRows(text) {
    const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    const rows = [];
    let i = 0;
    const take = (max) => {
        let out = '';
        while (i < words.length) {
            const next = out ? out + ' ' + words[i] : words[i];
            if ([...next].length > max) break;
            out = next; i++;
        }
        if (!out && i < words.length) { // single word longer than limit
            out = [...words[i]].slice(0, max).join(''); i++;
        }
        return out;
    };
    while (i < words.length && rows.length < 10) {
        const title = take(24);
        const description = take(72);
        rows.push({ id: 'rules_view', title, ...(description ? { description } : {}) });
    }
    return rows;
}

async function sendRulesList(sock, chatId, options = {}) {
    const { groupName = 'Group' } = options;
    const rows = buildRulesRows(getGroupRules(chatId));
    const sent = await sock.sendMessage(chatId, {
        list: {
            title: 'RULES 📜',
            body: `📜 *${groupName} — Group Rules*`,
            buttonText: 'RULES 📜',
            footer: `Powered By MSK • মাহিরু v${settings.version || '3.0.11'}`,
            sections: [{ title: '📜 Group Rules', rows }]
        }
    });
    console.log(`[RULES] list sent to ${chatId}, rows=${rows.length}`);
    return sent;
}

// Tap-delete guard: only the clicker's own RULES tap / .rules
// trigger message may be deleted, never the bot's rules reply,
// and only after the card was sent. Refuse when keys are missing
// or the tap key is the reply key (same message id).
const RULES_AUTO_DELETE_MS = 2 * 60 * 1000;

// Delete ONLY the bot's own rules message after 2 minutes.
// In-memory timer: if the bot restarts inside the window the
// message simply stays (graceful, no crash).
function scheduleRulesAutoDelete(sock, chatId, sent, delayMs = RULES_AUTO_DELETE_MS) {
    const key = sent?.key;
    if (!key?.id || !key?.remoteJid) return null;
    const timer = setTimeout(async () => {
        try {
            await sock.sendMessage(chatId, { delete: key });
            console.log(`[RULES] auto-deleted rules message in ${chatId} after ${Math.round(delayMs / 1000)}s`);
        } catch (error) {
            console.error('[RULES] auto-delete failed:', error?.message || error);
        }
    }, delayMs);
    if (typeof timer.unref === 'function') timer.unref();
    return timer;
}

function shouldDeleteTapBubble(tapKey, replyKey) {
    if (!tapKey?.id || !tapKey?.remoteJid) return false;
    if (replyKey?.id && tapKey.id === replyKey.id) return false;
    return true;
}

module.exports = { rulesCommand, getGroupRules, sendRulesCard, sendRulesList, buildRulesRows, shouldDeleteTapBubble, scheduleRulesAutoDelete, isRulesTriggerText, extractTapDisplayText, isButtonTapMessage, RULES_AUTO_DELETE_MS, DEFAULT_RULES };
