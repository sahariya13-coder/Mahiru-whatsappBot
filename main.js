// 🧹 Fix for ENOSPC / temp overflow in hosted panels
const fs = require('fs');
const path = require('path');

// Redirect temp storage away from system /tmp
const customTemp = path.join(process.cwd(), 'temp');
if (!fs.existsSync(customTemp)) fs.mkdirSync(customTemp, { recursive: true });
process.env.TMPDIR = customTemp;
process.env.TEMP = customTemp;
process.env.TMP = customTemp;

// Safe recursive cleanup is started once from index.js after startup restoration.

const settings = require('./settings');
const { notifyOwner, sendToBotInboxAndOwner, getOwnerInbox } = require('./lib/ownerNotify');
const lightweightStore = require('./lib/lightweight_store');
require('./config.js');
const { isBanned } = require('./lib/isBanned');
const yts = require('yt-search');
const { fetchBuffer } = require('./lib/myfunc');
const fetch = require('node-fetch');
const { transcribeAudio } = require('./lib/voice');
const { convertSpokenCommandToBotCommand } = require('./lib/voiceCommandAI');
const ytdl = require('ytdl-core');
const axios = require('axios');
const ffmpeg = require('fluent-ffmpeg');
const { isSudo } = require('./lib/index');
const isOwnerOrSudo = require('./lib/isOwner');
const { suggestCommand } = require('./lib/commandSuggest');
const groupAccess = require('./lib/groupAccess');
const sessionGate = require('./lib/sessionGate'); // session-na-thakle WA command gate
const privateMode = require('./lib/privateMode');
// Main/sub parity: sub-bot-er nijer Mode/Toggle (lib/subBotSettings),
// main-er global setting sub owner bodlate parbe na.
const subSettings = require('./lib/subBotSettings');
const botAccessData = (sock) => subSettings.accessData(sock, privateMode.readAccessData());
const botToggle = (sock, key, globalValue) => subSettings.enabledForSock(sock, key, globalValue);
const { formatUserLabel, ownerMentionTag } = require('./lib/displayName');
const { formatDhaka, formatDhakaTime } = require('./lib/timeFormat');
const OWNER_CONTACT_USERNAME = String(settings.ownerUsername || 'MSKBro0').replace(/^@+/, '');
const OWNER_CONTACT_TAG = OWNER_CONTACT_USERNAME ? '@' + OWNER_CONTACT_USERNAME : '';
const groupOwnerNoticeInFlight = new Set();
const groupPublicNoticeInFlight = new Set();
const groupActivationTriggerNoticeInFlight = new Set();

// WhatsApp/Baileys can redeliver the same notify event. Keep a bounded
// idempotency cache so one incoming message can trigger only one AI reply.
const processedIncomingMessages = new Map();
// Empty-shell messages (view-once content withheld from web linked
// devices, or decryption still pending): if the real content never
// arrives for the same id, Telegram still gets a Bangla notice instead
// of silence. Resolved the moment content for that id shows up.
const emptyShellTracker = require('./lib/viewOnceForward').createEmptyShellTracker({
    delayMs: 20000,
    onExpire: (meta) => {
        try {
            const voOn = require('./lib/botScope').runWithScope(meta.slot ? 'sub:' + meta.slot : 'main',
                () => require('./lib/telegramExtra').getViewOnceNotice());
            if (!voOn) return;
            require('./lib/telegramControl').sendTelegramNotice(
                require('./lib/viewOnceForward').buildUnavailableNotice({ ...meta, emptyShell: true }),
                null, { slot: meta.slot || null, botKind: meta.botKind || null, subReport: Boolean(meta.slot) });
        } catch {}
    }
});
const MESSAGE_DEDUPE_TTL_MS = 3 * 60 * 1000;
const MAX_PROCESSED_MESSAGE_IDS = 2000;

function isDuplicateIncomingMessage(message, sock) {
    const key = message?.key || {};
    const messageId = String(key.id || '').trim();
    const chatId = String(key.remoteJid || '').trim();
    if (!messageId || !chatId) return false;

    // An empty shell (e.g. a view-once still awaiting retry/decryption —
    // Baileys delivers it first with no content, the real content follows
    // with the SAME id) must NOT mark the id as seen: marking it here would
    // make this dedupe drop the real message when it arrives seconds later.
    const content = message?.message || {};
    const inner = content.ephemeralMessage?.message || content;
    if (!inner || Object.keys(inner).length === 0) return false;

    const senderId = String(key.participant || key.remoteJid || '').trim();
    // Scope dedupe to the receiving bot account: main bot and each sub-bot
    // are separate WhatsApp accounts, so the same group message legitimately
    // arrives once per bot. A global key let whichever bot processed first
    // (usually main) silently drop the sub-bot's copy, so the sub-bot
    // looked connected but never responded in shared groups.
    const botId = String(sock?.user?.id || sock?.user?.lid || 'main')
        .split(':')[0].split('@')[0].trim() || 'main';
    const dedupeKey = botId + '|' + chatId + '|' + senderId + '|' + messageId;
    const now = Date.now();
    const previousAt = processedIncomingMessages.get(dedupeKey);

    if (previousAt && now - previousAt < MESSAGE_DEDUPE_TTL_MS) {
        console.log('[MESSAGE DEDUPE] Ignored repeated WhatsApp delivery:', messageId);
        return true;
    }

    processedIncomingMessages.set(dedupeKey, now);

    if (processedIncomingMessages.size > MAX_PROCESSED_MESSAGE_IDS) {
        for (const [id, timestamp] of processedIncomingMessages) {
            if (now - timestamp >= MESSAGE_DEDUPE_TTL_MS) processedIncomingMessages.delete(id);
        }
        while (processedIncomingMessages.size > MAX_PROCESSED_MESSAGE_IDS) {
            processedIncomingMessages.delete(processedIncomingMessages.keys().next().value);
        }
    }

    return false;
}
const { extractInteractiveCommand } = require('./lib/buttonEngine');
const { setGroupFeature, getGroupFeatureState, FEATURES: REMOTE_GROUP_FEATURES } = require('./lib/groupFeatureControl');
const { autotypingCommand, isAutotypingEnabled, handleAutotypingForMessage, handleAutotypingForCommand, showTypingAfterCommand } = require('./commands/autotyping');
const { autoreadCommand, isAutoreadEnabled, handleAutoread } = require('./commands/autoread');

const antibotCommand = require('./commands/antibot');
const gifCommand = require('./commands/gif');
const twitterCommand = require('./commands/twitter');
const savestatusCommand = require('./commands/savestatus');
const autoSaveStatus = savestatusCommand.autoSave;

// Command imports
const tagAllCommand = require('./commands/tagall');
const helpCommand = require('./commands/help');
const banCommand = require('./commands/ban');
const { promoteCommand } = require('./commands/promote');
const { demoteCommand } = require('./commands/demote');
const muteCommand = require('./commands/mute');
const unmuteCommand = require('./commands/unmute');
const stickerCommand = require('./commands/sticker');
const isAdmin = require('./lib/isAdmin');
const warnCommand = require('./commands/warn');
const warningsCommand = require('./commands/warnings');
const ttsCommand = require('./commands/tts');
const { tictactoeCommand, handleTicTacToeMove } = require('./commands/tictactoe');
const { incrementMessageCount, topMembers } = require('./commands/topmembers');
const ownerCommand = require('./commands/owner');
const deleteCommand = require('./commands/delete');
const { handleAntilinkCommand, handleLinkDetection } = require('./commands/antilink');
const groupFeatures5 = require('./commands/groupFeatures5');
const { apkCommand } = require('./commands/apk');
const { reportCommand, errDoctorCommand } = require('./commands/features2815');
const { payVerifyCommand, noteCommand, shadowCommand, shadowIntercept, inboxChatbotCommand } = require('./commands/features1215');
const { shopAutoHandle, shopProofHandle, shopReportReplyHandle, catalogCommand, buyCommand, orderCommand, invoiceCommand } = require('./commands/shop');
const { sajanoCommand, logDoctorCommand, serverStatusCommand, learnCommand, handleLearnReaction, handleTeachMessage } = require('./commands/features451117');
const { handleAntitagCommand, handleTagDetection } = require('./commands/antitag');
const { Antilink } = require('./lib/antilink');
const { handleMentionDetection, mentionToggleCommand, setMentionCommand } = require('./commands/mention');
const memeCommand = require('./commands/meme');
const tagCommand = require('./commands/tag');
const tagNotAdminCommand = require('./commands/tagnotadmin');
const hideTagCommand = require('./commands/hidetag');
const jokeCommand = require('./commands/joke');
const quoteCommand = require('./commands/quote');
const factCommand = require('./commands/fact');
const weatherCommand = require('./commands/weather');
const newsCommand = require('./commands/news');
const kickCommand = require('./commands/kick');
const simageCommand = require('./commands/simage');
const attpCommand = require('./commands/attp');
const { hangmanCommand, guessLetter } = require('./commands/hangman');
const { startTrivia, answerTrivia } = require('./commands/trivia');
const { complimentCommand } = require('./commands/compliment');
const { insultCommand } = require('./commands/insult');
const { eightBallCommand } = require('./commands/eightball');
const { lyricsCommand } = require('./commands/lyrics');
const { dareCommand } = require('./commands/dare');
const { truthCommand } = require('./commands/truth');
const fun15 = require('./commands/fun15');
const { clearCommand } = require('./commands/clear');
const pingCommand = require('./commands/ping');
const { apitestCommand } = require('./commands/apitest');
const aliveCommand = require('./commands/alive');
const blurCommand = require('./commands/img-blur');
const { welcomeCommand, testWelcomeCommand, handleJoinEvent } = require('./commands/welcome');
const { rulesCommand, shouldDeleteTapBubble, isRulesTriggerText, extractTapDisplayText, isButtonTapMessage } = require('./commands/rules');
const menuIndex = require('./lib/menuIndex');
const { goodbyeCommand, handleLeaveEvent } = require('./commands/goodbye');
const { handleAntiBadwordCommand, handleBadwordDetection } = require('./lib/antibadword');
const antibadwordCommand = require('./commands/antibadword');
const { handleChatbotCommand, handleChatbotResponse, handleHumanCommand, handleRoleCommand, handleStyleCommand, handleSummaryCommand, handleInboxRuleCommand, handleGuardCommand, handleOwnerRulesCommand } = require('./commands/chatbot');

const takeCommand = require('./commands/take');
const { flirtCommand } = require('./commands/flirt');
const characterCommand = require('./commands/character');
const wastedCommand = require('./commands/wasted');
const shipCommand = require('./commands/ship');
const groupInfoCommand = require('./commands/groupinfo');
const resetlinkCommand = require('./commands/resetlink');
const staffCommand = require('./commands/staff');
const unbanCommand = require('./commands/unban');
const emojimixCommand = require('./commands/emojimix');
const { handlePromotionEvent } = require('./commands/promote');
const { handleDemotionEvent } = require('./commands/demote');
const viewOnceCommand = require('./commands/viewonce');
const vv2Command = require('./commands/vv2');
const clearSessionCommand = require('./commands/clearsession');
const pairmodeCommand = require('./commands/pairmode');
const { autoStatusCommand, handleStatusUpdate } = require('./commands/autostatus');
const { simpCommand } = require('./commands/simp');
const { stupidCommand } = require('./commands/stupid');
const stickerTelegramCommand = require('./commands/stickertelegram');
const textmakerCommand = require('./commands/textmaker');
const { handleAntideleteCommand, handleMessageRevocation, storeMessage, handleAntieditCommand, handleMessageEdit } = require('./commands/antidelete');
const clearTmpCommand = require('./commands/cleartmp');
const setProfilePicture = require('./commands/setpp');
const { setGroupDescription, setGroupName, setGroupPhoto } = require('./commands/groupmanage');
const instagramCommand = require('./commands/instagram');
const facebookCommand = require('./commands/facebook');
const spotifyCommand = require('./commands/spotify');
const playCommand = require('./commands/play');
const tiktokCommand = require('./commands/tiktok');
const songCommand = require('./commands/song');
const pairCommand = require('./commands/pair');
const aiCommand = require('./commands/ai');
const urlCommand = require('./commands/url');
const { handleTranslateCommand } = require('./commands/translate');
const { handleSsCommand } = require('./commands/ss');
const { addCommandReaction, handleAreactCommand } = require('./lib/reactions');
const { goodnightCommand } = require('./commands/goodnight');
const { shayariCommand } = require('./commands/shayari');
const { rosedayCommand } = require('./commands/roseday');
const imagineCommand = require('./commands/imagine');
const videoCommand = require('./commands/video');
const sudoCommand = require('./commands/sudo');
const { miscCommand, handleHeart } = require('./commands/misc');
const { animeCommand } = require('./commands/anime');
const { piesCommand, piesAlias } = require('./commands/pies');
const stickercropCommand = require('./commands/stickercrop');
const updateCommand = require('./commands/update');
const removebgCommand = require('./commands/removebg');
const { reminiCommand } = require('./commands/remini');
const { igsCommand } = require('./commands/igs');
const { anticallCommand, readState: readAnticallState } = require('./commands/anticall');
const { pmblockerCommand, readState: readPmBlockerState } = require('./commands/pmblocker');
const settingsCommand = require('./commands/settings');
const soraCommand = require('./commands/sora');
const { handleBackupMessage } = require('./commands/backup');
const { handleTransferMessage } = require('./commands/transfer');
const githubCommand = require('./commands/github');
const { handleOwnerCommand, handleOwnerDotCommand } = require('./lib/ownerAgent');
const scheduler = require('./lib/scheduler');
const { handleCallBlockCommand } = require('./lib/callBlocker');
const { handleSelfHealerCommand } = require('./lib/selfHealer');
const systemControl = require('./lib/systemControl');
const dynamicOwners = require('./lib/dynamicOwners');
const privacyFirewall = require('./lib/privacyFirewall');
const takeoverControl = require('./lib/takeover');

// Global settings
global.packname = settings.packname;
global.author = settings.author;
global.channelLink = "";
global.ytch = "MSK";

// Channel promotion metadata removed.
const channelInfo = {};

// Bounded in-memory command telemetry for the Owner command report.
const commandUsage = new Map();
const MAX_COMMAND_TELEMETRY = 100;


function normalizeGroupParticipantJid(value) {
    if (value === null || value === undefined) return '';
    let raw = String(value).trim().toLowerCase();
    if (!raw) return '';
    raw = raw.replace(/:\d+@/, '@');
    // Some Baileys/LID mapping payloads expose a bare phone number.
    if (!raw.includes('@')) {
        const digits = raw.replace(/\D/g, '');
        if (digits.length >= 8) raw = digits + '@s.whatsapp.net';
    }
    return raw;
}

// Baileys v7 uses LIDMapping objects ({ lid, pn }) for group participant updates.
// Match both PN and LID identities, including cached SignalRepository mappings.
async function getBotIdentityJids(sock) {
    const aliases = new Set();
    const add = value => {
        if ((typeof value !== 'string' && typeof value !== 'number') || !String(value).trim()) return;
        const normalized = normalizeGroupParticipantJid(value);
        if (normalized.includes('@')) aliases.add(normalized);
    };

    const me = sock?.user || sock?.authState?.creds?.me || {};
    add(me.id);
    add(me.lid);
    add(me.phoneNumber);
    add(me.phone_number);
    add(sock?.user?.jid);
    add(sock?.authState?.creds?.me?.id);
    add(sock?.authState?.creds?.me?.lid);
    add(sock?.decodeJid?.(me.id));
    add(sock?.decodeJid?.(me.lid));

    const mapping = sock?.signalRepository?.lidMapping;
    if (mapping) {
        const phoneJids = [...aliases].filter(jid => jid.endsWith('@s.whatsapp.net'));
        const lidJids = [...aliases].filter(jid => jid.endsWith('@lid'));
        for (const pn of phoneJids) {
            try {
                const mappedLid = await mapping.getLIDForPN?.(pn);
                if (typeof mappedLid === 'string') add(mappedLid);
                else if (mappedLid && typeof mappedLid === 'object') add(mappedLid.lid);
            } catch (error) {
                console.log('[GROUP ACCESS] PN-to-LID lookup skipped:', error?.message || error);
            }
        }
        for (const lid of lidJids) {
            try {
                const mappedPn = await mapping.getPNForLID?.(lid);
                if (typeof mappedPn === 'string') add(mappedPn);
                else if (mappedPn && typeof mappedPn === 'object') add(mappedPn.pn);
            } catch (error) {
                console.log('[GROUP ACCESS] LID-to-PN lookup skipped:', error?.message || error);
            }
        }
    }
    return aliases;
}

async function isBotInParticipantUpdate(sock, participants = []) {
    const botJids = await getBotIdentityJids(sock);
    if (!botJids.size) {
        console.error('[GROUP ACCESS] Cannot identify bot account during participant update.');
        return false;
    }

    const botPhoneNumbers = new Set(
        [...botJids]
            .filter(jid => jid.endsWith('@s.whatsapp.net'))
            .map(jid => jid.split('@')[0].replace(/\D/g, ''))
            .filter(Boolean)
    );

    return (Array.isArray(participants) ? participants : []).some(participant => {
        const ids = typeof participant === 'string' || typeof participant === 'number'
            ? [participant]
            : [
                participant?.id,
                participant?.jid,
                participant?.lid,
                participant?.pn,
                participant?.phoneNumber,
                participant?.phone_number,
                participant?.participantPn,
                participant?.participantLid
            ];

        return ids.some(value => {
            const normalized = normalizeGroupParticipantJid(value);
            if (normalized && botJids.has(normalized)) return true;

            // Baileys v7 may expose a PN and LID in different fields. Compare
            // phone-number identities as a fallback when LID mapping is delayed.
            if (normalized.endsWith('@s.whatsapp.net')) {
                const digits = normalized.split('@')[0].replace(/\D/g, '');
                return digits && botPhoneNumbers.has(digits);
            }
            return false;
        });
    });
}

function waitForGroupUpdate(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// Some Baileys v7 builds emit the add event before the participant list is fully
// refreshed. Verify the event payload first, then re-check actual group membership.
async function isBotCurrentlyInGroup(sock, groupId, eventParticipants = []) {
    if (await isBotInParticipantUpdate(sock, eventParticipants)) return true;

    for (let attempt = 1; attempt <= 3; attempt++) {
        try {
            await waitForGroupUpdate(700);
            const metadata = await sock.groupMetadata(groupId);
            const members = Array.isArray(metadata?.participants) ? metadata.participants : [];
            if (members.length && await isBotInParticipantUpdate(sock, members)) {
                console.log('[GROUP ACCESS] Bot membership confirmed from group metadata:', groupId);
                return true;
            }
        } catch (error) {
            console.error('[GROUP ACCESS] Membership re-check failed:', attempt, error?.message || error);
        }
    }

    return false;
}

async function sendGroupNoticeWithRetry(sock, groupId, content, attempts = 3) {
    let lastError;
    for (let attempt = 1; attempt <= attempts; attempt++) {
        try {
            // Give WhatsApp time to finish adding the bot before sending the welcome notice.
            if (attempt === 1) await waitForGroupUpdate(900);
            await sock.sendMessage(groupId, content);
            return true;
        } catch (error) {
            lastError = error;
            console.error('[GROUP ACCESS] Group activation notice attempt failed:', {
                groupId,
                attempt,
                error: error?.message || String(error)
            });
            if (attempt < attempts) await waitForGroupUpdate(1200);
        }
    }
    console.error('[GROUP ACCESS] Group activation notice failed after retries:', groupId, lastError?.message || lastError);
    return false;
}

// AI reply -> Telegram notice (Msk 2026-12-14 16:56). Fire-and-forget.
function notifyAiReplyToTelegram(sock, chatId, { senderName = '', userText = '', replyText = '', groupName = '' } = {}) {
    try {
        require('./lib/telegramControl').notifyAiReply({
            sock, chatId, senderName, userText, replyText,
            groupName: groupName || (String(chatId).endsWith('@g.us')
                ? (sock?.store?.chats?.[chatId]?.name || sock?.store?.chats?.[chatId]?.subject || '') : '')
        }).catch(() => {});
    } catch {}
}
async function handleMessages(sock, messageUpdate, printLog) {
    // Per-bot data isolation: puro message handling ei bot-er scope-e
    // cholbe, data store gula slot onujayi alada file/key pabe.
    const run = () => require('./lib/botScope').runWithSock(sock, () => handleMessagesScoped(sock, messageUpdate, printLog));
    // Bhari command unlimited parallel (Msk 2026-12-22): .play/.video
    // shoho erokom sob command ek-i chat-eo ekhoni parallel shuru,
    // queue/cap/reject nai, prottek job-er nijer timeout. Halka
    // command, button tap ar prompt reply ei pothe na.
    try {
        if (messageUpdate?.type !== 'notify') return run();
        const first = messageUpdate?.messages?.[0];
        const chatId = first?.key?.remoteJid;
        const inner = first?.message?.ephemeralMessage?.message || first?.message;
        const text = inner?.conversation || inner?.extendedTextMessage?.text ||
            inner?.imageMessage?.caption || inner?.videoMessage?.caption ||
            inner?.documentMessage?.caption ||
            inner?.buttonsResponseMessage?.selectedButtonId ||
            inner?.templateButtonReplyMessage?.selectedId ||
            inner?.listResponseMessage?.singleSelectReply?.selectedRowId ||
            extractInteractiveCommand(first) ||
            extractInteractiveCommand({ message: inner }) || '';
        const { isHeavyCommand, queuedMedia } = require('./lib/mediaQueue');
        if (!chatId || chatId === 'status@broadcast' || !isHeavyCommand(text)) return run();
        let mode = 'on';
        try { mode = require('./lib/botMode').modeForSock(sock); } catch {}
        if (mode === 'off') return run();
        return queuedMedia(sock, chatId, first, run);
    } catch {
        return run();
    }
}
async function handleMessagesScoped(sock, messageUpdate, printLog) {
    let chatId = null;
    // Silent ON (Msk 2026-12-14 clarification): normal user/sudo-r
    // jonno complete silence, kintu bot OWNER nijer command use korte
    // parbe (main-e Bot Owner, sub-e sub owner). Full OFF-e karo-i na.
    try {
        const mode = require('./lib/botMode').modeForSock(sock);
        if (mode === 'off') return;
        if (mode === 'silent') {
            const first = messageUpdate?.messages?.[0];
            // Silent catalog exception (Msk 2026-12-19 sub catalog
            // button kaj kore na): pending select/order thaka buyer-er
            // catalog tap shudhu shop handler-e jabe, baki silent-i.
            if (first && require('./commands/shop').isCatalogBuyerMessage(sock, first)) {
                await require('./commands/shop').handleCatalogBuyerSilent(sock, first)
                    .catch(e => console.error('[SHOP] silent catalog tap failed:', e?.message || e));
                return;
            }
            if (!(await require('./lib/silentOwner').isSilentOwnerCommand(sock, first))) {
                // Diagnostic (no number/content): sub reply na dile
                // Altare log-ei karon dekha jabe.
                if (sock?.__mahiruBotKind === 'sub' && require('./lib/silentOwner').looksLikeCommand(first)) {
                    console.log(`[SUBBOT ${sock.__mahiruSlot}] Command ignored: Silent ON, sender sub-owner/Bot Owner na`);
                }
                return;
            }
        }
    } catch {}

    try {
        const { messages, type } = messageUpdate;
        // Messages that arrive while the socket was reconnecting come as
        // 'append' (history sync), not 'notify'. They must still be stored
        // (view-once media is lost if missed) — but never command-processed.
        if (type === 'append') { console.log('[INCOMING] stage=append-store-only');
            for (const m of messages || []) {
                if (m?.message) await storeMessage(sock, m);
            }
            return;
        }
        if (type !== 'notify') { console.log('[INCOMING] stage=drop-non-notify type=' + type); return; }
        // Session gate (Msk 2026-12-13 15:30): paired session na thakle
        // WhatsApp command cholbe na. Unauthenticated socket theke asha
        // message command-process hobe na (pairing Telegram thekei hobe).
        if (sock?.authState?.creds && sock.authState.creds.registered === false) {
            console.log('[INCOMING] stage=drop-unregistered');
            return;
        }
        if (!sock?.user?.id && sock?.authState?.creds) { console.log('[INCOMING] stage=drop-no-sock-user'); return; }

        const message = messages[0];
        if (!message?.message) { console.log('[INCOMING] stage=drop-no-message'); return; }
        // Ignore duplicate delivery before any side effects or AI processing.
        if (isDuplicateIncomingMessage(message, sock)) { console.log('[INCOMING] stage=drop-duplicate'); return; }
        // Detect known bot-library message IDs before ordinary command processing.
        if (await antibotCommand.handleAntibotDetection(sock, message)) return;

        // Store (and start downloading) media BEFORE any read receipt:
        // marking a view-once message as read burns its media, and a
        // read receipt that throws must never skip the store step.
        if (message.message) {
            await storeMessage(sock, message);
            // Ensure the lightweight WhatsApp store is flushed after message handling.
            lightweightStore.scheduleSave();
        }

        if (message.message?.protocolMessage?.type === 0) {
            if (botToggle(sock, 'antidelete', true)) await handleMessageRevocation(sock, message, sock?.__mahiruBotKind === 'sub');
            return;
        }
        // Giveaway Join tap-only (Msk 2026-12-15): native Poll vote
        // = kono message na, admin-only group-eo sobai join parbe.
        // Chupchap entry, group-e reply/confirm kichui jabe na.
        if (message.message?.pollUpdateMessage || message.message?.ephemeralMessage?.message?.pollUpdateMessage) {
            await groupFeatures5.handlePollVote(sock, message).catch(() => {});
            return;
        }
        // Anti-Edit (Msk 2026-12-15): protocol type 14 = message edit।
        if (message.message?.protocolMessage?.type === 14) {
            if (botToggle(sock, 'antiedit', true)) await handleMessageEdit(sock, message);
            return;
        }

        chatId = message.key.remoteJid;
        const isGroup = chatId.endsWith('@g.us');
        // Prefer Baileys' LID identity over PN when both are present. This keeps
        // the configured Owner LID intact through authorization and AI prompting.
        const senderIdentityCandidates = [
            message.key?.participantAlt,
            message.key?.remoteJidAlt,
            // senderPn/participantPn (Msk live log 2026-12-16 via none):
            // alt khali thakleo PN ekhane thakte pare — na nile
            // buyerKeys-e PN jaito na, Copy card LID-tei relay hoito.
            message.key?.participantPn,
            message.key?.senderPn,
            message?.senderPn,
            message.key?.participant,
            message.key?.remoteJid
        ].filter(value => typeof value === 'string' && value.trim() &&
            !value.endsWith('@g.us') && value !== 'status@broadcast');
        const senderId = senderIdentityCandidates.find(value => value.toLowerCase().endsWith('@lid')) ||
            senderIdentityCandidates[0] || message.key.remoteJid;
        // LID<->PN pair save (Msk live log 2026-12-16): Baileys
        // LID-addressed DM-er remoteJidAlt mapping store-e rakhe
        // na, tai pore getPNForLID null hoiya Copy card LID-tei
        // relay hoito, client render korto na. Incoming alt pair
        // lid_map-e save thakle resolver pore PN paibo.
        if (!message.key.fromMe) {
            try { require('./lib/mahiruCore').registerLidMapping(message); } catch {}
        }
        const senderIsSudo = await require('./lib/subSudo').isSudoForSock(sock, senderId,
            message.key?.participantAlt, message.key?.remoteJidAlt); // sub-e shudhu oi slot-er sudo
        const senderIsOwnerOrSudo = await isOwnerOrSudo(senderId, sock, chatId, message);

        // Private mode (Msk 2026-12-13): normal user = pura chup.
        // No reply/error/notice/reaction/typing/auto-reply in group
        // or inbox; owner/sudo/fromMe only. Computed once here so
        // EVERY path below (buttons, subpair, TG auto-reply/AFK,
        // menu number, rules, .mode denial, inactive notice, voice
        // error, maintenance, chatbot, commands, reaction) is gated,
        // not just the late command gate. Inbox recording still runs
        // so Telegram control sees the message; nothing is sent back.
        const privateBlocked = privateMode.isPrivateBlocked({
            data: botAccessData(sock),
            isGroup,
            fromMe: Boolean(message.key.fromMe),
            privileged: Boolean(senderIsOwnerOrSudo)
        });

        // Handle button responses
        if (!privateBlocked && message.message?.buttonsResponseMessage) {
            const buttonId = message.message.buttonsResponseMessage.selectedButtonId;
            if (buttonId === 'owner') {
                const ownerCommand = require('./commands/owner');
                await ownerCommand(sock, chatId);
                return;
            }
        }

        // Unwrap ephemeral and view-once messages before reading captions/media.
        let unwrappedMessage = message.message;
        for (let depth = 0; depth < 5; depth++) {
            const nested = unwrappedMessage?.ephemeralMessage?.message ||
                unwrappedMessage?.viewOnceMessage?.message ||
                unwrappedMessage?.viewOnceMessageV2?.message ||
                unwrappedMessage?.viewOnceMessageV2Extension?.message;
            if (!nested) break;
            unwrappedMessage = nested;
        }

        // Decode WhatsApp native-flow quick replies and single-select rows.
        // These arrive as interactiveResponseMessage, not conversation text.
        const interactiveCommand = extractInteractiveCommand(message) ||
            extractInteractiveCommand({ message: unwrappedMessage });

        let rawText = unwrappedMessage?.conversation?.trim() ||
            unwrappedMessage?.extendedTextMessage?.text?.trim() ||
            unwrappedMessage?.imageMessage?.caption?.trim() ||
            unwrappedMessage?.videoMessage?.caption?.trim() ||
            unwrappedMessage?.documentMessage?.caption?.trim() ||
            unwrappedMessage?.buttonsResponseMessage?.selectedButtonId?.trim() ||
            unwrappedMessage?.templateButtonReplyMessage?.selectedId?.trim() ||
            unwrappedMessage?.listResponseMessage?.singleSelectReply?.selectedRowId?.trim() ||
            interactiveCommand ||
            '';

        // Command prefix (Msk 2026-12-20): prottek bot-er prefix
        // alada (.prefix command, lib/prefix.js). Notun prefix diye
        // asha typed command/button id bhitore '.' roope normalize
        // hoy, tai sob routing/button ager motoi chole. Typed
        // purono '.' command prefix bodlanor por ar cholbe na
        // (button tap-er internal id cholbe — purono card-o kaj korbe).
        const prefixLib = require('./lib/prefix');
        const fromButtonTap = Boolean(
            unwrappedMessage?.buttonsResponseMessage?.selectedButtonId ||
            unwrappedMessage?.templateButtonReplyMessage?.selectedId ||
            unwrappedMessage?.listResponseMessage?.singleSelectReply?.selectedRowId ||
            interactiveCommand);
        if (!fromButtonTap && !privateBlocked && prefixLib.isOldPrefixCommand(rawText)) {
            if (senderIsOwnerOrSudo || message.key.fromMe) {
                const cur = prefixLib.getPrefix();
                await sock.sendMessage(chatId, {
                    text: `⌨️ এখন Prefix *${cur}* — কমান্ড এভাবে লিখুন: *${cur}${String(rawText).trim().slice(1).split(/\s+/)[0]}*\nশুধু *prefix* লিখলেই বর্তমান Prefix দেখাবে।`
                }, { quoted: message });
            }
            return;
        }
        rawText = prefixLib.toInternal(rawText);

        let userMessage = String(rawText || '').toLowerCase().replace(/\.\s+/g, '.').trim();

        console.log('[INCOMING] stage=reached-handler group=' + isGroup + ' privateBlocked=' + privateBlocked + ' hasText=' + !!rawText);

        // Prefix bhule gele ferot ashar poth: prefix chhara shudhu
        // `prefix` likhlei bortoman prefix card (step-flow answer
        // hole na — tokhon oi flow-er uttor-i age).
        if (!privateBlocked && userMessage === 'prefix' &&
            !require('./lib/stepFlow').hasPending(chatId, senderId)) {
            await require('./commands/prefix')(sock, chatId, message, '', false);
            return;
        }
        // Copy visible fallback tap (via none LID): token millei
        // code alada plain message-e, long-press copy. Private
        // mode-eo cholbe — button-ta bot-i oi chat-e pathaise.
        if (require('./lib/waPairSystem').isCopyFallback(rawText)) {
            await require('./lib/waPairSystem').handleCopyFallback(
                { sock, chatId, message, rawText });
            return;
        }

        // System command gate (Msk 2026-12-14 21:00): sub-bot-e
        // .update-er moto system command (pura bot/host/global)
        // thakbe na, sub-owner shoho keu use korte parbe na.
        // Main bot-e Bot Owner ager motoi parbe. Sob intercept-er
        // age (pair/backup/transfer shoho) ekhanei gate.
        if (!privateBlocked && require('./lib/systemCommands').blockedOnSub(sock, userMessage)) {
            // .update sub-bot-e puropuri nirob (Msk 2026-12-17):
            // kono response-i jabe na, mone hobe command-tai nai.
            if (require('./lib/systemCommands').commandNameOf(userMessage) !== 'update') {
                await sock.sendMessage(chatId, {
                    text: '🔒 এই system command sub-bot-এ চলবে না। শুধু main Bot-এ Bot Owner use করতে পারবে।'
                }, { quoted: message });
            }
            return;
        }

        // Existing .subbot WhatsApp pairing/management: intercept before
        // rules/mode/activation/session gates so it works via a connected
        // sub-bot socket while main is disconnected, and via main when
        // connected. Private owner chat only (handler enforces).
        if (!privateBlocked && (require('./lib/subPairCommand').isSubPairCommand(rawText) ||
                require('./lib/waPairSystem').isPairButton(rawText) ||
                require('./lib/waPairSystem').hasPendingFor({ chatId, senderCands: senderIdentityCandidates }))) {
            const botOwner = message.key.fromMe ||
                await isOwnerOrSudo.isBotOwner(senderId, sock, chatId, message).catch(() => false);
            // WhatsApp pair system (Msk 2026-12-15): normal user group/
            // inbox-e .pair — number step, code oi chat-ei, raw button,
            // sheshe TG ID bind/skip. Owner-er .pair/.subbot ager
            // subPairCommand-ei; sub-bot socket-e pair system command
            // gate-ei atke (upore), tai ekhane main bot-i ashe.
            const waCtx = { sock, chatId, message, rawText, isGroup,
                senderCands: senderIdentityCandidates, isOwner: Boolean(botOwner), subBots: require('./lib/subBots') };
            // Owner shudhu .pair (number chara) dile pair card:
            // number chaibe + button (Msk 2026-12-17 23:06).
            // .pair <number>/.subbot ager subPairCommand-ei.
            if (botOwner && rawText.trim().toLowerCase() === '.pair' &&
                await require('./lib/waPairSystem').handleWaPair(waCtx)) return;
            if (!botOwner && await require('./lib/waPairSystem').handleWaPair(waCtx)) return;
            if (require('./lib/subPairCommand').isSubPairCommand(rawText)) {
                await require('./lib/subPairCommand').handleSubPairCommand({
                    sock, chatId, message, rawText, isGroup,
                    isOwner: Boolean(botOwner), subBots: require('./lib/subBots')
                });
                return;
            }
            if (botOwner && await require('./lib/waPairSystem').handleWaPair(waCtx)) return;
        }

        // RULES trigger from every path: button id, button display
        // label (tap body text), plain 'rules'/'RULES 📜' typed or
        // quoted-reply text, and exact '.rules' view.
        const tapDisplayText = extractTapDisplayText(message) ||
            extractTapDisplayText({ message: unwrappedMessage });
        const isRulesViewTrigger = interactiveCommand === '.rules' ||
            isRulesTriggerText(rawText) ||
            isRulesTriggerText(tapDisplayText) ||
            (rawText === 'rules_view' && Boolean(unwrappedMessage?.listResponseMessage));

        // Rules view exception (Msk 2026-12-14): bot private থাকলেও
        // সবাই RULES button / .rules use করতে পারবে। তাই private-mode
        // gate-এর আগেই এখানে handle — আগে gate-এর পরে ছিল বলে
        // private mode-এ normal user-এর tap handler পর্যন্ত
        // পৌঁছাতোই না, rules আসতো না। Card আসার পর clicker-এর
        // tap message-টাও মুছে যায়, আর bot-এর rules card-টা
        // 2 minute পর auto-delete হয় (দুইটাই rulesCommand-এর
        // ভিতরে, card পাঠানো নিশ্চিত হওয়ার পর)।
        if (isRulesViewTrigger) {
            await rulesCommand(sock, chatId, message, '.rules', { quoted: false });
            return;
        }

        // Telegram Inbox: record recent WhatsApp messages (name/link shown, no number/LID).
        try {
            const voFlag = require('./lib/viewOnceForward').inspectViewOnce(message).viewOnce;
            const mediaLabel = voFlag ? '👁️ View-Once' : unwrappedMessage?.imageMessage ? '📷 Photo' : unwrappedMessage?.videoMessage ? '🎥 Video'
                : unwrappedMessage?.audioMessage ? '🎵 Audio' : unwrappedMessage?.stickerMessage ? '🏷️ Sticker'
                : unwrappedMessage?.documentMessage ? '📄 Document' : '';
            const pnCand = senderIdentityCandidates.find(v => v.endsWith('@s.whatsapp.net')) || '';
            const lidCand = senderIdentityCandidates.find(v => v.toLowerCase().endsWith('@lid')) || '';
            require('./lib/telegramInbox').record({
                botKey: sock?.__mahiruBotKind === 'sub' && sock.__mahiruSlot ? 'sub:' + sock.__mahiruSlot : 'main',
                chatId, msgId: message.key.id, participant: message.key.participant || '',
                senderName: message.pushName || '', senderPhone: pnCand.split('@')[0].split(':')[0],
                senderLid: lidCand, isGroup, fromMe: Boolean(message.key.fromMe),
                groupName: isGroup ? (sock.store?.chats?.[chatId]?.name || sock.store?.chats?.[chatId]?.subject || '') : '',
                text: rawText || mediaLabel,
                type: unwrappedMessage?.imageMessage ? 'image' : unwrappedMessage?.videoMessage ? 'video'
                    : unwrappedMessage?.audioMessage ? (unwrappedMessage.audioMessage.ptt ? 'voice' : 'audio')
                    : unwrappedMessage?.stickerMessage ? 'sticker' : unwrappedMessage?.documentMessage ? 'document' : 'text',
                viewOnce: voFlag,
                time: Number(message.messageTimestamp) ? Number(message.messageTimestamp) * 1000 : Date.now()
            });
            // New chat/group auto-added above; if its real name was not
            // known yet, resolve it now and update the list entry
            // automatically (group subject / contact name, cached).
            const tgInbox = require('./lib/telegramInbox');
            if (isGroup && !(sock.store?.chats?.[chatId]?.name || sock.store?.chats?.[chatId]?.subject)) {
                sock.groupMetadata?.(chatId).then(meta => {
                    if (meta?.subject) tgInbox.updateChatName(chatId, { groupName: meta.subject });
                }).catch(() => {});
            } else if (!isGroup && !message.pushName) {
                const contacts = { ...(sock.store?.contacts || {}), ...(sock.contacts || {}) };
                const c = contacts[chatId] || contacts[lidCand] || contacts[pnCand];
                const cName = c?.name || c?.notify || c?.verifiedName || c?.pushName;
                if (cName) tgInbox.updateChatName(chatId, { name: cName });
            }
        } catch {}

        if (privateBlocked) {
            // Buyer exception (Msk live 2026-12-16 6:33-6:35 PM, buyer
            // account nijer na): Inbox private thakleo buyer Catalog
            // trigger/select/proof, .catalog/.buy/.order/.invoice ar
            // normal inbox AI reply cholbe — RULES exception-er moto.
            // Age ei gate shop/AI path-er agei return korto boila buyer
            // "Ryze paid file lagbe" + Hi/Kire/Koi-te kono reply pai
            // nai, [SHOP] log-o ashe nai; owner .ping cholto. Group-e
            // exception nai (Catalog inbox-only, group silent), baki
            // command/private rule ager motoi chup.
            if (!isGroup && !isBanned(senderId)) {
                const shopCmd = String(rawText || '').trim().match(/^\.(catalog|shop|buy|order|invoice)(?:\s+([\s\S]*))?$/i);
                if (shopCmd) {
                    const arg = String(shopCmd[2] || '').trim();
                    const cmd = shopCmd[1].toLowerCase();
                    console.log('[SHOP] private inbox exception:', '.' + cmd);
                    if (cmd === 'buy') await buyCommand(sock, chatId, message, senderId, arg);
                    else if (cmd === 'order') await orderCommand(sock, chatId, message, senderId, arg, false);
                    else if (cmd === 'invoice') await invoiceCommand(sock, chatId, message, senderId, arg, false);
                    else await catalogCommand(sock, chatId, message, senderId, arg, false);
                    return;
                }
                if (!String(rawText || '').trim().startsWith('.')) {
                    // PM Blocker ON thakle public path-er motoi trigger/AI
                    // cholbe na; pending select/proof ager motoi cholbe.
                    try {
                        const pmState = readPmBlockerState();
                        if (botToggle(sock, 'pmblocker', pmState.enabled)) {
                            const shopLib = require('./lib/shop');
                            if (!shopLib.getPendingSel(senderId, chatId, senderIdentityCandidates) &&
                                !shopLib.findPendingOrderByBuyer(senderId, senderIdentityCandidates, chatId)) return;
                        }
                    } catch {}
                    // Trigger/select/proof age (proof media caption charao
                    // shopAutoHandle-er bhitorei dhora pore), tarpor AI.
                    try { if (await shopAutoHandle(sock, chatId, message, senderId, rawText, senderIdentityCandidates)) return; }
                    catch (e) { console.error('[SHOP] private inbox handle failed:', e?.message || e); }
                    if (rawText && !takeoverControl.isEnabled(chatId) &&
                        botToggle(sock, 'chatbot', true)) {
                        await handleChatbotResponse(sock, chatId, message, rawText, senderId);
                    }
                    return;
                }
            }
            if (sock?.__mahiruBotKind === 'sub' && String(rawText || '').trim().startsWith('.')) {
                console.log(`[SUBBOT ${sock.__mahiruSlot}] Command ignored: ${isGroup ? 'Group' : 'Inbox'} Mode private, sender privileged na`);
            } else if (!isGroup) console.log('[MAHIRU AI] Skipped: Inbox Mode private — normal user-e AI reply hobe na, Inbox Mode public dile cholbe');
            return;
        }
        // 17 Bhul theke shekhe: ❌ reaction-er por sothik uttorer opekkha
        if (await handleTeachMessage(sock, chatId, message, senderId, rawText)) return;
        if (botToggle(sock, 'autoread', isAutoreadEnabled())) await handleAutoread(sock, message, true);

        // ---- Telegram Extra hooks: media forward, alerts, auto-reply, AI, AFK, XP ----
        try {
            const tgExtra = require('./lib/telegramExtra');
            const vo = require('./lib/viewOnceForward');
            const voInfo = vo.inspectViewOnce(message);
            const isViewOnce = voInfo.viewOnce;
            const mediaType = unwrappedMessage?.imageMessage ? 'image' : unwrappedMessage?.videoMessage ? 'video'
                : unwrappedMessage?.audioMessage ? (unwrappedMessage.audioMessage.ptt ? 'voice' : 'audio')
                : unwrappedMessage?.stickerMessage ? 'sticker' : unwrappedMessage?.documentMessage ? 'document' : '';
            const groupLabel = isGroup ? (sock.store?.chats?.[chatId]?.name || sock.store?.chats?.[chatId]?.subject || 'Group') : '';
            // Owner-sent view-once (fromMe, bot runs on owner's number)
            // must also forward/notice to Telegram — excluding all fromMe
            // made his own view-once test silently do nothing. XP, normal
            // media forward and text notice stay others-only below.
            if (!message.key.fromMe || isViewOnce || (voInfo.emptyShell && message.key.isViewOnce)) {
                if (!message.key.fromMe) tgExtra.addXp(senderId, message.pushName || '', 5);
                // Message Notice toggle (Msk 2026-12-17): inbox/group
                // alada ON/OFF, per-bot scoped file. Shudhu message
                // notice; reply/order/error ei gate-e na.
                const mfAllowed = tgExtra.messageNoticeAllowed(isGroup) && chatId !== 'status@broadcast';
                // Empty shell: content withheld/pending. Wait for the real
                // content (same id); notice only if it never arrives.
                const shellKey = chatId + '|' + message.key.id;
                if (voInfo.emptyShell && chatId !== 'status@broadcast') {
                    emptyShellTracker.note(shellKey, {
                        slot: sock?.__mahiruSlot || null, botKind: sock?.__mahiruBotKind || null,
                        senderName: message.pushName || '', isGroup, groupName: groupLabel,
                        time: Number(message.messageTimestamp) ? Number(message.messageTimestamp) * 1000 : Date.now()
                    });
                } else {
                    emptyShellTracker.resolve(shellKey);
                }
                // View-once: forward the media when keys exist, otherwise a
                // clear Bangla notice — never silent, never fake success.
                if (isViewOnce && chatId !== 'status@broadcast') {
                    (async () => {
                        try {
                            let dl = null;
                            try { ({ downloadMediaMessage: dl } = require('@whiskeysockets/baileys')); }
                            catch { try { ({ downloadMediaMessage: dl } = require('baileys')); } catch {} }
                            await vo.handleViewOnce(message, {
                                senderName: message.key.fromMe ? 'MSK (নিজে পাঠানো)' : (message.pushName || ''), isGroup, groupName: groupLabel,
                                chatId, msgId: message.key.id, participant: message.key.participant || '',
                                caption: rawText || '',
                                time: Number(message.messageTimestamp) ? Number(message.messageTimestamp) * 1000 : Date.now(),
                                noticeEnabled: tgExtra.getViewOnceNotice(),
                                forwardEnabled: mfAllowed && Boolean(dl),
                                download: dl ? () => Promise.race([
                                    dl(message, 'buffer', {}, { reuploadRequest: sock.updateMediaMessage }),
                                    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 60000))
                                ]) : null,
                                sendMedia: (p) => require('./lib/telegramControl').sendMediaToTelegram({ ...p, sock }),
                                sendNotice: (t) => require('./lib/telegramControl').sendTelegramNotice(t, null, { sock })
                            });
                        } catch (e) { console.warn('[VIEW-ONCE] hook failed:', e.message); }
                    })();
                }
                // Media forward to Telegram (actual photo/video/voice/etc.)
                // View-once handled above; skip here to avoid duplicates.
                if (!message.key.fromMe && !isViewOnce && mediaType && mfAllowed) {
                    (async () => {
                        try {
                            let dl = null;
                            try { ({ downloadMediaMessage: dl } = require('@whiskeysockets/baileys')); }
                            catch { try { ({ downloadMediaMessage: dl } = require('baileys')); } catch {} }
                            if (!dl) return;
                            const buffer = await Promise.race([
                                dl(message, 'buffer', {}, { reuploadRequest: sock.updateMediaMessage }),
                                new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 60000))
                            ]);
                            if (!buffer?.length) return;
                            const pn = senderIdentityCandidates.find(v => v.endsWith('@s.whatsapp.net')) || '';
                            const caption = [
                                `${mediaType === 'image' ? '📷 Photo' : mediaType === 'video' ? '🎥 Video' : mediaType === 'voice' ? '🎙️ Voice' : mediaType === 'audio' ? '🎵 Audio' : mediaType === 'sticker' ? '🏷️ Sticker' : '📄 Document'} — ${message.pushName || 'WhatsApp User'}`,
                                isGroup ? `👥 ${groupLabel}` : '📥 Inbox',
                                rawText ? `💬 ${String(rawText).slice(0, 500)}` : '',
                                `🕒 ${formatDhaka()}`
                            ].filter(Boolean).join('\n');
                            await require('./lib/telegramControl').sendMediaToTelegram({
                                sock, buffer, type: mediaType, caption, chatId, msgId: message.key.id,
                                senderName: message.pushName || '', text: rawText || '',
                                participant: message.key.participant || '', fromMe: false,
                                fileName: unwrappedMessage?.documentMessage?.fileName || '',
                                mimetype: unwrappedMessage?.documentMessage?.mimetype || unwrappedMessage?.imageMessage?.mimetype || unwrappedMessage?.videoMessage?.mimetype || unwrappedMessage?.audioMessage?.mimetype || ''
                            });
                        } catch (e) { console.warn('[TG MEDIA] forward failed:', e.message); }
                    })();
                }
                // Text notice to Telegram (Msk 2026-12-13 08:58: group/
                // inbox text message-e notice asto na, shudhu chobi/file
                // asto). Same toggle/scope as media forward; own messages
                // already excluded above, dedupe already ran. Plain text
                // only — button/list replies are interactions, not chat.
                let textNoticeSent = false;
                if (!message.key.fromMe && !isViewOnce && !mediaType && mfAllowed && rawText &&
                    require('./lib/telegramControl').isPlainTextMessage(unwrappedMessage)) {
                    textNoticeSent = true;
                    (async () => {
                        try {
                            const tc = require('./lib/telegramControl');
                            let gName = groupLabel;
                            if (isGroup && (!gName || gName === 'Group')) {
                                try { gName = (await sock.groupMetadata?.(chatId))?.subject || gName; } catch {}
                            }
                            const ownerSender = await isOwnerOrSudo.isBotOwner(senderId, sock, chatId, message).catch(() => false);
                            await tc.sendTextToTelegram({
                                sock, caption: tc.buildIncomingTextNotice({
                                    senderName: message.pushName || '', isOwner: ownerSender,
                                    isGroup, groupName: gName, text: rawText,
                                    time: Number(message.messageTimestamp) ? Number(message.messageTimestamp) * 1000 : Date.now()
                                }),
                                chatId, msgId: message.key.id,
                                senderName: ownerSender ? '@MSKBro0' : (message.pushName || ''), text: rawText || '',
                                participant: message.key.participant || '', fromMe: false
                            });
                        } catch (e) { console.warn('[TG TEXT] notice failed:', e.message); }
                    })();
                }
                // Keyword / mention alert (skipped when the text notice
                // above already carried this exact message — no duplicate)
                const alerts = tgExtra.getAlerts();
                const kw = rawText ? tgExtra.matchKeyword(rawText) : null;
                if (kw && !textNoticeSent) {
                    require('./lib/telegramControl').sendTelegramNotice(
                        `🔔 Keyword Alert: "${kw}"\n👤 ${message.pushName || 'WhatsApp User'}${isGroup ? '\n👥 ' + groupLabel : ''}\n💬 ${String(rawText).slice(0, 300)}`, null, { sock });
                }
                if (alerts.mention && isGroup && !textNoticeSent) {
                    const mentioned = unwrappedMessage?.extendedTextMessage?.contextInfo?.mentionedJid || [];
                    const botIds = [sock.user?.id, sock.user?.lid].filter(Boolean).map(v => String(v).split(':')[0].split('@')[0]);
                    if (mentioned.some(j => botIds.includes(String(j).split(':')[0].split('@')[0]))) {
                        require('./lib/telegramControl').sendTelegramNotice(
                            `🔔 Mention Alert\n👤 ${message.pushName || 'WhatsApp User'}\n👥 ${groupLabel}\n💬 ${String(rawText || '').slice(0, 300)}`, null, { sock });
                    }
                }
                // Auto-reply rules / AI auto-reply / AFK (non-command only;
                // rules trigger is handled below, never double-reply)
                if (rawText && !rawText.trim().startsWith('.') && !isRulesViewTrigger) {
                    const ruleReply = tgExtra.matchAutoReply(chatId, rawText);
                    if (ruleReply) {
                        const sentRule = await sock.sendMessage(chatId, { text: ruleReply }, { quoted: message }).catch(() => null);
                        if (sentRule) notifyAiReplyToTelegram(sock, chatId, { senderName: message.pushName || '', userText: rawText, replyText: ruleReply, groupName: groupLabel });
                    } else if (tgExtra.getAiAutoReply(chatId)) {
                        (async () => {
                            try {
                                const ai = require('./lib/mahiruAI');
                                const langName = { bn: 'Bangla/Banglish', en: 'English', hi: 'Hindi', ar: 'Arabic' }[tgExtra.getLanguage()] || 'Bangla/Banglish';
                                const r = await Promise.race([
                                    ai.chatWithMahiruAI(`Reply in ${langName}, short and natural, like Mahiru. Message: ${rawText}`),
                                    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 25000))]);
                                const reply = String(r?.text || r?.reply || r || '').trim();
                                if (reply) {
                                    await sock.sendMessage(chatId, { text: reply.slice(0, 2000) }, { quoted: message });
                                    notifyAiReplyToTelegram(sock, chatId, { senderName: message.pushName || '', userText: rawText, replyText: reply.slice(0, 2000), groupName: groupLabel });
                                }
                            } catch {}
                        })();
                    } else if (!isGroup && tgExtra.getAfk().enabled) {
                        global.__mahiruAfkAt = global.__mahiruAfkAt || {};
                        if (Date.now() - (global.__mahiruAfkAt[chatId] || 0) > 10 * 60 * 1000) {
                            global.__mahiruAfkAt[chatId] = Date.now();
                            await sock.sendMessage(chatId, { text: '💤 ' + tgExtra.getAfk().message }, { quoted: message }).catch(() => {});
                        }
                    }
                }
            }
        } catch (e) { console.warn('[TG EXTRA] hook failed:', e.message); }

        // Menu number-reply: replying to a .menu all / category menu
        // message with just a number runs that numbered command.
        // Rewrite to the dotted command and let ALL normal gates
        // (inactive group, ban, admin/owner, blocked) apply exactly
        // as if it was typed. Private mode is gated right here:
        // normal users get nothing in private except rules. Non-menu replies and
        // out-of-range numbers resolve to '' and stay silent.
        if (/^\d{1,3}$/.test(String(rawText || '').trim())) {
            const menuCtx = unwrappedMessage?.extendedTextMessage?.contextInfo || {};
            const menuSel = menuIndex.resolveMenuSelection({
                quotedId: menuCtx.stanzaId,
                chatId,
                text: rawText
            });
            if (menuSel) {
                // Private mode: number-reply commands do NOT work for
                // normal users (public mode only). ONLY rules is
                // exempt — its submenu may open and `.rules` view may
                // run in any mode; rules set/reset/delete stay gated.
                // Owner/sudo keep existing private-mode behaviour.
                // Blocked selections return silently (typed private
                // commands are silent too) and must not fall through
                // to tic-tac-toe number moves.
                let menuAccess = {};
                try {
                    menuAccess = botAccessData(sock);
                } catch {}
                const menuLegacyMode = menuAccess.isPublic === false ? 'private' : 'public';
                const menuMode = (isGroup ? (menuAccess.groupMode || menuLegacyMode)
                                          : (menuAccess.inboxMode || menuLegacyMode));
                const menuAllowed = menuIndex.isMenuSelectionAllowed(menuSel, {
                    isPublic: menuMode === 'public',
                    isPrivileged: Boolean(message.key.fromMe || senderIsOwnerOrSudo)
                });
                if (!menuAllowed) {
                    console.log('[MENU] Number reply blocked (private mode):', menuSel.title || menuSel.run, 'in', chatId);
                    return;
                }
            }
            if (menuSel && menuSel.kind === 'submenu') {
                // Entry has sub-options: send them as a NEW numbered
                // message and register it — replying to THAT message
                // with a number runs the chosen sub-option (dispatch
                // then goes through all normal gates).
                const sentSub = await sock.sendMessage(chatId, {
                    text: menuIndex.buildSubmenuText(menuSel, '.')
                }, { quoted: message });
                menuIndex.registerSubmenuMessage(sentSub?.key?.id, chatId, menuSel.options);
                console.log('[MENU] Number reply -> submenu', menuSel.title, 'in', chatId);
                return;
            }
            const menuCmd = menuSel && menuSel.kind === 'command' ? menuSel.run : '';
            if (menuCmd) {
                rawText = '.' + menuCmd;
                userMessage = rawText;
                // Handlers that parse the message text directly
                // (sudo/adm, autoread, ...) must see the dispatched
                // command, not the bare number that was typed.
                if (unwrappedMessage?.extendedTextMessage) {
                    unwrappedMessage.extendedTextMessage.text = rawText;
                } else if (unwrappedMessage && typeof unwrappedMessage.conversation === 'string') {
                    unwrappedMessage.conversation = rawText;
                }
                console.log('[MENU] Number reply ->', rawText, 'in', chatId);
            }
        }

        // Handle .mode before group activation, ban, PM-blocker and System Control gates.
        // Authorization is still enforced here using the verified Owner/Sudo identity.
        if (/^\.mode(?:\s|$)/i.test(userMessage) && !/^\.mode\s+step$/i.test(userMessage)) { // .mode step -> stepFlow hook niche
            if (!message.key.fromMe && !senderIsOwnerOrSudo) {
                await sock.sendMessage(chatId, {
                    text: 'শুধু Bot Owner/Sudo এই কমান্ড ব্যবহার করতে পারবে।'
                }, { quoted: message });
                return;
            }

            const modeFile = privateMode.accessFilePath;
            let modeData = {};
            try {
                if (fs.existsSync(modeFile)) {
                    modeData = JSON.parse(fs.readFileSync(modeFile, 'utf8')) || {};
                }
            } catch (error) {
                console.error('[MODE] Could not read access settings:', error?.message || error);
                await sock.sendMessage(chatId, {
                    text: '❌ Mode settings file পড়া যাচ্ছে না। Console log check করুন।'
                }, { quoted: message });
                return;
            }

            const modeArgs = userMessage.trim().split(/\s+/);
            const target = modeArgs[1]?.toLowerCase();
            const action = modeArgs[2]?.toLowerCase();
            // Sub-bot-e nijer mode-i dekhabe/set hobe (global na):
            // age .mode sub-e global value dekhaito, tai sub private
            // thakleo public mone hoto.
            const ownAccess = botAccessData(sock);
            const fallback = ownAccess.isPublic === false ? 'private' : 'public';
            modeData.groupMode = ownAccess.groupMode || fallback;
            modeData.inboxMode = ownAccess.inboxMode || fallback;

            if (!target) {
                await sock.sendMessage(chatId, {
                    text: '*MAHIRU ACCESS MODES*\n\n' +
                        'Group: *' + modeData.groupMode + '*\nInbox: *' + modeData.inboxMode + '*\n\n' +
                        '.mode group public/private — Group mode\n' +
                        '.mode inbox public/private — Inbox mode\n' +
                        '.mode public/private — দুটো একসাথে'
                }, { quoted: message });
                return;
            }

            if (target === 'public' || target === 'private') {
                modeData.isPublic = target === 'public';
                modeData.groupMode = target;
                modeData.inboxMode = target;
            } else if ((target === 'group' || target === 'inbox') &&
                (action === 'public' || action === 'private')) {
                modeData[target === 'group' ? 'groupMode' : 'inboxMode'] = action;
            } else {
                await sock.sendMessage(chatId, {
                    text: 'ব্যবহার:\n.mode group public/private\n.mode inbox public/private\n.mode public/private'
                }, { quoted: message });
                return;
            }

            try {
                if (sock?.__mahiruBotKind === 'sub' && sock.__mahiruSlot) {
                    subSettings.setMode(sock.__mahiruSlot, modeData);
                } else {
                    fs.mkdirSync(path.dirname(modeFile), { recursive: true });
                    fs.writeFileSync(modeFile, JSON.stringify(modeData, null, 2));
                }
                if (sock?.__mahiruBotKind !== 'sub' && modeData.inboxMode === 'public') {
                    try { require('./commands/chatbot').setChatbotGlobalEnabled(true); } catch {}
                }
                console.log('[MODE] Access mode updated:', {
                    groupMode: modeData.groupMode,
                    inboxMode: modeData.inboxMode,
                    by: senderId
                });
                await sock.sendMessage(chatId, {
                    text: '✅ *MAHIRU MODE UPDATED*\n\nGroup: *' + modeData.groupMode + '*\nInbox: *' + modeData.inboxMode + '*'
                }, { quoted: message });
            } catch (error) {
                console.error('[MODE] Could not save access settings:', error?.message || error);
                await sock.sendMessage(chatId, {
                    text: '❌ Mode save করা যায়নি। Console log check করুন।'
                }, { quoted: message });
            }
            return;
        }


        // Group-add notice control (Msk 2026-12-25): card-er button
        // (Active/Deactive/Delete) chaple-o, notice quote kore
        // Active/Deactive/Delete likhleo eki kaj. Age word list-e
        // "deactive"/"delete" chilo na bole owner-er lekha-te bot
        // sara dito na. Shudhu owner/sudo parbe; owner-er nijer
        // self chat-eo cholbe (fromMe).
        {
            const groupNotice = require('./lib/groupNotice');
            const noticeBtn = groupNotice.parseButtonId(rawText.trim()) ||
                groupNotice.parseButtonId(interactiveCommand);
            const noticeWord = noticeBtn ? '' : groupNotice.parseActionWord(rawText);
            if (noticeBtn || noticeWord) {
                const replyContext = unwrappedMessage?.extendedTextMessage?.contextInfo ||
                    unwrappedMessage?.interactiveResponseMessage?.contextInfo ||
                    unwrappedMessage?.buttonsResponseMessage?.contextInfo ||
                    unwrappedMessage?.templateButtonReplyMessage?.contextInfo || {};
                const quotedNoticeId = replyContext.stanzaId || '';
                const noticeMeta = quotedNoticeId ? groupAccess.getPendingNotice(quotedNoticeId) : null;
                const targetGroupId = noticeBtn?.groupId || noticeMeta?.groupId || (isGroup ? chatId : '');
                // Inbox-e quote chara shudhu "active" lekha sadharon
                // kotha hote pare — notice quote na hole hat debe na.
                const isNoticeControl = Boolean(noticeBtn || noticeMeta || isGroup);
                if (isNoticeControl) {
                    const privileged = Boolean(message.key.fromMe || senderIsOwnerOrSudo);
                    if (!privileged) {
                        if (noticeBtn || noticeMeta) {
                            await sock.sendMessage(chatId, {
                                text: '🔒 শুধু Bot Owner/Sudo এই button ব্যবহার করতে পারবে।'
                            }, { quoted: message });
                            return;
                        }
                        // Group-e sadharon member "active" likhle
                        // ager motoi sadharon poth-e jabe.
                    } else if (!targetGroupId || !targetGroupId.endsWith('@g.us')) {
                        await sock.sendMessage(chatId, {
                            text: '⚠️ কোন group সেটা এই notice থেকে চিনতে পারলাম না। নতুন notice-এর button ব্যবহার করুন।'
                        }, { quoted: message });
                        return;
                    } else {
                        const action = noticeBtn?.action || noticeWord;
                        let targetGroupName = groupNotice.cleanGroupName(noticeMeta?.groupName, '');
                        if (!targetGroupName) {
                            const resolved = await groupNotice.resolveGroupName(sock, targetGroupId, '', { attempts: 3 });
                            targetGroupName = resolved.name;
                        }
                        let resultLine = '';
                        let leaveAfter = false;
                        if (action === 'delete') {
                            groupAccess.setActive(targetGroupId, false);
                            resultLine = '🗑️ *Group Delete করা হয়েছে* — Mahiru এই group থেকে leave করছে।';
                            leaveAfter = true;
                        } else {
                            const wantActive = action === 'active';
                            groupAccess.setActive(targetGroupId, wantActive);
                            const nowActive = groupAccess.isActive(targetGroupId);
                            resultLine = nowActive === wantActive
                                ? (wantActive ? '✅ *Group Active করা হয়েছে!*' : '⏸️ *Group Deactive করা হয়েছে।*')
                                : '❌ Group-এর অবস্থা বদলানো যায়নি, আবার try করুন।';
                            // Inbox theke bodlale group-eo janiye dao.
                            if (chatId !== targetGroupId && nowActive === wantActive) {
                                try {
                                    await sock.sendMessage(targetGroupId, {
                                        text: wantActive
                                            ? '✅ *MAHIRU BOT এই গ্রুপে Active করা হয়েছে!*\n\n🤖 এখন থেকে গ্রুপে Mahiru ব্যবহার করতে পারবেন।\n📛 Group: ' + targetGroupName
                                            : '⏸️ *MAHIRU BOT এই গ্রুপে Deactive করা হয়েছে।*\n\n📛 Group: ' + targetGroupName
                                    });
                                } catch (groupNoticeError) {
                                    console.error('[GROUP ACCESS] Could not send activation status notice to group:', targetGroupId, groupNoticeError?.message || groupNoticeError);
                                }
                            }
                        }
                        const cardInfo = {
                            groupId: targetGroupId,
                            groupName: targetGroupName,
                            adderTag: noticeMeta?.adderTag || '',
                            ownerTag: noticeMeta?.ownerTag || OWNER_CONTACT_TAG,
                            timeText: noticeMeta?.timeText || formatDhaka(),
                            active: action === 'active',
                            decided: true,
                            selected: action,
                            choiceTag: groupNotice.ACTIONS[action].tag,
                            resultLine,
                            mentions: noticeMeta?.mentions || [],
                        };
                        let edited = false;
                        if (noticeBtn && quotedNoticeId) {
                            try {
                                await groupNotice.editGroupNoticeCard(sock, chatId,
                                    { id: quotedNoticeId, participant: replyContext.participant }, cardInfo);
                                edited = true;
                            } catch (editError) {
                                console.error('[GROUP ACCESS] Notice card edit failed:', editError?.message || editError);
                            }
                        }
                        if (!edited) {
                            await sock.sendMessage(chatId, {
                                text: resultLine + '\n\n📛 Group: ' + targetGroupName,
                                ...(cardInfo.mentions.length ? { mentions: cardInfo.mentions } : {}),
                                linkPreview: null
                            }, { quoted: message });
                            // Quote path-eo asol card-ta ek-i obostha
                            // dekhabe (meta-te card-er chat/key thakle).
                            if (noticeMeta?.chatId && quotedNoticeId) {
                                try {
                                    await groupNotice.editGroupNoticeCard(sock, noticeMeta.chatId,
                                        { id: quotedNoticeId }, cardInfo);
                                } catch {}
                            }
                        }
                        if (quotedNoticeId && action !== 'delete') {
                            groupAccess.setPendingReply(quotedNoticeId, targetGroupId, {
                                ...noticeMeta, chatId: noticeMeta?.chatId || chatId,
                                groupName: targetGroupName, selected: action,
                            });
                        }
                        if (leaveAfter) {
                            try { await sock.groupLeave(targetGroupId); }
                            catch (leaveError) {
                                console.error('[GROUP ACCESS] Could not leave group:', targetGroupId, leaveError?.message || leaveError);
                                await sock.sendMessage(chatId, {
                                    text: '❌ Group থেকে Leave করা যায়নি। Bot-এর group connection পরীক্ষা করুন।'
                                }, { quoted: message });
                            }
                            try { groupAccess.resetGroupNotices(targetGroupId); } catch {}
                        }
                        console.log('[GROUP ACCESS] Notice control:', targetGroupId, action, noticeBtn ? 'button' : 'quote');
                        return;
                    }
                }
            }
        }

        // System gate abar (voice transcription-e command ashle-o):
        // sub-bot-e backup/transfer/system intercept cholbe na.
        if (require('./lib/systemCommands').blockedOnSub(sock, userMessage)) {
            // .update sub-bot-e puropuri nirob (Msk 2026-12-17):
            // kono response-i jabe na, mone hobe command-tai nai.
            if (require('./lib/systemCommands').commandNameOf(userMessage) !== 'update') {
                await sock.sendMessage(chatId, {
                    text: '🔒 এই system command sub-bot-এ চলবে না। শুধু main Bot-এ Bot Owner use করতে পারবে।'
                }, { quoted: message });
            }
            return;
        }
        // Owner-only backup and restore flow (also intercepts the requested backup document).
        if (await handleBackupMessage(sock, message, chatId, senderId, rawText)) return;
        if (await handleTransferMessage(sock, message, chatId, senderId, rawText)) return;

        // Convert incoming WhatsApp voice notes to text before AI processing.
        const incomingAudio = unwrappedMessage?.audioMessage || unwrappedMessage?.pttMessage;
        let inputResponseMode = 'text';
        if (incomingAudio && !message.key?.fromMe) {
            inputResponseMode = 'voice';
            try {
                const transcript = await transcribeAudio(incomingAudio);
                if (!transcript) throw new Error('Empty voice transcription');
                rawText = require('./lib/prefix').toInternal(transcript);
                userMessage = rawText.toLowerCase().replace(/\.\s+/g, '.').trim();
                console.log('🎙️ Voice transcribed:', transcript.slice(0, 160));
                const spokenCommand = await convertSpokenCommandToBotCommand(transcript, {
                    chatId,
                    senderId,
                    isGroup,
                    hasQuotedMessage: Boolean(unwrappedMessage?.extendedTextMessage?.contextInfo?.quotedMessage),
                    hasImage: Boolean(unwrappedMessage?.imageMessage),
                    hasVideo: Boolean(unwrappedMessage?.videoMessage),
                    hasMention: Boolean(unwrappedMessage?.extendedTextMessage?.contextInfo?.mentionedJid?.length)
                });
                if (spokenCommand) {
                    rawText = spokenCommand;
                    userMessage = spokenCommand.toLowerCase();
                    console.log('🎙️ Spoken command recognized:', spokenCommand);
                }
            } catch (voiceError) {
                console.error('Voice transcription failed:', voiceError?.message || voiceError, voiceError?.stack || '');
                await sock.sendMessage(chatId, {
                    text: 'দুঃখিত, Voice Message বুঝতে পারিনি। আবার পাঠাও।'
                }, { quoted: message });
                return;
            }
        }

        // System gate voice-er poreo: voice note-e bola .update type
        // command transcription-e rewrite hoy, tai ekhane abar gate —
        // na hole sub-bot-e voice diye system command chole jeto.
        if (require('./lib/systemCommands').blockedOnSub(sock, userMessage)) {
            // .update sub-bot-e puropuri nirob (Msk 2026-12-17):
            // kono response-i jabe na, mone hobe command-tai nai.
            if (require('./lib/systemCommands').commandNameOf(userMessage) !== 'update') {
                await sock.sendMessage(chatId, {
                    text: '🔒 এই system command sub-bot-এ চলবে না। শুধু main Bot-এ Bot Owner use করতে পারবে।'
                }, { quoted: message });
            }
            return;
        }

        if (userMessage.startsWith('.')) {
            console.log(`📝 Command used in ${isGroup ? 'group' : 'private'}: ${userMessage}`);
            const usedCommand = userMessage.split(/\s+/)[0].slice(1);
            if (usedCommand) {
                commandUsage.set(usedCommand, (commandUsage.get(usedCommand) || 0) + 1);
                try {
                    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka', hour12: true });
                    let usageData = {};
                    const usageFile = require('./lib/botScope').scopedDataPath('commandUsage.json');
                    try { usageData = JSON.parse(fs.readFileSync(usageFile, 'utf8')) || {}; } catch {}
                    if (usageData.date !== today) usageData = { date: today, counts: {} };
                    usageData.counts[usedCommand] = (usageData.counts[usedCommand] || 0) + 1;
                    fs.mkdirSync(require('path').dirname(usageFile), { recursive: true });
                    fs.writeFileSync(usageFile, JSON.stringify(usageData));
                } catch (_) {}
                if (commandUsage.size > MAX_COMMAND_TELEMETRY) {
                    const leastRecent = commandUsage.keys().next().value;
                    commandUsage.delete(leastRecent);
                }
            }
        }

        const accessData = botAccessData(sock); // ROOT/data — Telegram mode toggle-er same file
        const legacyMode = accessData.isPublic === false ? 'private' : 'public';
        const groupMode = accessData.groupMode || legacyMode;
        const inboxMode = accessData.inboxMode || legacyMode;
        const isPublic = (isGroup ? groupMode : inboxMode) === 'public';

        const isOwnerOrSudoCheck = message.key.fromMe || senderIsOwnerOrSudo;

        // Maintenance mode (Telegram More Tools toggle): non-owner commands paused.
        try {
            const maint = JSON.parse(fs.readFileSync('./data/maintenance.json', 'utf8'));
            if (maint?.enabled && !isOwnerOrSudoCheck && /^\./.test(userMessage || '')) {
                global.__maintNoticeAt = global.__maintNoticeAt || {};
                if (Date.now() - (global.__maintNoticeAt[chatId] || 0) > 5 * 60 * 1000) {
                    global.__maintNoticeAt[chatId] = Date.now();
                    await sock.sendMessage(chatId, { text: '🛠️ Mahiru maintenance চলছে, kichukhon por আবার try করো. ধন্যবাদ! 💗' }, { quoted: message });
                }
                return;
            }
        } catch {}

        // Inactive groups stay silent until a command or a direct bot mention is received.
        if (isGroup && !groupAccess.isActive(chatId)) {
            const contextInfo = unwrappedMessage?.extendedTextMessage?.contextInfo ||
                unwrappedMessage?.imageMessage?.contextInfo ||
                unwrappedMessage?.videoMessage?.contextInfo || {};
            const mentionedJids = Array.isArray(contextInfo.mentionedJid) ? contextInfo.mentionedJid : [];
            const botMentionIds = await getBotIdentityJids(sock);
            const isBotMentioned = mentionedJids.some(jid =>
                botMentionIds.has(normalizeGroupParticipantJid(jid))
            );
            const isCommand = /^\./.test(userMessage);
            // Allow activation-management commands and global Owner controls through.
            // The normal Owner/Sudo permission gate below still protects .mode.
            // Group-local feature switches (.welcome on, .goodbye on, ...)
            // also pass: toggling them must work even before activation,
            // and their handler still enforces admin/owner permission.
            const isGroupActivationCommand = /^\.(?:gact|gdeact|gdelete|mode)(?:\s|$)/i.test(userMessage) ||
                /^\.(?:chatbot|gai|iai|antilink|antitag|antibadword|welcome|goodbye)\s+(?:on|off|toggle)\s*$/i.test(rawText || '') ||
                // Rules view is for every member, even before activation
                // (set/reset/delete still admin-only in rulesCommand).
                /^\.rules\s*$/i.test(userMessage);

            if (!isGroupActivationCommand) {
                if (isCommand || isBotMentioned) {
                    const ownerMention = await ownerMentionTag(sock, { chatId }).catch(() => ({ tag: OWNER_CONTACT_TAG, mentions: [] }));
                    await sock.sendMessage(chatId, {
                        text: `⏸️ *এই গ্রুপে Mahiru এখনো Active নয়।*\n\nBot Owner-কে Activation নোটিশে Reply করে *Active* লিখতে বলুন।\n\n👤 Bot Owner: ${ownerMention.tag || 'Bot Owner'}`,
                        ...(ownerMention.mentions?.length ? { mentions: ownerMention.mentions } : {}),
                        linkPreview: null
                    }, { quoted: message });

                    // Pending group-e command/mention manei activation dorkar:
                    // Telegram approval notice pathao (dedupe short-window,
                    // decided/deactivated group-e jabe na). Group add event
                    // miss hoileo ei path-e notice asbei.
                    try {
                        let tgGroupName = 'নতুন Group';
                        let tgMemberCount = 0;
                        try {
                            const md = await sock.groupMetadata(chatId);
                            tgGroupName = md?.subject || tgGroupName;
                            if (Array.isArray(md?.participants)) tgMemberCount = md.participants.length;
                        } catch {}
                        const senderLabel = await formatUserLabel(sock, senderId, { chatId, message }).catch(() => null);
                        await require('./lib/telegramControl').notifyNewGroupJoined({
                            jid: chatId, name: tgGroupName, memberCount: tgMemberCount,
                            addedByName: senderLabel?.name || message.pushName || '',
                            addedByLink: senderLabel?.name ? (senderLabel?.link || '') : '',
                            active: false, decided: groupAccess.hasDecision(chatId),
                            source: 'inactive-trigger', slot: sock?.__mahiruSlot
                        });
                    } catch (tgTriggerError) {
                        console.warn('[GROUP ACCESS] Telegram pending-group notice failed:', tgTriggerError?.message || tgTriggerError);
                    }

                    // প্রথম Command বা Mahiru Mention-এ Owner-কে একবারই follow-up notice পাঠাও।
                    if (!groupAccess.hasTriggerNoticeSent(chatId) &&
                        !groupActivationTriggerNoticeInFlight.has(chatId)) {
                        const ownerJid = getOwnerInbox(sock);
                        if (ownerJid) {
                            groupActivationTriggerNoticeInFlight.add(chatId);
                            try {
                                const groupNoticeLib = require('./lib/groupNotice');
                                const resolvedName = await groupNoticeLib.resolveGroupName(sock, chatId, '', { attempts: 3 });
                                const groupName = resolvedName.name;
                                const senderInfo = await formatUserLabel(sock, senderId, { chatId, message }).catch(() => null);
                                const senderName = senderInfo ? senderInfo.tag : (message.pushName || 'Unknown');
                                const triggerLabel = isBotMentioned ? 'Mahiru-কে Mention' : 'Command';
                                const notice = await groupNoticeLib.sendGroupNoticeCard(sock, ownerJid, {
                                    groupId: chatId, groupName, adderTag: senderName,
                                    ownerTag: OWNER_CONTACT_TAG, timeText: formatDhaka(),
                                    active: false, decided: groupAccess.hasDecision(chatId),
                                    mentions: senderInfo?.mentions || [],
                                    resultLine: `⚡ কারণ: ${triggerLabel} — button চাপুন, বা এই নোটিশে Reply করে *Active* / *Deactive* / *Delete* লিখুন।`,
                                });
                                if (notice?.key?.id) groupAccess.setPendingReply(notice.key.id, chatId, {
                                    chatId: ownerJid, groupName, adderTag: senderName,
                                    ownerTag: OWNER_CONTACT_TAG, timeText: formatDhaka(),
                                    mentions: senderInfo?.mentions || [],
                                });
                                groupAccess.markTriggerNoticeSent(chatId);
                                console.log('[GROUP ACCESS] Owner activation reminder sent:', chatId);
                            } catch (noticeError) {
                                console.error('[GROUP ACCESS] Owner activation reminder failed:', noticeError?.message || noticeError);
                            } finally {
                                groupActivationTriggerNoticeInFlight.delete(chatId);
                            }
                        } else {
                            console.error('[GROUP ACCESS] Cannot send activation reminder: owner inbox unavailable.');
                        }
                    }
                }
                return;
            }
        }


        // Owner/sudo banned list-e thakleo bad (Msk 2026-12-17).
        if (!senderIsOwnerOrSudo && isBanned(senderId) && !userMessage.startsWith('.unban') && !/^\.mode(?:\s|$)/i.test(userMessage)) {
            if (Math.random() < 0.1) {
                await sock.sendMessage(chatId, {
                    text: '❌ You are banned from using the bot. Contact an admin to get unbanned.',
                    ...channelInfo
                });
            }
            return;
        }

        // WhatsApp proof report-e reply -> answer buyer-er kache
        // (Msk 2026-12-16). Report mapping thaklei, owner-er nijer
        // reply-i jabe, onno karo message-e na.
        if (message.key.fromMe && rawText) {
            try { if (await shopReportReplyHandle(sock, chatId, message, rawText)) return; }
            catch (e) { console.error('[SHOP] report reply failed:', e?.message || e); }
        }

        // Catalog number select FIRST (Msk 2026-12-16 live fail:
        // trigger-e catalog ashe, '1' dile reply nai): pending
        // selection thakle number-ta shop-er, menu/stepFlow/owner/
        // tic-tac-toe keu age kheye felte parbe na.
        if (/^\d{1,2}$/.test(String(rawText || '').trim())) {
            try {
                if (require('./lib/shop').getPendingSel(senderId, chatId, senderIdentityCandidates)) {
                    if (await shopAutoHandle(sock, chatId, message, senderId, rawText, senderIdentityCandidates)) return;
                }
            } catch (e) { console.error('[SHOP] select handle failed:', e?.message || e); }
        }

        // Payment proof FIRST (Msk 2026-12-16: WhatsApp report ashe
        // na): pending order thakle proof media/text owner-agent,
        // PM blocker, takeover, chatbot-er agei dhora porbe, report
        // WhatsApp inbox + Telegram-e jabe.
        if (!String(rawText || '').trim().startsWith('.')) {
            try {
                // Order-card tap (Copy/Cancel/Payment Done) owner-agent
                // ar AI-er AGEI shop-e jabe; self-chat fromMe tap-o
                // ekhane dhora porbe (Msk 2026-12-27 screenshot).
                const orderTapText = require('./commands/shop').isOrderButtonTap(rawText)
                    ? rawText : tapDisplayText;
                if (require('./commands/shop').isCatalogSelectTap(rawText)) {
                    if (await shopAutoHandle(sock, chatId, message, senderId, rawText, senderIdentityCandidates)) return;
                } else if (require('./commands/shop').isOrderButtonTap(orderTapText)) {
                    if (await shopAutoHandle(sock, chatId, message, senderId, orderTapText, senderIdentityCandidates)) return;
                } else if (!message.key.fromMe &&
                    require('./lib/shop').findPendingOrderByBuyer(senderId, senderIdentityCandidates, chatId)) {
                    if (await shopProofHandle(sock, chatId, message, senderId, rawText, senderIdentityCandidates)) return;
                }
            } catch (e) { console.error('[SHOP] proof handle failed:', e?.message || e); }
        }

        // Tic-Tac-Toe moves
        if (/^[1-9]$/.test(userMessage) || userMessage === 'surrender') {
            // Game na thakle fall-through: Catalog number select (1-9) jeno atke na jay
            if (await handleTicTacToeMove(sock, chatId, senderId, userMessage)) return;
        }
        if (!message.key.fromMe) incrementMessageCount(chatId, senderId);

        // Moderation checks
        if (isGroup) {
            if (userMessage) {
                await handleBadwordDetection(sock, chatId, message, userMessage, senderId);
            }
            if (!require('./lib/telegramExtra').isLinkWhitelisted(userMessage)) {
                await Antilink(message, sock);
            }
            // 5 group features: duplicate / anti-spam / watermark
            if (await groupFeatures5.onGroupMessage(sock, chatId, message, userMessage, senderId,
                { isOwnerOrSudo: senderIsOwnerOrSudo })) return;
        }

        // PM blocker: allow .mode to reach its Owner/Sudo authorization gate.
        // Owner/sudo bad (Msk 2026-12-17): age shudhu sudo bad chilo,
        // owner inbox-e message dile PM blocker block kore dito.
        if (!isGroup && !message.key.fromMe && !senderIsOwnerOrSudo && !/^\.mode(?:\s|$)/i.test(userMessage)) {
            try {
                const pmState = readPmBlockerState();
                if (botToggle(sock, 'pmblocker', pmState.enabled)) {
                    console.log('[MAHIRU AI] Skipped: PM Blocker ON — inbox AI reply bondho, .pmblocker off dile cholbe');
                    const ownPmMsg = sock?.__mahiruBotKind === 'sub' && sock.__mahiruSlot
                        ? subSettings.getSlotValue(sock.__mahiruSlot, 'pmblockerMessage') : null;
                    await sock.sendMessage(chatId, {
                        text: ownPmMsg || (sock?.__mahiruBotKind === 'sub'
                            ? '⚠️ ব্যক্তিগত মেসেজ বন্ধ রয়েছে!\nএই বটকে ইনবক্সে মেসেজ পাঠানো যাবে না। শুধু গ্রুপে মালিকের সঙ্গে যোগাযোগ করুন।'
                            : pmState.message) || 'Private messages are blocked. Please contact the owner in groups only.'
                    });
                    await new Promise(r => setTimeout(r, 1500));
                    try {
                        await sock.updateBlockStatus(chatId, 'block');
                    } catch (e) { }
                    return;
                }
            } catch (e) { }
        }

        // Step-by-step command format (Msk 2026-12-15): multi-input
        // command khali dile dhap-e dhap-e jiggesh, ekta message =
        // ekta dhap. Shesh-e purano ek-line command synthetic dispatch
        // hoy — niche private/role/system gate sob abar check hoy.
        try {
            const stepFlow = require('./lib/stepFlow');
            if (userMessage.startsWith('.')) {
                const found = stepFlow.findFlow(rawText, message);
                if (found && (!found.flow.groupOnly || isGroup)) {
                    if (!isPublic && !isOwnerOrSudoCheck) return; // private: chup
                    let allowed = true;
                    if (found.flow.role === 'owner')
                        allowed = Boolean(message.key.fromMe || senderIsOwnerOrSudo);
                    else if (found.flow.role === 'admin' && !message.key.fromMe && !senderIsOwnerOrSudo)
                        allowed = Boolean((await isAdmin(sock, chatId, senderId)).isSenderAdmin);
                    if (!allowed) {
                        await sock.sendMessage(chatId, { text: found.flow.role === 'owner'
                            ? '🔒 এই কমান্ডটি শুধু Bot Owner বা Sudo ব্যবহার করতে পারবেন।'
                            : '🔒 এই setting শুধু Group Admin / Owner বদলাইতে পারবে।' }, { quoted: message });
                        return;
                    }
                    const ctxInfo = unwrappedMessage?.extendedTextMessage?.contextInfo || null;
                    const q = stepFlow.start(chatId, senderId, found.flow, found.match, ctxInfo);
                    await sock.sendMessage(chatId, { text: q }, { quoted: message });
                    return;
                }
                stepFlow.cancelPending(chatId, senderId); // notun command = ager flow bad
            } else if (stepFlow.hasPending(chatId, senderId)) {
                if (!isPublic && !isOwnerOrSudoCheck) return; // private: chup
                const r = stepFlow.answer(chatId, senderId, rawText);
                if (r?.reply) {
                    await sock.sendMessage(chatId, { text: r.reply }, { quoted: message });
                    return;
                }
                if (r?.done) {
                    rawText = r.done;
                    userMessage = r.done.toLowerCase().trim();
                    if (r.contextInfo) {
                        message.message = { extendedTextMessage:
                            { text: r.done, contextInfo: r.contextInfo } };
                        unwrappedMessage = message.message;
                    }
                    // fall through: synthetic command dispatch hobe
                }
            }
        } catch (e) { console.warn('[STEPFLOW]', e.message); }

        // Handle normal messages
        if (!userMessage.startsWith('.')) {
            if (botToggle(sock, 'autotyping', isAutotypingEnabled())) await handleAutotypingForMessage(sock, chatId, rawText || userMessage, true);

            if (isGroup) {
                await handleTagDetection(sock, chatId, message, senderId);
                await handleMentionDetection(sock, chatId, message);
            }

            // Catalog trigger/select owner-agent-er AGE (Msk live
            // 2026-12-16 6:33 PM: owner nije "Ryze paid file lagbe"
            // likhle fromMe gate + owner-agent bridge-e atke catalog
            // ashe nai). Inbox only, group silent ager motoi;
            // proof-first hook uporei ache, ekhane trigger/select.
            if (!isGroup && rawText && !String(rawText).trim().startsWith('.')) {
                try {
                    const shopLib = require('./lib/shop');
                    if (shopLib.matchTrigger(rawText) ||
                        (/^\d{1,2}$/.test(String(rawText).trim()) &&
                         shopLib.getPendingSel(senderId, chatId, senderIdentityCandidates))) {
                        if (await shopAutoHandle(sock, chatId, message, senderId, rawText, senderIdentityCandidates)) return;
                    }
                } catch (e) { console.error('[SHOP] trigger handle failed:', e?.message || e); }
            }

            // Reference v1.0.3 owner-agent bridge: recognize natural-language owner tasks
            // without replacing Mahiru's existing chatbot flow.
            if (!isGroup && sock?.__mahiruBotKind !== 'sub') {
                try {
                    const configuredOwner = message.key.fromMe ||
                        await isOwnerOrSudo.isBotOwner(senderId, sock, chatId, message);
                    if (configuredOwner) {
                        const ownerResult = await handleOwnerCommand({
                            sock,
                            chatId,
                            senderId,
                            ownerJid: getOwnerInbox(sock) || senderId,
                            text: rawText || userMessage,
                            isOwner: true,
                            isSuperOwner: Boolean(configuredOwner),
                            isVoiceInput: inputResponseMode === 'voice',
                            forceTryAI: false
                        });
                        if (ownerResult?.handled && ownerResult.reply) {
                            await sock.sendMessage(chatId, { text: ownerResult.reply }, { quoted: message });
                            notifyAiReplyToTelegram(sock, chatId, { senderName: message.pushName || '', userText: rawText || userMessage, replyText: ownerResult.reply });
                            return;
                        }
                    }
                } catch (ownerAgentError) {
                    console.error('[OWNER AGENT] Message handling failed:', ownerAgentError?.message || ownerAgentError);
                }
            }

            // Manual human takeover suppresses automatic AI replies in this private inbox.
            if (!isGroup && !message.key.fromMe && takeoverControl.isEnabled(chatId)) { console.log('[MAHIRU AI] Skipped: এই inbox-এ human takeover ON — .takeover off দিলে AI reply চালু হবে'); return; }

            // Mahiru AI access control remains the fallback for ordinary conversations.
            if (!isPublic && !isOwnerOrSudoCheck && !isGroup) {
                console.log('[MAHIRU AI] Skipped: Inbox Mode private — AI reply hobe na');
            }
            // Catalog trigger (Msk 2026-12-15): paid/bypass file likhlei
            // .catalog charai catalog, number bollei order — AI reply na.
            try { if (await shopAutoHandle(sock, chatId, message, senderId, rawText || userMessage, senderIdentityCandidates)) return; }
            catch (e) { console.error('[SHOP] auto handle failed:', e?.message || e); }
            if (!isGroup && !message.key.fromMe) {
                try { const f12 = require('./lib/features1215'); const note = f12.shouldNotifyNote(senderId);
                    if (note) await require('./lib/telegramControl').sendTelegramNotice(f12.noteCardText(note, rawText || userMessage), null, { sock, force: true }); } catch {}
            }
            if ((isPublic || isOwnerOrSudoCheck) && botToggle(sock, 'chatbot', true)) {
                await handleChatbotResponse(
                    sock,
                    chatId,
                    message,
                    rawText || userMessage,
                    senderId,
                    inputResponseMode
                );
            }

            return;
        }

        // Private mode access restriction. Rules VIEW (.rules with no
        // args, like the welcome RULES button handled above) is exempt:
        // every user may read the rules even in private mode. Editing
        // (.rules set/reset/delete) is not exempt and stays admin-only.
        const isLocalGroupFeatureCommand = isGroup &&
            /^\.(?:chatbot|gai|iai|antilink|antitag|antibadword|welcome|goodbye)\s+(?:on|off|toggle)\s*$/i.test(rawText || '');
        const isRulesViewCommand = /^\.rules\s*$/i.test(userMessage);
        if (!isPublic && !isOwnerOrSudoCheck && !isLocalGroupFeatureCommand && !isRulesViewCommand && !/^\.mode(?:\s|$)/i.test(userMessage)) {
            return;
        }

        const adminCommands = ['.mute', '.unmute', '.ban', '.unban', '.promote', '.demote', '.kick', '.tagall', '.tagnotadmin', '.hidetag', '.antilink', '.antitag', '.setgdesc', '.setgname', '.setgpp'];
        const isAdminCommand = adminCommands.some(cmd => userMessage.startsWith(cmd));

        const ownerCommands = ['.voicestudio', '.watch', '.cmd', '.cmdstats', '.topcmd', '.botstats', '.takeover', '.tk', '.fx', '.fix', '.recover', '.maint', '.reload', '.clean', '.deepclean', '.block', '.unblock', '.addowner', '.grant', '.giveaccess', '.delowner', '.rmowner', '.revokeaccess', '.takeaccess', '.ownerlist', '.owners', '.lockdown', '.unlockdown', '.owneralert', '.setpin', '.pin', '.lockpin', '.brand', '.dcmd', '.trigger', '.firewall', '.fw', '.styleinfo', '.stylereset', '.orule', '.guard', '.resetapi', '.research', '.ownerpref', '.ownerrule', '.syshealth', '.callblock', '.sch', '.schedule', '.remind', '.tasks', '.broadcast', '.mode', '.autostatus', '.antidelete', '.antiedit', '.cleartmp', '.setpp', '.clearsession', '.pairmode', '.areact', '.autoreact', '.autotyping', '.autoread', '.pmblocker', '.gact', '.gdeact', '.gdelete', '.subbot', '.fban', '.unfban', '.fbanlist'];
        const isOwnerCommand = ownerCommands.some(cmd => userMessage.startsWith(cmd));

        let isSenderAdmin = false;
        let isBotAdmin = false;

        if (isGroup && isAdminCommand && !isLocalGroupFeatureCommand) {
            const adminStatus = await isAdmin(sock, chatId, senderId);
            isSenderAdmin = adminStatus.isSenderAdmin;
            isBotAdmin = adminStatus.isBotAdmin;

            if (!isBotAdmin) {
                await sock.sendMessage(chatId, {
                    text: 'Please make the bot an admin to use admin commands.',
                    ...channelInfo
                }, { quoted: message });
                return;
            }

            if (
                userMessage.startsWith('.mute') ||
                userMessage === '.unmute' ||
                userMessage.startsWith('.ban') ||
                userMessage.startsWith('.unban') ||
                userMessage.startsWith('.promote') ||
                userMessage.startsWith('.demote')
            ) {
                if (!isSenderAdmin && !message.key.fromMe) {
                    await sock.sendMessage(chatId, {
                        text: 'Sorry, only group admins can use this command.',
                        ...channelInfo
                    }, { quoted: message });
                    return;
                }
            }
        }

        if (isOwnerCommand) {
            if (!message.key.fromMe && !senderIsOwnerOrSudo) {
                await isOwnerOrSudo.reportUnauthorizedAttempt?.(sock, {
                    senderId,
                    chatId,
                    command: rawText,
                    pushName: message.pushName || '',
                    reason: 'Owner/Sudo only command'
                });
                await sock.sendMessage(chatId, {
                    text: '🔒 এই কমান্ডটি শুধু Bot Owner বা Sudo ব্যবহার করতে পারবেন।'
                }, { quoted: message });
                return;
            }
        }

        if (userMessage.startsWith('.')) {
            const commandName = userMessage.trim().split(/\s+/)[0];
            // Full isolation: main-er group-command-off/night/cooldown/
            // cmd-off sub-bot-e apply hobe na.
            const isSubSock = sock?.__mahiruBotKind === 'sub';
            try {
                const tgExtra = require('./lib/telegramExtra');
                if (!isSubSock && !message.key.fromMe && !senderIsOwnerOrSudo && commandName !== '.rules') {
                    if (isGroup && tgExtra.isGroupCommandOff(chatId, commandName)) {
                        await sock.sendMessage(chatId, { text: `⛔ এই group-এ ${commandName} command OFF আছে.` }, { quoted: message });
                        return;
                    }
                    if (tgExtra.isNightNow()) {
                        global.__mahiruNightAt = global.__mahiruNightAt || {};
                        if (Date.now() - (global.__mahiruNightAt[chatId] || 0) > 10 * 60 * 1000) {
                            global.__mahiruNightAt[chatId] = Date.now();
                            await sock.sendMessage(chatId, { text: '🌙 Night Mode ON আছে, এখন command বন্ধ. Sokale আবার try করো.' }, { quoted: message });
                        }
                        return;
                    }
                    const cd = tgExtra.getCooldown();
                    if (cd.enabled) {
                        global.__mahiruCooldownAt = global.__mahiruCooldownAt || {};
                        const last = global.__mahiruCooldownAt[senderId] || 0;
                        if (Date.now() - last < cd.seconds * 1000) {
                            await sock.sendMessage(chatId, { text: `⏱️ একটু wait করো, ${cd.seconds} second cooldown আছে.` }, { quoted: message });
                            return;
                        }
                        global.__mahiruCooldownAt[senderId] = Date.now();
                    }
                }
            } catch {}
            const blockState = isSubSock ? { blocked: false } : systemControl.isCommandBlocked(commandName, isGroup);
            if (blockState.blocked) {
                await sock.sendMessage(chatId, {
                    text: '⛔ এই কমান্ডটি Owner-এর System Control থেকে সাময়িকভাবে বন্ধ রাখা হয়েছে।'
                }, { quoted: message });
                return;
            }
        }

        let commandExecuted = false;

        // Full isolation (Msk 2026-12-14 21:45): sub-bot-e per-bot
        // toggle command (.anticall/.pmblocker/.autoread/.autotyping/
        // .autostatus/.chatbot) nijer settings-ei kaj korbe — global
        // file-e likhle main bot bodle jeto. Group-e .chatbot on/off
        // group-feature case-ei thakbe (scoped group setting).
        if (sock?.__mahiruBotKind === 'sub' && sock.__mahiruSlot) {
            const tm = /^\.(anticall|pmblocker|autoread|autotyping|autostatus|chatbot|gai|iai)(?:\s+(.*))?$/i.exec(String(rawText || '').trim());
            const groupChatbotFeature = isGroup && /^(?:chatbot|gai|iai)$/i.test(tm?.[1] || '') && /^(?:on|off|toggle)$/i.test((tm?.[2] || '').trim());
            if (tm && !groupChatbotFeature) {
                const key = /^(?:chatbot|gai|iai)$/i.test(tm[1]) ? 'chatbot' : tm[1].toLowerCase();
                const arg = String(tm[2] || '').trim();
                const subArg = (arg.split(/\s+/)[0] || '').toLowerCase();
                const labels = { anticall: 'কল নিয়ন্ত্রণ', pmblocker: 'ব্যক্তিগত মেসেজ নিয়ন্ত্রণ', autoread: 'স্বয়ংক্রিয় মেসেজ পড়া', autotyping: 'টাইপিং ইন্ডিকেটর', autostatus: 'স্বয়ংক্রিয় স্ট্যাটাস দেখা', chatbot: 'Chatbot (AI Reply)' };
                if (!message.key.fromMe && !senderIsOwnerOrSudo) {
                    await sock.sendMessage(chatId, { text: '🔒 এই কমান্ডটি শুধু Bot-এর মালিক বা Sudo ব্যবহার করতে পারবে।' }, { quoted: message });
                    return;
                }
                const cur = subSettings.toggleState(sock.__mahiruSlot, key);
                const reply = (text) => sock.sendMessage(chatId, { text, ...channelInfo }, { quoted: message });
                if (key === 'pmblocker' && subArg === 'setmsg') {
                    const msg = arg.replace(/^setmsg\s*/i, '').trim();
                    if (!msg) { await reply('ব্যবহার: .pmblocker setmsg <বার্তা>'); return; }
                    subSettings.setSlotValue(sock.__mahiruSlot, 'pmblockerMessage', msg);
                    await reply('সতর্কবার্তা আপডেট হয়েছে।');
                    return;
                }
                if (key === 'autostatus' && subArg === 'react') {
                    const reactArg = (arg.split(/\s+/)[1] || '').toLowerCase();
                    if (reactArg !== 'on' && reactArg !== 'off') { await reply('ব্যবহার: .autostatus react on/off'); return; }
                    subSettings.setToggle(sock.__mahiruSlot, 'autostatusReact', reactArg === 'on');
                    await reply(`💫 স্ট্যাটাসে রিঅ্যাকশন ${reactArg === 'on' ? 'চালু' : 'বন্ধ'} হয়েছে!`);
                    return;
                }
                if (!subArg || subArg === 'status') {
                    const extra = key === 'autostatus'
                        ? `\n💫 *স্ট্যাটাসে রিঅ্যাকশন:* ${subSettings.toggleState(sock.__mahiruSlot, 'autostatusReact') ? 'চালু' : 'বন্ধ'}`
                        : key === 'pmblocker'
                            ? `\nবার্তা: ${subSettings.getSlotValue(sock.__mahiruSlot, 'pmblockerMessage') || '⚠️ ব্যক্তিগত মেসেজ বন্ধ রয়েছে!'}`
                            : '';
                    await reply(`*${labels[key]}* বর্তমানে *${cur ? 'চালু' : 'বন্ধ'}*।${extra}\n\n.${key} on — চালু\n.${key} off — বন্ধ`);
                    return;
                }
                const enable = subArg === 'toggle' ? !cur
                    : ['on', 'enable', 'onall'].includes(subArg) ? true
                    : ['off', 'disable', 'offall'].includes(subArg) ? false : null;
                if (enable === null) { await reply(`ব্যবহার: .${key} on/off/status`); return; }
                subSettings.setToggle(sock.__mahiruSlot, key, enable);
                await reply(`✅ *${labels[key]}* ${enable ? 'চালু' : 'বন্ধ'} করা হয়েছে।`);
                return;
            }
        }

        switch (true) {
            case /^\.prefix(?:\s|$)/i.test(rawText.trim()): {
                // Main-e Bot Owner/Sudo, sub-e shudhu sub-owner
                // (paired number/fromMe) prefix bodlate parbe.
                const isSubSock = sock?.__mahiruBotKind === 'sub';
                const canChange = Boolean(message.key.fromMe) || (isSubSock
                    ? require('./lib/subSudo').isSubBotOwnerSender(sock, message, senderId)
                    : senderIsOwnerOrSudo);
                const arg = rawText.trim().split(/\s+/).slice(1).join(' ');
                await require('./commands/prefix')(sock, chatId, message, arg, canChange);
                commandExecuted = true;
                break;
            }
            case /^(?:\.takeover|\.tk)(?:\s|$)/i.test(rawText.trim()): {
                const botOwner = message.key.fromMe || await isOwnerOrSudo.isBotOwner(senderId, sock, chatId, message);
                await takeoverControl.handleTakeoverCommand(
                    sock, chatId, message,
                    rawText.trim().split(/\s+/).slice(1).join(' '),
                    Boolean(botOwner)
                );
                commandExecuted = true;
                break;
            }
            case /^(?:\.fx|\.fix|\.recover)(?:\s|$)/i.test(rawText.trim()): {
                const botOwner = message.key.fromMe || await isOwnerOrSudo.isBotOwner(senderId, sock, chatId, message);
                if (!botOwner) {
                    await sock.sendMessage(chatId, { text: '🔒 এই recovery command শুধু মূল Bot Owner ব্যবহার করতে পারবেন।' }, { quoted: message });
                } else {
                    await handleSelfHealerCommand(sock, chatId, message, 'verify');
                }
                commandExecuted = true;
                break;
            }
            case /^\.maint(?:\s|$)/i.test(rawText.trim()): {
                const botOwner = message.key.fromMe || await isOwnerOrSudo.isBotOwner(senderId, sock, chatId, message);
                if (!botOwner) {
                    await sock.sendMessage(chatId, { text: '🔒 Maintenance panel শুধু মূল Bot Owner ব্যবহার করতে পারবেন।' }, { quoted: message });
                } else {
                    await handleSelfHealerCommand(sock, chatId, message, '');
                }
                commandExecuted = true;
                break;
            }
            case /^\.reload(?:\s|$)/i.test(rawText.trim()): {
                const botOwner = message.key.fromMe || await isOwnerOrSudo.isBotOwner(senderId, sock, chatId, message);
                if (!botOwner) {
                    await sock.sendMessage(chatId, { text: '🔒 Reload command শুধু মূল Bot Owner ব্যবহার করতে পারবেন।' }, { quoted: message });
                } else {
                    const handled = await handleOwnerDotCommand(sock, chatId, message, 'ai', 'reload');
                    if (!handled) await sock.sendMessage(chatId, { text: 'AI provider reload করা যায়নি।' }, { quoted: message });
                }
                commandExecuted = true;
                break;
            }
            case userMessage === '.cmdstats' || userMessage === '.topcmd' || userMessage === '.botstats': {
                const top = [...commandUsage.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
                const report = top.length
                    ? top.map(([name, count], index) => `${index + 1}. .${name} — ${count}`).join('\n')
                    : 'এখনো কোনো কমান্ড ব্যবহারের তথ্য নেই।';
                await sock.sendMessage(chatId, {
                    text: `📊 *MAHIRU COMMAND STATS*\n\n${report}\n\nনোট: বট Restart হলে এই session-এর count reset হবে।`
                }, { quoted: message });
                commandExecuted = true;
                break;
            }
            case userMessage === '.clean' || userMessage.startsWith('.clean ') || userMessage === '.deepclean' || userMessage.startsWith('.deepclean '): {
                const configuredOwner = message.key.fromMe || await isOwnerOrSudo.isBotOwner(senderId, sock, chatId, message);
                if (!configuredOwner) {
                    await sock.sendMessage(chatId, { text: '🔒 এই কমান্ডটি শুধু Bot Owner ব্যবহার করতে পারবেন।' }, { quoted: message });
                    commandExecuted = true;
                    break;
                }
                const parts = rawText.trim().split(/\s+/);
                const handled = await handleOwnerDotCommand(sock, chatId, message, parts[0].slice(1), parts.slice(1).join(' '));
                if (!handled) await sock.sendMessage(chatId, { text: 'এই cleanup action বর্তমানে উপলব্ধ নয়।' }, { quoted: message });
                commandExecuted = true;
                break;
            }
            case userMessage === '.block' || userMessage.startsWith('.block ') || userMessage === '.unblock' || userMessage.startsWith('.unblock '): {
                const configuredOwner = message.key.fromMe || await isOwnerOrSudo.isBotOwner(senderId, sock, chatId, message);
                if (!configuredOwner) {
                    await sock.sendMessage(chatId, { text: '🔒 এই কমান্ডটি শুধু Bot Owner ব্যবহার করতে পারবেন।' }, { quoted: message });
                    commandExecuted = true;
                    break;
                }
                const action = userMessage.startsWith('.unblock') ? 'unblock' : 'block';
                const context = unwrappedMessage?.extendedTextMessage?.contextInfo || {};
                const mentioned = Array.isArray(context.mentionedJid) ? context.mentionedJid[0] : '';
                const quotedParticipant = context.participant || '';
                const supplied = rawText.trim().split(/\s+/)[1] || '';
                const suppliedPhone = supplied.includes('@') ? '' : require('./lib/phoneNumber').normalizeWhatsAppNumber(supplied);
                const target = mentioned || quotedParticipant || (supplied.includes('@') ? supplied : (suppliedPhone ? suppliedPhone + '@s.whatsapp.net' : ''));
                if (!target || target.endsWith('@g.us') || target === sock.user?.id || target === senderId) {
                    await sock.sendMessage(chatId, { text: `ব্যবহার: .${action} <নম্বর/@mention> অথবা মেসেজে reply দিয়ে .${action}` }, { quoted: message });
                } else {
                    await sock.updateBlockStatus(target, action);
                    const targetLabel = await formatUserLabel(sock, target, { chatId }).catch(() => null);
                    await sock.sendMessage(chatId, { text: `${action === 'block' ? '🚫 Block' : '✅ Unblock'} সফল হয়েছে।\nTarget: ${targetLabel?.tag || 'একজন member'}`, ...(targetLabel?.mentions?.length ? { mentions: targetLabel.mentions } : {}) }, { quoted: message });
                }
                commandExecuted = true;
                break;
            }
            case /^(?:\.addowner|\.grant|\.giveaccess|\.delowner|\.rmowner|\.revokeaccess|\.takeaccess|\.ownerlist|\.owners|\.lockdown|\.unlockdown|\.owneralert)(?:\s|$)/i.test(rawText.trim()): {
                const botOwner = message.key.fromMe || await isOwnerOrSudo.isBotOwner(senderId, sock, chatId, message);
                if (!botOwner) {
                    await sock.sendMessage(chatId, { text: '🔒 এই Dynamic Owner কন্ট্রোল শুধু মূল Bot Owner ব্যবহার করতে পারবেন।' }, { quoted: message });
                    commandExecuted = true;
                    break;
                }
                const [command, ...args] = rawText.trim().split(/\s+/);
                const cmd = command.toLowerCase();
                const action = ['.addowner', '.grant', '.giveaccess'].includes(cmd) ? 'grant_owner'
                    : ['.delowner', '.rmowner', '.revokeaccess', '.takeaccess'].includes(cmd) ? 'revoke_owner'
                    : (['.lockdown', '.unlockdown'].includes(cmd) && (args[0] || '').toLowerCase() !== 'status') ? 'lockdown' : '';
                if (action) {
                    const gate = privacyFirewall.checkSensitiveActionGate({
                        isSuperOwner: true,
                        actorId: senderId,
                        actionName: action
                    });
                    if (!gate.allowed) {
                        await sock.sendMessage(chatId, { text: gate.message || '🔐 PIN verification প্রয়োজন।' }, { quoted: message });
                        commandExecuted = true;
                        break;
                    }
                }
                if (['.ownerlist', '.owners'].includes(cmd)) {
                    await sock.sendMessage(chatId, { text: dynamicOwners.formatDynamicOwnersList() }, { quoted: message });
                } else if (cmd === '.owneralert') {
                    let mode = (args[0] || 'status').toLowerCase();
                    if (mode === 'toggle') mode = dynamicOwners.isOwnerAlertEnabled() ? 'off' : 'on';
                    if (mode === 'on' || mode === 'off') {
                        const saved = dynamicOwners.setOwnerAlerts(mode === 'on');
                        await sock.sendMessage(chatId, { text: saved ? '🛡️ Owner security alerts ' + mode.toUpperCase() + ' করা হয়েছে।' : '❌ Alert setting save করা যায়নি।' }, { quoted: message });
                    } else {
                        await sock.sendMessage(chatId, { text: 'Owner alerts: ' + (dynamicOwners.isOwnerAlertEnabled() ? 'ON' : 'OFF') + '\nব্যবহার: .owneralert on/off' }, { quoted: message });
                    }
                } else if ((cmd === '.lockdown' || cmd === '.unlockdown') && (args[0] || '').toLowerCase() === 'status') {
                    await sock.sendMessage(chatId, { text: dynamicOwners.formatDynamicOwnersList() }, { quoted: message });
                } else if (cmd === '.lockdown' || cmd === '.unlockdown') {
                    const enabled = cmd === '.lockdown';
                    const saved = dynamicOwners.setLockdown(enabled);
                    await sock.sendMessage(chatId, { text: saved ? (enabled ? '🚨 Dynamic Owner lockdown চালু হয়েছে। এখন শুধু মূল Owner-এর অ্যাক্সেস থাকবে।' : '🔓 Dynamic Owner lockdown বন্ধ হয়েছে।') : '❌ Lockdown state save করা যায়নি।' }, { quoted: message });
                } else {
                    const context = unwrappedMessage?.extendedTextMessage?.contextInfo || {};
                    const mentioned = Array.isArray(context.mentionedJid) ? context.mentionedJid[0] : '';
                    const quoted = context.participant || '';
                    const supplied = args[0] || mentioned || quoted;
                    const phone = dynamicOwners.normalizePhone(mentioned || quoted || supplied);
                    if (!phone) {
                        await sock.sendMessage(chatId, { text: 'ব্যবহার: .addowner <ফোন নম্বর> [নাম]\n.delowner <ফোন নম্বর>\n.ownerlist' }, { quoted: message });
                    } else if (['.addowner', '.grant', '.giveaccess'].includes(cmd)) {
                        const name = args.slice(1).join(' ');
                        const result = dynamicOwners.grantDynamicOwner({ phone, name });
                        await sock.sendMessage(chatId, { text: result.ok ? '✅ ' + (name ? '@' + name : 'একজন member') + ' Dynamic Owner হিসেবে যোগ হয়েছে।' : '❌ ' + result.error }, { quoted: message });
                    } else {
                        const result = dynamicOwners.revokeDynamicOwner(phone);
                        await sock.sendMessage(chatId, { text: result.ok ? '🚫 একজন member-এর Dynamic Owner access বাতিল হয়েছে।' : '❌ ' + result.error }, { quoted: message });
                    }
                }
                commandExecuted = true;
                break;
            }
            case /^(?:\.setpin|\.pin|\.lockpin|\.brand|\.dcmd|\.trigger|\.firewall|\.fw|\.styleinfo|\.stylereset|\.orule|\.guard|\.resetapi)(?:\s|$)/i.test(rawText.trim()): {
                const botOwner = message.key.fromMe || await isOwnerOrSudo.isBotOwner(senderId, sock, chatId, message);
                if (!botOwner) {
                    await sock.sendMessage(chatId, { text: '🔒 এই কমান্ডটি শুধু মূল Bot Owner ব্যবহার করতে পারবেন।' }, { quoted: message });
                    commandExecuted = true;
                    break;
                }
                const parts = rawText.trim().split(/\s+/);
                const handled = await handleOwnerDotCommand(sock, chatId, message, parts[0].slice(1), parts.slice(1).join(' '));
                if (!handled) await sock.sendMessage(chatId, { text: 'এই Owner control command বর্তমানে উপলব্ধ নয়।' }, { quoted: message });
                commandExecuted = true;
                break;
            }
            case userMessage === '.syshealth': {
                const health = systemControl.getSystemHealth();
                const queue = systemControl.getQueueStats();
                await sock.sendMessage(chatId, {
                    text: `🧠 *MAHIRU SYSTEM HEALTH*\n\nRAM: ${health.rssMb} MB\nHeap: ${health.heapMb} MB\nHealth: ${health.status}\nQueue: ${queue.activeWorkers}/${queue.maxWorkers} active\nWaiting: ${queue.waitingGlobal}\nProcessed: ${queue.processed}\nTimed out: ${queue.timedOut}\nDropped: ${queue.dropped}`
                }, { quoted: message });
                commandExecuted = true;
                break;
            }
            case userMessage === '.cmd' || userMessage.startsWith('.cmd '): {
                const args = rawText.trim().split(/\s+/).slice(1);
                const action = (args.shift() || '').toLowerCase();
                const scope = ['all', 'group', 'private'].includes((args[args.length - 1] || '').toLowerCase()) ? args.pop().toLowerCase() : 'all';
                if (action === 'list') {
                    const blocked = Object.entries(systemControl.getDisabledCommands());
                    const output = blocked.length ? blocked.map(([cmd, item]) => `${cmd} — ${item.scope}`).join('\n') : 'কোনো কমান্ড বন্ধ নেই।';
                    await sock.sendMessage(chatId, { text: `📋 *DISABLED COMMANDS*\n\n${output}` }, { quoted: message });
                } else if (['off', 'disable', 'block', 'on', 'enable', 'unblock'].includes(action) && args.length) {
                    const enabling = ['on', 'enable', 'unblock'].includes(action);
                    const updated = systemControl.setCommandsState(args, enabling, scope);
                    await sock.sendMessage(chatId, { text: updated.length ? `✅ ${updated.length}টি কমান্ড ${enabling ? 'চালু' : 'বন্ধ'} করা হয়েছে।\nScope: ${scope}\n${updated.join(', ')}` : '⚠️ কোনো পরিবর্তন হয়নি। Protected command বন্ধ করা যায় না অথবা পরিবর্তন প্রয়োজন নেই।' }, { quoted: message });
                } else {
                    await sock.sendMessage(chatId, { text: 'ব্যবহার:\n.cmd off .play [all/group/private]\n.cmd on .play [all/group/private]\n.cmd list' }, { quoted: message });
                }
                commandExecuted = true;
                break;
            }
            case userMessage === '.ownerpref' || userMessage.startsWith('.ownerpref '): {
                const raw = rawText.trim().slice('.ownerpref'.length).trim();
                if (!raw) {
                    const prefs = systemControl.getOwnerPrefs();
                    await sock.sendMessage(chatId, { text: `Owner title: ${prefs.ownerTitle}\nInstruction: ${prefs.ownerCustomInstruction || '(নেই)'}\nব্যবহার: .ownerpref <title> | <instruction>` }, { quoted: message });
                } else {
                    const [ownerTitle, ...instructionParts] = raw.split('|');
                    const prefs = systemControl.setOwnerPrefs({ ownerTitle: ownerTitle.trim(), ownerCustomInstruction: instructionParts.join('|').trim() });
                    await sock.sendMessage(chatId, { text: `✅ Owner preference saved.\nTitle: ${prefs.ownerTitle}` }, { quoted: message });
                }
                commandExecuted = true;
                break;
            }
            case userMessage === '.ownerrule' || userMessage.startsWith('.ownerrule '): {
                const args = rawText.trim().split(/\s+/);
                const action = (args[1] || 'list').toLowerCase();
                const value = args.slice(2).join(' ');
                if (action === 'add' && value) {
                    const item = systemControl.addOwnerRule(value);
                    await sock.sendMessage(chatId, { text: item ? `✅ Rule added: ${item.id}\n${item.rule}` : '❌ Rule যোগ করা যায়নি।' }, { quoted: message });
                } else if (action === 'del' || action === 'remove') {
                    const removed = systemControl.removeOwnerRule(value);
                    await sock.sendMessage(chatId, { text: removed ? '✅ Rule মুছে ফেলা হয়েছে।' : '❌ Rule পাওয়া যায়নি।' }, { quoted: message });
                } else if (action === 'clear') {
                    systemControl.clearOwnerRules();
                    await sock.sendMessage(chatId, { text: '✅ সব Owner rule মুছে ফেলা হয়েছে।' }, { quoted: message });
                } else {
                    const rules = systemControl.getOwnerRules();
                    await sock.sendMessage(chatId, { text: rules.length ? rules.map((item, i) => `${i + 1}. [${item.id}] ${item.rule}`).join('\n') : 'কোনো Owner rule নেই।\nযোগ: .ownerrule add <rule>' }, { quoted: message });
                }
                commandExecuted = true;
                break;
            }
            case userMessage === '.voicestudio' || userMessage.startsWith('.voicestudio '): {
                const args = rawText.trim().split(/\s+/).slice(1);
                const action = (args[0] || 'stats').toLowerCase();
                const voice = require('./lib/neuralVoice');
                if (action === 'provider' && args[1]) {
                    const config = voice.updateVoiceStudioConfig({ providerMode: args[1].toLowerCase() });
                    await sock.sendMessage(chatId, { text: `🎙️ Voice provider: ${config.providerMode}` }, { quoted: message });
                } else if (action === 'mastering' && ['on', 'off'].includes((args[1] || '').toLowerCase())) {
                    const config = voice.updateVoiceStudioConfig({ studioMastering: args[1].toLowerCase() === 'on' });
                    await sock.sendMessage(chatId, { text: `Studio mastering: ${config.studioMastering ? 'ON' : 'OFF'}` }, { quoted: message });
                } else if (action === 'cache' && ['on', 'off'].includes((args[1] || '').toLowerCase())) {
                    const config = voice.updateVoiceStudioConfig({ cacheEnabled: args[1].toLowerCase() === 'on' });
                    await sock.sendMessage(chatId, { text: `Voice cache: ${config.cacheEnabled ? 'ON' : 'OFF'}` }, { quoted: message });
                } else if (action === 'clearcache') {
                    const removed = voice.clearVoiceCache();
                    await sock.sendMessage(chatId, { text: `✅ Voice cache cleared. Files removed: ${removed ?? 'done'}` }, { quoted: message });
                } else {
                    const stats = voice.getVoiceStudioStats();
                    await sock.sendMessage(chatId, {
                        text: `🎙️ *MAHIRU NEURAL VOICE STUDIO*\nProvider: ${stats.config.providerMode}\nMastering: ${stats.config.studioMastering ? 'ON' : 'OFF'}\nCache: ${stats.config.cacheEnabled ? 'ON' : 'OFF'}\nElevenLabs: ${stats.clonedReady ? 'Ready' : 'Not configured'}\nEdge TTS: ${stats.edgeReady ? 'Ready' : 'Unavailable'}\nBackup TTS: ${stats.backupReady ? 'Ready' : 'Unavailable'}\nCached files: ${stats.cachedFiles}\nQueue: ${stats.ffmpegQueueDepth}\n\n.voicestudio provider auto|cloned|gemini|edge|backup|gtts\n.voicestudio mastering on|off\n.voicestudio cache on|off\n.voicestudio clearcache`
                    }, { quoted: message });
                }
                commandExecuted = true;
                break;
            }
            case userMessage === '.research' || userMessage.startsWith('.research '): {
                const query = rawText.trim().slice('.research'.length).trim();
                await handleChatbotCommand(sock, chatId, message, ('research ' + query).trim());
                commandExecuted = true;
                break;
            }
            case userMessage === '.watch' || userMessage.startsWith('.watch '): {
                const args = rawText.trim().split(/\s+/);
                const action = (args[1] || 'list').toLowerCase();
                const browserAgent = require('./lib/browserAgent');
                if (action === 'add' && args[2]) {
                    const result = await browserAgent.addWatchUrl(args[2], args.slice(3).join(' '));
                    await sock.sendMessage(chatId, { text: result.ok ? `✅ Website watch চালু হয়েছে।\nID: ${result.item.id}\n${result.item.url}` : result.error }, { quoted: message });
                } else if (action === 'del' || action === 'remove') {
                    const removed = browserAgent.removeWatchUrl(args[2] || '');
                    await sock.sendMessage(chatId, { text: removed ? '✅ Watch list থেকে সরানো হয়েছে।' : '❌ ID/URL পাওয়া যায়নি।' }, { quoted: message });
                } else {
                    const items = browserAgent.listWatchUrls();
                    await sock.sendMessage(chatId, { text: items.length ? items.map((item, i) => `${i + 1}. [${item.id}] ${item.label}\n${item.url}`).join('\n\n') : 'কোনো Website watch করা হচ্ছে না।\nযোগ: .watch add <URL> [নাম]' }, { quoted: message });
                }
                commandExecuted = true;
                break;
            }
            case userMessage === '.memory' || userMessage.startsWith('.memory '): {
                const args = rawText.trim().split(/\s+/);
                const action = (args[1] || 'stats').toLowerCase();
                const vectorGraph = require('./lib/vectorGraph');
                const memoryKey = `${chatId}:${senderId}`;
                if (action === 'search' && args.length > 2) {
                    const hits = await vectorGraph.searchGraph(memoryKey, args.slice(2).join(' '), 5);
                    await sock.sendMessage(chatId, { text: hits.length ? hits.map((hit, i) => `${i + 1}. ${hit.text}\nScore: ${hit.score}`).join('\n\n') : 'এই চ্যাটে মিলে এমন কোনো স্মৃতি পাওয়া যায়নি।' }, { quoted: message });
                } else if (action === 'clear') {
                    if (isGroup && !senderIsOwnerOrSudoCheck) {
                        await sock.sendMessage(chatId, { text: 'গ্রুপের shared memory মুছতে Owner/Sudo permission লাগবে।' }, { quoted: message });
                    } else {
                        vectorGraph.clearUserGraph(memoryKey);
                        await sock.sendMessage(chatId, { text: '✅ এই চ্যাটের Mahiru memory clear করা হয়েছে।' }, { quoted: message });
                    }
                } else {
                    const stats = vectorGraph.getGraphStats(memoryKey);
                    await sock.sendMessage(chatId, { text: `🧠 *MAHIRU MEMORY*\nMemories: ${stats.currentUserMemories}\nEntities: ${Object.keys(stats.currentUserEntities || {}).length}\nTotal recalls: ${stats.totalRecalls}\nVectorized: ${stats.vectorizedCount}\nCloud sync: ${stats.cloudEnabled ? 'Enabled' : 'Disabled'}\n\n.memory search <text>\n.memory clear` }, { quoted: message });
                }
                commandExecuted = true;
                break;
            }
            case /^(?:\.heal|\.health|\.doc|\.doctor|\.ram|\.bk|\.backup)\b/i.test(rawText.trim()):
                await handleSelfHealerCommand(sock, chatId, message, rawText.trim());
                commandExecuted = true;
                break;
            case userMessage.startsWith('.callblock'):
                await handleCallBlockCommand(sock, chatId, message, rawText.trim().split(/\s+/).slice(1).join(' '));
                commandExecuted = true;
                break;
            case userMessage.startsWith('.sch') || userMessage.startsWith('.schedule') || userMessage.startsWith('.remind') || userMessage === '.tasks' || userMessage.startsWith('.tasks '):
                await scheduler.handleScheduleCommand(sock, chatId, message, rawText.trim().split(/\s+/).slice(1).join(' '));
                commandExecuted = true;
                break;
            // .broadcast (Chunk B): main nijer group, sub shudhu
            // nijer group — handler socket-er participating list-i
            // use kore, owner/sudo gate shoho.
            case userMessage === '.broadcast' || userMessage.startsWith('.broadcast '):
                await require('./commands/broadcast').handleBroadcastCommand(
                    sock, chatId, message, rawText.trim().split(/\s+/).slice(1).join(' '));
                commandExecuted = true;
                break;
            case userMessage === '.github' || userMessage === '.git':
                await githubCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            // Group-local feature switches: .chatbot off, .antilink on, etc.
            case isGroup && /^\.(?:chatbot|gai|iai|antilink|antitag|antibadword|welcome|goodbye)\s+(?:on|off|toggle)\s*$/i.test(rawText || ''): {
                const parts = String(rawText || '').trim().split(/\s+/);
                const featureName = parts[0].slice(1).toLowerCase();
                const action = (parts[1] || '').toLowerCase();

                let allowed = Boolean(message.key.fromMe || senderIsOwnerOrSudo);
                if (!allowed) {
                    try {
                        const adminStatus = await isAdmin(sock, chatId, senderId);
                        allowed = Boolean(adminStatus.isSenderAdmin);
                    } catch (adminError) {
                        console.error('[GROUP FEATURE] Admin check failed:', adminError.message);
                    }
                }

                if (!allowed) {
                    await sock.sendMessage(chatId, {
                        text: '❌ এই সেটিং ON/OFF করতে শুধু গ্রুপ Admin বা Bot Owner পারবে।'
                    }, { quoted: message });
                    commandExecuted = true;
                    break;
                }

                try {
                    const enable = action === 'toggle'
                        ? !getGroupFeatureState(chatId, featureName)
                        : action === 'on';
                    const result = setGroupFeature(chatId, featureName, enable);
                    console.log(`[GROUP FEATURE] ${featureName} ${enable ? 'on' : 'off'} in ${chatId}: ok=${result.ok}`);
                    if (!result.ok) throw new Error('এই Feature সমর্থিত নয়।');
                    const labels = {
                        chatbot: 'Chatbot',
                        gai: 'Chatbot',
                        iai: 'Chatbot',
                        antilink: 'AntiLink',
                        antitag: 'AntiTag',
                        antibadword: 'AntiBadword',
                        welcome: 'Welcome',
                        goodbye: 'Goodbye'
                    };
                    await sock.sendMessage(chatId, {
                        text: '✅ *' + (labels[featureName] || featureName) + ' ' + (enable ? 'ON' : 'OFF') + ' করা হয়েছে।*\n📛 Group: ' + chatId
                    }, { quoted: message });
                } catch (featureError) {
                    console.error('[GROUP FEATURE] Update failed:', featureError);
                    await sock.sendMessage(chatId, {
                        text: '❌ সেটিং পরিবর্তন করা যায়নি: ' + featureError.message
                    }, { quoted: message });
                }
                commandExecuted = true;
                break;
            }
            case !isGroup && /^\.(?:chatbot|gai|iai|antilink|antitag|antibadword|welcome|goodbye|gset)\s+/i.test(rawText || ''): {
                const configuredOwner = message.key.fromMe ||
                    await isOwnerOrSudo.isBotOwner(senderId, sock, chatId, message);
                if (!configuredOwner) {
                    await sock.sendMessage(chatId, { text: '❌ শুধু Bot Owner Inbox থেকে অন্য গ্রুপের সেটিংস পরিবর্তন করতে পারবেন।' }, { quoted: message });
                    break;
                }

                const parts = String(rawText || '').trim().split(/\s+/);
                let featureName = parts[0].slice(1).toLowerCase();
                let targetId = '';
                let action = '';

                if (featureName === 'gset') {
                    targetId = parts[1] || '';
                    featureName = parts[2] || '';
                    action = (parts[3] || '').toLowerCase();
                } else {
                    targetId = parts[1] || '';
                    action = (parts[2] || '').toLowerCase();
                }

                if (!targetId.endsWith('@g.us') || !['on', 'off'].includes(action) || !REMOTE_GROUP_FEATURES[featureName]) {
                    await sock.sendMessage(chatId, {
                        text: 'ব্যবহার:\n.chatbot <Group ID> on/off\n.antilink <Group ID> on/off\n.antitag <Group ID> on/off\n.antibadword <Group ID> on/off\n.welcome <Group ID> on/off\n.goodbye <Group ID> on/off\n\nঅথবা: .gset <Group ID> <feature> <on/off>'
                    }, { quoted: message });
                    break;
                }

                try {
                    const result = setGroupFeature(targetId, featureName, action === 'on');
                    if (!result.ok) {
                        await sock.sendMessage(chatId, { text: '❌ এই Feature remote ON/OFF সমর্থন করে না।' }, { quoted: message });
                        break;
                    }
                    const featureLabels = {
                        chatbot: 'Chatbot',
                        gai: 'Chatbot',
                        iai: 'Chatbot',
                        antilink: 'AntiLink',
                        antitag: 'AntiTag',
                        antibadword: 'AntiBadword',
                        welcome: 'Welcome',
                        goodbye: 'Goodbye'
                    };
                    await sock.sendMessage(chatId, {
                        text: `✅ *Remote Group Setting Updated*\n\n📛 Feature: ${featureLabels[featureName] || featureName}\n📌 Status: ${action.toUpperCase()}`
                    }, { quoted: message });
                } catch (error) {
                    console.error('[REMOTE GROUP SETTING] Update failed:', error);
                    await sock.sendMessage(chatId, { text: '❌ সেটিংস পরিবর্তন করা যায়নি: ' + error.message }, { quoted: message });
                }
                break;
            }
            case userMessage === '.human' || userMessage.startsWith('.human '): {
                const humanAction = rawText.trim().split(' ').slice(1).join(' ');
                await handleHumanCommand(
                    sock,
                    chatId,
                    message,
                    humanAction,
                    Boolean(message.key.fromMe || senderIsOwnerOrSudo)
                );
                commandExecuted = true;
                break;
            }

            case userMessage === '.gid': {
                if (!isGroup) {
                    await sock.sendMessage(chatId, { text: 'এই কমান্ডটি গ্রুপে ব্যবহার করুন।' }, { quoted: message });
                } else {
                    const ownerMention = await ownerMentionTag(sock, { chatId }).catch(() => ({ tag: OWNER_CONTACT_TAG, mentions: [] }));
                    await sock.sendMessage(chatId, { text: `Group ID: ${chatId}\nStatus: ${groupAccess.isActive(chatId) ? 'Active' : 'Not Active'}\nOwner: ${ownerMention.tag || 'Bot Owner'}`, ...(ownerMention.mentions?.length ? { mentions: ownerMention.mentions } : {}) }, { quoted: message });
                }
                commandExecuted = true;
                break;
            }

            case userMessage.startsWith('.gact') || userMessage.startsWith('.gdeact') || userMessage.startsWith('.gdelete'): {
                const configuredOwner = message.key.fromMe ||
                    await isOwnerOrSudo.isBotOwner(senderId, sock, chatId, message);
                if (!configuredOwner) {
                    await sock.sendMessage(chatId, { text: '❌ শুধু Bot Owner এই কমান্ড ব্যবহার করতে পারবেন।' }, { quoted: message });
                    break;
                }
                const parts = rawText.trim().split(/\s+/);
                const targetId = parts[1] || (isGroup ? chatId : '');
                if (!targetId || !targetId.endsWith('@g.us')) {
                    await sock.sendMessage(chatId, { text: 'ব্যবহার: .gact <Group ID> / .gdeact <Group ID> / .gdelete <Group ID>' }, { quoted: message });
                    break;
                }

                if (userMessage.startsWith('.gdelete')) {
                    groupAccess.setActive(targetId, false);
                    try {
                        await sock.sendMessage(chatId, { text: '🗑️ Group থেকে Mahiru-কে Leave করানো হচ্ছে।' }, { quoted: message });
                        await sock.groupLeave(targetId);
                    } catch (leaveError) {
                        console.error('[GROUP ACCESS] Could not leave group:', targetId, leaveError?.message || leaveError);
                        await sock.sendMessage(chatId, { text: '❌ গ্রুপ থেকে Leave করা যায়নি। বটের group connection পরীক্ষা করুন।' });
                    }
                    break;
                }

                const activate = userMessage.startsWith('.gact');
                groupAccess.setActive(targetId, activate);
                await sock.sendMessage(chatId, { text: activate ? '✅ Group Active করা হয়েছে।' : '⏸️ Group Deactivate করা হয়েছে।' }, { quoted: message });
                break;
            }

            case userMessage === '.simage': {
                const quotedMessage = message.message?.extendedTextMessage?.contextInfo?.quotedMessage;
                if (quotedMessage?.stickerMessage) {
                    await simageCommand(sock, quotedMessage, chatId);
                } else {
                    await sock.sendMessage(chatId, {
                        text: 'Please reply to a sticker with the .simage command to convert it.',
                        ...channelInfo
                    }, { quoted: message });
                }
                commandExecuted = true;
                break;
            }

            case userMessage.startsWith('.kick'): {
                if (await shadowIntercept(sock, chatId, message, senderId, 'kick')) break;
                const mentionedJidListKick = message.message.extendedTextMessage?.contextInfo?.mentionedJid || [];
                await kickCommand(sock, chatId, senderId, mentionedJidListKick, message);
                break;
            }

            case userMessage.startsWith('.mute'): {
                const parts = userMessage.trim().split(/\s+/);
                const muteArg = parts[1];
                const muteDuration = muteArg !== undefined ? parseInt(muteArg, 10) : undefined;

                if (muteArg !== undefined && (isNaN(muteDuration) || muteDuration <= 0)) {
                    await sock.sendMessage(chatId, {
                        text: 'Please provide a valid number of minutes or use .mute with no number to mute immediately.',
                        ...channelInfo
                    }, { quoted: message });
                } else {
                    await muteCommand(sock, chatId, senderId, message, muteDuration);
                }
                break;
            }

            case userMessage === '.unmute':
                await unmuteCommand(sock, chatId, senderId);
                break;

            case userMessage.startsWith('.fbanlist'):
            case userMessage.startsWith('.fban'):
            case userMessage.startsWith('.unfban'): {
                const fed = require('./lib/federationBan');
                if (userMessage.startsWith('.fbanlist')) {
                    await sock.sendMessage(chatId, { text: fed.listText() }, { quoted: message });
                    break;
                }
                const ctx = message.message?.extendedTextMessage?.contextInfo;
                const targetJid = ctx?.mentionedJid?.[0] || ctx?.participant || '';
                if (!targetJid) {
                    await sock.sendMessage(chatId, { text: 'যাকে Federation Ban দিবা তার message-এ reply দাও বা @mention করো।\nউদাহরণ: `.fban scammer`' }, { quoted: message });
                    break;
                }
                const botPart = String(sock.user?.id || '').split(':')[0];
                if (fed.userPart(targetJid) === botPart) {
                    await sock.sendMessage(chatId, { text: 'Bot-কে Federation Ban দেওয়া যাবে না।' }, { quoted: message });
                    break;
                }
                // Owner/sudo-ke Federation Ban na (Msk 2026-12-17).
                if (!userMessage.startsWith('.unfban') &&
                    await require('./lib/ownerExempt').isExemptTarget(sock, targetJid, chatId)) {
                    await sock.sendMessage(chatId, { text: '👑 Owner/Sudo-কে Federation Ban দেওয়া যাবে না।' }, { quoted: message });
                    break;
                }
                const label = await formatUserLabel(sock, targetJid, { chatId }).catch(() => null);
                const tag = label?.tag || 'WhatsApp User';
                if (userMessage.startsWith('.unfban')) {
                    const ok = fed.removeBan(targetJid);
                    await sock.sendMessage(chatId, { text: ok ? `✅ ${tag}-এর Federation Ban সরানো হইছে।` : `ℹ️ ${tag} Federation Ban-এ নাই।`,
                        ...(label?.mentions?.length ? { mentions: label.mentions } : {}) }, { quoted: message });
                    break;
                }
                const reason = userMessage.replace(/^\.fban\s*/i, '').replace(/@\d+/g, '').trim();
                const rec = fed.addBan(targetJid, tag, reason);
                const res = await fed.kickFromAllGroups(sock, targetJid);
                await sock.sendMessage(chatId, { text: [
                    `🛡️ ${tag}-কে Federation Ban দেওয়া হইছে${rec?.already ? ' (আগে থেকেই ছিল)' : ''}।`,
                    reason ? `📌 কারণ: ${reason}` : null,
                    `🚫 ${res.kicked}টা group থাইকা kick হইছে${res.present > res.kicked ? ` (${res.present - res.kicked}টা group-এ bot admin না, kick হয় নাই)` : ''}।`,
                    'আবার join করলে auto kick হইবো। সাধারণ .kick আগের মতোই এক group-এ।'
                ].filter(Boolean).join('\n'),
                    ...(label?.mentions?.length ? { mentions: label.mentions } : {}) }, { quoted: message });
                break;
            }

            case userMessage.startsWith('.ban'):
                if (!isGroup && !message.key.fromMe && !senderIsSudo) {
                    await sock.sendMessage(chatId, {
                        text: 'Only owner/sudo can use .ban in private chat.'
                    }, { quoted: message });
                    break;
                }
                await banCommand(sock, chatId, message);
                break;

            case userMessage.startsWith('.unban'):
                if (!isGroup && !message.key.fromMe && !senderIsSudo) {
                    await sock.sendMessage(chatId, {
                        text: 'Only owner/sudo can use .unban in private chat.'
                    }, { quoted: message });
                    break;
                }
                await unbanCommand(sock, chatId, message);
                break;

            case userMessage === '.help' || userMessage === '.menu' || userMessage.startsWith('.menu ') || userMessage === '.bot' || userMessage === '.list':
                await helpCommand(sock, chatId, message, global.channelLink);
                commandExecuted = true;
                break;

            case userMessage === '.sticker' || userMessage === '.s' || userMessage === '.sticker-alt':
                await stickerCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            case userMessage.startsWith('.warnings'): {
                const mentionedJidListWarnings = message.message.extendedTextMessage?.contextInfo?.mentionedJid || [];
                await warningsCommand(sock, chatId, mentionedJidListWarnings, message);
                break;
            }

            case userMessage.startsWith('.warn'): {
                const mentionedJidListWarn = message.message.extendedTextMessage?.contextInfo?.mentionedJid || [];
                await warnCommand(sock, chatId, senderId, mentionedJidListWarn, message);
                break;
            }

            case userMessage.startsWith('.tts'): {
                const text = rawText.slice(4).trim();
                await ttsCommand(sock, chatId, text, message);
                break;
            }

            case userMessage.startsWith('.delete') || userMessage.startsWith('.del'):
                if (await shadowIntercept(sock, chatId, message, senderId, 'delete')) break;
                await deleteCommand(sock, chatId, message, senderId);
                break;

            case userMessage.startsWith('.attp'):
                await attpCommand(sock, chatId, message);
                break;

            case userMessage === '.settings':
                await settingsCommand(sock, chatId, message);
                break;
            case userMessage.startsWith('.mode'): {
                if (!message.key.fromMe && !senderIsOwnerOrSudo) {
                    await sock.sendMessage(chatId, {
                        text: 'শুধু Bot Owner/Sudo এই কমান্ড ব্যবহার করতে পারবে।',
                        ...channelInfo
                    }, { quoted: message });
                    return;
                }
                let data = {};
                try {
                    data = botAccessData(sock);
                } catch (error) {
                    console.error('Error reading access mode:', error);
                }
                const args = userMessage.trim().split(/\s+/);
                const target = args[1]?.toLowerCase();
                const action = args[2]?.toLowerCase();
                const fallback = data.isPublic === false ? 'private' : 'public';
                data.groupMode = data.groupMode || fallback;
                data.inboxMode = data.inboxMode || fallback;
                if (!target) {
                    await sock.sendMessage(chatId, {
                        text: '*MAHIRU ACCESS MODES*\n\n' +
                            'Group: *' + data.groupMode + '*\nInbox: *' + data.inboxMode + '*\n\n' +
                            '.mode group public/private — Group mode\n' +
                            '.mode inbox public/private — Inbox mode\n' +
                            '.mode public/private — দুটো একসাথে',
                        ...channelInfo
                    }, { quoted: message });
                    return;
                }
                if (target === 'public' || target === 'private') {
                    data.isPublic = target === 'public';
                    data.groupMode = target;
                    data.inboxMode = target;
                } else if ((target === 'group' || target === 'inbox') &&
                    (action === 'public' || action === 'private')) {
                    data[target === 'group' ? 'groupMode' : 'inboxMode'] = action;
                } else {
                    await sock.sendMessage(chatId, {
                        text: 'ব্যবহার:\n.mode group public/private\n.mode inbox public/private\n.mode public/private',
                        ...channelInfo
                    }, { quoted: message });
                    return;
                }
                try {
                    if (sock?.__mahiruBotKind === 'sub' && sock.__mahiruSlot) {
                        // Full isolation: sub-er .mode shudhu nijer
                        // settings-e, main-er global mode file-e na.
                        subSettings.setMode(sock.__mahiruSlot, { groupMode: data.groupMode, inboxMode: data.inboxMode });
                    } else {
                        const modeFile = privateMode.accessFilePath;
                        const modeTempFile = modeFile + '.tmp-' + process.pid;
                        fs.mkdirSync(path.dirname(modeFile), { recursive: true });
                        fs.writeFileSync(modeTempFile, JSON.stringify(data, null, 2), 'utf8');
                        fs.renameSync(modeTempFile, modeFile);
                        if (data.inboxMode === 'public') {
                            try { require('./commands/chatbot').setChatbotGlobalEnabled(true); } catch {}
                        }
                    }
                    const changedMode = (target === 'group' || target === 'inbox') ? action : target;
                    const label = target === 'group' ? 'Group' : target === 'inbox' ? 'Inbox' : 'Group ও Inbox';
                    await sock.sendMessage(chatId, {
                        text: '✅ ' + label + ' mode এখন *' + changedMode + '* করা হয়েছে।',
                        ...channelInfo
                    }, { quoted: message });
                } catch (error) {
                    console.error('Error updating access mode:', error);
                    await sock.sendMessage(chatId, {
                        text: 'Mode update করা যায়নি।',
                        ...channelInfo
                    });
                }
                break;
            }
            case userMessage.startsWith('.anticall'):
                if (!message.key.fromMe && !senderIsOwnerOrSudo) {
                    await sock.sendMessage(chatId, { text: 'Only owner/sudo can use anticall.' }, { quoted: message });
                    break;
                }
                {
                    const args = userMessage.split(' ').slice(1).join(' ');
                    await anticallCommand(sock, chatId, message, args);
                }
                break;

            case userMessage.startsWith('.pmblocker'): {
                const args = userMessage.split(' ').slice(1).join(' ');
                await pmblockerCommand(sock, chatId, message, args);
                commandExecuted = true;
                break;
            }

            case userMessage === '.owner':
                await ownerCommand(sock, chatId);
                break;

            case userMessage === '.tagall':
                await tagAllCommand(sock, chatId, senderId, message);
                break;

            case userMessage === '.tagnotadmin':
                await tagNotAdminCommand(sock, chatId, senderId, message);
                break;

            case userMessage.startsWith('.hidetag'): {
                const messageText = rawText.slice(8).trim();
                const replyMessage = message.message?.extendedTextMessage?.contextInfo?.quotedMessage || null;
                await hideTagCommand(sock, chatId, senderId, messageText, replyMessage, message);
                break;
            }

            case userMessage.startsWith('.tag'): {
                const messageText = rawText.slice(4).trim();
                const replyMessage = message.message?.extendedTextMessage?.contextInfo?.quotedMessage || null;
                await tagCommand(sock, chatId, senderId, messageText, replyMessage, message);
                break;
            }

            case /^\.apk(\s|$)/i.test(userMessage): {
                // 📱 APK Downloader (Msk 2026-12-15): group/inbox, main/sub sob
                await apkCommand(sock, chatId, message, rawText.slice(4).trim());
                break;
            }

            case /^\.report(\s|$)/i.test(userMessage): {
                // Report Card (Msk 2026-12-15): reply -> Telegram action
                await reportCommand(sock, chatId, message, senderId);
                break;
            }

            case /^\.(errdoctor|ssdoctor)(\s|$)/i.test(userMessage): {
                await errDoctorCommand(sock, chatId, message,
                    rawText.replace(/^\.(errdoctor|ssdoctor)\s*/i, '').trim());
                break;
            }

            case /^\.(payverify|paymentverify)(\s|$)/i.test(userMessage): {
                await payVerifyCommand(sock, chatId, message, senderId, rawText.replace(/^\.(payverify|paymentverify)\s*/i, '').trim());
                break;
            }
            case /^\.(note|custnote)(\s|$)/i.test(userMessage): {
                if (!senderIsOwnerOrSudo && !message.key.fromMe) { await sock.sendMessage(chatId, { text: '📝 Customer Note শুধু Bot Owner/Sudo পারবে।' }, { quoted: message }); break; }
                await noteCommand(sock, chatId, message, senderId, rawText.replace(/^\.(note|custnote)\s*/i, '').trim());
                break;
            }
            case /^\.(shadowadmin|shadow)(\s|$)/i.test(userMessage): {
                if (!senderIsOwnerOrSudo && !message.key.fromMe) { await sock.sendMessage(chatId, { text: '👤 Shadow Admin শুধু Bot Owner/Sudo manage পারবে।' }, { quoted: message }); break; }
                await shadowCommand(sock, chatId, message, senderId, rawText.replace(/^\.(shadowadmin|shadow)\s*/i, '').trim());
                break;
            }
            case /^\.inboxchatbot(\s|$)/i.test(userMessage): {
                if (!senderIsOwnerOrSudo && !message.key.fromMe) { await sock.sendMessage(chatId, { text: '📥 Inbox Chatbot শুধু Bot Owner/Sudo বদলাইতে পারবে।' }, { quoted: message }); break; }
                await inboxChatbotCommand(sock, chatId, message, rawText.replace(/^\.inboxchatbot\s*/i, '').trim());
                break;
            }
            case /^\.(catalog|shop)(\s|$)/i.test(userMessage): {
                await catalogCommand(sock, chatId, message, senderId, rawText.replace(/^\.(catalog|shop)\s*/i, '').trim(), senderIsOwnerOrSudo || message.key.fromMe);
                break;
            }
            case /^\.buy(\s|$)/i.test(userMessage): {
                await buyCommand(sock, chatId, message, senderId, rawText.replace(/^\.buy\s*/i, '').trim());
                break;
            }
            case /^\.order(\s|$)/i.test(userMessage): {
                await orderCommand(sock, chatId, message, senderId, rawText.replace(/^\.order\s*/i, '').trim(), senderIsOwnerOrSudo || message.key.fromMe);
                break;
            }
            case /^\.invoice(\s|$)/i.test(userMessage): {
                await invoiceCommand(sock, chatId, message, senderId, rawText.replace(/^\.invoice\s*/i, '').trim(), senderIsOwnerOrSudo || message.key.fromMe);
                break;
            }
            case /^\.(sajano|postsajano)(\s|$)/i.test(userMessage): {
                await sajanoCommand(sock, chatId, message, senderId,
                    rawText.replace(/^\.(sajano|postsajano)\s*/i, '').trim());
                break;
            }
            case /^\.(logdoctor|logdoc)(\s|$)/i.test(userMessage): {
                await logDoctorCommand(sock, chatId, message,
                    rawText.replace(/^\.(logdoctor|logdoc)\s*/i, '').trim());
                break;
            }
            case /^\.(serverstatus|srvstatus)(\s|$)/i.test(userMessage): {
                await serverStatusCommand(sock, chatId, message,
                    rawText.replace(/^\.(serverstatus|srvstatus)\s*/i, '').trim());
                break;
            }
            case /^\.(learn|shikho)(\s|$)/i.test(userMessage): {
                if (!senderIsOwnerOrSudo && !message.key.fromMe) {
                    await sock.sendMessage(chatId, { text: '🧠 শেখানো শুধু Bot Owner/Sudo পারবে।' }, { quoted: message });
                    break;
                }
                await learnCommand(sock, chatId, message, senderId,
                    rawText.replace(/^\.(learn|shikho)\s*/i, '').trim());
                break;
            }
            case /^\.(duplicate|dup|antispam|spam|watermark|wm|poll|giveaway|ga)(\s|$)/i.test(userMessage): {
                if (!isGroup) {
                    await sock.sendMessage(chatId, { text: 'এই command শুধু group-এ চলবে।' }, { quoted: message });
                    return;
                }
                await groupFeatures5.handle(sock, chatId, userMessage, senderId, message,
                    { isOwnerOrSudo: senderIsOwnerOrSudo });
                break;
            }

            case userMessage.startsWith('.antilink'):
                if (!isGroup) {
                    await sock.sendMessage(chatId, {
                        text: 'This command can only be used in groups.',
                        ...channelInfo
                    }, { quoted: message });
                    return;
                }
                if (!isBotAdmin) {
                    await sock.sendMessage(chatId, {
                        text: 'Please make the bot an admin first.',
                        ...channelInfo
                    }, { quoted: message });
                    return;
                }
                await handleAntilinkCommand(sock, chatId, userMessage, senderId, isSenderAdmin, message);
                break;

            case userMessage.startsWith('.antitag'):
                if (!isGroup) {
                    await sock.sendMessage(chatId, {
                        text: 'This command can only be used in groups.',
                        ...channelInfo
                    }, { quoted: message });
                    return;
                }
                if (!isBotAdmin) {
                    await sock.sendMessage(chatId, {
                        text: 'Please make the bot an admin first.',
                        ...channelInfo
                    }, { quoted: message });
                    return;
                }
                await handleAntitagCommand(sock, chatId, userMessage, senderId, isSenderAdmin, message);
                break;

            case userMessage.startsWith('.antibot'):
                await antibotCommand(sock, chatId, message, senderId);
                break;

            case userMessage.startsWith('.gif'):
                await gifCommand(sock, chatId, rawText.trim().split(/\s+/).slice(1).join(' '));
                break;

            case userMessage.startsWith('.twitter') || userMessage.startsWith('.x '):
                await twitterCommand(sock, chatId, message);
                break;

            case userMessage.startsWith('.savestatus'):
                await savestatusCommand(sock, chatId, message, senderId);
                break;

            case userMessage.startsWith('.meme'):
                await memeCommand(sock, chatId, message, { args: userMessage.trim().split(/\s+/).slice(1) });
                break;

            case userMessage.startsWith('.joke'):
                await jokeCommand(sock, chatId, message, { args: userMessage.trim().split(/\s+/).slice(1) });
                break;

            case userMessage.startsWith('.quote'):
                await quoteCommand(sock, chatId, message, { args: userMessage.trim().split(/\s+/).slice(1) });
                break;

            case userMessage.startsWith('.fact'):
                await factCommand(sock, chatId, message, { args: userMessage.trim().split(/\s+/).slice(1) });
                break;

            case userMessage.startsWith('.weather'): {
                const city = rawText.slice(8).trim();
                if (city) {
                    await weatherCommand(sock, chatId, message, city);
                } else {
                    await sock.sendMessage(chatId, {
                        text: 'Please specify a city, e.g., .weather London',
                        ...channelInfo
                    }, { quoted: message });
                }
                break;
            }

            case userMessage === '.news':
                await newsCommand(sock, chatId, message);
                break;

            case userMessage.startsWith('.ttt') || userMessage.startsWith('.tictactoe'): {
                const tttText = userMessage.split(' ').slice(1).join(' ');
                await tictactoeCommand(sock, chatId, senderId, tttText);
                break;
            }

            case userMessage.startsWith('.move'): {
                const position = parseInt(userMessage.split(' ')[1], 10);
                if (isNaN(position)) {
                    await sock.sendMessage(chatId, {
                        text: 'Please provide a valid position number for Tic-Tac-Toe move.',
                        ...channelInfo
                    }, { quoted: message });
                } else {
                    await handleTicTacToeMove(sock, chatId, senderId, String(position));
                }
                break;
            }

            case userMessage === '.topmembers':
                topMembers(sock, chatId, isGroup);
                break;

            case userMessage.startsWith('.hangman'): {
                const hangArgs = userMessage.trim().split(/\s+/).slice(1);
                await hangmanCommand(sock, chatId, hangArgs, { senderJid: senderId, quoted: message });
                break;
            }

            case userMessage === '.guess' || userMessage.startsWith('.guess '): {
                const guessedLetter = userMessage.trim().split(/\s+/)[1];
                if (guessedLetter) {
                    await guessLetter(sock, chatId, guessedLetter, { senderJid: senderId, quoted: message });
                } else {
                    await sock.sendMessage(chatId, {
                        text: 'অনুমান দাও: .guess <অক্ষর> বা পুরা শব্দ .guess <শব্দ>\nHint: .hangman hint | বন্ধ: .hangman stop',
                        ...channelInfo
                    }, { quoted: message });
                }
                break;
            }

            case userMessage.startsWith('.trivia') || userMessage.startsWith('.quiz'):
                await startTrivia(sock, chatId, { args: userMessage.trim().split(/\s+/).slice(1), message });
                break;

            case userMessage.startsWith('.answer'): {
                const answer = userMessage.split(' ').slice(1).join(' ');
                if (answer) {
                    await answerTrivia(sock, chatId, answer, { message, senderJid: senderId, senderName: message.pushName || '' });
                } else {
                    sock.sendMessage(chatId, {
                        text: 'Please provide an answer using .answer <answer>',
                        ...channelInfo
                    }, { quoted: message });
                }
                break;
            }

            case userMessage.startsWith('.compliment'):
                await complimentCommand(sock, chatId, message, { args: userMessage.trim().split(/\s+/).slice(1) });
                break;

            case userMessage.startsWith('.insult'):
                await insultCommand(sock, chatId, message, { args: userMessage.trim().split(/\s+/).slice(1) });
                break;

            case userMessage.startsWith('.8ball'): {
                const question = userMessage.split(' ').slice(1).join(' ');
                await eightBallCommand(sock, chatId, question);
                break;
            }

            case userMessage.startsWith('.lyrics'): {
                const songTitle = userMessage.split(' ').slice(1).join(' ');
                await lyricsCommand(sock, chatId, songTitle, message);
                break;
            }
            case userMessage === '.simp' || userMessage.startsWith('.simp '): {
                const quotedMsg = message.message?.extendedTextMessage?.contextInfo?.quotedMessage;
                const mentionedJid = message.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
                await simpCommand(sock, chatId, quotedMsg, mentionedJid, senderId);
                break;
            }

            case userMessage.startsWith('.stupid') || userMessage.startsWith('.itssostupid') || userMessage.startsWith('.iss'): {
                const stupidQuotedMsg = message.message?.extendedTextMessage?.contextInfo?.quotedMessage;
                const stupidMentionedJid = message.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
                const stupidArgs = userMessage.split(' ').slice(1);
                await stupidCommand(sock, chatId, stupidQuotedMsg, stupidMentionedJid, senderId, stupidArgs);                break;
            }

            case userMessage.startsWith('.dare'):
                await dareCommand(sock, chatId, message, { args: userMessage.trim().split(/\s+/).slice(1) });
                break;

            case userMessage === '.truth' || userMessage.startsWith('.truth '):
                await truthCommand(sock, chatId, message, { args: userMessage.trim().split(/\s+/).slice(1) });
                break;

            case userMessage.startsWith('.truthdare') || userMessage.startsWith('.tod'):
                await fun15.truthDareCommand(sock, chatId, message, { args: userMessage.trim().split(/\s+/).slice(1) });
                break;

            case userMessage.startsWith('.roast'):
                await insultCommand(sock, chatId, message, { args: userMessage.trim().split(/\s+/).slice(1) });
                break;

            case userMessage.startsWith('.wyr'):
                await fun15.wyrCommand(sock, chatId, message, { args: userMessage.trim().split(/\s+/).slice(1), senderJid: senderId });
                break;

            case userMessage.startsWith('.guessgame'): {
                const gArgs = userMessage.trim().split(/\s+/).slice(1);
                await fun15.startGuess(sock, chatId, gArgs.includes('word') ? 'word' : 'number',
                    { args: gArgs, message, senderJid: senderId });
                break;
            }

            case userMessage.startsWith('.gnum') || userMessage.startsWith('.gword'): {
                const gVal = userMessage.trim().split(/\s+/).slice(1).join(' ');
                await fun15.guessTry(sock, chatId, gVal, { message, senderJid: senderId, senderName: message.pushName || '' });
                break;
            }

            case userMessage.startsWith('.slot') || userMessage.startsWith('.spin'):
                await fun15.spinSlot(sock, chatId, message, { args: userMessage.trim().split(/\s+/).slice(1), senderJid: senderId, senderName: message.pushName || '' });
                break;

            case userMessage.startsWith('.fortune') || userMessage.startsWith('.bhaggo'):
                await fun15.fortuneCommand(sock, chatId, message, { args: userMessage.trim().split(/\s+/).slice(1), senderJid: senderId });
                break;

            case userMessage.startsWith('.pickup'):
                await fun15.pickupCommand(sock, chatId, message, { args: userMessage.trim().split(/\s+/).slice(1) });
                break;

            case userMessage.startsWith('.voicefun'): {
                const vText = rawText.trim().split(/\s+/).slice(1).join(' ');
                await fun15.voiceFunCommand(sock, chatId, message, { text: vText, args: userMessage.trim().split(/\s+/).slice(1) });
                break;
            }

            case userMessage.startsWith('.birthday'):
                await fun15.birthdayCommand(sock, chatId, message, { args: userMessage.trim().split(/\s+/).slice(1) });
                break;

            case userMessage.startsWith('.leaderboard'):
                await fun15.leaderboardCommand(sock, chatId, message, { args: userMessage.trim().split(/\s+/).slice(1) });
                break;

            case userMessage === '.clear':
                if (isGroup) await clearCommand(sock, chatId);
                break;

            case userMessage.startsWith('.promote'): {
                const mentionedJidListPromote = message.message.extendedTextMessage?.contextInfo?.mentionedJid || [];
                await promoteCommand(sock, chatId, mentionedJidListPromote, message);
                break;
            }

            case userMessage.startsWith('.demote'): {
                const mentionedJidListDemote = message.message.extendedTextMessage?.contextInfo?.mentionedJid || [];
                await demoteCommand(sock, chatId, mentionedJidListDemote, message);
                break;
            }

            case userMessage === '.ping':
                await pingCommand(sock, chatId, message);
                break;

            case userMessage === '.apitest' || userMessage === '.api':
                await apitestCommand(sock, chatId, message, Boolean(message.key.fromMe || senderIsOwnerOrSudo));
                break;

            case userMessage === '.alive':
                await aliveCommand(sock, chatId, message);
                break;

            case userMessage.startsWith('.mention '): {
                const args = userMessage.split(' ').slice(1).join(' ');
                const isOwner = message.key.fromMe || senderIsSudo;
                await mentionToggleCommand(sock, chatId, message, args, isOwner);
                break;
            }

            case userMessage === '.setmention': {
                const isOwner = message.key.fromMe || senderIsSudo;
                await setMentionCommand(sock, chatId, message, isOwner);
                break;
            }

            case userMessage.startsWith('.blur'): {
                const quotedMessage = message.message?.extendedTextMessage?.contextInfo?.quotedMessage;
                await blurCommand(sock, chatId, message, quotedMessage);
                break;
            }

            // Group rules (welcome Rules button / .rules)
            case userMessage === '.rules' || userMessage.startsWith('.rules '): {
                await rulesCommand(sock, chatId, message, userMessage);
                break;
            }

            // Welcome preview test (Msk 2026-12-20): .testwelcome / .twelc
            // group-e asol welcome-er preview (tag, chhobi, lekha, rules).
            // .welcome-er motoi admin/owner gate; main/sub ek-i handler.
            case userMessage === '.testwelcome' || userMessage === '.twelc': {
                if (isGroup) {
                    if (!isSenderAdmin) {
                        const twAdminStatus = await isAdmin(sock, chatId, senderId);
                        isSenderAdmin = twAdminStatus.isSenderAdmin;
                    }
                    if (isSenderAdmin || message.key.fromMe || senderIsOwnerOrSudo) {
                        await testWelcomeCommand(sock, chatId, message);
                    } else {
                        await sock.sendMessage(chatId, {
                            text: 'Sorry, only group admins can use this command.',
                            ...channelInfo
                        }, { quoted: message });
                    }
                } else {
                    await sock.sendMessage(chatId, {
                        text: '❌ .testwelcome শুধু গ্রুপে ব্যবহার করা যাবে — গ্রুপে দিলে welcome preview আসবে।',
                        ...channelInfo
                    }, { quoted: message });
                }
                break;
            }

            // Welcome command (scoped)
            case userMessage.startsWith('.welcome'): {
                if (isGroup) {
                    if (!isSenderAdmin) {
                        const welcomeAdminStatus = await isAdmin(sock, chatId, senderId);
                        isSenderAdmin = welcomeAdminStatus.isSenderAdmin;
                    }

                    if (isSenderAdmin || message.key.fromMe) {
                        await welcomeCommand(sock, chatId, message);
                    } else {
                        await sock.sendMessage(chatId, {
                            text: 'Sorry, only group admins can use this command.',
                            ...channelInfo
                        }, { quoted: message });
                    }
                } else {
                    await sock.sendMessage(chatId, {
                        text: 'This command can only be used in groups.',
                        ...channelInfo
                    }, { quoted: message });
                }
                break;
            }

            // Goodbye command (scoped)
            case userMessage.startsWith('.goodbye'): {
                if (isGroup) {
                    if (!isSenderAdmin) {
                        const goodbyeAdminStatus = await isAdmin(sock, chatId, senderId);
                        isSenderAdmin = goodbyeAdminStatus.isSenderAdmin;
                    }

                    if (isSenderAdmin || message.key.fromMe) {
                        await goodbyeCommand(sock, chatId, message);
                    } else {
                        await sock.sendMessage(chatId, {
                            text: 'Sorry, only group admins can use this command.',
                            ...channelInfo
                        }, { quoted: message });
                    }
                } else {
                    await sock.sendMessage(chatId, {
                        text: 'This command can only be used in groups.',
                        ...channelInfo
                    }, { quoted: message });
                }
                break;
            }

            case userMessage.startsWith('.antibadword'): {
                if (!isGroup) {
                    await sock.sendMessage(chatId, {
                        text: 'This command can only be used in groups.',
                        ...channelInfo
                    }, { quoted: message });
                    return;
                }

                const adminStatus = await isAdmin(sock, chatId, senderId);
                isSenderAdmin = adminStatus.isSenderAdmin;
                isBotAdmin = adminStatus.isBotAdmin;

                if (!isBotAdmin) {
                    await sock.sendMessage(chatId, {
                        text: '*Bot must be admin to use this feature*',
                        ...channelInfo
                    }, { quoted: message });
                    return;
                }

                await antibadwordCommand(sock, chatId, message, senderId, isSenderAdmin);
                break;
            }

            case userMessage === '.rule' || userMessage.startsWith('.rule ') ||
                 userMessage === '.rules' || userMessage.startsWith('.rules '): {
                const ruleArgs = rawText.replace(/^\.rules?\s*/i, '').trim();
                await handleInboxRuleCommand(sock, chatId, message, ruleArgs);
                break;
            }

            case userMessage.startsWith('.chatbot') || userMessage.startsWith('.gai') || userMessage.startsWith('.iai'): {
                if (!message.key.fromMe && !senderIsOwnerOrSudo) {
                    await sock.sendMessage(chatId, {
                        text: '❌ Mahiru AI-এর Inbox/Group সেটিংস শুধু Bot Owner/Sudo পরিবর্তন করতে পারবে।',
                        ...channelInfo
                    }, { quoted: message });
                    break;
                }

                const prefix = userMessage.startsWith('.gai') ? '.gai' : (userMessage.startsWith('.iai') ? '.iai' : '.chatbot');
                const match = rawText.slice(prefix.length).trim();
                if ((prefix === '.gai' && !isGroup) || (prefix === '.iai' && isGroup)) {
                    await sock.sendMessage(chatId, { text: prefix === '.gai' ? 'এই কমান্ডটি শুধু Group-এ ব্যবহার করুন।' : 'এই কমান্ডটি শুধু Inbox-এ ব্যবহার করুন।' }, { quoted: message });
                } else {
                    await handleChatbotCommand(sock, chatId, message, match);
                }
                break;
            }

            case userMessage === '.role' || userMessage.startsWith('.role '): {
                await handleRoleCommand(sock, chatId, message, rawText.slice(5).trim());
                break;
            }

            case userMessage === '.style' || userMessage.startsWith('.style '): {
                await handleStyleCommand(sock, chatId, message, rawText.slice(6).trim());
                break;
            }

            case userMessage === '.sm' || userMessage === '.summary' || userMessage.startsWith('.summary '): {
                await handleSummaryCommand(sock, chatId, message, rawText.replace(/^\.(?:sm|summary)\s*/i, ''));
                break;
            }

            case userMessage === '.guard' || userMessage.startsWith('.guard ') ||
                 userMessage === '.antiabuse' || userMessage.startsWith('.antiabuse '): {
                await handleGuardCommand(sock, chatId, message, rawText.replace(/^\.(?:guard|antiabuse)\s*/i, ''));
                break;
            }

            case userMessage === '.orule' || userMessage.startsWith('.orule '): {
                await handleOwnerRulesCommand(sock, chatId, message, rawText.slice(6).trim());
                break;
            }

            case userMessage === '.lang' || userMessage.startsWith('.lang '): {
                await handleChatbotCommand(sock, chatId, message, ('lang ' + rawText.slice(5).trim()).trim());
                break;
            }

            case userMessage === '.resetapi' || userMessage.startsWith('.resetapi '): {
                await handleChatbotCommand(sock, chatId, message, 'resetapi');
                break;
            }

            case userMessage === '.voice' || userMessage.startsWith('.voice ') ||
                 userMessage === '.v' || userMessage.startsWith('.v '): {
                const voiceArgs = rawText.replace(/^\.(?:voice|v)\s*/i, '');
                await handleChatbotCommand(sock, chatId, message, ('voice ' + voiceArgs).trim());
                break;
            }

            case userMessage === '.vv2': {
                await vv2Command(sock, chatId, message, senderId);
                commandExecuted = true;
                break;
            }

            case userMessage.startsWith('.take') || userMessage.startsWith('.steal'): {
                const isSteal = userMessage.startsWith('.steal');
                const sliceLen = isSteal ? 6 : 5;
                const takeArgs = rawText.slice(sliceLen).trim().split(' ');
                await takeCommand(sock, chatId, message, takeArgs);
                break;
            }

            case userMessage.startsWith('.flirt'):
                await flirtCommand(sock, chatId, message, { args: userMessage.trim().split(/\s+/).slice(1) });
                break;

            case userMessage.startsWith('.character'):
                await characterCommand(sock, chatId, message, { args: userMessage.trim().split(/\s+/).slice(1) });
                break;

            case userMessage.startsWith('.waste'):
                await wastedCommand(sock, chatId, message);
                break;

            case userMessage.startsWith('.ship'):
                if (!isGroup) {
                    await sock.sendMessage(chatId, {
                        text: 'এই command শুধু group-এ ব্যবহার করা যাবে!',
                        ...channelInfo
                    }, { quoted: message });
                    return;
                }
                await shipCommand(sock, chatId, message, { args: userMessage.trim().split(/\s+/).slice(1) });
                break;

            case userMessage === '.groupinfo' || userMessage === '.infogp' || userMessage === '.infogrupo':
                if (!isGroup) {
                    await sock.sendMessage(chatId, {
                        text: 'এই command শুধু group-এ ব্যবহার করা যাবে!',
                        ...channelInfo
                    }, { quoted: message });
                    return;
                }
                await groupInfoCommand(sock, chatId, message);
                break;

            case userMessage === '.resetlink' || userMessage === '.revoke' || userMessage === '.anularlink':
                if (!isGroup) {
                    await sock.sendMessage(chatId, {
                        text: 'এই command শুধু group-এ ব্যবহার করা যাবে!',
                        ...channelInfo
                    }, { quoted: message });
                    return;
                }
                await resetlinkCommand(sock, chatId, senderId);
                break;

            case userMessage === '.staff' || userMessage === '.admins' || userMessage === '.listadmin':
                if (!isGroup) {
                    await sock.sendMessage(chatId, {
                        text: 'এই command শুধু group-এ ব্যবহার করা যাবে!',
                        ...channelInfo
                    }, { quoted: message });
                    return;
                }
                await staffCommand(sock, chatId, message);
                break;

            case userMessage.startsWith('.tourl') || userMessage.startsWith('.url'):
                await urlCommand(sock, chatId, message);
                break;

            case userMessage.startsWith('.emojimix') || userMessage.startsWith('.emix'):
                await emojimixCommand(sock, chatId, message);
                break;

            case userMessage.startsWith('.tg') || userMessage.startsWith('.stickertelegram') || userMessage.startsWith('.tgsticker') || userMessage.startsWith('.telesticker'):
                await stickerTelegramCommand(sock, chatId, message);
                break;

            case userMessage === '.vv':
                await viewOnceCommand(sock, chatId, message);
                break;

            case userMessage === '.clearsession' || userMessage === '.clearsesi':
                await clearSessionCommand(sock, chatId, message);
                break;

            case userMessage === '.pairmode' || userMessage.startsWith('.pairmode '): {
                const pairmodeArgs = userMessage.split(' ').slice(1).join(' ');
                await pairmodeCommand(sock, chatId, message, pairmodeArgs);
                break;
            }

            case userMessage.startsWith('.autostatus'): {                const autoStatusArgs = userMessage.split(' ').slice(1);
                await autoStatusCommand(sock, chatId, message, autoStatusArgs);
                break;
            }

            case userMessage.startsWith('.metallic'):
                await textmakerCommand(sock, chatId, message, userMessage, 'metallic');
                break;

            case userMessage.startsWith('.ice'):
                await textmakerCommand(sock, chatId, message, userMessage, 'ice');
                break;

            case userMessage.startsWith('.snow'):
                await textmakerCommand(sock, chatId, message, userMessage, 'snow');
                break;

            case userMessage.startsWith('.impressive'):
                await textmakerCommand(sock, chatId, message, userMessage, 'impressive');
                break;

            case userMessage.startsWith('.matrix'):
                await textmakerCommand(sock, chatId, message, userMessage, 'matrix');
                break;

            case userMessage.startsWith('.light'):
                await textmakerCommand(sock, chatId, message, userMessage, 'light');
                break;

            case userMessage.startsWith('.neon'):
                await textmakerCommand(sock, chatId, message, userMessage, 'neon');
                break;

            case userMessage.startsWith('.devil'):
                await textmakerCommand(sock, chatId, message, userMessage, 'devil');
                break;

            case userMessage.startsWith('.purple'):
                await textmakerCommand(sock, chatId, message, userMessage, 'purple');
                break;

            case userMessage.startsWith('.thunder'):
                await textmakerCommand(sock, chatId, message, userMessage, 'thunder');
                break;

            case userMessage.startsWith('.leaves'):
                await textmakerCommand(sock, chatId, message, userMessage, 'leaves');
                break;

            case userMessage.startsWith('.1917'):
                await textmakerCommand(sock, chatId, message, userMessage, '1917');
                break;

            case userMessage.startsWith('.arena'):
                await textmakerCommand(sock, chatId, message, userMessage, 'arena');
                break;

            case userMessage.startsWith('.hacker'):
                await textmakerCommand(sock, chatId, message, userMessage, 'hacker');
                break;

            case userMessage.startsWith('.sand'):
                await textmakerCommand(sock, chatId, message, userMessage, 'sand');
                break;

            case userMessage.startsWith('.blackpink'):
                await textmakerCommand(sock, chatId, message, userMessage, 'blackpink');
                break;

            case userMessage.startsWith('.glitch'):
                await textmakerCommand(sock, chatId, message, userMessage, 'glitch');
                break;

            case userMessage.startsWith('.fire'):
                await textmakerCommand(sock, chatId, message, userMessage, 'fire');
                break;

            case userMessage.startsWith('.antidelete'): {
                const antideleteMatch = userMessage.slice(11).trim();
                await handleAntideleteCommand(sock, chatId, message, antideleteMatch);
                break;
            }

            case userMessage.startsWith('.antiedit'): {
                const antieditMatch = userMessage.slice(9).trim();
                await handleAntieditCommand(sock, chatId, message, antieditMatch);
                break;
            }

            case userMessage === '.surrender':
                await handleTicTacToeMove(sock, chatId, senderId, 'surrender');
                break;

            case userMessage === '.cleartmp':
                await clearTmpCommand(sock, chatId, message);
                break;

            case userMessage === '.setpp':
                await setProfilePicture(sock, chatId, message);
                break;

            case userMessage.startsWith('.setgdesc'): {
                const text = rawText.slice(9).trim();
                await setGroupDescription(sock, chatId, senderId, text, message);
                break;
            }

            case userMessage.startsWith('.setgname'): {
                const text = rawText.slice(9).trim();
                await setGroupName(sock, chatId, senderId, text, message);
                break;
            }

            case userMessage.startsWith('.setgpp'):
                await setGroupPhoto(sock, chatId, senderId, message);
                break;

            case userMessage.startsWith('.instagram') || userMessage.startsWith('.insta') || userMessage === '.ig' || userMessage.startsWith('.ig '):
                await instagramCommand(sock, chatId, message);
                break;

            case userMessage.startsWith('.igsc'):
                await igsCommand(sock, chatId, message, true);
                break;

            case userMessage.startsWith('.igs'):
                await igsCommand(sock, chatId, message, false);
                break;

            case userMessage.startsWith('.fb') || userMessage.startsWith('.facebook'):
                await facebookCommand(sock, chatId, message);
                break;

            case userMessage.startsWith('.music'):
                await playCommand(sock, chatId, message);
                break;

            case userMessage === '.pair' || userMessage.startsWith('.pair '):
                await pairCommand(sock, chatId, message, rawText.slice(5).trim());
                commandExecuted = true;
                break;

            case userMessage.startsWith('.spotify'):
                await spotifyCommand(sock, chatId, message);
                break;

            case userMessage.startsWith('.play') || userMessage.startsWith('.mp3') || userMessage.startsWith('.ytmp3') || userMessage.startsWith('.song'):
                await songCommand(sock, chatId, message, rawText);
                break;

            case userMessage.startsWith('.video') || userMessage.startsWith('.ytmp4'):
                await videoCommand(sock, chatId, message);
                break;

            case userMessage.startsWith('.tiktok') || userMessage.startsWith('.tt'):
                await tiktokCommand(sock, chatId, message);
                break;

            case userMessage === '.ai' || userMessage.startsWith('.ai ') || userMessage.startsWith('.gpt') || userMessage.startsWith('.gemini'): {
                // .ai <question> provider charai, .ai <provider> <question>-o
                // (Msk 2026-12-19: .ai hello-te hello provider dhore error).
                // Shudhu control/provider word (.ai reload, .ai gemini) owner
                // control-e jabe, proshno thakle AI reply.
                const aiRest = rawText.trim().replace(/^\.(?:ai|gpt|gemini)\s*/i, '').trim();
                const aiWords = aiRest.split(/\s+/).filter(Boolean);
                const aiFirst = (aiWords[0] || '').toLowerCase();
                const AI_CONTROL = ['status','reload','refresh','discover','reset','sync'];
                const AI_PROVIDERS = ['auto','gemini','groq','openrouter','backup','deepseek','gpt','gpts5','gpt5','cerebras','sambanova','mistral'];
                if (userMessage.startsWith('.ai') && aiWords.length <= 1 && (AI_CONTROL.includes(aiFirst) || AI_PROVIDERS.includes(aiFirst))) {
                    const configuredOwner = message.key.fromMe || await isOwnerOrSudo.isBotOwner(senderId, sock, chatId, message);
                    if (configuredOwner) {
                        const handled = await handleOwnerDotCommand(sock, chatId, message, 'ai', aiRest);
                        if (handled) { commandExecuted = true; break; }
                    }
                }
                await aiCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            }

            case userMessage.startsWith('.translate') || userMessage.startsWith('.trt'): {
                const commandLength = userMessage.startsWith('.translate') ? 10 : 4;
                await handleTranslateCommand(sock, chatId, message, userMessage.slice(commandLength));
                return;
            }

            case userMessage.startsWith('.ss') || userMessage.startsWith('.ssweb') || userMessage.startsWith('.screenshot'): {
                const ssCommandLength = userMessage.startsWith('.screenshot') ? 11 : (userMessage.startsWith('.ssweb') ? 6 : 3);
                await handleSsCommand(sock, chatId, message, userMessage.slice(ssCommandLength).trim());
                break;
            }

            case userMessage.startsWith('.areact') || userMessage.startsWith('.autoreact') || userMessage.startsWith('.autoreaction'):
                await handleAreactCommand(sock, chatId, message, isOwnerOrSudoCheck);
                break;

            case userMessage.startsWith('.sudo') || userMessage.startsWith('.adm') || userMessage.startsWith('.tempadmin') || userMessage.startsWith('.tadmin'):
                await sudoCommand(sock, chatId, message);
                break;

            case userMessage.startsWith('.goodnight') || userMessage.startsWith('.lovenight') || userMessage.startsWith('.gn'):
                await goodnightCommand(sock, chatId, message, { args: userMessage.trim().split(/\s+/).slice(1) });
                break;

            case userMessage.startsWith('.shayari') || userMessage.startsWith('.shayri'):
                await shayariCommand(sock, chatId, message, userMessage.trim().split(/\s+/).slice(1));
                break;

            case userMessage === '.roseday':
                await rosedayCommand(sock, chatId, message);
                break;

            case userMessage.startsWith('.imagine') || userMessage.startsWith('.flux') || userMessage.startsWith('.dalle'):
                await imagineCommand(sock, chatId, message);
                break;

            case userMessage === '.uid' || userMessage.startsWith('.uid '): {
                const contextInfo = message.message?.extendedTextMessage?.contextInfo || {};
                const mentioned = Array.isArray(contextInfo.mentionedJid) ? contextInfo.mentionedJid : [];
                const args = rawText.trim().split(/\s+/).slice(1);
                const hasMentionRequest = args.some(arg => arg.startsWith('@'));
                const quoted = contextInfo.participant || contextInfo.remoteJid || '';
                const isReply = Boolean(contextInfo.quotedMessage && quoted);

                let candidates = [];
                if (mentioned.length) {
                    candidates = mentioned;
                } else if (isReply) {
                    candidates = [quoted, contextInfo.participantAlt, contextInfo.remoteJidAlt].filter(Boolean);
                } else if (hasMentionRequest) {
                    const numericMention = args.map(arg => arg.replace(/^@/, '').replace(/\D/g, '')).find(Boolean);
                    if (numericMention) candidates = [numericMention + '@s.whatsapp.net'];
                } else {
                    candidates = [
                        message.key?.participantAlt,
                        message.key?.remoteJidAlt,
                        message.key?.participant,
                        message.key?.remoteJid,
                        senderId
                    ].filter(Boolean);
                }

                if (!candidates.length) {
                    await sock.sendMessage(chatId, {
                        text: '❌ মেনশন করা ব্যক্তির ID পাওয়া যায়নি। WhatsApp থেকে কাউকে আসল Mention করে আবার .uid @user দিন।'
                    }, { quoted: message });
                    break;
                }

                let targetId = candidates.find(value => typeof value === 'string' && value.endsWith('@lid')) || candidates[0];
                let targetName = '';
                const contact = sock.contacts?.[targetId] || sock.store?.contacts?.[targetId] || {};
                targetName = contact.name || contact.notify || contact.verifiedName || '';

                if (isGroup) {
                    try {
                        const metadata = await sock.groupMetadata(chatId);
                        const participant = (metadata.participants || []).find(p => {
                            const ids = [p.id, p.lid, p.phoneNumber, p.phone_number].filter(Boolean);
                            return ids.some(id => candidates.includes(id)) || ids.includes(targetId);
                        });
                        if (participant) {
                            targetName = targetName || participant.name || participant.notify || participant.verifiedName || '';
                            const lid = [participant.lid, participant.id].find(id => typeof id === 'string' && id.endsWith('@lid'));
                            if (lid) targetId = lid;
                        }
                    } catch (error) {
                        console.log('[UID] Group contact lookup failed:', error.message);
                    }
                }

                const isSelf = candidates.some(id => id === senderId || id === message.key?.participant || id === message.key?.remoteJid);
                if (isSelf) targetName = targetName || message.pushName || 'Unknown';
                targetName = targetName || 'Unknown';

                await sock.sendMessage(chatId, {
                    text: '🆔 *MAHIRU • WHATSAPP UID :*\n\n' +
                        '👤 *Name:* ' + targetName + '\n' +
                        '🆔 *UID:* ' + targetId
                }, { quoted: message });
                commandExecuted = true;
                break;
            }

            case userMessage === '.jid':
                await groupJidCommand(sock, chatId, message);
                break;

            case userMessage.startsWith('.autotyping'):
                await autotypingCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            case userMessage.startsWith('.autoread'):
                await autoreadCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            case userMessage.startsWith('.heart'):
                await handleHeart(sock, chatId, message);
                break;

            case userMessage.startsWith('.horny'): {
                const parts = userMessage.trim().split(/\s+/);
                const args = ['horny', ...parts.slice(1)];                await miscCommand(sock, chatId, message, args);
                break;
            }

            case userMessage.startsWith('.circle'): {
                const parts = userMessage.trim().split(/\s+/);
                const args = ['circle', ...parts.slice(1)];
                await miscCommand(sock, chatId, message, args);
                break;
            }

            case userMessage.startsWith('.lgbt'): {
                const parts = userMessage.trim().split(/\s+/);
                const args = ['lgbt', ...parts.slice(1)];
                await miscCommand(sock, chatId, message, args);
                break;
            }

            case userMessage.startsWith('.lolice'): {
                const parts = userMessage.trim().split(/\s+/);
                const args = ['lolice', ...parts.slice(1)];
                await miscCommand(sock, chatId, message, args);
                break;
            }

            case userMessage.startsWith('.simpcard'): {
                const parts = userMessage.trim().split(/\s+/);
                const args = ['simpcard', ...parts.slice(1)];
                await miscCommand(sock, chatId, message, args);
                break;
            }

            case userMessage.startsWith('.tonikawa'): {
                const parts = userMessage.trim().split(/\s+/);
                const args = ['tonikawa', ...parts.slice(1)];
                await miscCommand(sock, chatId, message, args);
                break;
            }

            case userMessage.startsWith('.its-so-stupid'): {
                const parts = userMessage.trim().split(/\s+/);
                const args = ['its-so-stupid', ...parts.slice(1)];
                await miscCommand(sock, chatId, message, args);
                break;
            }

            case userMessage.startsWith('.namecard'): {
                const parts = userMessage.trim().split(/\s+/);
                const args = ['namecard', ...parts.slice(1)];
                await miscCommand(sock, chatId, message, args);
                break;
            }

            case userMessage.startsWith('.oogway2'):
            case userMessage.startsWith('.oogway'): {
                const parts = userMessage.trim().split(/\s+/);
                const sub = userMessage.startsWith('.oogway2') ? 'oogway2' : 'oogway';
                const args = [sub, ...parts.slice(1)];
                await miscCommand(sock, chatId, message, args);
                break;
            }

            case userMessage.startsWith('.tweet'): {
                const parts = userMessage.trim().split(/\s+/);
                const args = ['tweet', ...parts.slice(1)];
                await miscCommand(sock, chatId, message, args);
                break;
            }

            case userMessage.startsWith('.ytcomment'): {
                const parts = userMessage.trim().split(/\s+/);
                const args = ['youtube-comment', ...parts.slice(1)];
                await miscCommand(sock, chatId, message, args);
                break;
            }

            case userMessage.startsWith('.comrade'):
            case userMessage.startsWith('.gay'):
            case userMessage.startsWith('.glass'):
            case userMessage.startsWith('.jail'):
            case userMessage.startsWith('.passed'):
            case userMessage.startsWith('.triggered'): {
                const parts = userMessage.trim().split(/\s+/);
                const sub = userMessage.slice(1).split(/\s+/)[0];
                const args = [sub, ...parts.slice(1)];
                await miscCommand(sock, chatId, message, args);
                break;
            }

            case userMessage === '.animu' || userMessage.startsWith('.animu '): {
                const parts = userMessage.trim().split(/\s+/);
                const args = parts.slice(1);
                await animeCommand(sock, chatId, message, args);
                break;
            }

            case userMessage.startsWith('.nom'):
            case userMessage.startsWith('.poke'):
            case userMessage.startsWith('.cry'):
            case userMessage.startsWith('.kiss'):
            case userMessage.startsWith('.pat'):
            case userMessage.startsWith('.hug'):
            case userMessage.startsWith('.wink'):
            case userMessage.startsWith('.facepalm'):
            case userMessage.startsWith('.face-palm'):
            case userMessage.startsWith('.animuquote'):
            case userMessage.startsWith('.quote'):
            case userMessage.startsWith('.loli'): {
                const parts = userMessage.trim().split(/\s+/);
                let sub = parts[0].slice(1);
                if (sub === 'facepalm') sub = 'face-palm';
                if (sub === 'quote' || sub === 'animuquote') sub = 'quote';
                await animeCommand(sock, chatId, message, [sub]);
                break;
            }

            case userMessage === '.crop':
                await stickercropCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            case userMessage.startsWith('.pies'): {
                const parts = rawText.trim().split(/\s+/);
                const args = parts.slice(1);
                await piesCommand(sock, chatId, message, args);
                commandExecuted = true;
                break;
            }

            case userMessage === '.china':
                await piesAlias(sock, chatId, message, 'china');
                commandExecuted = true;
                break;

            case userMessage === '.indonesia':
                await piesAlias(sock, chatId, message, 'indonesia');
                commandExecuted = true;
                break;

            case userMessage === '.japan':
                await piesAlias(sock, chatId, message, 'japan');
                commandExecuted = true;
                break;

            case userMessage === '.korea':
                await piesAlias(sock, chatId, message, 'korea');
                commandExecuted = true;
                break;

            case userMessage === '.india':
                await piesAlias(sock, chatId, message, 'india');
                commandExecuted = true;
                break;

            case userMessage === '.malaysia':
                await piesAlias(sock, chatId, message, 'malaysia');
                commandExecuted = true;
                break;

            case userMessage === '.thailand':
                await piesAlias(sock, chatId, message, 'thailand');
                commandExecuted = true;
                break;

            case userMessage === '.update' || userMessage.startsWith('.update '): {
                const parts = rawText.trim().split(/\s+/);
                const zipArg = parts[1] === 'public' ? 'public' : (parts[1] === 'private' ? 'private' : (parts[1] && parts[1].startsWith('http') ? parts[1] : ''));
                await updateCommand(sock, chatId, message, zipArg);
                commandExecuted = true;
                break;
            }

            case userMessage.startsWith('.removebg') || userMessage.startsWith('.rmbg') || userMessage.startsWith('.nobg'):
                await removebgCommand.exec(sock, message, userMessage.split(' ').slice(1));
                break;

            case userMessage.startsWith('.remini') || userMessage.startsWith('.enhance') || userMessage.startsWith('.upscale'):
                await reminiCommand(sock, chatId, message, userMessage.split(' ').slice(1));
                break;

            case userMessage.startsWith('.sora'):
                await soraCommand(sock, chatId, message);
                break;

            default:
                // Dynamic command (.dcmd add) asole execute hobe
                if (userMessage.startsWith('.')) {
                    try {
                        const dynOwner = message.key.fromMe ||
                            await isOwnerOrSudo.isBotOwner(senderId, sock, chatId, message).catch(() => false);
                        const dyn = await require('./lib/dynamicCommands').tryExecuteDynamicCommand({
                            rawText, chatId, isGroup, isOwner: Boolean(dynOwner),
                            pushName: message.pushName || ''
                        });
                        if (dyn?.handled) {
                            if (dyn.reply) await sock.sendMessage(chatId, { text: dyn.reply }, { quoted: message });
                            commandExecuted = true;
                            break;
                        }
                    } catch (e) { console.error('[DCMD] execute failed:', e?.message || e); }
                }
                if (!isGroup && userMessage.startsWith('.')) {
                    try {
                        const configuredOwner = message.key.fromMe ||
                            await isOwnerOrSudo.isBotOwner(senderId, sock, chatId, message);
                        if (configuredOwner) {
                            const parts = rawText.trim().split(/\s+/);
                            const handled = await handleOwnerDotCommand(
                                sock,
                                chatId,
                                message,
                                (parts[0] || '').slice(1),
                                parts.slice(1).join(' ')
                            );
                            if (handled) {
                                commandExecuted = true;
                                break;
                            }
                        }
                    } catch (ownerCommandError) {
                        console.error('[OWNER AGENT] Dot-command failed:', ownerCommandError?.message || ownerCommandError);
                    }
                }
                // Mistyped command? Suggest the closest real one.
                if (userMessage.startsWith('.')) {
                    const typedCmd = userMessage.split(/\s+/)[0];
                    const suggestion = suggestCommand(typedCmd);
                    if (suggestion) {
                        await sock.sendMessage(chatId, {
                            text: `❌ \`${typedCmd}\` নামে কোনো command নেই।\n🤔 আপনি কি \`.${suggestion}\` command-টা টাইপ করতে চাচ্ছিলেন?`
                        }, { quoted: message });
                        commandExecuted = true;
                        break;
                    }
                }
                if (isGroup) {
                    await handleTagDetection(sock, chatId, message, senderId);
                    await handleMentionDetection(sock, chatId, message);
                }
                commandExecuted = false;
                break;
        }

        if (commandExecuted !== false) {
            await showTypingAfterCommand(sock, chatId);
        }

        // Function to handle .jid command
        async function groupJidCommand(sock, chatId, message) {
            const groupJid = message.key.remoteJid;

            if (!groupJid.endsWith('@g.us')) {
                return await sock.sendMessage(chatId, {
                    text: "❌ This command can only be used in a group."
                });
            }

            await sock.sendMessage(chatId, {
                text: `✅ Group JID: ${groupJid}`
            }, {
                quoted: message
            });
        }

        if (userMessage.startsWith('.')) {
            await addCommandReaction(sock, message);
        }

    } catch (error) {
        console.error('❌ Error in message handler:', error);

        if (chatId) {
            try {
                await sock.sendMessage(chatId, {
                    text: '❌ Failed to process command!',
                    ...channelInfo
                });
            } catch (sendError) {
                console.error('Could not send error message:', sendError);
            }
        }
    }
}

async function handleGroupParticipantUpdate(sock, update) {
    return require('./lib/botScope').runWithSock(sock, () => handleGroupParticipantUpdateScoped(sock, update));
}
async function handleGroupParticipantUpdateScoped(sock, update) {
    // Real joiners: group-participants.update add/invite, OR a
    // groups.upsert snapshot diff (Baileys v7 can deliver a join
    // ONLY as a snapshot — excluding it meant no welcome and no
    // history at all, Msk 2026-12-15). First snapshot only seeds
    // the baseline, so restart never welcomes existing members.
    const joinInfo = (() => {
        try {
            const { id, participants, action, source } = update || {};
            const a = String(action || '').trim().toLowerCase();
            if (typeof id !== 'string' || !id.endsWith('@g.us')) return { joiners: [], realJoin: false };
            const tracker = require('./lib/joinTracker');
            if (source === 'groups.upsert') {
                const joiners = tracker.diffSnapshot(sock, id, participants);
                return { joiners, realJoin: joiners.length > 0, fromSnapshot: true };
            }
            if (a === 'add' || a === 'invite') {
                // Invite-link join-e participants khali aste pare,
                // joiner author-e thake (Msk 2026-12-17). Admin-add-e
                // participants thakei, tai author fallback sudhu
                // invite-e — admin-ke welcome/history jabe na.
                const joiners = (participants && participants.length) ? participants
                    : (a === 'invite' && update.author ? [update.author] : []);
                tracker.noteParticipants(sock, id, joiners);
                return { joiners, realJoin: joiners.length > 0, fromSnapshot: false };
            }
            if (a === 'remove' || a === 'leave') tracker.forgetParticipants(sock, id, participants);
            return { joiners: [], realJoin: false };
        } catch { return { joiners: [], realJoin: false }; }
    })();
    // Silent ON: welcome/leave/notices stay off, but the official
    // history bundle still goes automatically on a real join (Msk
    // 2026-12-15). Full OFF: socket is closed, nothing goes.
    try {
        const powerMode = require('./lib/botMode').modeForSock(sock);
        if (powerMode === 'off') return;
        if (powerMode === 'silent') {
            const { id } = update || {};
            if (joinInfo.realJoin && typeof id === 'string' && id.endsWith('@g.us')) {
                try { await require('./lib/groupHistory').sendHistoryToNewMembers(sock, id, joinInfo.joiners); }
                catch (e) { console.error('[GROUP HISTORY] silent join send failed:', e?.message || e); }
            }
            return;
        }
    } catch {}
    try {
        const { id, participants, action, author, source, subject: eventGroupName } = update || {};
        const actionName = String(action || '').trim().toLowerCase();
        const groupId = typeof id === 'string' ? id.trim() : '';

        console.log('[GROUP ACCESS] Participant update received:', {
            groupId: groupId || 'missing',
            action: actionName || 'missing',
            participantCount: Array.isArray(participants) ? participants.length : 0
        });

        if (!groupId.endsWith('@g.us')) return;
        // Federation Ban: fbanned keu join korlei auto kick (groups.upsert
        // snapshot-e na — bot notun group-e add hole purano member kick na).
        if ((actionName === 'add' || actionName === 'invite') && source !== 'groups.upsert') {
            try { await require('./lib/federationBan').enforceOnJoin(sock, groupId, participants); } catch {}
        }

        // Telegram group activity notice + raid protection
        try {
            if (source !== 'groups.upsert') {
                const tgExtra = require('./lib/telegramExtra');
                let gName = String(eventGroupName || '').trim();
                if (!gName) { try { gName = (await sock.groupMetadata(id))?.subject || 'Group'; } catch { gName = 'Group'; } }
                const count = Array.isArray(participants) ? participants.length : 0;
                const labels = {
                    add: `➕ ${count}জন group-এ যোগ দিয়েছেন`, invite: `➕ ${count}জন group-এ যোগ দিয়েছেন`,
                    remove: `➖ ${count}জন group থেকে বের হয়ে গেছেন`, leave: `➖ ${count}জন group ছেড়ে গেছেন`,
                    promote: `⬆️ ${count}জন admin হয়েছেন`, demote: `⬇️ ${count}জনের admin পদ সরানো হয়েছে`
                };
                // Join notice history result-soho jabe (Msk 2026-12-17):
                // real join hole notice-ta history sesh howar pore pathano hoy.
                const deferJoinNotice = (actionName === 'add' || actionName === 'invite') && joinInfo.realJoin;
                if (labels[actionName] && tgExtra.getJoinLeaveLog() && !deferJoinNotice) {
                    require('./lib/telegramControl').notifyGroupActivity(
                        `${labels[actionName]}\n👥 ${gName}\n⏰ ${formatDhaka()}`, id, sock?.__mahiruSlot);
                }
                if ((actionName === 'add' || actionName === 'invite') && tgExtra.getRaid(id)) {
                    global.__mahiruRaidJoins = global.__mahiruRaidJoins || {};
                    const now = Date.now();
                    const arr = (global.__mahiruRaidJoins[id] || []).filter(t => now - t < 60000);
                    for (let i = 0; i < Math.max(1, count); i++) arr.push(now);
                    global.__mahiruRaidJoins[id] = arr;
                    if (arr.length >= 5) {
                        global.__mahiruRaidJoins[id] = [];
                        try { await sock.groupSettingUpdate(id, 'announcement'); } catch {}
                        require('./lib/telegramControl').notifyGroupActivity(
                            `🚨 RAID ALERT: ১ মিনিটে ${arr.length}জন join করেছেন!\n👥 ${gName}\n📣 Announce-only চালু করে দেওয়া হয়েছে।`, id, sock?.__mahiruSlot);
                    }
                }
            }
        } catch {}

        // Notify the group and owner when Mahiru itself is added.
        if (actionName === 'add' || actionName === 'invite') {
            console.log('[GROUP ACCESS] Participant add event received:', {
                groupId: id,
                participantCount: Array.isArray(participants) ? participants.length : 0,
                botId: normalizeGroupParticipantJid(sock?.user?.id || sock?.authState?.creds?.me?.id),
                botLid: normalizeGroupParticipantJid(sock?.user?.lid || sock?.authState?.creds?.me?.lid)
            });
            // Use the same participant-identity matcher as the remove handler first.
            // Only fall back to a metadata membership check when the event payload is incomplete.
            const botParticipantMatched = await isBotInParticipantUpdate(sock, participants);
            // Only groups.upsert carries a full member snapshot, so only that source
            // may use metadata membership as a fallback. A normal member-join event
            // must never be mistaken for Mahiru being added to the group.
            // Snapshot diff with real joiners: bot was already in the
            // group (it is in the baseline), a member joined — that
            // is not Mahiru being added, unless the bot itself is
            // one of the diff joiners.
            const botWasAdded = source === 'groups.upsert'
                ? (joinInfo.realJoin
                    ? await isBotInParticipantUpdate(sock, joinInfo.joiners)
                    : (botParticipantMatched || await isBotCurrentlyInGroup(sock, id, participants)))
                : botParticipantMatched;
            console.log('[GROUP ACCESS] Add event identity check:', {
                groupId: id,
                botWasAdded,
                botParticipantMatched,
                participantCount: Array.isArray(participants) ? participants.length : 0,
                participantFormats: (Array.isArray(participants) ? participants : []).map(p =>
                    typeof p === 'string' ? p.split('@').pop() : Object.keys(p || {}).join(',')
                )
            });

            if (botWasAdded) {
                // Asol group name: event/metadata subject ".." type
                // placeholder hole setake name dhore theme jawa jabe
                // na (Msk 2026-12-25 screenshot-e Group Name: "..").
                // Metadata barbar fetch kore asol name boshe.
                const groupNoticeLib = require('./lib/groupNotice');
                const resolvedName = await groupNoticeLib.resolveGroupName(sock, id, eventGroupName, {
                    wait: waitForGroupUpdate,
                    onError: (metadataError, attempt) => console.warn(
                        '[GROUP ACCESS] Could not read new group metadata (attempt ' + attempt + '):',
                        metadataError?.message || metadataError),
                });
                const groupName = resolvedName.name;
                let memberCount = resolvedName.memberCount ||
                    (source === 'groups.upsert' && Array.isArray(participants) ? participants.length : 0);

                // Adder label: WhatsApp notices tag them (@Name + mentions),
                // Telegram shows name + wa.me link. Never raw LID/ID/number
                // (Msk 2026-12-13 06:51). Unknown name -> generic label.
                const adderLabel = author
                    ? await formatUserLabel(sock, author, { chatId: id }).catch(() => null)
                    : null;
                const adderTag = adderLabel?.tag && adderLabel.tag !== 'Unknown' ? adderLabel.tag : 'একজন member';
                const adderMentions = adderLabel?.mentions?.length ? adderLabel.mentions : undefined;
                const ownerMention = await ownerMentionTag(sock, { chatId: id }).catch(() => ({ tag: OWNER_CONTACT_TAG, mentions: [] }));
                const noticeMentions = [...new Set([...(adderMentions || []), ...(ownerMention.mentions || [])])];

                // Telegram approval notice — independent of metadata success
                // and of the WhatsApp notice markers below.
                try {
                    const tgNoticeSent = await require('./lib/telegramControl').notifyNewGroupJoined({
                        jid: id, name: groupName, memberCount,
                        addedByName: adderLabel?.name || '',
                        addedByLink: adderLabel?.name ? (adderLabel?.link || '') : '',
                        active: groupAccess.isActive(id), decided: groupAccess.hasDecision(id),
                        source: source || 'group-participants.update', slot: sock?.__mahiruSlot
                    });
                    console.log('[GROUP ACCESS] Telegram new-group notice result:', id, tgNoticeSent ? 'SENT' : 'not sent (see TG CONTROL log)');
                } catch (tgError) {
                    console.warn('[GROUP ACCESS] Telegram new-group notice failed:', tgError?.message || tgError);
                }

                // The group notice and owner notice are independent: one failure must not block the other.
                // Duto card-ei bhitore asol row button (Active/
                // Deactive/Delete, Msk 2026-12-25); shudhu owner/sudo
                // chapte parbe, chaple ek-i message edit hobe.
                const noticeCardInfo = {
                    groupId: id,
                    groupName,
                    adderTag,
                    ownerTag: ownerMention.tag || '',
                    timeText: formatDhaka(),
                    active: groupAccess.isActive(id),
                    decided: groupAccess.hasDecision(id),
                    mentions: noticeMentions,
                };
                const noticeMeta = {
                    chatId: '', groupName, adderTag,
                    ownerTag: ownerMention.tag || '',
                    timeText: noticeCardInfo.timeText,
                    mentions: noticeMentions,
                };
                if (!groupAccess.hasGroupNoticeSent(id) && !groupPublicNoticeInFlight.has(id)) {
                    groupPublicNoticeInFlight.add(id);
                    try {
                        let sent = null;
                        for (let attempt = 1; attempt <= 3 && !sent?.key?.id; attempt++) {
                            try {
                                if (attempt === 1) await waitForGroupUpdate(900);
                                sent = await groupNoticeLib.sendGroupNoticeCard(sock, id, noticeCardInfo);
                            } catch (error) {
                                console.error('[GROUP ACCESS] Group activation notice attempt failed:', {
                                    groupId: id, attempt, error: error?.message || String(error)
                                });
                                if (attempt < 3) await waitForGroupUpdate(1200);
                            }
                        }
                        if (sent?.key?.id) {
                            groupAccess.setPendingReply(sent.key.id, id, { ...noticeMeta, chatId: id });
                            groupAccess.markGroupNoticeSent(id);
                            console.log('[GROUP ACCESS] Initial activation notice sent in group:', id);
                        }
                    } finally {
                        groupPublicNoticeInFlight.delete(id);
                    }
                } else {
                    console.log('[GROUP ACCESS] Initial group notice already sent or in progress:', id);
                }

                if (!groupAccess.hasNoticeSent(id) && !groupOwnerNoticeInFlight.has(id)) {
                    const ownerJid = getOwnerInbox(sock);
                    if (ownerJid) {
                        groupOwnerNoticeInFlight.add(id);
                        try {
                            let notice;
                            let lastError;
                            for (let attempt = 1; attempt <= 3; attempt++) {
                                try {
                                    notice = await groupNoticeLib.sendGroupNoticeCard(sock, ownerJid, noticeCardInfo);
                                    break;
                                } catch (error) {
                                    lastError = error;
                                    console.error('[GROUP ACCESS] Owner activation notice attempt failed:', {
                                        groupId: id,
                                        attempt,
                                        ownerJid,
                                        error: error?.message || String(error)
                                    });
                                    if (attempt < 3) await waitForGroupUpdate(1200);
                                }
                            }

                            if (notice?.key?.id) {
                                // Notice-er songe group porichoy save: button chaple ba
                                // quote kore Active/Deactive/Delete likhle (self chat-eo,
                                // restart-er poreo) thik group-ei kaj hobe.
                                groupAccess.setPendingReply(notice.key.id, id, { ...noticeMeta, chatId: ownerJid });
                                groupAccess.markNoticeSent(id);
                                console.log('[GROUP ACCESS] Owner notified about bot being added:', id);
                            } else if (lastError) {
                                console.error('[GROUP ACCESS] Owner notification failed after retries:', lastError?.message || lastError);
                            }
                        } finally {
                            groupOwnerNoticeInFlight.delete(id);
                        }
                    } else {
                        console.error('[GROUP ACCESS] Owner inbox could not be resolved; new-group owner notice skipped:', id);
                    }
                } else {
                    console.log('[GROUP ACCESS] Owner notice already sent or in progress:', id);
                }
            } else {
                console.log('[GROUP ACCESS] Add event received, but bot membership is not confirmed yet:', id);
            }
        }

        const isPublic = privateMode.modeFromData(botAccessData(sock), true) === 'public';

        // Notify the owner if the bot itself is removed from a group.
        if (isPublic && (actionName === 'remove' || actionName === 'leave')) {
            const botWasRemoved = await isBotInParticipantUpdate(sock, participants);
            console.log('[GROUP ACCESS] Remove event identity check:', {
                groupId: id,
                botWasRemoved,
                participantCount: Array.isArray(participants) ? participants.length : 0
            });

            if (botWasRemoved) {
                // Clear one-time add notices so a later re-add sends fresh notices.
                try {
                    groupAccess.resetGroupNotices(id);
                    console.log('[GROUP ACCESS] Cleared old add-notice markers after bot removal:', id);
                } catch (resetError) {
                    console.error('[GROUP ACCESS] Could not reset add-notice markers:', resetError?.message || resetError);
                }

                let groupName = String(eventGroupName || '').trim();
                try {
                    const metadata = await sock.groupMetadata(id);
                    groupName = String(metadata?.subject || groupName || '').trim();
                } catch (metadataError) {
                    console.warn('[GROUP ACCESS] Could not read removed group name:', metadataError?.message || metadataError);
                }
                groupName = require('./lib/groupNotice').cleanGroupName(groupName);
                const remover = author ? await formatUserLabel(sock, author, { chatId: id }).catch(() => null) : null;
                await notifyOwner(sock,
                    '🚪 *MAHIRU BOT GROUP থেকে REMOVE হয়েছে*\n\n' +
                    '📛 *Group Name:* ' + groupName + '\n' +
                    '👤 *যিনি Remove করেছেন:* ' + (remover ? remover.tag : 'Unknown') + '\n' +
                    '⏰ *সময়:* ' + formatDhaka(),
                    remover ? { mentions: remover.mentions } : {}
                );
            }
        }

        if (actionName === 'promote') {
            if (!isPublic) return;
            await handlePromotionEvent(sock, id, participants, author);
            return;        }

        if (actionName === 'demote') {
            if (!isPublic) return;
            await handleDemotionEvent(sock, id, participants, author);
            return;
        }

        console.log('[JOIN] update:', { source: source || 'group-participants.update',
            action: actionName, realJoin: joinInfo.realJoin,
            joiners: joinInfo.joiners?.length || 0, groupId });
        if (joinInfo.realJoin) {
            // Real joiners only: participant event, or groups.upsert
            // snapshot diff (first snapshot seeds, never welcomes
            // existing members). Each step guarded separately: a
            // transient Connection Closed in one must not block
            // the others.
            // Welcome + official history bundle BOTH go on every
            // real join, private mode-eo (Msk 2026-12-15 21:51:
            // "History send kore na, welcome message-o dey na" —
            // welcome was public-only, so private mode ate it;
            // welcome toggle OFF thakle handleJoinEvent nijei
            // skip kore). Silent is handled at the top (history
            // only, welcome off); Full OFF returned there too, so
            // this path is normal ON only.
            // History welcome-er pichone opekkha korbe na: welcome
            // metadata retry-te atke thakle history-o deri hoto.
            // Dutoi eksathe, ekta fail hole onnota cholbe.
            // Join notice jabe kina agei thik: gele history-r fol
            // oi ek card-ei, alada fail card duplicate na
            // (Msk 2026-12-26 screenshot-e dutai eshechilo).
            const joinNoticeExpected = (() => {
                try {
                    if (!require('./lib/telegramExtra').getJoinLeaveLog()) return false;
                    const slot = sock?.__mahiruSlot;
                    return require('./lib/botScope').runWithScope(slot ? 'sub:' + slot : 'main',
                        () => !require('./lib/telegramExtra').isGroupNoticeMuted(id));
                } catch { return false; }
            })();
            await Promise.allSettled([
                handleJoinEvent(sock, id, joinInfo.joiners)
                    .catch(e => console.error('[WELCOME] join handler failed:', e?.message || e)),
                require('./lib/groupHistory').sendHistoryToNewMembers(sock, id, joinInfo.joiners,
                    { suppressStandaloneNotice: joinNoticeExpected })
                    .catch(e => console.error('[GROUP HISTORY] join send failed:', e?.message || e)),
            ]);
            // Join notice-er sathei history gelo kina (Msk 2026-12-17)
            try {
                if ((actionName === 'add' || actionName === 'invite' || source === 'groups.upsert')
                    && require('./lib/telegramExtra').getJoinLeaveLog()) {
                    let gName = String(eventGroupName || '').trim();
                    if (!gName) { try { gName = (await sock.groupMetadata(id))?.subject || 'Group'; } catch { gName = 'Group'; } }
                    const hr = require('./lib/groupHistory').getLastHistoryResult(sock, id);
                    const botLabel = sock?.__mahiruSlot ? 'Sub-Bot' : 'Main Bot';
                    const histLine = hr
                        ? (hr.ok ? `📜 History (${botLabel}): পাঠানো হয়েছে` : `📜 History (${botLabel}): পাঠানো হয়নি — ${hr.reason}`)
                        : `📜 History (${botLabel}): জানা যায়নি`;
                    require('./lib/telegramControl').notifyGroupActivity(
                        `➕ ${joinInfo.joiners.length}জন group-এ যোগ দিয়েছেন\n👥 ${gName}\n${histLine}\n⏰ ${formatDhaka()}`,
                        id, sock?.__mahiruSlot);
                }
            } catch {}
        }

        if (actionName === 'remove' || actionName === 'leave') {
            try { await handleLeaveEvent(sock, id, participants); }
            catch (e) { console.error('[GOODBYE] leave handler failed:', e?.message || e); }
        }

    } catch (error) {
        console.error('Error in handleGroupParticipantUpdate:', error);
        // A failure in the bot-added/notice flow above must never swallow
        // a real member join: still try the welcome (its own dedupe
        // prevents a double welcome if it already ran).
        try {
            const { id } = update || {};
            if (joinInfo.realJoin && typeof id === 'string' && id.endsWith('@g.us')) {
                await handleJoinEvent(sock, id, joinInfo.joiners);
                try { await require('./lib/groupHistory').sendHistoryToNewMembers(sock, id, joinInfo.joiners); }
                catch (e) { console.error('[GROUP HISTORY] fallback join send failed:', e?.message || e); }
            }
        } catch (e) { console.error('[WELCOME] fallback join handler failed:', e?.message || e); }
    }
}

module.exports = {
    grantDynamicOwner: dynamicOwners.grantDynamicOwner,
    revokeDynamicOwner: dynamicOwners.revokeDynamicOwner,
    setLockdown: dynamicOwners.setLockdown,
    formatDynamicOwnersList: dynamicOwners.formatDynamicOwnersList,
    handleMessages,
    handleGroupParticipantUpdate,
    handleStatus: async (sock, status) => {
        try { if (require('./lib/botMode').isWhatsAppSilentSock(sock)) return; } catch {}
        // 17 Bhul theke shekhe: bot AI reply-te ❌ reaction (main+sub scoped)
        try {
            await require('./lib/botScope').runWithSock(sock, () => handleLearnReaction(sock, status, {
                isPrivileged: (reactor, chatId) => isOwnerOrSudo(reactor, sock, chatId, null).catch(() => false) }));
        } catch {}
        if (botToggle(sock, 'autostatus', true)) await handleStatusUpdate(sock, status, sock?.__mahiruBotKind === 'sub');
        const statusMessages = Array.isArray(status?.messages) ? status.messages : [status];
        for (const statusMessage of statusMessages) {
            if (statusMessage?.key?.remoteJid === 'status@broadcast') {
                await autoSaveStatus(sock, statusMessage);
            }
        }
    }
};