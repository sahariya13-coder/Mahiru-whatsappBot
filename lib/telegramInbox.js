'use strict';
// Recent WhatsApp messages + per-chat threads for the Telegram control Inbox.
// Persisted: legacy flat list capped 50; per-chat history capped 30 msgs/chat,
// max 50 chats. Unread counts incoming since thread last opened.
const fs = require('fs');
const path = require('path');

const FILE = process.env.MAHIRU_TG_INBOX_FILE || path.join(__dirname, '..', 'data', 'telegramInbox.json');
const CAP = 50;
const PER_CHAT_CAP = 30;
const MAX_CHATS = 50;

function emptyState() { return { ignoreOwn: true, items: [], chats: {} }; }
function load() {
    try {
        const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
        const state = { ignoreOwn: d?.ignoreOwn !== false, items: Array.isArray(d?.items) ? d.items : [], chats: (d?.chats && typeof d.chats === 'object') ? d.chats : {} };
        // Migrate legacy flat items into per-chat threads once.
        if (!Object.keys(state.chats).length && state.items.length) {
            for (const item of [...state.items].reverse()) upsertChat(state, item, false);
        }
        return state;
    } catch { return emptyState(); }
}
function save(state) {
    try {
        fs.mkdirSync(path.dirname(FILE), { recursive: true });
        const tmp = FILE + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
        fs.renameSync(tmp, FILE);
        return true;
    } catch (e) { console.warn('[TG INBOX] save failed:', e.message); return false; }
}
const botKeyOf = (entry = {}) => String(entry.botKey || 'main');
const chatKey = (chatId, botKey) => (botKey && botKey !== 'main' ? botKey + '|' + chatId : String(chatId));
function norm(entry = {}) {
    return {
        botKey: botKeyOf(entry),
        chatId: String(entry.chatId),
        msgId: String(entry.msgId),
        participant: String(entry.participant || ''),
        senderName: String(entry.senderName || '').slice(0, 80),
        senderPhone: String(entry.senderPhone || '').replace(/\D/g, ''),
        senderLid: String(entry.senderLid || ''),
        groupName: String(entry.groupName || '').slice(0, 80),
        isGroup: Boolean(entry.isGroup),
        fromMe: Boolean(entry.fromMe),
        viewOnce: Boolean(entry.viewOnce),
        text: String(entry.text || '').slice(0, 1000),
        type: String(entry.type || entry.mediaType || '').slice(0, 20),
        // Reply quote persisted permanently with the confirmation record
        // (Msk 2026-12-14): original message quote never auto-deleted.
        quote: entry.quote ? {
            senderName: String(entry.quote.senderName || '').slice(0, 80),
            text: String(entry.quote.text || '').slice(0, 1000),
            type: String(entry.quote.type || '').slice(0, 20)
        } : null,
        time: Number(entry.time) || Date.now()
    };
}
function upsertChat(state, item, countUnread = true) {
    const key = chatKey(item.chatId, item.botKey);
    let chat = state.chats[key];
    if (!chat) {
        chat = state.chats[key] = {
            botKey: item.botKey || 'main',
            chatId: item.chatId, isGroup: item.isGroup, groupName: item.groupName || '',
            name: '', phone: '', lid: '', lastTime: 0, lastPreview: '', unread: 0, messages: []
        };
    }
    if (chat.messages.some(m => m.msgId === item.msgId)) return false;
    chat.messages.push(item);
    chat.messages.sort((a, b) => a.time - b.time);
    chat.messages = chat.messages.slice(-PER_CHAT_CAP);
    chat.isGroup = item.isGroup;
    if (realName(item.groupName)) chat.groupName = realName(item.groupName);
    if (!item.fromMe) {
        if (realName(item.senderName) && !chat.isGroup) chat.name = realName(item.senderName);
        if (item.senderPhone) chat.phone = item.senderPhone;
        if (item.senderLid) chat.lid = item.senderLid;
        if (countUnread) chat.unread = (chat.unread || 0) + 1;
    }
    if (item.time >= (chat.lastTime || 0)) { chat.lastTime = item.time; chat.lastPreview = item.text.slice(0, 120); }
    // Cap number of chats, drop least recent.
    const ids = Object.keys(state.chats);
    if (ids.length > MAX_CHATS) {
        ids.sort((a, b) => (state.chats[b].lastTime || 0) - (state.chats[a].lastTime || 0));
        for (const id of ids.slice(MAX_CHATS)) delete state.chats[id];
    }
    return true;
}

function record(entry = {}) {
    try {
        if (!entry.chatId || !entry.msgId) return false;
        const item = norm(entry);
        const state = load();
        const key = item.botKey + '|' + item.chatId + '|' + item.msgId;
        const dupFlat = state.items.some(i => (i.botKey || 'main') + '|' + i.chatId + '|' + i.msgId === key);
        // Own messages always go to the chat thread (both sides view);
        // ignoreOwn only keeps them out of the flat recent list.
        const addedChat = upsertChat(state, item, true);
        if (!dupFlat && !(item.fromMe && state.ignoreOwn)) {
            state.items.unshift(item);
            state.items = state.items.slice(0, CAP);
        }
        if (!addedChat && dupFlat) return false;
        return save(state);
    } catch (e) { console.warn('[TG INBOX] record failed:', e.message); return false; }
}

const GENERIC_NAMES = new Set(['', 'group', 'whatsapp user', 'নতুন group', 'user']);
const realName = (n) => { const t = String(n || '').trim().slice(0, 80); return GENERIC_NAMES.has(t.toLowerCase()) ? '' : t; };
// Auto-add a chat to the list the moment it appears (new group join /
// new DM), with its real name, before any message is stored. Later name
// resolution updates the same entry — never a generic placeholder name.
function ensureChat(entry = {}) {
    try {
        if (!entry.chatId) return false;
        const state = load();
        const id = String(entry.chatId);
        const key = chatKey(id, entry.botKey);
        let chat = state.chats[key];
        const isNew = !chat;
        if (!chat) {
            chat = state.chats[key] = { botKey: botKeyOf(entry), chatId: id, isGroup: Boolean(entry.isGroup) || id.endsWith('@g.us'),
                groupName: '', name: '', phone: '', lid: '', lastTime: 0, lastPreview: '', unread: 0, messages: [] };
        }
        const gName = realName(entry.groupName), name = realName(entry.name);
        if (gName) chat.groupName = gName;
        if (name && !chat.isGroup) chat.name = name;
        if (entry.phone) chat.phone = String(entry.phone).replace(/\D/g, '');
        if (entry.lid) chat.lid = String(entry.lid);
        if (isNew && !chat.lastTime) chat.lastTime = Number(entry.time) || Date.now();
        return save(state);
    } catch (e) { console.warn('[TG INBOX] ensureChat failed:', e.message); return false; }
}
function updateChatName(chatId, names = {}) {
    return ensureChat({ chatId, isGroup: String(chatId).endsWith('@g.us'), ...names });
}
function list(botKey) { const items = load().items; return botKey ? items.filter(i => (i.botKey || 'main') === botKey) : items; }
function get(index, botKey) { return list(botKey)[Number(index)] || null; }
function listChats(filter = 'all', botKey) {
    // Per-bot inbox (main/sub parity): sub owner shudhu nijer bot-er
    // chat dekhbe; legacy (botKey chara) entry main bot-er.
    const chats = Object.values(load().chats).filter(c => !botKey || (c.botKey || 'main') === botKey);
    const filtered = filter === 'group' ? chats.filter(c => c.isGroup)
        : filter === 'dm' ? chats.filter(c => !c.isGroup) : chats;
    return filtered.sort((a, b) => (b.lastTime || 0) - (a.lastTime || 0));
}
function getChat(chatId, botKey) { return load().chats[chatKey(String(chatId), botKey)] || null; }
function markRead(chatId, botKey) {
    const state = load();
    const chat = state.chats[chatKey(String(chatId), botKey)];
    if (!chat) return false;
    chat.unread = 0;
    return save(state);
}
function getIgnoreOwn() { return load().ignoreOwn; }
function setIgnoreOwn(value) { const s = load(); s.ignoreOwn = Boolean(value); return save(s); }
function clear() { const s = load(); s.items = []; s.chats = {}; return save(s); }

function scoped(botKey) {
    const bk = botKey || 'main';
    return {
        record: (e) => record({ ...e, botKey: bk }),
        ensureChat: (e) => ensureChat({ ...e, botKey: bk }),
        updateChatName: (chatId, names) => ensureChat({ chatId, isGroup: String(chatId).endsWith('@g.us'), ...names, botKey: bk }),
        list: () => list(bk), get: (i) => get(i, bk),
        listChats: (f) => listChats(f, bk), getChat: (id) => getChat(id, bk),
        markRead: (id) => markRead(id, bk), getIgnoreOwn, setIgnoreOwn, clear,
    };
}
module.exports = { record, ensureChat, updateChatName, list, get, listChats, getChat, markRead, getIgnoreOwn, setIgnoreOwn, clear, scoped, CAP, PER_CHAT_CAP, MAX_CHATS };
