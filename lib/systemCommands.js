'use strict';
/**
 * System command gate (Msk 2026-12-14 21:00 +06).
 * Sub-bot-e .update thakbe na / use kora jabe na — erokom joto
 * system command ache (pura bot/host/global affect kore) sub-bot
 * user (sub-owner shoho) use korte parbe na. Main bot-e Bot Owner
 * ager motoi sob parbe. Sub-bot-e shudhu nijer bot-er feature
 * command cholbe (fun, group admin, nijer toggle/mode/pairmode,
 * nijer backup Telegram-e — parity onujayi).
 */
const SYSTEM_COMMANDS = new Set([
    // Bot lifecycle / host
    'update', 'restart', 'shutdown', 'eval', 'exec', 'setvar',
    'reload', 'maint', 'fx', 'fix', 'recover', 'heal', 'health',
    'doc', 'doctor', 'ram', 'syshealth', 'takeover', 'tk',
    'clean', 'deepclean', 'cleartmp',
    // Session / pairing management (main + sub add/remove)
    'clearsession', 'clearsesi', 'pair', 'subbot', 'transfer',
    // Backup / restore (global)
    'backup', 'bk', 'restore',
    // Broadcast all
    'broadcast',
    // Owner/admin management + security. NOTE: 'sudo'/'adm' ekhane
    // nai (Msk 2026-12-14 21:10) — sub owner nijer bot-er alada
    // sudo list .sudo diye manage korte parbe (commands/sudo.js
    // slot onujayi scope kore, sub sudo system command pabe na).
    'addowner', 'grant', 'giveaccess', 'delowner',
    'rmowner', 'revokeaccess', 'takeaccess', 'ownerlist', 'owners',
    'lockdown', 'unlockdown', 'owneralert', 'setpin', 'pin',
    'lockpin', 'firewall', 'fw', 'resetapi', 'guard', 'antiabuse',
    // Global settings / control
    'cmd', 'cmdstats', 'topcmd', 'botstats', 'settings',
    'ownerpref', 'ownerrule', 'orule', 'voicestudio', 'memory',
    'brand', 'dcmd', 'trigger', 'styleinfo', 'stylereset',
    'callblock', 'gact', 'gdeact', 'gdelete',
    // Global AI/persona config (botConfig shared — sub-e cholle main
    // bodle jabe; full isolation-e egula main owner-er system jinish)
    'watch', 'human', 'areact', 'autoreact', 'autoreaction',
    'role', 'style', 'lang', 'voice', 'v',
    // Scheduler (global)
    'sch', 'schedule', 'remind', 'tasks', 'stop',
]);

function commandNameOf(text) {
    const m = /^\s*\.([a-z0-9]+)/i.exec(String(text || ''));
    return m ? m[1].toLowerCase() : '';
}
const isSystemCommand = (text) => SYSTEM_COMMANDS.has(commandNameOf(text));
const isSubSock = (sock) => sock?.__mahiruBotKind === 'sub';
// Sub socket-e system command karor-i cholbe na (sub-owner shoho);
// main socket-e ager owner/sudo gate-i thakbe.
const blockedOnSub = (sock, text) => isSubSock(sock) && isSystemCommand(text);

module.exports = { SYSTEM_COMMANDS, commandNameOf, isSystemCommand, isSubSock, blockedOnSub };
