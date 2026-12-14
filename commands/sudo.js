const settings = require('../settings');
const { addSudo, removeSudo, getSudoList } = require('../lib/index');
const isOwnerOrSudo = require('../lib/isOwner');
const buttonEngine = require('../lib/buttonEngine');
const { formatUserLabel } = require('../lib/displayName');
const subSudo = require('../lib/subSudo');
const tempAdmin = require('../lib/tempAdmin');
const { formatDhakaTime } = require('../lib/timeFormat');

function unwrap(message) {
    let m = message?.message || {};
    for (const key of ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension']) {
        if (m[key]?.message) m = m[key].message;
    }
    return m;
}

function rawText(message) {
    const interactive = buttonEngine?.extractInteractiveCommand?.(message);
    if (interactive) return String(interactive).trim();
    const m = unwrap(message);
    return String(
        m.conversation ||
        m.extendedTextMessage?.text ||
        m.imageMessage?.caption ||
        m.videoMessage?.caption ||
        m.buttonsResponseMessage?.selectedButtonId ||
        m.templateButtonReplyMessage?.selectedId ||
        m.listResponseMessage?.singleSelectReply?.selectedRowId ||
        ''
    ).trim();
}

function normalizeTarget(raw = '') {
    const value = String(raw || '').trim();
    if (!value) return '';
    if (value.includes('@lid')) return settings.normalizeLid?.(value) || value;
    const phone = settings.normalizePhone?.(value) || value.split('@')[0].split(':')[0].replace(/\D/g, '');
    return phone && phone.length >= 7 && phone.length <= 15 ? phone + '@s.whatsapp.net' : '';
}

function extractTarget(message, chatId, args) {
    const m = unwrap(message);
    // Reply (quoted message) can carry contextInfo on any message type.
    const ctx = Object.values(m)
        .map(part => part && typeof part === 'object' ? part.contextInfo : null)
        .find(Boolean) || {};
    const mentioned = ctx.mentionedJid?.[0];
    if (mentioned) return normalizeTarget(mentioned);
    // Replying to someone's message: that person is the target,
    // for both .sudo add and .sudo del.
    const repliedTo = ctx.participant || ctx.participantAlt || ctx.remoteJidAlt;
    if (repliedTo) return normalizeTarget(repliedTo);

    const arg = args.slice(1).join(' ').trim();
    const lid = arg.match(/[0-9]{5,30}@lid/i)?.[0];
    if (lid) return normalizeTarget(lid);
    const digits = arg.replace(/\D/g, '');
    if (digits.length >= 7 && digits.length <= 15) return normalizeTarget(digits);

    if (chatId && !String(chatId).endsWith('@g.us')) return normalizeTarget(chatId);
    return '';
}

function isProtectedTarget(jid, sock) {
    if (!jid) return true;
    const ownDigits = String(sock?.user?.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');
    const targetDigits = String(jid).split(':')[0].split('@')[0].replace(/\D/g, '');
    return Boolean(
        (ownDigits && targetDigits === ownDigits && !String(jid).includes('@lid')) ||
        settings.isBotOwnerJid?.(jid, jid) ||
        settings.isBlockedSudoJid?.(jid, jid)
    );
}

async function reply(sock, chatId, message, text, mentions = []) {
    return sock.sendMessage(chatId, { text, ...(mentions.length ? { mentions } : {}) }, { quoted: message });
}

async function sudoCommand(sock, chatId, message) {
    const senderJid = message?.key?.participant || message?.key?.remoteJid || '';
    const text = rawText(message);
    const args = text.split(/\s+/).slice(1);
    const sub = (args[0] || '').toLowerCase();

    try {
        const isOwner = await isOwnerOrSudo(senderJid, sock, chatId, message);
        // Main-e shudhu configured Bot Owner global sudo list bodlate
        // parbe. Sub-e (Msk 2026-12-14 21:10) sub owner shudhu nijer
        // bot-er ALADA sudo list, main Bot Owner sob slot-ei parbe.
        // Sub sudo nije list bodlate parbe na.
        const isBotOwner = await require('../lib/isOwner').isBotOwner(senderJid, sock, chatId, message);
        const isSub = subSudo.isSubSock(sock);
        const slot = subSudo.slotOf(sock);
        const canManage = isBotOwner || (isSub && subSudo.isSubBotOwnerSender(sock, message, senderJid));
        if (!canManage) {
            await reply(sock, chatId, message, isSub
                ? '🔒 এই কমান্ড শুধু এই Bot-এর মালিক ব্যবহার করতে পারবেন।'
                : '🔒 এই কমান্ড শুধু যাচাইকৃত Bot Owner ব্যবহার করতে পারবেন।');
            return;
        }
        const getList = async () => isSub ? subSudo.listSubSudo(slot) : getSudoList();
        const addOne = async (jid) => isSub ? subSudo.addSubSudo(slot, jid) : addSudo(jid);
        const removeOne = async (jid) => isSub ? subSudo.removeSubSudo(slot, jid) : removeSudo(jid);

        const usage = [
            '╭━━━〔 🛡️ MAHIRU ADMIN CONTROL 〕━━━╮',
            '┃ .sudo add <নম্বর/@mention/reply>',
            '┃ .sudo del <নম্বর/@mention/reply>',
            '┃ .sudo list',
            '┃ .sudo status',
            '┃ .sudo purge',
            '┃ ⏳ Temporary Admin (শুধু Bot admin, group admin না):',
            '┃ .sudo temp add <নম্বর/@mention/reply> <সময়: 30m/3h/1d/7d>',
            '┃ .sudo temp del <নম্বর/@mention/reply/serial>',
            '┃ .sudo temp list',
            '╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯',
            'Alias: .adm / .tempadmin add|del|list'
        ].join('\n');

        // Temporary Admin (Msk 2026-12-15): .sudo temp ... ba
        // .tempadmin ... — somoy monmoto, meyad shesh-e auto remove.
        const cmdName = (text.split(/\s+/)[0] || '').replace(/^\./, '').toLowerCase();
        const isTempCmd = ['tempadmin', 'tadmin'].includes(cmdName) || sub === 'temp';
        if (isTempCmd) {
            const tArgs = sub === 'temp' ? args.slice(1) : args;
            const tSub = (tArgs[0] || 'list').toLowerCase();
            const scope = tempAdmin.scopeOf(sock);
            if (tSub === 'list' || tSub === 'ls') {
                const list = tempAdmin.listTempAdmins(scope);
                const infos = await Promise.all(list.map(e => formatUserLabel(sock, e.jid, { chatId })));
                const lines = list.map((e, i) =>
                    (i + 1) + '. ⏳ ' + infos[i].tag + ' — ' + tempAdmin.formatRemaining(e.expiresAt) +
                    ' (শেষ: ' + formatDhakaTime(new Date(e.expiresAt)) + ')');
                await reply(sock, chatId, message,
                    '⏳ Temporary Admin' + (isSub ? ' (শুধু এই Bot)' : '') + ' — group admin না, শুধু Bot admin\n\n' +
                    (lines.length ? lines.join('\n') : 'কোনো Temporary Admin নেই।') +
                    '\n\nAdd: .tempadmin add <নম্বর/@mention/reply> <30m/3h/1d/7d>',
                    [...new Set(infos.flatMap(info => info.mentions))]);
                return;
            }
            if (!['add', '+', 'del', 'remove', 'rm', '-'].includes(tSub)) {
                await reply(sock, chatId, message, usage);
                return;
            }
            // Target: mention/reply/number; del-e serial-o cholbe.
            // Somoyer token age soriye nao, naile number-er digit-e
            // mishe vul target hobe (8801... + 3h).
            const targetText = tArgs.join(' ')
                .replace(/\s*\d+(?:\.\d+)?\s*(m|min|minute|minutes|h|hr|hour|hours|d|day|days|w|week|weeks|মিনিট|ঘণ্টা|দিন|সপ্তাহ)\s*$/i, '');
            let target = extractTarget(message, chatId, ['temp', ...targetText.split(/\s+/)]);
            if (['del', 'remove', 'rm', '-'].includes(tSub) && /^\d{1,2}$/.test(tArgs[1] || '')) {
                const selected = tempAdmin.listTempAdmins(scope)[Number(tArgs[1]) - 1];
                if (selected) target = selected.jid;
            }
            if (!target) {
                await reply(sock, chatId, message, 'টার্গেট মেনশন, রিপ্লাই অথবা নম্বর দিন।\nউদাহরণ: .tempadmin add 8801XXXXXXXXX 3h');
                return;
            }
            if (isProtectedTarget(target, sock)) {
                await reply(sock, chatId, message, '🔒 Owner বা Blocked identity-কে Temporary Admin করা যাবে না।');
                return;
            }
            const targetInfo = await formatUserLabel(sock, target, { chatId, message });
            if (['del', 'remove', 'rm', '-'].includes(tSub)) {
                const ok = tempAdmin.removeTempAdmin(scope, target);
                await reply(sock, chatId, message,
                    ok ? '✅ Temporary Admin বাতিল হয়েছে: ' + targetInfo.tag : 'ℹ️ এই user Temporary Admin তালিকায় নেই।',
                    targetInfo.mentions);
                return;
            }
            // Somoy: sesher token (30m/3h/1d) ba number+unit (3 hour).
            const rest = tArgs.slice(1).join(' ');
            const durMatch = /(\d+(?:\.\d+)?)\s*(m|min|minute|minutes|h|hr|hour|hours|d|day|days|w|week|weeks|মিনিট|ঘণ্টা|দিন|সপ্তাহ)\s*$/i.exec(rest)
                || /(\d+(?:\.\d+)?)\s*$/.exec(rest);
            const durationMs = durMatch ? tempAdmin.parseDuration(durMatch[0]) : 0;
            if (!durationMs) {
                await reply(sock, chatId, message,
                    '⏳ সময়টা ঠিকমতো দাও — মনমতো যেকোনো সময় চলবে।\nউদাহরণ: .tempadmin add @mention 30m / 3h / 1d / 7d');
                return;
            }
            const entry = tempAdmin.addTempAdmin(scope, target, durationMs);
            await reply(sock, chatId, message,
                entry
                    ? '✅ Temporary Admin হয়েছে: ' + targetInfo.tag +
                      '\n⏳ ' + tempAdmin.formatRemaining(entry.expiresAt) +
                      ' (শেষ: ' + formatDhakaTime(new Date(entry.expiresAt)) + ')' +
                      '\nশুধু Bot admin — group admin না। মেয়াদ শেষে নিজে নিজে remove হয়ে যাবে।'
                    : '❌ Temporary Admin যোগ করা যায়নি।',
                targetInfo.mentions);
            return;
        }

        if (!sub || !['add', '+', 'del', 'remove', 'rm', '-', 'list', 'ls', 'status', 'audit', 'purge'].includes(sub)) {
            await reply(sock, chatId, message, usage);
            return;
        }

        if (sub === 'list' || sub === 'ls') {
            const list = (await getList()).filter(jid => !isProtectedTarget(jid, sock));
            const infos = await Promise.all(list.map(jid => formatUserLabel(sock, jid, { chatId })));
            const lines = infos.map((info, i) => (i + 1) + '. ' + info.tag);
            const tempList = tempAdmin.listTempAdmins(tempAdmin.scopeOf(sock));
            const tempInfos = await Promise.all(tempList.map(e => formatUserLabel(sock, e.jid, { chatId })));
            const tempLines = tempList.map((e, i) =>
                (i + 1) + '. ⏳ ' + tempInfos[i].tag + ' — ' + tempAdmin.formatRemaining(e.expiresAt));
            await reply(sock, chatId, message,
                (isSub ? '👑 Bot Owner: এই Bot-এর মালিক (Sudo শুধু এই Bot-এই চলবে)\n\n' : '👑 Owner: MSK\n\n') +
                (lines.length ? '🛡️ Active Sudo:\n' + lines.join('\n') : 'কোনো Sudo user নেই।') +
                (tempLines.length ? '\n\n⏳ Temporary Admin:\n' + tempLines.join('\n') : ''),
                [...new Set([...infos, ...tempInfos].flatMap(info => info.mentions))]
            );
            return;
        }

        if (sub === 'status' || sub === 'audit') {
            const list = await getList();
            const blocked = list.filter(jid => settings.isBlockedSudoJid?.(jid, jid)).length;
            await reply(sock, chatId, message,
                '🛡️ MAHIRU SECURITY STATUS\n' +
                'Owner verification: ACTIVE\n' +
                'Sudo entries: ' + list.length + '\n' +
                'Blocked entries: ' + blocked + '\n' +
                'Owner/Sudo access check: ' + (isOwner ? 'OK' : 'DENIED')
            );
            return;
        }

        if (sub === 'purge') {
            const list = await getList();
            let removed = 0;
            for (const jid of list) {
                if (isProtectedTarget(jid, sock) || !normalizeTarget(jid)) {
                    if (await removeOne(jid)) removed++;
                }
            }
            await reply(sock, chatId, message, '🧹 Sudo cleanup complete. Removed: ' + removed);
            return;
        }

        let target = extractTarget(message, chatId, args);
        if (['del', 'remove', 'rm', '-'].includes(sub) && /^\d{1,2}$/.test(args[1] || '')) {
            const current = (await getList()).filter(jid => !isProtectedTarget(jid, sock));
            const selected = current[Number(args[1]) - 1];
            if (selected) target = selected;
        }
        if (!target) {
            await reply(sock, chatId, message, 'টার্গেট মেনশন, রিপ্লাই অথবা নম্বর দিন।\nউদাহরণ: .sudo add 8801XXXXXXXXX');
            return;
        }
        if (isProtectedTarget(target, sock)) {
            await reply(sock, chatId, message, '🔒 Owner বা Blocked identity-কে Sudo তালিকায় পরিবর্তন করা যাবে না।');
            return;
        }

        const targetInfo = await formatUserLabel(sock, target, { chatId, message });
        if (['add', '+'].includes(sub)) {
            const ok = await addOne(target);
            await reply(sock, chatId, message, ok ? '✅ Sudo যুক্ত হয়েছে: ' + targetInfo.tag : '❌ Sudo যোগ করা যায়নি।', targetInfo.mentions);
            return;
        }

        const ok = await removeOne(target);
        await reply(sock, chatId, message, ok ? '✅ Sudo access বাতিল হয়েছে: ' + targetInfo.tag : 'ℹ️ এই user Sudo তালিকায় নেই।', targetInfo.mentions);
    } catch (error) {
        console.error('[sudo] command error:', error?.stack || error);
        await reply(sock, chatId, message, '❌ Sudo command চালাতে সমস্যা হয়েছে। Console log পরীক্ষা করুন।');
    }
}

module.exports = sudoCommand;
