'use strict';
/**
 * .prefix command (Msk 2026-12-20): command prefix dekha/bodlano.
 * Main-e Bot Owner/Sudo, sub-e shudhu sub-owner bodlate parbe.
 * Main/sub/prottek sub-bot-er prefix alada data file-e save hoy
 * (lib/prefix.js). Prefix chhara shudhu `prefix` likhleo bortoman
 * prefix card ashe (main.js theke).
 */
const settings = require('../settings');
const prefixLib = require('../lib/prefix');
const buttonEngine = require('../lib/buttonEngine');

const { toSmallCaps, buildInfoFrame, sendInteractiveCard } = buttonEngine;

function simpleDate() {
    return new Intl.DateTimeFormat('en-GB', {
        timeZone: settings.timezone || 'Asia/Dhaka',
        day: 'numeric', month: 'short', year: 'numeric'
    }).format(new Date());
}

async function sendPrefixCard(sock, chatId, message, lines, prefix) {
    const botTitle = toSmallCaps(settings.botName || 'Mahiru Shiina');
    const versionClean = String(settings.version || '3.0.11').replace(/^v/i, '');
    const body = buildInfoFrame('Command Prefix', [
        ...lines,
        { icon: '🗓️', label: 'তারিখ', value: simpleDate() }
    ]);
    try {
        await sendInteractiveCard(sock, chatId, {
            body,
            footer: settings.mahiru?.ui?.footerText || `Powered By ${botTitle} • মাহিরু v${versionClean}`,
            headerTitle: `${botTitle} • PREFIX`,
            headerSubtitle: `⌨️ বর্তমান Prefix: ${prefix}`,
            headerType: 'location',
            useVerifiedQuote: true,
            buttons: [
                { text: 'MENU 📚', id: `${prefix}menu`, type: 'quick_reply' },
                { text: 'PING 🚀', id: `${prefix}ping`, type: 'quick_reply' }
            ],
            quoted: message
        });
    } catch {
        await sock.sendMessage(chatId, {
            text: `⌨️ *Command Prefix*\n${lines.map((l) => l.raw || `• ${l.label}: ${l.value}`).join('\n')}`
        }, { quoted: message });
    }
}

function usageLines(prefix) {
    return [
        { icon: '⌨️', label: 'বর্তমান Prefix', value: prefix },
        { raw: `• উদাহরণ: *${prefix}menu* • *${prefix}ping*` },
        { raw: `• বদলাতে: *${prefix}prefix !* বা *${prefix}prefix #*` },
        { raw: '• এক অক্ষরের চিহ্নই চলবে, অক্ষর বা সংখ্যা নয়।' },
        { raw: `• আগেরটায় ফিরতে: *${prefix}prefix .*` }
    ];
}

/**
 * @param {boolean} canChange main-e owner/sudo, sub-e sub-owner
 * @param {string} arg command-er porer ongsho ('' hole shudhu dekha)
 */
async function prefixCommand(sock, chatId, message, arg = '', canChange = false) {
    const current = prefixLib.getPrefix();
    const wanted = String(arg || '').trim();

    if (!wanted) {
        await sendPrefixCard(sock, chatId, message, usageLines(current), current);
        return;
    }
    if (!canChange) {
        const isSub = sock?.__mahiruBotKind === 'sub';
        await sock.sendMessage(chatId, {
            text: isSub
                ? '🔒 Prefix শুধু এই Bot-এর মালিক বদলাতে পারবেন।'
                : '🔒 Prefix শুধু Bot Owner বা Sudo বদলাতে পারবেন।'
        }, { quoted: message });
        return;
    }
    if (!prefixLib.isValidPrefix(wanted)) {
        await sendPrefixCard(sock, chatId, message, [
            { raw: '❌ এই Prefix চলবে না। এক অক্ষরের চিহ্ন দিন, অক্ষর বা সংখ্যা নয়।' },
            ...usageLines(current)
        ], current);
        return;
    }
    if (wanted === current) {
        await sendPrefixCard(sock, chatId, message, [
            { raw: `ℹ️ Prefix আগেই *${current}* আছে, বদলানোর দরকার নেই।` },
            ...usageLines(current)
        ], current);
        return;
    }
    prefixLib.setPrefix(wanted);
    await sendPrefixCard(sock, chatId, message, [
        { raw: `✅ Prefix বদলে গেছে: *${current}* ➜ *${wanted}*` },
        { icon: '⌨️', label: 'বর্তমান Prefix', value: wanted },
        { raw: `• এখন সব কমান্ড নতুন Prefix-এ চলবে: *${wanted}menu* • *${wanted}ping*` },
        { raw: `• পুরোনো *${current}* দিয়ে কমান্ড আর চলবে না।` },
        { raw: `• ভুলে গেলে শুধু *prefix* লিখলেই বর্তমান Prefix দেখাবে।` },
        { raw: `• আগেরটায় ফিরতে: *${wanted}prefix .*` }
    ], wanted);
}

module.exports = prefixCommand;
module.exports.prefixCommand = prefixCommand;
