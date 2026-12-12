// Group rules: welcome Rules button / .rules shows them.
// Admins set them with: .rules set <text>   (.rules reset to clear)
const fs = require('fs');
const path = require('path');
const settings = require('../settings');
const { sendInteractiveCard } = require('../lib/buttonEngine');

const RULES_FILE = path.join(__dirname, '../data/groupRules.json');

const DEFAULT_RULES = `📢 গ্রুপের সকল সদস্যদের প্রতি বিশেষ অনুরোধ 📢\n\nএই গ্রুপটি সবার জন্য একটি সুন্দর আলাপ-আলোচনার স্থান।\n\nতাই গ্রুপের পরিবেশ সুন্দর ও বন্ধুত্বপূর্ণ রাখতে সবাইকে কিছু বিষয় মেনে চলার অনুরোধ করা হচ্ছে। 🤝\n\n✅ সবার সাথে ভদ্র ও সম্মানজনক আচরণ করুন।\n✅ শালীন ও সুন্দর ভাষায় কথা বলুন।\n✅ একে অপরের মতামতকে সম্মান করুন।\n\n🚫 যা সম্পূর্ণ নিষিদ্ধ: ❌ খারাপ বা অশালীন ভাষা ব্যবহার।\n\n❌ কাউকে অপমান বা খারাপ আচরণ করা।\n❌ কোনো ধরনের লিংক শেয়ার করা।\n❌ অপ্রয়োজনীয় স্প্যাম বা ঝামেলা সৃষ্টি করা।\n\n⚠️ নিয়ম ভঙ্গ করলে প্রয়োজনীয় ব্যবস্থা নেওয়া হতে পারে।\n\n🌸 আসুন, সবাই মিলে একটি সুন্দর, ভদ্র ও বন্ধুত্বপূর্ণ কমিউনিটি গড়ে তুলি। ❤️✨`;

function loadAll() {
    try {
        const data = JSON.parse(fs.readFileSync(RULES_FILE, 'utf8'));
        return data && typeof data === 'object' ? data : {};
    } catch {
        return {};
    }
}

function saveAll(all) {
    fs.mkdirSync(path.dirname(RULES_FILE), { recursive: true });
    const tempFile = RULES_FILE + '.tmp';
    fs.writeFileSync(tempFile, JSON.stringify(all, null, 2), 'utf8');
    fs.renameSync(tempFile, RULES_FILE);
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

async function rulesCommand(sock, chatId, message, rawText = '') {
    const send = text => sock.sendMessage(chatId, { text }, { quoted: message });
    if (!chatId.endsWith('@g.us')) return send('❌ এই কমান্ডটি শুধু গ্রুপে ব্যবহার করা যাবে।');

    const args = String(rawText || '').trim().replace(/^\.rules\s*/i, '');
    const [actionRaw = '', ...rest] = args.split(/\s+/);
    const action = actionRaw.toLowerCase();
    const all = loadAll();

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
    try {
        const metadata = await sock.groupMetadata(chatId);
        groupName = metadata.subject || groupName;
    } catch {}
    // Rules card: full rules text, no radio circles, no Select button,
    // and the tapper sends no text message (native-flow quick reply).
    try {
        return await sendRulesCard(sock, chatId, { groupName, quoted: message });
    } catch (error) {
        console.error('[RULES] card failed, plain-text fallback:', error?.message || error);
        return send(getGroupRules(chatId));
    }
}

function getGroupRules(chatId) {
    const custom = String(loadAll()[chatId] || '').trim();
    return custom || DEFAULT_RULES;
}

// Rules display. WhatsApp options checked:
// - classic listMessage: server accepts it, current Android WhatsApp
//   does not render it (welcome vanished silently) — unusable.
// - native-flow single_select sheet: renders, but WhatsApp always adds
//   radio circles + green Select button; no parameter hides them.
// - native-flow interactive card: renders, full text readable, no
//   radio/Select. This is the closest rendering-safe option.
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
        footer: `Powered By MSK • মাহিরু v${settings.version || '3.0.10'}`,
        buttons: [{ text: '📋 MENU', id: '.menu', type: 'quick_reply' }],
        quoted
    });
    console.log(`[RULES] sent to ${chatId} via ${sent?.mode || 'interactive'}`);
    return sent;
}

module.exports = { rulesCommand, getGroupRules, sendRulesCard, DEFAULT_RULES };
