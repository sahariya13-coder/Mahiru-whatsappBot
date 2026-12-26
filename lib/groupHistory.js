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
//    admins share history in the official client UI; a non-admin bot
//    failed silently (console log only).
//
// Admin না হইলেও official history (Msk 2026-12-14 18:35, checked
// against Baileys 7.2.1 source + baileys.wiki/features/groups):
// Baileys sendGroupHistory itself does NOT check the share mode or
// admin status — it builds the encrypted bundle, relays it direct
// per-device to the receivers and waits for the server ack
// (awaitServerAck). Receiver-side import validation
// (WAWebGroupHistoryUtils.isValidHistoryBundleToProcess, mirrored in
// Baileys) also has no admin/mode check: sender in group + receiver
// listed + bundle <= 14 days old. So the admin_share gate is, as far
// as the protocol shows, an official-client UI restriction; whether
// the WhatsApp server additionally rejects the bundle stanza from a
// non-admin is decided by that server ack, not by us. The previous
// code pre-blocked admin_share + non-admin and never even tried, so
// history could never go in those groups. Now the official bundle
// is always attempted: server ack = history sent (admin or not);
// server error ack = honest throttled Owner notice with the reason
// (Bot-কে admin করা / group setting all_member_share). No fallback
// summary, no fake success.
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

const FETCH_MIN_MESSAGES = 10; // below this, top up from the phone first
const FETCH_COUNT = 50; // WhatsApp on-demand history cap per request
const FETCH_WAIT_MS = 15000;
const FETCH_COOLDOWN_MS = 10 * 60 * 1000;
const lastFetchAt = new Map(); // scope|groupJid -> last phone fetch time
const lastFetchInfo = new Map(); // scope|groupJid -> {tried, hadAnchor, at}
const boundSockets = new WeakSet();

// File-per-scope (Msk 2026-12-17): main data/group-history.json
// (ager file-i), sub slot N data/sub-N/group-history.json. Legacy
// shared file-e sub key (subN|jid) thakle read-fallback; scoped
// file prothom save-e toiri. Main save legacy sub key muche na —
// sub scoped file-i tokhon theke authoritative.
const stores = new Map(); // scope -> { key: [msgs] }
const saveTimers = new Map(); // scope -> timer
const noticeAt = new Map(); // groupJid|reason -> last Owner notice time

function reviveBuffers(key, value) {
    if (value && value.type === 'Buffer' && Array.isArray(value.data)) {
        return Buffer.from(value.data);
    }
    return value;
}

function fileForScope(scope) {
    const m = /^sub(\d+)$/.exec(String(scope || ''));
    return m ? require('./botScope').siblingScopedPath(STORE_PATH, Number(m[1])) : STORE_PATH;
}
function readStoreFile(file) {
    try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'), reviveBuffers) || {};
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch { return null; }
}
function load(scope = 'main') {
    if (stores.has(scope)) return stores.get(scope);
    let store = readStoreFile(fileForScope(scope));
    if (store === null && scope !== 'main') {
        // Legacy shared file theke shudhu nijer scope-er key.
        const legacy = readStoreFile(STORE_PATH) || {};
        store = {};
        for (const [key, value] of Object.entries(legacy)) {
            if (key.startsWith(scope + '|')) store[key] = value;
        }
    }
    if (!store) store = {};
    // Legacy format was flat { groupJid: [...] } recorded by the main
    // bot only — migrate those keys to the main scope.
    if (scope === 'main') {
        for (const key of Object.keys(store)) {
            if (key.endsWith('@g.us')) {
                store['main|' + key] = store[key];
                delete store[key];
            }
        }
    }
    stores.set(scope, store);
    return store;
}

function scheduleSave(scope = 'main') {
    if (saveTimers.has(scope)) return;
    const timer = setTimeout(() => {
        saveTimers.delete(scope);
        try {
            const file = fileForScope(scope);
            fs.mkdirSync(path.dirname(file), { recursive: true });
            let out = load(scope);
            if (scope === 'main') {
                // Legacy sub key preserve — na hole main save-i sub-er
                // ekhono-migrate-na-howya history muche dito.
                const legacy = readStoreFile(STORE_PATH) || {};
                out = { ...out };
                for (const [key, value] of Object.entries(legacy)) {
                    if (/^sub\d+\|/.test(key) && !(key in out)) out[key] = value;
                }
            }
            fs.writeFileSync(file, JSON.stringify(out));
        } catch (error) {
            console.error('[GROUP HISTORY] save failed:', error?.message || error);
        }
    }, 5000);
    if (timer.unref) timer.unref();
    saveTimers.set(scope, timer);
}

// Messages are recorded per bot account: a bundle must be built from
// messages THIS account received, not another bot's copy of the group.
function scopeOf(sock) {
    const slot = sock?.__mahiruSlot;
    return slot !== undefined && slot !== null && slot !== '' ? 'sub' + slot : 'main';
}

function unwrapMessage(message) {
    let inner = message;
    while (inner?.ephemeralMessage?.message || inner?.viewOnceMessage?.message ||
        inner?.viewOnceMessageV2?.message || inner?.documentWithCaptionMessage?.message)
        inner = inner.ephemeralMessage?.message || inner.viewOnceMessage?.message ||
            inner.viewOnceMessageV2?.message || inner.documentWithCaptionMessage.message;
    return inner;
}
// Shareable bachai (Msk 2026-12-15 22:11 error: "none of the messages
// can be shared as group history"): store-e system/interactive/
// reaction/purano message thakle Baileys puro bundle-i reject kore.
// Shudhu official share-e jay emon type + 14 diner bhitorer message.
// Baileys isGroupHistoryShareableMessage-er hুবহু তালিকা (2026-12-26
// যাচাই): groupInvite/pollV5/pollV6/pollUpdate/event/album আগে বাদ
// ছিল, liveLocation Baileys share করে না অথচ আমাদের তালিকায় ছিল।
const SHAREABLE_TYPES = new Set(['conversation', 'extendedTextMessage', 'imageMessage',
    'videoMessage', 'audioMessage', 'documentMessage', 'stickerMessage', 'contactMessage',
    'contactsArrayMessage', 'locationMessage', 'groupInviteMessage', 'pollCreationMessage',
    'pollCreationMessageV2', 'pollCreationMessageV3', 'pollCreationMessageV5',
    'pollCreationMessageV6', 'pollUpdateMessage', 'eventMessage', 'encEventResponseMessage',
    'albumMessage', 'ptvMessage']);
const SHAREABLE_MAX_AGE_MS = 30 * 24 * 3600e3; // Baileys window 30d (14d bundle import, message na)
function shareableMessages(messages, now = Date.now()) {
    // Baileys selectGroupHistoryMessages-er ayna: status ERROR (0),
    // view-once, future timestamp, 30 diner purano — egula bundle-e
    // gele Baileys puro selection-i fele dite pare ('none of the
    // messages can be shared'), tai agei bad. Timestamp seconds-e
    // normalize (stored Long {low,high} / ms duitai chole).
    return (messages || []).filter(m => {
        if (!m?.key?.id || !m.message) return false;
        if (m.status === 0) return false;
        if (m.message.viewOnceMessage || m.message.viewOnceMessageV2 ||
            m.message.viewOnceMessageV2Extension) return false;
        const inner = unwrapMessage(m.message);
        if (!inner || !Object.keys(inner).some(t => SHAREABLE_TYPES.has(t))) return false;
        const ts = msgTimestampMs(m);
        if (!ts || ts > now + 60000 || now - ts > SHAREABLE_MAX_AGE_MS) return false;
        return true;
    }).map(m => ({ ...m, message: unwrapMessage(m.message),
        messageTimestamp: Math.floor(msgTimestampMs(m) / 1000) }));
}

// Record a group message for later history sharing.
function recordMessage(msg, sock) {
    try {
        const jid = msg?.key?.remoteJid || '';
        if (!jid.endsWith('@g.us')) return;
        recordAnchor(msg, sock); // shareable na holeo anchor thakbe
        if (!msg.message) return;
        // Disappearing-message wrapper: Baileys only shares supported
        // inner types, an ephemeralMessage wrapper would be dropped
        // from the bundle. Store the inner message.
        const inner = unwrapMessage(msg.message);
        if (!inner) return;
        // Skip protocol/system noise that WhatsApp would not share anyway.
        const types = Object.keys(inner);
        if (!types.some(t => SHAREABLE_TYPES.has(t))) return;

        const data = load(scopeOf(sock));
        const key = scopeOf(sock) + '|' + jid;
        // LRU touch: active group purano insertion order-e thakle
        // MAX_GROUPS cap-e agei evict hoye jeto.
        const existing = data[key];
        if (existing) { delete data[key]; data[key] = existing; }
        const list = Array.isArray(data[key]) ? data[key] : (data[key] = []);
        const id = msg.key.id;
        if (id && list.some(m => m?.key?.id === id)) return;
        list.push(inner === msg.message ? msg : { ...msg, message: inner });
        // Phone-fetched older messages arrive after newer stored ones:
        // keep chronological order so the bundle reads correctly and
        // the cap drops the oldest, not the newest.
        list.sort((a, b) => msgTimestampMs(a) - msgTimestampMs(b));
        while (list.length > MAX_PER_GROUP) list.shift();

        const groups = Object.keys(data);
        if (groups.length > MAX_GROUPS) {
            for (const g of groups.slice(0, groups.length - MAX_GROUPS)) delete data[g];
        }
        scheduleSave(scopeOf(sock));
    } catch (error) {
        console.error('[GROUP HISTORY] record failed:', error?.message || error);
    }
}

function msgTimestampMs(msg) {
    const t = msg?.messageTimestamp;
    const n = typeof t === 'object' && t !== null
        ? Number(t.low ?? t.toNumber?.() ?? 0) : Number(t || 0);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n < 1e12 ? n * 1000 : n; // seconds -> ms
}

// History-sync chunks (initial sync + on-demand phone fetch) carry
// group messages too — record them, or a group the bot was just
// added to stays empty forever (Msk 2026-12-15, LM Network Zone).
function recordHistorySync(payload, sock) {
    let recorded = 0;
    for (const msg of payload?.messages || []) {
        if (msg?.key?.remoteJid?.endsWith('@g.us') && msg.message) {
            recordMessage(msg, sock);
            recorded++;
        }
    }
    return recorded;
}

// Socket gate (Msk 2026-12-20, asol karon 2026-12-21): Baileys
// shouldSyncHistoryMessage-ke WAMessage dey NA — dey sorasori
// HistorySyncNotification proto (chats.js: getHistoryMsg(msg.message)
// -> shouldSyncHistoryMessage(historyMsg)), ar socket toirir somoy
// { syncType } object. Ager gate msg.message.protocolMessage... portto,
// tai syncType sobsomoy undefined, ON_DEMAND chunk-o false — phone
// theke history ene-o Baileys fele dito, store khali-i thakto.
// Ekhon tin rokom shape-i pora hoy. ON_DEMAND (fetchMessageHistory-r
// uttor) + INITIAL_BOOTSTRAP/PUSH_NAME/NON_BLOCKING_DATA (LID mapping
// shoho halka sync, Baileys nijei sotorko kore sob bondho korle
// session osthir hoy) cholbe; FULL/RECENT ager motoi bondho.
const SYNC_ACCEPT = new Set([0, 4, 5, 6,
    'INITIAL_BOOTSTRAP', 'PUSH_NAME', 'NON_BLOCKING_DATA', 'ON_DEMAND']);
function shouldSyncHistoryMessage(msg) {
    const t = msg?.syncType
        ?? msg?.message?.protocolMessage?.historySyncNotification?.syncType
        ?? msg?.protocolMessage?.historySyncNotification?.syncType;
    return SYNC_ACCEPT.has(t);
}

function bindHistorySync(sock) {
    try {
        if (!sock?.ev?.on || boundSockets.has(sock)) return false;
        boundSockets.add(sock);
        sock.ev.on('messaging-history.set', (payload) => {
            try { recordHistorySync(payload, sock); } catch {}
        });
        return true;
    } catch { return false; }
}

function storedMessages(sock, groupJid) {
    return (load(scopeOf(sock))[scopeOf(sock) + '|' + groupJid] || []).slice(-MAX_PER_GROUP);
}

// Anchor key (Msk 2026-12-26, Free Net & Bypass File join): store
// khali thakle phone fetch-er anchor id '' jeto, phone kichui dito
// na — history kokhonoi asto na, jodio group-e message chilo.
// Session sub theke main-e restore hole main scope-er store khali
// thake, tai ei poth-i bhorosa. Group-er jekono message/stub-er
// sesh key alada scoped file-e rakha hoy (shareable na holeo);
// join stub-er key diye phone theke tar ager 50-ta tana jay.
const anchors = new Map(); // scope -> { groupJid: {id, fromMe, participant, ts} }
const anchorSaveTimers = new Map();
function anchorFile(scope) {
    return fileForScope(scope).replace(/group-history\.json$/, 'group-history-anchors.json');
}
function loadAnchors(scope) {
    if (anchors.has(scope)) return anchors.get(scope);
    let data = {};
    try {
        const parsed = JSON.parse(fs.readFileSync(anchorFile(scope), 'utf8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed;
    } catch {}
    anchors.set(scope, data);
    return data;
}
function recordAnchor(msg, sock) {
    try {
        const jid = msg?.key?.remoteJid || '';
        if (!jid.endsWith('@g.us') || !msg.key.id) return false;
        const scope = scopeOf(sock);
        const data = loadAnchors(scope);
        const ts = msgTimestampMs(msg) || Date.now();
        if (data[jid] && data[jid].ts > ts) return false;
        data[jid] = { id: msg.key.id, fromMe: !!msg.key.fromMe,
            participant: msg.key.participant || undefined, ts };
        const groups = Object.keys(data);
        if (groups.length > MAX_GROUPS) {
            for (const g of groups.slice(0, groups.length - MAX_GROUPS)) delete data[g];
        }
        if (!anchorSaveTimers.has(scope)) {
            const timer = setTimeout(() => {
                anchorSaveTimers.delete(scope);
                try {
                    const file = anchorFile(scope);
                    fs.mkdirSync(path.dirname(file), { recursive: true });
                    fs.writeFileSync(file, JSON.stringify(loadAnchors(scope)));
                } catch {}
            }, 5000);
            if (timer.unref) timer.unref();
            anchorSaveTimers.set(scope, timer);
        }
        return true;
    } catch { return false; }
}
function savedAnchor(sock, groupJid) {
    return loadAnchors(scopeOf(sock))[groupJid] || null;
}

// Official history is built from messages on THIS account (WhatsApp
// server holds no message text). When the store is empty/thin — bot
// newly added to the group — ask the primary phone for older
// messages (fetchMessageHistory, peer-data-operation) and record
// the on-demand sync chunk, then the official bundle can be built.
// Anchor: oldest stored message; main bot may also anchor on the
// lightweight store; with nothing at all, a now-timestamp anchor is
// tried (phone returns the latest messages before it, if it can).
async function fetchOlderFromPhone(sock, groupJid, existing, opts = {}) {
    if (typeof sock?.fetchMessageHistory !== 'function') return existing;
    const key = scopeOf(sock) + '|' + groupJid;
    const now = opts.now ?? Date.now();
    if (now - (lastFetchAt.get(key) || 0) < FETCH_COOLDOWN_MS && !opts.forceFetch) return existing;
    lastFetchAt.set(key, now);
    bindHistorySync(sock);
    let anchor = existing[0] || null;
    if (!anchor && scopeOf(sock) === 'main') {
        try {
            const lite = require('./lightweight_store').messages?.[groupJid] || [];
            anchor = lite.find(m => m?.key?.id) || null;
            for (const m of lite) recordMessage(m, sock);
            const topped = storedMessages(sock, groupJid);
            if (topped.length) anchor = topped[0];
        } catch {}
    }
    // Store/lightweight-e kichu na thakle sesh dekha key (join stub
    // shoho) anchor — khali id diye phone kichui dey na.
    const saved = !anchor?.key?.id ? savedAnchor(sock, groupJid) : null;
    const anchorKey = anchor?.key?.id
        ? { remoteJid: groupJid, id: anchor.key.id, fromMe: !!anchor.key.fromMe, participant: anchor.key.participant }
        : saved?.id
            ? { remoteJid: groupJid, id: saved.id, fromMe: !!saved.fromMe, participant: saved.participant }
            : { remoteJid: groupJid, id: '', fromMe: false };
    const anchorTs = anchor ? (msgTimestampMs(anchor) || now) : (saved?.ts || now);
    lastFetchInfo.set(key, { tried: true, hadAnchor: Boolean(anchorKey.id), at: now });
    const before = storedMessages(sock, groupJid).length;
    try {
        // Phone offline hole fetch jhule thakte pare — bundle atke
        // thakbe na, 25s-e chere diye stored diyei try hobe.
        await Promise.race([
            sock.fetchMessageHistory(FETCH_COUNT, anchorKey, anchorTs),
            new Promise((_, reject) => setTimeout(
                () => reject(new Error('phone history fetch timeout')), opts.fetchTimeoutMs ?? 25000)),
        ]);
    } catch (error) {
        console.log('[GROUP HISTORY] phone history fetch failed:', error?.message || error);
        return storedMessages(sock, groupJid);
    }
    // Real timer here (not opts.sleep): the sync chunk arrives on a
    // later tick, a fake/instant sleep would spin past it.
    const sleep = opts.historySleep || ((ms) => new Promise(r => setTimeout(r, ms)));
    const waitMs = opts.historyWaitMs ?? FETCH_WAIT_MS;
    const step = Math.min(500, Math.max(1, waitMs));
    for (let waited = 0; waited < waitMs; waited += step) {
        if (storedMessages(sock, groupJid).length > before) break;
        await sleep(step);
    }
    const after = storedMessages(sock, groupJid);
    console.log('[GROUP HISTORY] phone fetch for', groupJid, ':', before, '->', after.length, 'stored');
    return after;
}

function normalizeJid(jid) {
    return String(jid || '').replace(/:\d+(?=@)/, '');
}

function participantJids(p) {
    const raw = typeof p === 'string' || typeof p === 'number' ? [p]
        : [p?.id, p?.jid, p?.lid, p?.participantLid, p?.pn, p?.phoneNumber, p?.phone_number, p?.participantPn,
            p?.participantAlt, p?.alt, p?.jidAlt, p?.lidAlt, p?.pnAlt];
    return raw.map(normalizeJid).filter(j => j.includes('@'));
}

// Throttled Owner Telegram notice (never the sub-bot user, never spam):
// same group + same reason at most once per 6 hours.
const lastHistoryResult = new Map(); // scope|group -> { ok, reason, at }
function recordHistoryResult(sock, groupJid, ok, reason) {
    lastHistoryResult.set(scopeOf(sock) + '|' + groupJid, { ok: Boolean(ok), reason: String(reason || ''), at: Date.now() });
}
function getLastHistoryResult(sock, groupJid) {
    const r = lastHistoryResult.get(scopeOf(sock) + '|' + groupJid) || null;
    // Purano join-er result notun join notice-e bosbe na
    return r && Date.now() - r.at < 5 * 60 * 1000 ? r : null;
}
async function notifyOwnerOnce(groupJid, reason, groupName, opts = {}) {
    // Join notice-e history status bosate (Msk 2026-12-17): throttle
    // notice atkaleo sesh result-ta mone thake.
    recordHistoryResult({ __mahiruSlot: opts.slot }, groupJid, reason.startsWith('✅'), reason);
    const now = opts.now ?? Date.now();
    const key = groupJid + '|' + reason;
    if (now - (noticeAt.get(key) || 0) < NOTICE_THROTTLE_MS) return false;
    noticeAt.set(key, now);
    // Join notice-ei history-r fol jabe (Msk 2026-12-26 screenshot:
    // alada fail card + join card-e ek-i lekha, duplicate). Tokhon
    // alada card na, shudhu result mone thake; retry-te success
    // hole alada card jabe, ek-i fail abar na (throttle upore).
    if (opts.suppressStandaloneNotice) return false;
    const text = [
        reason.startsWith('✅') ? '✅ *Group History*' : '⚠️ *Group History পাঠানো যায়নি*',
        '',
        `👥 *Group:* ${groupName || 'Group'}`,
        `📌 *কারণ:* ${reason}`,
    ].join('\n');
    try {
        if (opts.notifyImpl) { await opts.notifyImpl(text); return true; }
        // force: noticeThrottle-er 10min same-text guard-e diagnostic
        // atke jabe na (6h throttle ekhanei ache). Return verify:
        // notice na gele throttle muche dao, porer join-e abar try.
        const sentNotice = await require('./telegramControl').sendTelegramNotice(
            text, null, { slot: opts.slot, subReport: Boolean(opts.slot), force: true });
        if (!sentNotice) {
            noticeAt.delete(key);
            console.warn('[GROUP HISTORY] owner notice pathano jay nai:', groupJid, reason.slice(0, 80));
            return false;
        }
        return true;
    } catch (e) {
        noticeAt.delete(key);
        console.warn('[GROUP HISTORY] owner notice fail:', e?.message || e);
        return false;
    }
}

function bundleReceivers(result) {
    // Baileys 7.2 sendGroupHistory resolves { bundle, sharedMessageKeys,
    // notice?, noticeError? } where bundle is the WAMessage — reading
    // only result.message missed the real shape, so receivers were
    // never actually verified.
    const meta = result?.bundle?.message?.messageHistoryBundle?.messageHistoryMetadata
        || result?.message?.messageHistoryBundle?.messageHistoryMetadata
        || result?.messageHistoryMetadata || null;
    if (Array.isArray(meta?.historyReceivers)) return meta.historyReceivers;
    if (Array.isArray(result?.historyReceivers)) return result.historyReceivers;
    return null; // unknown shape: trust the resolved call
}

// Server-side permission rejection of the bundle stanza (error ack):
// only then is admin_share really enforced against a non-admin bot.
function isPermissionError(error) {
    const code = error?.output?.statusCode || error?.statusCode || error?.data?.statusCode;
    if (code === 401 || code === 403) return true;
    return /not[- ]?authorized|forbidden|permission|not an admin|admin[_ ]?share/i
        .test(String(error?.message || error || ''));
}

// One bundle per joiner per group: the same join can arrive THREE
// ways at once (group-participants.update + groups.upsert snapshot
// diff + join stub). The old in-flight mark made duplicate events
// return "already sent" immediately — if that first attempt then
// failed (receiver not propagated yet, transient upload), every
// other copy had already given up, so history silently never went
// while the welcome (no atomic claim) went twice (Msk live
// 2026-12-16). Now duplicates WAIT on the in-flight attempt and
// retry themselves if it failed; identity overlap on ANY form
// (lid/pn) counts as the same joiner, not only an exact key set.
const historySentAt = new Map(); // scope|group|receiver -> time
const historyInFlight = new Map(); // scope|group|receiver -> Promise<boolean>
const historyRetryAt = new Map(); // scope|group|receiver -> timer (one delayed retry)
const HISTORY_DEDUPE_MS = 10 * 60 * 1000;
// Pending retry file-eo thake (scoped): .update/restart-e in-memory
// timer more gele joiner history-i peto na. Connect-e resume hoy.
function pendingFile(scope) {
    return fileForScope(scope).replace(/group-history\.json$/, 'group-history-pending.json');
}
function readPending(scope) {
    try {
        const raw = JSON.parse(fs.readFileSync(pendingFile(scope), 'utf8'));
        return Array.isArray(raw) ? raw : [];
    } catch { return []; }
}
function writePending(scope, list) {
    try {
        const file = pendingFile(scope);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(list.slice(-50)));
    } catch {}
}
function savePendingRetry(sock, groupJid, participants, dueAt) {
    const scope = scopeOf(sock);
    const receivers = [...new Set((participants || []).flatMap(participantJids))];
    if (!receivers.length) return;
    const list = readPending(scope).filter(e =>
        !(e.groupJid === groupJid && e.receivers?.some(r => receivers.includes(r))));
    list.push({ groupJid, receivers, dueAt, at: Date.now() });
    writePending(scope, list);
}
function clearPendingRetry(sock, groupJid, participants) {
    const scope = scopeOf(sock);
    const receivers = [...new Set((participants || []).flatMap(participantJids))];
    const list = readPending(scope);
    const next = list.filter(e =>
        !(e.groupJid === groupJid && e.receivers?.some(r => receivers.includes(r))));
    if (next.length !== list.length) writePending(scope, next);
}
async function resumePendingHistory(sock) {
    const scope = scopeOf(sock);
    const list = readPending(scope);
    if (!list.length) return 0;
    writePending(scope, []);
    let resumed = 0;
    for (const e of list) {
        if (!e?.groupJid || !Array.isArray(e.receivers) || !e.receivers.length) continue;
        if (Date.now() - (e.at || 0) > 24 * 3600e3) continue; // purano join, ar na
        resumed++;
        const wait = Math.max(0, Math.min((e.dueAt || 0) - Date.now(), 120000));
        setTimeout(() => {
            sendHistoryToNewMembers(sock, e.groupJid, e.receivers,
                { isHistoryRetry: true }).catch(() => {});
        }, wait).unref?.();
    }
    if (resumed) console.log('[GROUP HISTORY] pending retry resume:', resumed, scope);
    return resumed;
}
async function sendHistoryToNewMembers(sock, groupJid, participants, opts = {}) {
    const now = opts.now ?? Date.now();
    const keys = [...new Set((participants || []).flatMap(participantJids))]
        .map(j => scopeOf(sock) + '|' + groupJid + '|' + j);
    for (const [k, t] of historySentAt) if (now - t > HISTORY_DEDUPE_MS) historySentAt.delete(k);
    if (!opts.forceHistory) {
        if (keys.length && keys.some(k => historySentAt.has(k))) {
            console.log('[GROUP HISTORY] duplicate join event, bundle already sent:', groupJid);
            recordHistoryResult(sock, groupJid, true, '✅ History আগেই পাঠানো হয়েছে।');
            return true;
        }
        // Wait out a concurrent attempt for the same joiner; only a
        // FAILED attempt lets this copy become the retry.
        for (let waits = 0; waits < 3; waits++) {
            const pending = keys.map(k => historyInFlight.get(k)).find(Boolean);
            if (!pending) break;
            if (await pending.catch(() => false)) return true;
            if (keys.some(k => historySentAt.has(k))) return true;
        }
    }
    const attempt = (async () => {
        try { return await sendHistoryBundle(sock, groupJid, participants, opts); }
        catch { return false; }
    })();
    for (const k of keys) historyInFlight.set(k, attempt);
    try {
        const ok = await attempt;
        if (ok) {
            for (const k of keys) historySentAt.set(k, Date.now());
            clearPendingRetry(sock, groupJid, participants);
        }
        else if (opts.isHistoryRetry) clearPendingRetry(sock, groupJid, participants);
        else if (keys.length && !keys.some(k => historyRetryAt.has(k))) {
            // Ekbar fail manei sesh na (Msk 2026-12-17 invite join:
            // prompt asche, history jay nai): propagation/store
            // pore thik hote pare, tai 2 minute pore ekbar nije
            // thekei retry. Duplicate event dedupe-i atkabe.
            savePendingRetry(sock, groupJid, participants,
                Date.now() + (opts.retryDelayMs ?? 120000));
            const timer = setTimeout(() => {
                for (const k of keys) historyRetryAt.delete(k);
                sendHistoryToNewMembers(sock, groupJid, participants,
                    { ...opts, isHistoryRetry: true, suppressStandaloneNotice: false }).catch(() => {});
            }, opts.retryDelayMs ?? 120000);
            if (timer.unref) timer.unref();
            for (const k of keys) historyRetryAt.set(k, timer);
        }
        return ok;
    } finally {
        for (const k of keys) if (historyInFlight.get(k) === attempt) historyInFlight.delete(k);
    }
}

// Send native history bundle to newly joined members. Never throws.
async function sendHistoryBundle(sock, groupJid, participants, opts = {}) {
    const now = opts.now ?? Date.now();
    const sleep = opts.sleep || ((ms) => new Promise(r => setTimeout(r, ms)));
    let groupName = '';
    let shareMode = '';
    let botIsAdmin = false;
    try {
        if (typeof sock?.sendGroupHistory !== 'function') {
            console.log('[GROUP HISTORY] sendGroupHistory unavailable (Baileys < 7.2)');
            await notifyOwnerOnce(groupJid,
                'Bot-এর Baileys version-এ official history bundle পাঠানোর সুবিধা নেই, তাই history পাঠানো যায়নি।',
                groupName, { ...opts, slot: sock?.__mahiruSlot }).catch(() => {});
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
            await notifyOwnerOnce(groupJid,
                'নতুন member-এর পরিচয় বের করা যায়নি, তাই history কার কাছে পাঠাতে হবে তা ঠিক হয়নি।',
                groupName, { ...opts, slot: sock?.__mahiruSlot }).catch(() => {});
            return false;
        }

        let messages = shareableMessages(storedMessages(sock, groupJid), now);
        if (messages.length < (opts.minMessages ?? FETCH_MIN_MESSAGES)) {
            const fetched = await fetchOlderFromPhone(sock, groupJid,
                storedMessages(sock, groupJid), { ...opts, forceFetch: messages.length === 0 });
            messages = shareableMessages(fetched, now);
        }
        if (!messages.length) {
            console.log('[GROUP HISTORY] no stored messages yet for', groupJid);
            // Try to name the group in the notice; never block on it.
            try { groupName = (await sock.groupMetadata(groupJid))?.subject || groupName; } catch {}
            const fetchInfo = lastFetchInfo.get(scopeOf(sock) + '|' + groupJid);
            await notifyOwnerOnce(groupJid,
                fetchInfo?.tried && fetchInfo.hadAnchor
                    ? 'এই group-এর share করার মতো আগের message bot-এর কাছে নেই (phone থেকে টানার চেষ্টা করেও পাওয়া যায়নি), তাই history পাঠানো যায়নি। Group-এ নতুন message এলে পরের join থেকে history যাবে।'
                    : 'এই group-এর share করার মতো আগের message bot-এর কাছে নেই, phone থেকে টানার মতো কোনো message-এর চিহ্নও bot-এর কাছে ছিল না, তাই history পাঠানো যায়নি। Group-এ নতুন message এলে পরের join থেকে history যাবে।',
                groupName, { ...opts, slot: sock?.__mahiruSlot }).catch(() => {});
            return false;
        }

        for (let attempt = 0; attempt < 4; attempt++) {
            // Fresh metadata each attempt: join propagation lag means
            // the new member (and the share-permission mode) may only
            // appear a few seconds after the join event.
            let metadata = null;
            try { metadata = await sock.groupMetadata(groupJid); } catch {}
            if (metadata?.subject) groupName = metadata.subject;

            if (metadata) {
                // Mode value may arrive raw from the binary node; compare
                // case-insensitively. admin_share + non-admin is NOT
                // pre-blocked anymore (see header): the official bundle
                // is attempted and the server ack decides.
                shareMode = String(metadata.memberShareGroupHistoryMode || '').toLowerCase();
                const botPart = (metadata.participants || []).find(p =>
                    participantJids(p).some(j => botJids.includes(j)));
                botIsAdmin = !!(botPart?.admin || botPart?.isAdmin || botPart?.isSuperAdmin);
                if (shareMode === 'admin_share' && botPart && !botIsAdmin) {
                    console.log('[GROUP HISTORY] admin_share group, bot not admin — trying official bundle anyway:', groupJid);
                }
                const memberJids = new Set((metadata.participants || []).flatMap(participantJids));
                const present = receiverForms.some(jids => jids.some(j => memberJids.has(j)));
                // Receiver roster-er addressing-e pathao: PN-addressed
                // group-e LID receiver Baileys roster-e khuje na peye
                // bad dite pare (invite join-e participant-e lid+pn
                // dutai thake, amra LID-i beche nitam). Roster entry-r
                // id/jid-tai group-er addressing form.
                for (let i = 0; i < receiverForms.length; i++) {
                    const entry = (metadata.participants || []).find(p =>
                        participantJids(p).some(j => receiverForms[i].includes(j)));
                    const rosterJid = entry && participantJids(entry)
                        .find(j => j === normalizeJid(entry.id) || j === normalizeJid(entry.jid));
                    if (rosterJid) receivers[i] = rosterJid;
                }
                if (!present && attempt < 3) {
                    // Receiver not propagated yet: Baileys would ignore
                    // them and send to nobody. Wait and re-check.
                    await sleep(3000 * (attempt + 1));
                    continue;
                }
            }

            let result;
            try {
                result = await withRateBackoff(
                    () => sock.sendGroupHistory(groupJid, receivers, messages),
                    { delays: opts.backoffDelays || [5000, 15000], sleepFn: sleep });
            } catch (e) {
                // Baileys resolves receivers against the live roster:
                // a just-joined member may not be in it yet even when
                // our metadata check passed. That is propagation lag,
                // not a final failure — wait and retry in-loop instead
                // of giving up (duplicate events already deduped away).
                if (/none of the receivers is a participant/i.test(e?.message || '') && attempt < 3) {
                    console.log('[GROUP HISTORY] receiver not in roster yet, retrying:', groupJid);
                    await sleep(3000 * (attempt + 1));
                    continue;
                }
                if (!/none of the messages can be shared/i.test(e?.message || '')) throw e;
                // Stored gula shareable na: phone theke tene shareable
                // bachai kore ekbar retry, tao na hole clear notice.
                const fetched = await fetchOlderFromPhone(sock, groupJid,
                    storedMessages(sock, groupJid), { ...opts, forceFetch: true });
                messages = shareableMessages(fetched, now);
                if (!messages.length) {
                    await notifyOwnerOnce(groupJid,
                        'এই group-এর share করার মতো আগের message bot-এর কাছে নেই, তাই history পাঠানো যায়নি। Group-এ নতুন message এলে পরের join থেকে history যাবে।',
                        groupName, { ...opts, slot: sock?.__mahiruSlot });
                    return false;
                }
                result = await sock.sendGroupHistory(groupJid, receivers, messages);
            }
            const got = bundleReceivers(result);
            if (got && !got.length && attempt < 3) {
                await sleep(3000 * (attempt + 1));
                continue;
            }
            if (got && !got.length) {
                await notifyOwnerOnce(groupJid,
                    'History bundle তৈরি হলেও কোনো নতুন member-এর কাছে পৌঁছায়নি।',
                    groupName, { ...opts, slot: sock?.__mahiruSlot });
                return false;
            }
            if (result?.noticeError) {
                // Bundle was server-acked and delivered direct to the
                // receivers; only the hidden group notice failed.
                // History still went — do not report failure.
                console.log('[GROUP HISTORY] bundle delivered, notice failed:', result.noticeError?.message || result.noticeError);
            }
            console.log('[GROUP HISTORY] history sent to', receivers.length, 'new member(s) in', groupJid,
                shareMode === 'admin_share' && !botIsAdmin ? '(admin_share, bot not admin — server accepted)' : '');
            // Owner-visible proof (6h/group throttle): history gelo
            // kina na janle prompt dekhei 'jay nai' mone hoy.
            if (!opts.noSuccessNotice) {
                await notifyOwnerOnce(groupJid,
                    `✅ History পাঠানো হয়েছে (${messages.length}টি message, ${receivers.length}জন নতুন member)।`,
                    groupName, { ...opts, slot: sock?.__mahiruSlot }).catch(() => {});
            }
            return true;
        }
        recordHistoryResult(sock, groupJid, false, 'History পাঠানো যায়নি (নতুন member group-এ ঠিকমতো যোগ হননি)।');
        return false;
    } catch (error) {
        // Transient (rate-overlimit, media upload host failure): already
        // retried with backoff above. Either way the Owner gets one
        // clear throttled notice instead of silent failure.
        const transient = isTransientError(error?.message || error);
        // WhatsApp server itself rejected the bundle from a non-admin
        // in an admin_share group: that is the one case where official
        // history really cannot go without admin. Say so honestly,
        // with both ways out — never claim it was sent.
        const permission = !transient && shareMode === 'admin_share' && !botIsAdmin
            && isPermissionError(error);
        console.log('[GROUP HISTORY] failed:', { group: groupJid, shareMode: shareMode || 'unknown',
            botIsAdmin, error: String(error?.message || error).slice(0, 200) });
        if (transient) console.log('[GROUP HISTORY] transient failure after retries, skipped:', error?.message || error);
        else if (/none of the messages can be shared/i.test(error?.message || '')) console.log('[GROUP HISTORY] shareable message nai:', error.message);
        else console.error('[GROUP HISTORY] send failed:', error?.message || error);
        await notifyOwnerOnce(groupJid,
            permission
                ? 'এই group-এ শুধু admin-রা history share করতে পারেন, bot admin নয় — WhatsApp server bundle ফিরিয়ে দিয়েছে। Bot-কে admin করলে, অথবা group setting-এ history share সবার জন্য চালু করলে, history যাবে।'
                : transient
                    ? 'WhatsApp-এর media upload বা rate সমস্যায় আবার চেষ্টা করেও history যায়নি, পরে আবার কেউ join করলে চেষ্টা হবে।'
                    : 'History পাঠাতে error হয়েছে: ' + String(error?.message || error).slice(0, 160),
            groupName, { ...opts, slot: sock?.__mahiruSlot }).catch(() => {});
        return false;
    }
}

module.exports = { shouldSyncHistoryMessage, getLastHistoryResult, fileForScope, resumePendingHistory, readPending, shareableMessages, recordMessage, recordAnchor, savedAnchor, recordHistorySync, bindHistorySync, fetchOlderFromPhone, sendHistoryToNewMembers, scopeOf, _noticeAt: noticeAt, _lastFetchAt: lastFetchAt, _lastFetchInfo: lastFetchInfo, _historySentAt: historySentAt, _historyRetryAt: historyRetryAt };
