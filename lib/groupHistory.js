// Automatic native "Send message history" for new group members.
// Requires Baileys >= 7.2 (sock.sendGroupHistory). Keeps the last 100
// messages per group so a history bundle can be built when someone joins.
const fs = require('fs');
const path = require('path');
const { isTransientError, withRateBackoff } = require('./transientError');

const STORE_PATH = path.join(process.cwd(), 'data', 'group-history.json');
const MAX_PER_GROUP = 100;
const MAX_GROUPS = 200;

let store = null;
let saveTimer = null;

function reviveBuffers(key, value) {
    if (value && value.type === 'Buffer' && Array.isArray(value.data)) {
        return Buffer.from(value.data);
    }
    return value;
}

function load() {
    if (store) return store;
    try {
        store = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'), reviveBuffers) || {};
    } catch {
        store = {};
    }
    if (typeof store !== 'object' || Array.isArray(store)) store = {};
    return store;
}

function scheduleSave() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
        saveTimer = null;
        try {
            fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
            fs.writeFileSync(STORE_PATH, JSON.stringify(load()));
        } catch (error) {
            console.error('[GROUP HISTORY] save failed:', error?.message || error);
        }
    }, 5000);
    if (saveTimer.unref) saveTimer.unref();
}

// Record a group message for later history sharing.
function recordMessage(msg) {
    try {
        const jid = msg?.key?.remoteJid || '';
        if (!jid.endsWith('@g.us') || !msg.message) return;
        // Skip protocol/system noise that WhatsApp would not share anyway.
        const types = Object.keys(msg.message);
        if (!types.length || types.every(t => /protocolMessage|senderKeyDistributionMessage|messageHistoryBundle|messageHistoryNotice/.test(t))) return;

        const data = load();
        const list = Array.isArray(data[jid]) ? data[jid] : (data[jid] = []);
        const id = msg.key.id;
        if (id && list.some(m => m?.key?.id === id)) return;
        list.push(msg);
        while (list.length > MAX_PER_GROUP) list.shift();

        const groups = Object.keys(data);
        if (groups.length > MAX_GROUPS) {
            for (const g of groups.slice(0, groups.length - MAX_GROUPS)) delete data[g];
        }
        scheduleSave();
    } catch (error) {
        console.error('[GROUP HISTORY] record failed:', error?.message || error);
    }
}

function normalizeJid(jid) {
    return String(jid || '').replace(/:\d+(?=@)/, '');
}

// Send native history bundle to newly joined members. Never throws.
async function sendHistoryToNewMembers(sock, groupJid, participants) {
    try {
        if (typeof sock?.sendGroupHistory !== 'function') {
            console.log('[GROUP HISTORY] sendGroupHistory unavailable (Baileys < 7.2)');
            return false;
        }
        const botJids = [sock?.user?.id, sock?.user?.lid].filter(Boolean).map(normalizeJid);
        // Baileys v7 participants may be LIDMapping objects ({ lid, pn })
        // with no id/jid — reading only id/jid made receivers empty and
        // the history bundle silently never sent (same root cause as
        // the missing welcome, Msk 2026-12-13).
        const receivers = [...new Set((participants || []).map(p => {
            const raw = typeof p === 'string' || typeof p === 'number' ? [p]
                : [p?.id, p?.jid, p?.lid, p?.participantLid, p?.pn, p?.phoneNumber, p?.phone_number, p?.participantPn];
            const jids = raw.map(normalizeJid).filter(j => j.includes('@'));
            return jids.find(j => j.endsWith('@lid')) || jids[0] || '';
        }).filter(jid => jid && !botJids.includes(jid)))];
        if (!receivers.length) {
            console.log('[GROUP HISTORY] no new-member receivers resolved for', groupJid);
            return false;
        }

        const messages = (load()[groupJid] || []).slice(-MAX_PER_GROUP);
        if (!messages.length) {
            console.log('[GROUP HISTORY] no stored messages yet for', groupJid);
            return false;
        }
        await withRateBackoff(() => sock.sendGroupHistory(groupJid, receivers, messages));
        console.log('[GROUP HISTORY] history sent to', receivers.length, 'new member(s) in', groupJid);
        return true;
    } catch (error) {
        // Transient (rate-overlimit, media upload host failure): already
        // retried with backoff above; log quietly, no Owner error report.
        if (isTransientError(error?.message || error)) console.log('[GROUP HISTORY] transient failure after retries, skipped:', error?.message || error);
        else console.error('[GROUP HISTORY] send failed:', error?.message || error);
        return false;
    }
}

module.exports = { recordMessage, sendHistoryToNewMembers };
