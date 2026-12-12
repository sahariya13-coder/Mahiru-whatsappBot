// Group rules: welcome Rules button / .rules shows them.
// Admins set them with: .rules set <text>   (.rules reset to clear)
const fs = require('fs');
const path = require('path');
const settings = require('../settings');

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
    let description = '';
    try {
        const metadata = await sock.groupMetadata(chatId);
        groupName = metadata.subject || groupName;
        description = String(metadata.desc || '').trim();
    } catch {}
    // List-style popup (title + Group Rules section + rule rows), no
    // Select button / radio selection.
    try {
        return await sendRulesList(sock, chatId, {
            body: `📜 *${groupName} — Rules*\n\nনিচের RULES 📜 button-এ tap করলেই সব rules দেখতে পারবে।`,
            title: 'RULES 📜',
            quoted: message
        });
    } catch {
        return send(getGroupRules(chatId));
    }
}

function getGroupRules(chatId) {
    const custom = String(loadAll()[chatId] || '').trim();
    return custom || DEFAULT_RULES;
}

// Rules as list rows. Long lines are split title+description at a word
// boundary so the full text stays readable in the list sheet.
function buildRulesSections(chatId) {
    const rows = getGroupRules(chatId)
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean)
        .map(line => {
            if (line.length <= 48) return { title: line, rowId: 'rules_view' };
            let cut = line.lastIndexOf(' ', 48);
            if (cut < 20) cut = 48;
            return {
                title: line.slice(0, cut).trim(),
                description: line.slice(cut).trim(),
                rowId: 'rules_view'
            };
        });
    return [{ title: '📜 Group Rules', rows }];
}

// Classic WhatsApp listMessage (Baileys 7.2 `list` content): tapping the
// RULES button opens the list sheet (title + section + rule rows) with NO
// radio circles and NO green Select button — unlike the native-flow
// single_select sheet, which WhatsApp always renders with radio+Select.
async function sendRulesList(sock, chatId, options = {}) {
    const {
        body = '📜 Group Rules',
        title = 'RULES 📜',
        footer = `Powered By MSK • মাহিরু v${settings.version || '3.0.10'}`,
        mentions = [],
        quoted = null
    } = options;
    return sock.sendMessage(chatId, {
        list: {
            body,
            buttonText: 'RULES 📜',
            title,
            footer,
            sections: buildRulesSections(chatId)
        },
        ...(mentions.length ? { mentions } : {})
    }, quoted ? { quoted } : {});
}

module.exports = { rulesCommand, getGroupRules, buildRulesSections, sendRulesList, DEFAULT_RULES };
