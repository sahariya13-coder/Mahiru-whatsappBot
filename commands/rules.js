// Group rules: welcome Rules button / .rules shows them.
// Admins set them with: .rules set <text>   (.rules reset to clear)
const fs = require('fs');
const path = require('path');

const RULES_FILE = path.join(__dirname, '../data/groupRules.json');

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
    const custom = String(all[chatId] || '').trim();
    const body = custom || description ||
        '🌸 সবাইকে সম্মান করবে।\n🚫 কোনো Spam বা অশালীন আচরণ করা যাবে না।\n⚠️ Group-এর Rules মেনে চলবে।';
    return send(`📜 *${groupName} — Rules*\n\n${body}`);
}

module.exports = { rulesCommand };
