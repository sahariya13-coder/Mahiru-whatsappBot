/**
 * Mahiru sub-bots: up to 2 extra WhatsApp sessions in the same process.
 * Each sub-bot has its own auth folder (session-sub1 / session-sub2);
 * the main bot session (./session) is never touched here.
 * Messages go through the same handleMessages handler as the main bot.
 * RAM guard: hosting limit is 662 MB, so sub-bots are capped at 2 and
 * adding one warns when process RSS is already high.
 */
const fs = require('fs');
const { normalizeWhatsAppNumber, isValidWhatsAppNumber } = require('./phoneNumber');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
// Slot limit RAM অনুযায়ী dynamic (Msk 2026-12-14): fixed cap নাই।
// RAM বেশি = slot বেশি, RAM কম = slot কম। Existing sub-bot RAM কমলেও বন্ধ হবে না।
const MAX_SUB_BOTS = Infinity;
const FALLBACK_RAM_LIMIT_MB = 662;
const MAIN_RESERVE_MB = 250;
const PER_SUB_MB = 140;
const SAFETY_MB = 80;

function ramInfo() {
    let limitMb = null, usedMb = rssMb(), source = 'fallback';
    try {
        const snap = require('./hostingResources').getResourceSnapshot();
        if (snap.memoryLimitBytes) { limitMb = Math.round(snap.memoryLimitBytes / 1048576); source = 'cgroup/panel'; }
        if (snap.ram?.usedBytes) usedMb = Math.round(snap.ram.usedBytes / 1048576);
    } catch {}
    if (!limitMb) limitMb = FALLBACK_RAM_LIMIT_MB;
    const maxSubBots = Math.max(0,
        Math.floor((limitMb - MAIN_RESERVE_MB - SAFETY_MB) / PER_SUB_MB));
    // ভরা slot = live slot ∪ registry slot (Msk 2026-12-17): আগে
    // live count থাকলেই registry বাদ যেত, offline subbot ভরা
    // হিসেবে দেখাত না — add/remove-এর পর ভরা/খালি মিলত না।
    const filled = new Set(Object.keys(readRegistry()).map(Number).filter(Boolean));
    for (const [slot, e] of slots) if (e.status !== 'logged-out') filled.add(Number(slot));
    const current = filled.size;
    // Projected usage if one more sub-bot is added.
    const projectedMb = Math.max(usedMb, MAIN_RESERVE_MB + current * PER_SUB_MB) + PER_SUB_MB;
    const canAddMore = current < maxSubBots && projectedMb + SAFETY_MB <= limitMb + PER_SUB_MB;
    return { limitMb, usedMb, source, maxSubBots, totalSlots: maxSubBots, current, usedSlots: current, freeSlots: Math.max(0, maxSubBots - current),
        canAdd: canAddMore ? Math.max(0, maxSubBots - current) : 0,
        overLimit: current > maxSubBots,
        percent: Math.round(usedMb / limitMb * 100), freeMb: Math.max(0, limitMb - usedMb), totalGb: (limitMb / 1024).toFixed(2), usedGb: (usedMb / 1024).toFixed(2), freeGb: (Math.max(0, limitMb - usedMb) / 1024).toFixed(2) };
}
const REGISTRY_FILE = path.join(ROOT, 'data', 'subbots.json');

let deps = { handleMessages: null, handleGroupParticipantUpdate: null, handleStatus: null, notify: null, notifyEvent: null };
const slots = new Map(); // slot -> {sock, status, number, reconnectTimer, pairingCode}

function slotDir(slot) { return path.join(ROOT, `session-sub${slot}`); }
function maskNumber(n) { const s = String(n || '').replace(/\D/g, ''); return s.length >= 7 ? '•••' + s.slice(-2) : 'unknown'; }
function rssMb() { return Math.round(process.memoryUsage().rss / 1048576); }

function readRegistry() {
    try { return JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8')) || {}; } catch { return {}; }
}
function writeRegistry(reg) {
    try {
        fs.mkdirSync(path.dirname(REGISTRY_FILE), { recursive: true });
        const tmp = REGISTRY_FILE + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, JSON.stringify(reg, null, 2));
        fs.renameSync(tmp, REGISTRY_FILE);
    } catch (e) { console.warn('[SUBBOT] Registry save warning:', e.message); }
}
function sessionRegistered(slot) {
    try {
        const creds = JSON.parse(fs.readFileSync(path.join(slotDir(slot), 'creds.json'), 'utf8'));
        return !!(creds && (creds.registered || creds.me?.id));
    } catch { return false; }
}
function readSlotCreds(slot) {
    try { return JSON.parse(fs.readFileSync(path.join(slotDir(slot), 'creds.json'), 'utf8')); }
    catch { return null; }
}
// Stale unregistered pairing session (Msk 2026-12-14 18:20 screenshot):
// a previous failed attempt leaves creds.me/pairingCode in session-subN.
// Reusing that dir for a NEW number pairing makes WhatsApp close the
// socket 401 right after the code is generated — code screen gets
// overwritten by a LOGGED OUT card and the code is never seen.
// Registered sessions are NEVER touched; unregistered stale dirs are
// archived (rename, rollback possible) so pairing starts fresh, exactly
// like the main bot's fresh-pairing rule (lib/mainPairingFresh.js).
function needsFreshSubPairing(slot, digits) {
    const dir = slotDir(slot);
    if (!fs.existsSync(dir)) return false;
    const creds = readSlotCreds(slot);
    if (!creds) {
        // Dir exists but no readable creds: empty dir is fresh already,
        // a dir with leftover key files is stale.
        try { return fs.readdirSync(dir).length > 0; } catch { return false; }
    }
    if (creds.registered) {
        // Main-bot parity (2026-12-21): registered creds that WhatsApp
        // logged out (401, persisted count in registry) must archive
        // (rename) before re-pairing, else the code request dies on the
        // dead session. 403 forbidden alone: count stays 0, preserved.
        const reg = readRegistry();
        return Number(reg[slot]?.consecutive401 || 0) > 0;
    }
    const meNumber = String(creds.me?.id || '').split(':')[0].split('@')[0];
    if (creds.pairingCode) return true;
    if (meNumber && digits && meNumber !== String(digits)) return true;
    if (meNumber) return true; // unregistered me = dead attempt marker
    return false;
}
function archiveStaleSubSession(slot, digits) {
    if (!needsFreshSubPairing(slot, digits)) return null;
    const entry = slots.get(Number(slot));
    if (entry && (!entry.registered || Number(readRegistry()[slot]?.consecutive401 || 0) > 0)) {
        entry.dead = true;
        if (entry.reconnectTimer) clearTimeout(entry.reconnectTimer);
        try { entry.sock.end?.(); } catch {}
        slots.delete(Number(slot));
    }
    try {
        return require('./pairingMode').archiveSessionDir(slotDir(slot), ROOT, `session-sub${slot}`);
    } catch (e) {
        console.warn(`[SUBBOT ${slot}] stale session archive failed:`, e.message);
        return null;
    }
}
// Pairing code request with a bounded wait (main-bot parity): a socket
// that died (401) mid-pairing must fail fast with a clear error instead
// of hanging on a dead companion_hello query.
// Pairing-complete close plan (Msk 2026-12-14 18:56: code WhatsApp-e
// dewar por login hoy na, 401 error). Pair success-er por Baileys
// creds.registered=true kore 515 restart chay; majhe 401 ashle main
// bot-er sessionGuard bounded retry dey, kintu sub-bot-e guard chilo
// na — entry.registered kokhono update hoto na bole wasPairing=true
// hoye JUST-PAIRED session dir+registry delete hoye jeto, login ar
// hoto na. Registered creds thakle session kokhono ekbare delete na:
// 515 = 1s reconnect, 401 = bounded retry, seshe archive (delete na).
function planSubClose({ code, registered, consecutive401 = 0 }) {
    const c = Number(code);
    if (c === 403) return { action: 'forbidden', delayMs: null, reason: '403 forbidden — account restriction, reconnect bondho' };
    if (c === 515) return { action: 'reconnect', delayMs: 1000, reason: '515 pair-success restart' };
    if (c === 401 && !registered) return { action: 'pairing-failed', delayMs: null, reason: '401 never registered' };
    if (c === 401 && registered) {
        if (consecutive401 < 3) {
            return { action: 'reconnect', delayMs: [3000, 10000, 30000][Math.min(consecutive401, 2)],
                reason: `401 registered session retry ${consecutive401 + 1}/3` };
        }
        return { action: 'archive', delayMs: null, reason: '401 persisted after retries — logged out' };
    }
    return { action: 'reconnect', delayMs: 8000, reason: 'connection closed ' + (c || 'unknown') };
}
async function requestCodeBounded(entry, digits) {
    if (entry.dead || entry.status === 'logged-out' || entry.status === 'pairing-failed') {
        throw new Error('WhatsApp pairing session-টা বন্ধ হয়ে গেছে (401). আবার Pair করে নতুন code নাও.');
    }
    const code = await Promise.race([
        entry.sock.requestPairingCode(digits),
        new Promise((_, reject) => setTimeout(
            () => reject(new Error('WhatsApp pairing code দিলো না (15s timeout). আবার try করো.')), 15000))
    ]);
    if (entry.dead || entry.status === 'logged-out' || entry.status === 'pairing-failed') {
        throw new Error('WhatsApp pairing session-টা বন্ধ হয়ে গেছে (401). আবার Pair করে নতুন code নাও.');
    }
    return code;
}

// Power mode per sub-bot (Msk 2026-12-14): 'on' | 'silent' (connected,
// responds to NOTHING on WhatsApp) | 'off' (Full OFF, socket stopped,
// session preserved). Persisted in registry `mode`; legacy
// enabled:false reads as 'off'. Only Telegram control changes it.
function savedMode(saved) {
    if (!saved) return 'on';
    if (saved.mode) return require('./botMode').normalizeMode(saved.mode);
    return saved.enabled === false ? 'off' : 'on';
}
function getSubBotMode(slot) {
    const reg = readRegistry();
    return savedMode(reg[slot] || reg[String(slot)] || null);
}
function listSubBots() {
    const reg = readRegistry();
    const out = [];
    const info = ramInfo();
    const top = Math.max(info.maxSubBots, ...Object.keys(reg).map(Number).filter(Boolean), ...slots.keys(), 0);
    for (let slot = 1; slot <= top; slot++) {
        const live = slots.get(slot);
        const saved = reg[slot] || reg[String(slot)] || null;
        out.push({
            slot,
            status: savedMode(saved) === 'off' ? 'off' : (live ? live.status : (saved || sessionRegistered(slot) ? 'offline' : 'empty')),
            enabled: savedMode(saved) !== 'off',
            mode: savedMode(saved),
            hidden: saved?.hidden === true,
            number: live?.number || saved?.number || null,
            masked: maskNumber(live?.number || saved?.number),
            connected: require('./waAuth').isWaAuthenticated(live?.sock),
            // status 'connected' is only true while authenticated/open;
            // pairing-pending (registered, not open yet) reads pairing/
            // connecting, never login/connected (Msk 2026-12-14 19:11).
            ...(live && live.status === 'connected' && !require('./waAuth').isWaAuthenticated(live.sock)
                ? { status: live.pairingCode ? 'pairing' : 'connecting' } : {}),
            connectedNumber: require('./waAuth').connectedBotNumber(live?.sock),
            pairingMode: require('./pairingMode').getPairingMode(slot),
            name: live?.name || saved?.name || live?.sock?.user?.name || null,
            pairingCode: live?.pairingCode || null
        });
    }
    return out;
}

async function createSubSocket(slot, number) {
    // HARD HOLD GATE at sub-bot socket factory entry (restore, reconnect
    // timer, add, re-pair, restart, enable — every path funnels here).
    require('./pairingGate').assertSocketAllowed('sub:' + slot);
    const {
        default: makeWASocket, Browsers, useMultiFileAuthState,
        DisconnectReason, fetchLatestWaWebVersion, fetchLatestBaileysVersion,
        jidDecode, makeCacheableSignalKeyStore
    } = require('@whiskeysockets/baileys');
    const pino = require('pino');
    const NodeCache = require('node-cache');

    let version;
    try { version = (await fetchLatestWaWebVersion()).version; }
    catch { version = (await fetchLatestBaileysVersion()).version; }

    const { state, saveCreds } = await useMultiFileAuthState(slotDir(slot));
    const sock = require('./pairingGate').gateSocketFactory(makeWASocket, 'sub:' + slot)({
        version,
        logger: pino({ level: 'silent' }),
        printQRInTerminal: false,
        // Per-slot pairing mode (lib/pairingMode.js), default
        // 'android' for new pairing (view-once media); a registered
        // session resumes with its paired identity, never flipped.
        browser: require('./pairingMode').browserForMode(
            Browsers, require('./pairingMode').effectiveSocketMode(state.creds, slot),
            !!state.creds.registered),
        auth: {
            creds: state.creds,
            keys: makeCacheableSignalKeyStore(state.keys, pino({ level: 'fatal' }).child({ level: 'fatal' }))
        },
        markOnlineOnConnect: false,
        syncFullHistory: false,
        shouldSyncHistoryMessage: (msg) => require('./groupHistory').shouldSyncHistoryMessage(msg),
        generateHighQualityLinkPreview: false,
        msgRetryCounterCache: new NodeCache({ stdTTL: 3600, checkperiod: 600, maxKeys: 1000 }),
        defaultQueryTimeoutMs: 60000,
        connectTimeoutMs: 60000,
        keepAliveIntervalMs: 15000
    });
    try {
        const pm = require('./pairingMode');
        pm.installAndroidPairingCode(sock, pm.effectiveSocketMode(state.creds, slot));
        require('./pairingGate').guardPairingCodeMethod(sock, 'sub:' + slot);
    } catch {}
    sock.public = true;
    try { require('./groupHistory').bindHistorySync(sock); } catch {}
    try { require('./mahiruCore').bindLidMapping(sock.ev); } catch {}
    // Notice routing identity: error reports must never ride this socket
    // (lib/ownerNotify.js); normal notices go to this bot's own inbox.
    sock.__mahiruBotKind = 'sub';
    sock.__mahiruSlot = slot;
    sock.contacts = {};
    sock.getName = (jid) => {
        const id = sock.decodeJid ? sock.decodeJid(jid) : jid;
        const c = sock.contacts[id] || {};
        return c.name || c.notify || c.verifiedName ||
            String(id || '').split('@')[0].split(':')[0];
    };
    sock.decodeJid = (jid) => {
        if (!jid) return jid;
        if (/:\d+@/gi.test(jid)) {
            const d = jidDecode(jid) || {};
            return d.user && d.server ? d.user + '@' + d.server : jid;
        }
        return jid;
    };

    const entry = { sock, status: 'connecting', number: number || null, reconnectTimer: null, pairingCode: null, registered: !!state.creds.registered };
    slots.set(slot, entry);

    sock.ev.on('creds.update', async () => {
        // Pair success sets creds.registered=true here — entry must
        // learn it, or the following 515/401 close still looks like a
        // never-registered pairing and the paired session gets deleted.
        if (state.creds.registered) entry.registered = true;
        // Dead entry (401/cancel/remove already cleared the dir): a late
        // saveCreds would recreate session-subN with stale creds and the
        // next pairing would 401 again. Never save for a dead entry.
        if (entry.dead || slots.get(slot) !== entry) return;
        // Track the save: a 515 close can race it, and the reconnect
        // socket must not read unregistered creds from disk.
        entry.credsSavePromise = (async () => {
            try { await saveCreds(); } catch (e) { console.error(`[SUBBOT ${slot}] creds save failed:`, e.message); }
        })();
        await entry.credsSavePromise;
    });

    sock.ev.on('messages.upsert', async (chatUpdate) => {
        try { const m0=(chatUpdate.messages||[])[0]; console.log('[INCOMING] sub:'+slot+' upsert type='+(chatUpdate.type||'?')+' count='+((chatUpdate.messages||[]).length)+' fromMe='+!!m0?.key?.fromMe+' group='+String(m0?.key?.remoteJid||'').endsWith('@g.us')+' hasMsg='+!!m0?.message); } catch {}
        // Silent ON: normal/sudo complete silence, sub owner command
        // cholbe (main.js verify kore). Full OFF-e kichui na.
        if (getSubBotMode(slot) === 'off') return;
        // Community/stub-only join parity (main bot): welcome+History.
        for (const mek of chatUpdate.messages || []) {
            try { require('./groupHistory').recordAnchor(mek, sock); } catch {}
            const stubJoin = require('./joinTracker').stubJoinUpdate(mek, { type: chatUpdate.type });
            if (stubJoin && deps.handleGroupParticipantUpdate) {
                try { await deps.handleGroupParticipantUpdate(sock, stubJoin); } catch {}
            }
        }
        const silentMode = getSubBotMode(slot) === 'silent';
        if (!deps.handleMessages) return;
        try { sock.msgRetryCounterCache?.clear?.(); } catch {}
        for (const mek of chatUpdate.messages || []) {
            // Record group history even while silent (no reply sent),
            // same as main: empty store = no bundle on the next join.
            if (silentMode) {
                try { require('./groupHistory').recordMessage(mek, sock); } catch {}
                try {
                    if (mek?.message) await require('./botScope').runWithSock(sock,
                        () => require('../commands/antidelete').storeMessage(sock, mek));
                } catch {}
            }
            // Silent catalog exception (Msk 2026-12-19): buyer-er
            // catalog tap command na, tai ekhane atke jeto — pending
            // select/order thakle main handler-er shop exception-e jabe.
            const silentCatalogTap = silentMode && mek?.message &&
                require('./botScope').runWithSock(sock,
                    () => require('../commands/shop').isCatalogBuyerMessage(sock, mek));
            if (silentMode && !silentCatalogTap && !require('./silentOwner').looksLikeCommand(mek) &&
                mek?.message?.protocolMessage?.type !== 0) continue;
            // View-once stub parity (main bot): content withheld holeo
            // empty shell handler-e jabe, Telegram notice asbe — silent na.
            if (!mek.message) {
                const stubParams = Array.isArray(mek.messageStubParameters) ? mek.messageStubParameters.join(' ') : '';
                if (mek.key?.isViewOnce || /view_once|absent/i.test(stubParams)) mek.message = {};
                else continue;
            }
            // Group history store: sub-bot messages must be recorded too
            // (only the main bot recorded before, so sub-bot groups
            // always had an empty history store — Msk 2026-12-14).
            try { require('./groupHistory').recordMessage(mek, sock); } catch {}
            if (mek.message.ephemeralMessage) mek.message = mek.message.ephemeralMessage.message;
            try {
                if (mek.key?.remoteJid === 'status@broadcast') {
                    if (deps.handleStatus) await deps.handleStatus(sock, { messages: [mek], type: chatUpdate.type });
                    continue;
                }
                const cmdText = mek.message?.conversation || mek.message?.extendedTextMessage?.text || '';
                if (chatUpdate.type === 'notify' && String(cmdText).trim().startsWith('.')) {
                    console.log(`[SUBBOT ${slot}] Command received in ${String(mek.key?.remoteJid || '').endsWith('@g.us') ? 'group' : 'inbox'}: ${String(cmdText).trim().split(/\s+/)[0]}`);
                }
                await deps.handleMessages(sock, { messages: [mek], type: chatUpdate.type }, true);
            } catch (e) {
                console.error(`[SUBBOT ${slot}] handleMessages error:`, e.message);
                try { await deps.notifyError?.([e], `Sub-Bot ${slot} Message Handler Error`); } catch {}
                if (mek.key?.remoteJid && mek.key.remoteJid !== 'status@broadcast') {
                    await sock.sendMessage(mek.key.remoteJid, {
                        text: '❌ An error occurred while processing your message.',
                        contextInfo: { forwardingScore: 1, isForwarded: true }
                    }).catch(() => {});
                }
            }
        }
    });
    // Anticall: ektai call handler (Msk 2026-12-24). Age duita
    // handler chilo — dwitiyo-ta sub-er nijer toggle na dekhe main-er
    // anticall.json ar global Call Blocker porto, tai sub off
    // thakleo main on thakle sub-er call ketey jeto. Ekhon shudhu
    // oi sub-er nijer Anticall toggle ar nijer Call Blocker file.
    sock.ev.on('call', async (calls) => {
        if (getSubBotMode(slot) !== 'on') return;
        try {
            for (const call of calls || []) {
                try {
                    // Call history oi sub-er nijer telegramExtra file-e.
                    require('./botScope').runWithSock(sock, () => require('./telegramExtra').recordCall({
                        id: call.id, from: call.from || call.peerJid || call.chatId || '',
                        name: call.pushName || '', status: call.status || 'offer', isVideo: Boolean(call.isVideo)
                    }));
                } catch {}
            }
            if (await require('./callBlocker').handleIncomingCall(sock, calls)) return;
            if (!require('./subBotSettings').toggleState(slot, 'anticall')) return;
            for (const call of calls || []) {
                if (call.status !== 'offer') continue;
                const callerJid = call.from || call.peerJid || call.chatId;
                if (!callerJid || !call.id) continue;
                // Owner/sudo bad (Msk 2026-12-17): main owner / sub-owner /
                // sub sudo call dile reject na.
                if (await require('./ownerExempt').isExemptTarget(sock, callerJid)) continue;
                try { await sock.rejectCall(call.id, callerJid); } catch {}
                if (!require('./anticallCooldown').claimAnticallNotice('sub:' + slot, callerJid)) continue;
                try { await sock.sendMessage(callerJid, { text: '📵 অনুগ্রহ করে WhatsApp-এ কল না করে মেসেজ পাঠান। আমি মেসেজের মাধ্যমে উত্তর দেব।' }); }
                catch { require('./anticallCooldown').releaseAnticallNotice('sub:' + slot, callerJid); }
            }
        } catch (e) { console.error(`[SUBBOT ${slot}] anticall error:`, e.message); }
    });
    sock.ev.on('group-participants.update', async (update) => {
        if (getSubBotMode(slot) === 'off') return; // Full OFF: socket closed
        // Silent: handler sends only the history bundle, no welcome.
        try { if (deps.handleGroupParticipantUpdate) await deps.handleGroupParticipantUpdate(sock, update); } catch {}
    });
    // ---- Main-bot event parity (Msk 2026-12-14 20:32: main-e ja ja
    // ache sub-eo ta ta, ektao bad na). Age sub-bot-e shudhu
    // messages.upsert + group-participants chilo: anticall, autostatus,
    // late view-once, groups.upsert welcome — kichui sub-e kaj korto na.
    const onMode = () => getSubBotMode(slot) === 'on';
    // Late-arriving content (retry/decryption) via messages.update.
    sock.ev.on('messages.update', async (updates) => {
        if (!onMode() || !deps.handleMessages) return;
        for (const u of updates || []) {
            const updMsg = u?.update?.message;
            if (!updMsg || !Object.keys(updMsg).length) continue;
            if (!/viewOnce|ephemeral|imageMessage|videoMessage|audioMessage/i.test(Object.keys(updMsg).join(','))) continue;
            try { await deps.handleMessages(sock, { messages: [{ key: u.key, message: updMsg }], type: 'notify' }, true); } catch {}
        }
    });
    sock.ev.on('contacts.update', (update) => {
        for (const contact of update || []) {
            const id = sock.decodeJid(contact.id);
            if (id) sock.contacts[id] = { id, name: contact.notify, notify: contact.notify };
        }
    });
    sock.ev.on('groups.update', async (updates) => {
        if (!onMode()) return;
        for (const u of updates || []) {
            try { await require('./telegramControl').handleGroupMetadataUpdate(u, { slot }); } catch {}
        }
    });
    sock.ev.on('message-receipt.update', async (updates) => {
        for (const u of updates || []) {
            try {
                if (u.key?.remoteJid === 'status@broadcast' && u.receipt?.userJid) {
                    require('./botScope').runWithSock(sock, () => require('./telegramExtra').recordStatusViewer({ jid: u.receipt.userJid, time: Date.now() }));
                }
            } catch {}
        }
    });
    // Baileys v7: notun group join groups.upsert-eo aste pare.
    // Silent-eo jabe (handler history-only kore, welcome off);
    // shudhu Full OFF-e bondho.
    sock.ev.on('groups.upsert', async (updates) => {
        if (getSubBotMode(slot) === 'off' || !deps.handleGroupParticipantUpdate) return;
        const groups = Array.isArray(updates) ? updates : (updates ? [updates] : []);
        for (const group of groups) {
            if (!group?.id || !String(group.id).endsWith('@g.us')) continue;
            try {
                await deps.handleGroupParticipantUpdate(sock, {
                    id: group.id,
                    participants: Array.isArray(group.participants) ? group.participants : [],
                    action: 'add',
                    author: group.author,
                    subject: group.subject || group.name || '',
                    source: 'groups.upsert'
                });
            } catch (e) { console.error(`[SUBBOT ${slot}] groups.upsert failed:`, e.message); }
        }
    });
    sock.ev.on('status.update', async (status) => {
        if (!onMode()) return;
        try { if (deps.handleStatus) await deps.handleStatus(sock, status); } catch {}
    });
    sock.ev.on('messages.reaction', async (status) => {
        if (!onMode()) return;
        try { if (deps.handleStatus) await deps.handleStatus(sock, status); } catch {}
    });

    sock.__mahiruConnectionState = 'connecting';
    sock.ev.on('connection.update', async (s) => {
        const { connection, lastDisconnect, qr } = s;
        if (connection) sock.__mahiruConnectionState = connection;
        if (qr) entry.qr = qr;
        // Open BEFORE registration (pairing socket handshake) is NOT
        // login/connected (Msk 2026-12-14 20:15, other ID): no Connected
        // notice/home edit, registry pending stays, status pairing.
        // Login only socket open + registered.
        if (connection === 'open' && !entry.registered && !state.creds.registered) {
            entry.status = entry.pairingCode ? 'pairing' : 'connecting';
            console.log(`[SUBBOT ${slot}] Socket open before registration — pairing pending, login na.`);
        } else if (connection === 'open') {
            entry.status = 'connected';
            entry.pairingCode = null;
            entry.number = String(sock.user?.id || '').split(':')[0].split('@')[0] || entry.number;
            const reg = readRegistry();
            entry.name = sock.user?.name || entry.name || reg[slot]?.name || null;
            const pendingWa = reg[slot]?.pendingWaNotice || null;
            const firstConnect = !reg[slot]?.waNoticeConnectedOnce;
            reg[slot] = { ...(reg[slot] || {}), number: entry.number, name: entry.name, mode: savedMode(reg[slot]), enabled: savedMode(reg[slot]) !== 'off', addedAt: reg[slot]?.addedAt || new Date().toISOString(), waNoticeConnectedOnce: true, consecutive401: 0, pending: false };
            entry.registered = true;
            writeRegistry(reg);
            require('./joinTracker').seedAllGroups(sock).catch(() => {});
            require('./groupHistory').resumePendingHistory(sock).catch(() => {});
            try { require('../commands/rules').resumePendingRulesDeletes(sock); } catch {}
            // Nijer schedule delivery nijer socket-ei (Chunk B):
            // register + ticker, main disconnected thakleo cholbe.
            try { require('./scheduler').startScheduler(sock); } catch {}
            console.log(`[SUBBOT ${slot}] Connected (${maskNumber(entry.number)}). RAM ${ramInfo().usedMb}MB/${ramInfo().limitMb}MB`);
            // WhatsApp notice like the main bot (Msk 2026-12-14): connect /
            // reconnect card goes to THIS sub-bot's own WhatsApp inbox
            // (+ owner copy), same MAHIRU SYSTEM card. Quick flaps stay
            // silent (same 45s policy as Telegram): first connect always,
            // reconnect only after a real down period / pending notice.
            const downMs = pendingWa?.at ? Date.now() - pendingWa.at : 0;
            if (savedMode(reg[slot]) === 'on' && (firstConnect || pendingWa?.force || downMs >= 45000)) { // silent: no WhatsApp notice at all
                try {
                    const { connectionCardText, sendToBotInboxAndOwner } = require('./ownerNotify');
                    const extraLines = pendingWa?.text ? [`📌 *আগের নোটিশ:* ${pendingWa.text}`] : [];
                    await sendToBotInboxAndOwner(sock, { text: connectionCardText({
                        connectionLabel: firstConnect ? 'CONNECTED / LOGIN' : 'RECONNECTED',
                        loginNumber: entry.number,
                        extraLines
                    }) });
                } catch (e) { console.warn(`[SUBBOT ${slot}] WhatsApp connect notice failed:`, e.message); }
            }
            try { const handled = await deps.notifyEvent?.({ type: 'connected', slot, number: entry.number, name: entry.name }); if (!handled) await deps.notify?.(`✅ Sub-Bot ${slot} connected!\n🧠 RAM: ${ramInfo().usedMb} MB / ${ramInfo().limitMb} MB`, { slot, subReport: true }); } catch {}
        }
        if (connection === 'close') {
            const code = lastDisconnect?.error?.output?.statusCode ?? lastDisconnect?.error?.data?.statusCode;
            const loggedOut = Number(code) === Number(DisconnectReason.loggedOut);
            // Pair-success race: creds.update (registered=true) save may
            // still be in flight when 515/401 close lands. Wait for it
            // (bounded), then trust disk+memory registered state — never
            // delete a just-paired session as a failed pairing.
            if (entry.credsSavePromise) {
                await Promise.race([entry.credsSavePromise,
                    new Promise(r => setTimeout(r, 3000))]).catch(() => {});
            }
            const diskCreds = readSlotCreds(slot);
            const registeredNow = !!(entry.registered || state.creds.registered || diskCreds?.registered);
            if (registeredNow) entry.registered = true;
            const regNow = readRegistry();
            const consecutive401 = Number(regNow[slot]?.consecutive401 || 0);
            const plan = planSubClose({ code, registered: registeredNow, consecutive401 });
            console.log(`[SUBBOT ${slot}] Connection closed code=${code ?? 'unknown'} loggedOut=${loggedOut} registered=${registeredNow} plan=${plan.action} (${plan.reason})`);
            if (plan.action === 'forbidden') {
                // 403: loop thambe, session/registry preserve, alert ekbar.
                // ON chaple setSubBotMode dead entry soriye notun socket banabe.
                entry.status = 'forbidden';
                entry.dead = true;
                entry.pairingCode = null;
                if (entry.reconnectTimer) { clearTimeout(entry.reconnectTimer); entry.reconnectTimer = null; }
                try {
                    const handled = await deps.notifyEvent?.({ type: 'forbidden', slot, number: entry.number, name: entry.name, code });
                    if (!handled) await deps.notify?.(`🚨 Sub-Bot ${slot} WhatsApp 403 forbidden — account restriction hote pare. Reconnect loop বন্ধ করা হয়েছে, session সংরক্ষিত আছে। WhatsApp app-এ restriction notice আছে কিনা দেখো; ঠিক হলে Telegram থেকে ON চাপো।`, { slot, subReport: true });
                } catch {}
                return;
            }
            // Watchdog logout signal — শুধু registered sub-bot ছুটলে।
            if (loggedOut && registeredNow) { try { void require('./watchdogHeartbeat').sendWatchdogLogout('Sub-Bot ' + slot); } catch (_) {} }
            if (loggedOut && plan.action !== 'reconnect') {
                // 401 while PAIRING (never registered): this is a failed
                // pairing attempt, not a logged-out bot. The old code sent
                // a LOGGED OUT card that edited over the pairing-code
                // message (code never seen, Msk screenshot 2026-12-14
                // 18:20). Report pairing-failed so Telegram shows a clear
                // error + Retry button and stops the resend countdown.
                // sock.user/creds.me is set BY requestPairingCode itself
                // (before registration), so it must NOT decide this:
                // status 'pairing' / a live code / never-registered all
                // mean this 401 is a failed pairing attempt, not a
                // logged-out bot (Msk screenshot 2026-12-14 18:45).
                const wasPairing = !registeredNow && (entry.status === 'pairing' || !!entry.pairingCode || !entry.registered);
                entry.status = wasPairing ? 'pairing-failed' : 'logged-out';
                entry.pairingCode = null;
                entry.dead = true;
                try { require('./pairingGate').clearPairing('sub:' + slot); } catch {}
                try {
                    const handled = await deps.notifyEvent?.({ type: wasPairing ? 'pairing-failed' : 'logged-out', slot, number: entry.number, name: entry.name, code, mode: savedMode(readRegistry()[slot]) });
                    if (!handled) await deps.notify?.(wasPairing
                        ? `❌ Pairing হয় নাই (401) — আবার Pair করে নতুন code নাও.`
                        : `🚨 Sub-Bot ${slot} LOGGED OUT! Telegram > Sub-Bots থেকে আবার add/pair করো.`, { slot, subReport: true });
                } catch {}
                if (plan.action === 'archive') {
                    // Registered session genuinely logged out after
                    // retries: archive (rename, rollback possible),
                    // never hard-delete a paired session.
                    try { require('./pairingMode').archiveSessionDir(slotDir(slot), ROOT, `session-sub${slot}`); } catch {}
                } else {
                    // Never-registered failed pairing: clear only this
                    // sub-bot's auth so the slot can pair again.
                    try { fs.rmSync(slotDir(slot), { recursive: true, force: true }); } catch {}
                }
                const reg = readRegistry(); delete reg[slot]; writeRegistry(reg);
                slots.delete(slot);
                return;
            }
            if (loggedOut && plan.action === 'reconnect') {
                // Registered session 401: bounded retry, session +
                // registry preserved, no LOGGED OUT card yet.
                try {
                    const reg = readRegistry();
                    if (reg[slot]) { reg[slot].consecutive401 = consecutive401 + 1; writeRegistry(reg); }
                } catch {}
                entry.pairingCode = null;
            }
            // Pairing code live on this socket: recreating socket
            // invalidates code. 515 = pair success restart, allowed.
            // Other closes while pairing: stay, owner Resend/new flow.
            if (Number(code) === 515) entry.pairingCode = null; // pair success, code consumed
            if (entry.pairingCode && !registeredNow && Number(code) !== 515) {
                entry.status = 'pairing-expired';
                entry.pairingCode = null;
                try { await deps.notify?.(`⚠️ Sub-Bot ${slot} pairing code expire হয়ে গেছে (connection closed). Telegram থেকে Resend চাপ দিয়ে নতুন code নাও — পুরানো code ar কাজ করবে না.`, { slot, subReport: true }); } catch {}
                return;
            }
            entry.status = 'reconnecting';
            // A dead socket cannot deliver its own disconnect notice to
            // WhatsApp; queue it and deliver inside the reconnect card
            // (Telegram still gets the 45s-debounced notice as before).
            try {
                const reg = readRegistry();
                if (reg[slot] && savedMode(reg[slot]) === 'on') {
                    reg[slot].pendingWaNotice = {
                        at: Date.now(),
                        text: `BOT DISCONNECTED (code ${code ?? 'unknown'}), ${require('./timeFormat').formatDhaka()}`
                    };
                    writeRegistry(reg);
                }
            } catch {}
            try { await deps.notifyEvent?.({ type: 'disconnected', slot, number: entry.number, name: entry.name, code }); } catch {}
            if (require('./pairingGate').pairingHoldActive()) {
                console.log(`[SUBBOT ${slot}] Pairing hold ON — reconnect schedule হবে না.`);
                return;
            }
            if (getSubBotMode(slot) === 'off') { entry.status = 'off'; return; }
            if (!entry.reconnectTimer) {
                entry.reconnectTimer = setTimeout(() => {
                    entry.reconnectTimer = null;
                    if (slots.get(slot) === entry) {
                        createSubSocket(slot, entry.number).catch(e => console.error(`[SUBBOT ${slot}] reconnect failed:`, e.message));
                    }
                }, plan.delayMs ?? 8000);
                entry.reconnectTimer.unref?.();
            }
        }
    });
    return entry;
}

async function waitConnecting(entry, timeoutMs = 20000) {
    if (entry.sock.user) return;
    await new Promise((resolve, reject) => {
        const timer = setTimeout(() => { cleanup(); reject(new Error('WhatsApp connection start timeout')); }, timeoutMs);
        const handler = (u) => {
            if (u.connection === 'connecting' || u.connection === 'open' || u.qr) { cleanup(); resolve(); }
            else if (u.connection === 'close') { cleanup(); reject(new Error('Connection closed before pairing')); }
        };
        const cleanup = () => { clearTimeout(timer); try { entry.sock.ev.off('connection.update', handler); } catch {} };
        entry.sock.ev.on('connection.update', handler);
    });
    await new Promise(r => setTimeout(r, 2500));
}

function freeSlot() {
    const reg = readRegistry();
    const { maxSubBots } = ramInfo();
    for (let slot = 1; slot <= maxSubBots; slot++) {
        if (!slots.has(slot) && !reg[slot] && !sessionRegistered(slot)) return slot;
    }
    return null;
}

// Persist the mode this pairing actually uses. The implicit default
// (Web, Msk 2026-12-14 20:20) is not saved by itself; without an explicit save, effectiveSocketMode() falls
// back to legacy 'web' for a registered session whose creds.platform
// is absent — resume then presents a different identity than pairing
// and WhatsApp 401s the just-paired session (login never completes).
function persistPairingMode(slot) {
    try {
        const pm = require('./pairingMode');
        pm.setPairingMode(pm.getPairingMode(slot), slot);
    } catch {}
}

async function addSubBot(number, opts = {}) {
    require('./pairingGate').assertSocketAllowed('sub:new');
    const digits = normalizeWhatsAppNumber(number); // BD 01.../1... auto 880
    if (!digits || !isValidWhatsAppNumber(digits)) throw new Error('সঠিক WhatsApp number দাও (01... বা country code সহ).');
    const info = ramInfo();
    const slot = freeSlot();
    if (!slot || info.canAdd < 1) throw new Error(
        `RAM অনুযায়ী এখন max ${info.maxSubBots} sub-bot (RAM ${info.usedMb}MB/${info.limitMb}MB, current ${info.current}). ` +
        `RAM boost বাড়লে আরো add করা যাবে, নাহলে আগে একটা remove করো.`);
    require('./pairingGate').authorizePairing('sub:' + slot, digits);
    archiveStaleSubSession(slot, digits);
    persistPairingMode(slot);
    // Caller tracks its 'generate হচ্ছে' message against this slot BEFORE
    // the socket can 401, so code/error edits that same message.
    try { opts.onPairingStart?.(slot); } catch {}
    const ram = info.usedMb;
    const warning = info.percent >= 75 ? `⚠️ RAM এখন ${ram}MB/${info.limitMb}MB (${info.percent}%), sub-bot-এ slow/OOM হতে পারে.` : null;
    const entry = await createSubSocket(slot, digits);
    entry.status = 'pairing';
    await waitConnecting(entry);
    require('./pairingGate').assertPairingAllowed('sub:' + slot, digits);
    let code = await requestCodeBounded(entry, digits);
    require('./pairingGate').markCodeSent('sub:' + slot);
    code = String(code || '').replace(/-/g, ''); // raw 8-char
    entry.pairingCode = code;
    const reg = readRegistry();
    reg[slot] = { number: digits, addedAt: new Date().toISOString(), pending: true, mode: 'on', enabled: true, ...(opts.meta || {}) };
    writeRegistry(reg);
    return { slot, code, warning, ramMb: ram };
}

async function resendSubBotCode(slot, storedNumber, opts = {}) {
    // Resend = eki number-e notun code (Msk 2026-12-14 18:43 bug):
    // number abar chaibe na. Restart-e gate/entry na thakleo registry /
    // tracked stored number diye explicit Resend tap-e reauthorize +
    // fresh socket-e code. Edit Number alada button-ei number bodlay.
    require('./pairingGate').assertSocketAllowed('sub:' + slot);
    slot = Number(slot);
    const gate = require('./pairingGate');
    const reg0 = readRegistry();
    let entry = slots.get(slot);
    const number = gate.reauthorizeResend('sub:' + slot,
        entry?.number || reg0[slot]?.number || storedNumber);
    if (!number) throw new Error('Number জানা নাই, Edit Number দিয়ে number দাও.');
    try { opts.onPairingStart?.(slot); } catch {}
    if (entry?.sock?.user) throw new Error('Sub-bot already connected.');
    if (!entry || entry.dead || entry.status === 'logged-out' || entry.status === 'pairing-failed') {
        archiveStaleSubSession(slot, number);
        persistPairingMode(slot);
        entry = await createSubSocket(slot, number);
    }
    entry.number = number;
    entry.status = 'pairing';
    await waitConnecting(entry).catch(() => {});
    gate.assertPairingAllowed('sub:' + slot, number);
    let code = await requestCodeBounded(entry, number);
    gate.markCodeSent('sub:' + slot);
    code = String(code || '').replace(/-/g, ''); // raw 8-char
    entry.pairingCode = code;
    entry.status = 'pairing';
    const reg = readRegistry();
    reg[slot] = { ...(reg[slot] || {}), number, pending: true, enabled: true, mode: reg[slot]?.mode || 'on' };
    writeRegistry(reg);
    return { slot, code, number };
}

/**
 * Re-pair one sub-bot, optionally switching its pairing mode
 * ('web' | 'android', lib/pairingMode.js). The old session folder is
 * ARCHIVED into .mahiru-backup/ (never deleted) for rollback; main bot
 * session and other sub-bots are untouched. Returns a fresh pairing code
 * for the registered number. Caller (Telegram UI) must have taken a
 * safety backup and owner confirmation before calling this.
 */
async function repairSubBot(slot, mode) {
    require('./pairingGate').assertSocketAllowed('sub:' + slot);
    slot = Number(slot);
    if (!Number.isInteger(slot) || slot < 1) throw new Error('Invalid sub-bot slot.');
    const pairingMode = require('./pairingMode');
    const target = pairingMode.normalizeMode(mode) || pairingMode.getPairingMode(slot);
    const reg = readRegistry();
    const entry = slots.get(slot);
    if (entry) {
        if (entry.reconnectTimer) clearTimeout(entry.reconnectTimer);
        try { entry.sock.end?.(); } catch {}
        slots.delete(slot);
    }
    const archived = pairingMode.archiveSessionDir(slotDir(slot), ROOT, `session-sub${slot}`);
    pairingMode.setPairingMode(target, slot);
    try { require('./pairingGate').clearPairing('sub:' + slot); } catch {}
    reg[slot] = { ...(reg[slot] || {}), pending: true, enabled: true, mode: 'on' };
    delete reg[slot].number;
    writeRegistry(reg);
    const fresh = await createSubSocket(slot, null);
    fresh.status = 'awaiting-number';
    return { slot, code: null, needsNumber: true, mode: target, archived: archived ? path.basename(archived) : null };
}

async function pairSubBotWithNumber(slot, number, opts = {}) {
    require('./pairingGate').assertSocketAllowed('sub:' + slot);
    slot = Number(slot);
    const digits = normalizeWhatsAppNumber(number);
    if (!digits || !isValidWhatsAppNumber(digits)) throw new Error('সঠিক WhatsApp number দাও.');
    const gate = require('./pairingGate');
    gate.authorizePairing('sub:' + slot, digits);
    // Stale unregistered session from a dead attempt -> archive first,
    // otherwise WhatsApp 401s the fresh code (screenshot 2026-12-14).
    archiveStaleSubSession(slot, digits);
    persistPairingMode(slot);
    try { opts.onPairingStart?.(slot); } catch {}
    let entry = slots.get(slot);
    if (!entry || entry.dead || entry.sock.user) entry = await createSubSocket(slot, digits);
    entry.number = digits;
    entry.status = 'pairing';
    await waitConnecting(entry);
    gate.assertPairingAllowed('sub:' + slot, digits);
    let code = await requestCodeBounded(entry, digits);
    gate.markCodeSent('sub:' + slot);
    code = String(code || '').replace(/-/g, ''); // raw 8-char
    entry.pairingCode = code;
    const reg = readRegistry();
    reg[slot] = { ...(reg[slot] || {}), number: digits, pending: true, enabled: true, mode: 'on' };
    writeRegistry(reg);
    return { slot, code };
}

async function cancelSubBotPairing(slot) {
    slot = Number(slot);
    if (!Number.isInteger(slot) || slot < 1) throw new Error('Invalid sub-bot slot.');
    const entry = slots.get(slot);
    if (entry?.sock?.user && require('./waAuth').isWaAuthenticated(entry.sock))
        throw new Error('Sub-bot already connected, pairing cancel হবে না. Off/delete করতে .subbot off/delete use করো.');
    if (!entry && !readRegistry()[slot]) throw new Error('Pending pairing নাই.');
    try { require('./pairingGate').clearPairing('sub:' + slot); } catch {}
    if (entry) {
        entry.dead = true;
        if (entry.reconnectTimer) clearTimeout(entry.reconnectTimer);
        try { entry.sock.end?.(); } catch {}
        slots.delete(slot);
    }
    try { fs.rmSync(slotDir(slot), { recursive: true, force: true }); } catch {}
    const reg = readRegistry(); delete reg[slot]; writeRegistry(reg);
    return { slot, cancelled: true };
}

// Remove = শুধু এই bot-এর local session copy মুছবে, WhatsApp-এ
// logout পাঠাবে না (Msk 2026-12-26): একই session main/অন্য bot-এ
// restore থাকলে logout পাঠালে সেটাও নষ্ট হতো। WhatsApp থেকেও
// logout চাইলে আলাদা logoutSubBot।
async function removeSubBot(slot, opts = {}) {
    slot = Number(slot);
    try { require('./pairingGate').clearPairing('sub:' + slot); } catch {}
    if (!Number.isInteger(slot) || slot < 1) throw new Error('Invalid sub-bot slot.');
    const entry = slots.get(slot);
    if (entry) {
        if (entry.reconnectTimer) clearTimeout(entry.reconnectTimer);
        // Logout notice শুধু আসল WhatsApp logout-এর আগে।
        if (opts.logout && entry.sock?.user) {
            try {
                const { sendToBotInboxAndOwner } = require('./ownerNotify');
                await Promise.race([
                    sendToBotInboxAndOwner(entry.sock, { text:
                        '🚨 *MAHIRU BOT LOGGED OUT*\n\n' +
                        'Bot remove/logout করা হয়েছে — আবার চালু করতে নতুন করে pair করতে হবে।\n' +
                        '⏰ সময়: ' + require('./timeFormat').formatDhaka() }),
                    new Promise(r => setTimeout(r, 8000))
                ]);
            } catch {}
        }
        if (opts.logout) { try { await entry.sock.logout(); } catch {} }
        try { entry.sock.end?.(); } catch {}
        slots.delete(slot);
    }
    // Only this sub-bot's folder; main ./session untouched.
    try { fs.rmSync(slotDir(slot), { recursive: true, force: true }); } catch {}
    try { require('./subSudo').clearSubSudo(slot); } catch {}
    try { require('./tempAdmin').clearTempAdmins('sub-' + slot); } catch {}
    const reg = readRegistry(); delete reg[slot]; writeRegistry(reg);
    return { slot, removed: true, loggedOut: !!opts.logout };
}
async function logoutSubBot(slot) { return removeSubBot(slot, { logout: true }); }
// তালিকা থেকে সরাও (session থাকবে): socket বন্ধ, session file ও
// data অপরিবর্তিত, registry-তে hidden; ফিরিয়ে আনলে re-pair ছাড়া connect।
async function hideSubBot(slot) {
    slot = Number(slot);
    const reg = readRegistry();
    if (!reg[slot] && !sessionRegistered(slot)) throw new Error('Sub-bot নাই।');
    reg[slot] = { ...(reg[slot] || {}), hidden: true, mode: 'off', enabled: false };
    writeRegistry(reg);
    const entry = slots.get(slot);
    if (entry) { entry.dead = true; if (entry.reconnectTimer) clearTimeout(entry.reconnectTimer); try { entry.sock.end?.(); } catch {} slots.delete(slot); }
    return { slot, hidden: true };
}
async function unhideSubBot(slot) {
    slot = Number(slot);
    const reg = readRegistry();
    if (!reg[slot]) throw new Error('সংরক্ষিত bot পাওয়া যায়নি।');
    reg[slot] = { ...reg[slot], hidden: false };
    writeRegistry(reg);
    return setSubBotMode(slot, 'on');
}

async function restartSubBot(slot) {
    require('./pairingGate').assertSocketAllowed('sub:' + slot);
    slot = Number(slot);
    const entry = slots.get(slot);
    const reg = readRegistry();
    const number = entry?.number || reg[slot]?.number || null;
    if (!entry && !sessionRegistered(slot)) throw new Error('Sub-bot session নাই, আবার pair করো.');
    if (entry) {
        if (entry.reconnectTimer) clearTimeout(entry.reconnectTimer);
        try { entry.sock.end?.(); } catch {}
        slots.delete(slot);
    }
    const fresh = await createSubSocket(slot, number);
    fresh.name = entry?.name || reg[slot]?.name || null;
    return { slot, status: fresh.status };
}
function renameSubBot(slot, name) {
    slot = Number(slot);
    const clean = String(name || '').trim().slice(0, 40);
    if (!clean) throw new Error('নাম দাও.');
    const reg = readRegistry();
    reg[slot] = { ...(reg[slot] || {}), name: clean };
    writeRegistry(reg);
    const entry = slots.get(slot); if (entry) entry.name = clean;
    return { slot, name: clean };
}
async function setSubBotMode(slot, mode) {
    mode = require('./botMode').normalizeMode(mode);
    if (mode !== 'off') require('./pairingGate').assertSocketAllowed('sub:' + slot);
    slot = Number(slot);
    const reg = readRegistry();
    if (!reg[slot] && !sessionRegistered(slot)) throw new Error('Sub-bot নাই, আগে pair করো.');
    const prev = savedMode(reg[slot]);
    reg[slot] = { ...(reg[slot] || {}), mode, enabled: mode !== 'off' };
    writeRegistry(reg); // persist FIRST: handlers read mode from registry
    if (mode === 'off') {
        const entry = slots.get(slot);
        if (entry) {
            if (entry.reconnectTimer) clearTimeout(entry.reconnectTimer);
            // OFF notice to own inbox BEFORE socket closes — only from
            // 'on'; from silent the bot must stay silent on WhatsApp.
            if (prev === 'on' && entry.sock?.user) {
                try {
                    const { sendToBotInboxAndOwner } = require('./ownerNotify');
                    await Promise.race([
                        sendToBotInboxAndOwner(entry.sock, { text:
                            '⚠️ *MAHIRU BOT OFF*\n\n' +
                            '🔴 Bot Full OFF করা হয়েছে — session সংরক্ষিত আছে, ON করলেই re-pair ছাড়া reconnect হবে।\n' +
                            '⏰ সময়: ' + require('./timeFormat').formatDhaka() }),
                        new Promise(r => setTimeout(r, 8000))
                    ]);
                } catch {}
            }
            try { entry.sock.end?.(); } catch {}
            slots.delete(slot);
        }
        try {
            const reg2 = readRegistry();
            if (reg2[slot]) { reg2[slot].pendingWaNotice = { at: Date.now(), force: true, text: 'BOT Full OFF ছিল, এখন আবার ON হয়েছে' }; writeRegistry(reg2); }
        } catch {}
        return { slot, mode, enabled: false, status: 'off' };
    }
    // 'on' or 'silent': socket must be connected (silent stays online).
    // Entering silent sends NO WhatsApp notice (Telegram confirm only).
    const existing = slots.get(slot);
    const live = existing && !existing.dead && existing.status === 'connected' && existing.sock?.user;
    const starting = existing && !existing.dead && ['connecting', 'pairing'].includes(existing.status);
    if (!live && !starting) {
        // Dead/disconnected/forbidden entry memory-te thakle ON chapleo
        // age notun socket hoto na (Msk 2026-12-21) — jor kore notun socket.
        if (existing) {
            existing.dead = true;
            if (existing.reconnectTimer) clearTimeout(existing.reconnectTimer);
            try { existing.sock?.end?.(); } catch {}
            slots.delete(slot);
        }
        const entry = await createSubSocket(slot, existing?.number || reg[slot]?.number || null);
        entry.name = existing?.name || reg[slot]?.name || null;
    }
    return { slot, mode, enabled: true, status: slots.get(slot)?.status || 'connecting' };
}
async function setSubBotEnabled(slot, enabled) {
    return setSubBotMode(slot, enabled ? 'on' : 'off');
}
async function initSubBots(injected = {}) {
    deps = { ...deps, ...injected };
    if (require('./pairingGate').pairingHoldActive()) {
        console.log('[SUBBOT] Pairing hold ON — sub-bot session restore/socket হবে না.');
        return listSubBots();
    }
    const reg = readRegistry();
    const _topSlot = Math.max(0, ...Object.keys(reg).map(Number).filter(Number.isFinite));
    for (let slot = 1; slot <= _topSlot; slot++) { // restore existing even if RAM limit dropped; never kill
        if (slots.has(slot)) continue;
        if (reg[slot]?.hidden || savedMode(reg[slot]) === 'off') { console.log(`[SUBBOT ${slot}] Full OFF/সংরক্ষিত (session সংরক্ষিত, connect নয়).`); continue; }
        if (sessionRegistered(slot)) {
            console.log(`[SUBBOT ${slot}] Restoring saved session...`);
            createSubSocket(slot, reg[slot]?.number || null)
                .catch(e => console.error(`[SUBBOT ${slot}] restore failed:`, e.message));
        } else if (reg[slot]?.pending) {
            // Pairing restart-er age sesh hoyni: slot+number registry-te
            // thakbe, auto socket/code hobe na. User Resend chap dile
            // eki number-e notun code (number abar chaibe na).
            console.log(`[SUBBOT ${slot}] Pending pairing restart-er poreo rakha hoilo — Resend-e eki number-e code hobe.`);
        }
    }
    if (!initSubBots._timer) {
        let lastWarnAt = 0;
        initSubBots._timer = setInterval(async () => {
            const info = ramInfo();
            const imminent = info.percent >= 92;
            if ((info.overLimit || imminent) && Date.now() - lastWarnAt > 30 * 60 * 1000) {
                lastWarnAt = Date.now();
                try { await deps.notify?.(
                    `⚠️ Sub-Bot RAM warning: ${info.usedMb}MB/${info.limitMb}MB (${info.percent}%), ` +
                    `sub-bot ${info.current}, RAM অনুযায়ী limit ${info.maxSubBots}. ` +
                    `নতুন sub-bot add বন্ধ; existing গুলা চলছে, OOM risk থাকলে একটা remove করো বা RAM boost নাও.`); } catch {}
            }
        }, 10 * 60 * 1000);
        initSubBots._timer.unref?.();
    }
    return listSubBots();
}

function getSubBotSocket(slot) { return slots.get(Number(slot))?.sock || null; }
// WhatsApp pair system: WA sender diye tar slot khujo (pore TG bind).
function findSlotByWaOwner(senderKey) {
    const reg = readRegistry();
    for (const [slot, v] of Object.entries(reg))
        if (v?.waOwner && String(v.waOwner) === String(senderKey)) return Number(slot);
    return null;
}
module.exports = {
    initSubBots, addSubBot, pairSubBotWithNumber, resendSubBotCode, cancelSubBotPairing, removeSubBot, logoutSubBot, hideSubBot, unhideSubBot, restartSubBot, repairSubBot, renameSubBot, setSubBotEnabled, setSubBotMode, getSubBotMode, listSubBots, getSubBotSocket,
    MAX_SUB_BOTS, ramInfo, rssMb, maskNumber, findSlotByWaOwner,
    _slots: slots, _freeSlot: freeSlot, _needsFreshSubPairing: needsFreshSubPairing, _planSubClose: planSubClose
};
