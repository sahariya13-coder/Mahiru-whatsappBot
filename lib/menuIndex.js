'use strict';
// Menu number-reply index: menuMessageId -> ordered command list.
// In-memory only; entries expire after 30 minutes (restart clears them).
const TTL_MS = 30 * 60 * 1000;
const MAX_ENTRIES = 200;
const store = new Map();

function prune(now = Date.now()) {
    for (const [id, entry] of store) {
        if (entry.expiresAt <= now) store.delete(id);
    }
    while (store.size > MAX_ENTRIES) {
        store.delete(store.keys().next().value);
    }
}

// 'play <নাম> / song <নাম>' -> 'play'; 'adm add / del' -> 'adm'
// Entry may carry explicit `run` dispatch (exact command + args the
// number reply executes, e.g. 'adm list', 'chatbot toggle',
// 'lockdown status') — that wins over the first-token fallback.
function firstCommandToken(entry) {
    const raw = typeof entry === 'object' && entry ? entry.cmd : entry;
    const token = String(raw || '').trim().replace(/^\.+/, '').split(/[\s/<(]/)[0];
    return token.toLowerCase();
}

function dispatchForEntry(entry) {
    if (entry && typeof entry === 'object' && entry.run) {
        return String(entry.run).trim().replace(/^\.+/, '').toLowerCase();
    }
    return firstCommandToken(entry);
}

function registerMenuMessage(messageId, chatId, commandEntries) {
    if (!messageId || !Array.isArray(commandEntries) || !commandEntries.length) return false;
    prune();
    store.set(String(messageId), {
        chatId: String(chatId || ''),
        commands: commandEntries.map(dispatchForEntry),
        expiresAt: Date.now() + TTL_MS
    });
    return true;
}

// Returns dispatch string (no dot, may include args) or '' — silent for non-menu/out-of-range.
function resolveMenuNumberReply({ quotedId, chatId, text }) {
    if (!quotedId) return '';
    const body = String(text || '').trim();
    if (!/^\d{1,3}$/.test(body)) return '';
    prune();
    const entry = store.get(String(quotedId));
    if (!entry) return '';
    if (entry.chatId && chatId && entry.chatId !== String(chatId)) return '';
    const num = parseInt(body, 10);
    if (num < 1 || num > entry.commands.length) return '';
    return entry.commands[num - 1] || '';
}

module.exports = { registerMenuMessage, resolveMenuNumberReply, firstCommandToken, dispatchForEntry, TTL_MS, _store: store };
