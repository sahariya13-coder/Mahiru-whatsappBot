'use strict';
// Recent WhatsApp messages for the Telegram control Inbox.
// Persisted, capped at 50, deduped by chatId+messageId.
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'data', 'telegramInbox.json');
const CAP = 50;

function load() {
    try {
        const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
        return { ignoreOwn: d?.ignoreOwn !== false, items: Array.isArray(d?.items) ? d.items : [] };
    } catch { return { ignoreOwn: true, items: [] }; }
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

function record(entry = {}) {
    try {
        if (!entry.chatId || !entry.msgId) return false;
        const state = load();
        if (entry.fromMe && state.ignoreOwn) return false;
        const key = entry.chatId + '|' + entry.msgId;
        if (state.items.some(i => i.chatId + '|' + i.msgId === key)) return false;
        state.items.unshift({
            chatId: String(entry.chatId),
            msgId: String(entry.msgId),
            participant: String(entry.participant || ''),
            senderName: String(entry.senderName || '').slice(0, 80),
            senderPhone: String(entry.senderPhone || '').replace(/\D/g, ''),
            senderLid: String(entry.senderLid || ''),
            groupName: String(entry.groupName || '').slice(0, 80),
            isGroup: Boolean(entry.isGroup),
            fromMe: Boolean(entry.fromMe),
            text: String(entry.text || '').slice(0, 1000),
            time: Number(entry.time) || Date.now()
        });
        state.items = state.items.slice(0, CAP);
        return save(state);
    } catch (e) { console.warn('[TG INBOX] record failed:', e.message); return false; }
}

function list() { return load().items; }
function get(index) { return load().items[Number(index)] || null; }
function getIgnoreOwn() { return load().ignoreOwn; }
function setIgnoreOwn(value) { const s = load(); s.ignoreOwn = Boolean(value); return save(s); }
function clear() { const s = load(); s.items = []; return save(s); }

module.exports = { record, list, get, getIgnoreOwn, setIgnoreOwn, clear, CAP };
