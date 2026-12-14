// Automatic native "Send message history" for new group members.
// Requires Baileys >= 7.2 (sock.sendGroupHistory). Keeps the last 100
// messages per group so a history bundle can be built when someone joins.
//
// Why it silently never worked (Msk 2026-12-14 18:30):
// 1. Only the MAIN bot recorded messages (index.js); sub-bot sockets
//    never recorded, so a sub-bot group always had an empty store.
// 2. The bundle was sent the instant the join event arrived, before
//    WhatsApp propagated the new member into group metadata — Baileys
//    ignores receivers who are not participants yet, so the bundle
//    went to nobody and nobody was told.
// 3. Groups with memberShareGroupHistoryMode=admin_share only let
//    admins share history; a non-admin bot failed silently (console
//    log only). Now: permission check first, throttled Owner notice.
const fs = require('fs');
const path = require('path');
const { isTransientError, withRateBackoff } = require('./transientError');

// ROOT-based (like privateMode/telegramExtra): cwd-relative data/ can
// point elsewhere on hosts whose cwd is not the app root, losing the
// store across update/restart.
const STORE_PATH = process.env.MAHIRU_GROUP_HISTORY_FILE
    || path.join(__dirname, '..', 'data', 'group-history.json');
const MAX_PER_GROUP = 100;
const MAX_GROUPS = 200;
const NOTICE_THROTTLE_MS = 6 * 60 * 60 * 1000;

let store = null;
let saveTimer = null;
const noticeAt = new Map(); // groupJid|reason -> last Owner notice time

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
    // Legacy format was flat { groupJid: [...] } recorded by the main
    // bot only — migrate those keys to the main scope.
    for (const key of Object.keys(store)) {
        if (key.endsWith('@g.us')) {
            store['main|' + key] = store[key];
            delete store[key];
        }
    }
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

// Messages are recorded per bot account: a bundle must be built from
// messages THIS account received, not another bot's copy of the group.
function scopeOf(sock) {
    const slot = sock?.__mahiruSlot;
    return slot !== undefined && slot !== null && slot !== '' ? 'sub' + slot : 'main';
}

function unwrapMessage(message) {
    let inner = message;
    while (inner?.ephemeralMessage?.message) inner = inner.ephemeralMessage.message;
    return inner;
}

// Record a group message for later history sharing.
function recordMessage(msg, sock) {
    try {
        const jid = msg?.key?.remoteJid || '';
        if (!jid.endsWith('@g.us') || !msg.message) return;
        // Disappearing-message wrapper: Baileys only shares supported
        // inner types, an ephemeralMessage wrapper would be dropped
        // from the bundle. Store the inner message.
        const inner = unwrapMessage(msg.message);
        if (!inner) return;
        // Skip protocol/system noise that WhatsApp would not share anyway.
        const types = Object.keys(inner);
        if (!types.length || types.every(t => /protocolMessage|senderKeyDistributionMessage|messageHistoryBundle|messageHistoryNotice/.test(t))) return;

        const data = load();
        const key = scopeOf(sock) + '|' + jid;
        const list = Array.isArray(data[key]) ? data[key] : (data[key] = []);
        const id = msg.key.id;
        if (id && list.some(m => m?.key?.id === id)) return;
        list.push(inner === msg.message ? msg : { ...msg, message: inner });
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

function participantJids(p) {
    const raw = typeof p === 'string' || typeof p === 'number' ? [p]
        : [p?.id, p?.jid, p?.lid, p?.participantLid, p?.pn, p?.phoneNumber, p?.phone_number, p?.participantPn];
    return raw.map(normalizeJid).filter(j => j.includes('@'));
}

// Throttled Owner Telegram notice (never the sub-bot user, never spam):
// same group + same reason at most once per 6 hours.
async function notifyOwnerOnce(groupJid, reason, groupName, opts = {}) {
    const now = opts.now ?? Date.now();
    const key = groupJid + '|' + reason;
    if (now - (noticeAt.get(key) || 0) < NOTICE_THROTTLE_MS) return false;
    noticeAt.set(key, now);
    const text = [
        '⚠️ *Group History পাঠানো যায় নাই*',
        '',
        `👥 *Group:* ${groupName || 'Group'}`,
        `📌 *কারণ:* ${reason}`,
    ].join('\n');
    try {
        if (opts.notifyImpl) { await opts.notifyImpl(text); return true; }
        await require('./telegramControl').sendTelegramNotice(text);
        return true;
    } catch { return false; }
}

function bundleReceivers(result) {
    const meta = result?.message?.messageHistoryBundle?.messageHistoryMetadata
        || result?.messageHistoryMetadata || null;
    if (Array.isArray(meta?.historyReceivers)) return meta.historyReceivers;
    if (Array.isArray(result?.historyReceivers)) return result.historyReceivers;
    return null; // unknown shape: trust the resolved call
}

// Send native history bundle to newly joined members. Never throws.
async function sendHistoryToNewMembers(sock, groupJid, participants, opts = {}) {
    const sleep = opts.sleep || ((ms) => new Promise(r => setTimeout(r, ms)));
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
        const receiverForms = (participants || []).map(participantJids)
            .filter(jids => jids.length && !jids.some(j => botJids.includes(j)));
        const receivers = [...new Set(receiverForms.map(jids =>
            jids.find(j => j.endsWith('@lid')) || jids[0]))];
        if (!receivers.length) {
            console.log('[GROUP HISTORY] no new-member receivers resolved for', groupJid);
            return false;
        }

        const messages = (load()[scopeOf(sock) + '|' + groupJid] || []).slice(-MAX_PER_GROUP);
        if (!messages.length) {
            console.log('[GROUP HISTORY] no stored messages yet for', groupJid);
            return false;
        }

        let groupName = '';
        for (let attempt = 0; attempt < 3; attempt++) {
            // Fresh metadata each attempt: join propagation lag means
            // the new member (and the share-permission mode) may only
            // appear a few seconds after the join event.
            let metadata = null;
            try { metadata = await sock.groupMetadata(groupJid); } catch {}
            if (metadata?.subject) groupName = metadata.subject;

            if (metadata) {
                const mode = metadata.memberShareGroupHistoryMode;
                const botPart = (metadata.participants || []).find(p =>
                    participantJids(p).some(j => botJids.includes(j)));
                const botIsAdmin = !!(botPart?.admin || botPart?.isAdmin || botPart?.isSuperAdmin);
                if (mode === 'admin_share' && botPart && !botIsAdmin) {
                    console.log('[GROUP HISTORY] admin_share group and bot is not admin:', groupJid);
                    await notifyOwnerOnce(groupJid,
                        'এই group-এ শুধু admin-রা history share করতে পারে, Bot admin না। Bot-কে admin করলে history যাবে।',
                        groupName, opts);
                    return false;
                }
                const memberJids = new Set((metadata.participants || []).flatMap(participantJids));
                const present = receiverForms.some(jids => jids.some(j => memberJids.has(j)));
                if (!present && attempt < 2) {
                    // Receiver not propagated yet: Baileys would ignore
                    // them and send to nobody. Wait and re-check.
                    await sleep(3000 * (attempt + 1));
                    continue;
                }
            }

            const result = await withRateBackoff(
                () => sock.sendGroupHistory(groupJid, receivers, messages),
                { delays: opts.backoffDelays || [5000, 15000], sleepFn: sleep });
            const got = bundleReceivers(result);
            if (got && !got.length && attempt < 2) {
                await sleep(3000 * (attempt + 1));
                continue;
            }
            if (got && !got.length) {
                await notifyOwnerOnce(groupJid,
                    'History bundle তৈরি হইলেও কোনো new member-এর কাছে পৌঁছায় নাই।',
                    groupName, opts);
                return false;
            }
            console.log('[GROUP HISTORY] history sent to', receivers.length, 'new member(s) in', groupJid);
            return true;
        }
        return false;
    } catch (error) {
        // Transient (rate-overlimit, media upload host failure): already
        // retried with backoff above. Either way the Owner gets one
        // clear throttled notice instead of silent failure.
        const transient = isTransientError(error?.message || error);
        if (transient) console.log('[GROUP HISTORY] transient failure after retries, skipped:', error?.message || error);
        else console.error('[GROUP HISTORY] send failed:', error?.message || error);
        await notifyOwnerOnce(groupJid,
            transient
                ? 'WhatsApp media upload / rate সমস্যায় retry-র পরেও history যায় নাই, পরে আবার join হইলে try হবে।'
                : 'History পাঠাইতে error হইছে: ' + String(error?.message || error).slice(0, 160),
            '', opts).catch(() => {});
        return false;
    }
}

module.exports = { recordMessage, sendHistoryToNewMembers, scopeOf, _noticeAt: noticeAt };
