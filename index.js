/**
 * Mahiru Shiina WhatsApp Bot
 * Credits: MSK
 */
process.env.TZ = 'Asia/Dhaka'; // sob time Bangladesh (Dhaka), server jekhanei hok
// Self-restart child (after .update/restore): wait for the parent process
// to fully exit before connecting anything, so instance lock / WhatsApp /
// Telegram polling / Ryze never overlap with the old process.
try { require('./lib/selfRestart').waitForSelfRestartDelay(); } catch {}
const BOOT_AT = Date.now();
const bootLog = (stage) => console.log(`[BOOT +${((Date.now()-BOOT_AT)/1000).toFixed(1)}s] ${stage}`);
bootLog('process start');
try { require('./lib/ryzeSidecar').startRyzeSidecar(); } catch (e) { console.log('[RYZE] sidecar hook error (Mahiru unaffected):', e.message); }
try { require('./lib/videoCompressorSidecar').startVideoCompressorSidecar(); } catch (e) { console.log('[VCOMPRESS] sidecar hook error (Mahiru unaffected):', e.message); }
try { require('./lib/videoStickerServer').startVideoStickerServer(); } catch (e) { console.log('[VSTICKER] hook error (Mahiru unaffected):', e.message); }
const settings = require('./settings');
try { require('./lib/systemOptimizer').startOptimizer(); } catch (e) { console.log('[OPT] optimizer start skipped:', e.message); }
const { notifyOwner, sendToBotInboxAndOwner } = require('./lib/ownerNotify');

let activeSocket = null;
let invalidateActiveAuth = null; // set per-socket; stops creds writes pre-archive
let repairMainInProgress = false;
let lastPairingBootNoticeAt = 0;
const ownerErrorNoticeTimes = new Map();
const { isTransientError, errorFingerprint } = require('./lib/transientError');
const { errorRoute, slotFromError } = require('./lib/errorRouting');
const _timeFormat = (() => { try { return require('./lib/timeFormat'); } catch { return {}; } })();
const _dhakaFallback = () => new Date().toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', hour12: true, hourCycle: 'h12' }).replace(/(^| )0(?=:)/, '$112');
const formatDhaka = typeof _timeFormat.formatDhaka === 'function' ? _timeFormat.formatDhaka : _dhakaFallback;
const formatDhakaTime = typeof _timeFormat.formatDhakaTime === 'function' ? _timeFormat.formatDhakaTime : _dhakaFallback;
const originalConsoleError = console.error.bind(console);

function getErrorInfo(args) {
    const parts = [];
    let errorObject = null;
    for (const value of args) {
        if (value instanceof Error) {
            errorObject = errorObject || value;
            parts.push(value.stack || value.message || value.name);
        } else if (typeof value === 'string') {
            parts.push(value);
        } else {
            try { parts.push(JSON.stringify(value)); }
            catch { parts.push(String(value)); }
        }
    }
    const detail = parts.join(' ').slice(0, 1800) || 'Unknown error';
    const name = errorObject?.name || (detail.match(/\b(TypeError|ReferenceError|SyntaxError|RangeError|Error|FetchError|AxiosError)\b/) || [])[0] || 'Error';
    const message = errorObject?.message || detail.replace(/^.*?(?:Error|ERROR)[:\s-]*/i, '').slice(0, 500);
    const stack = errorObject?.stack || detail;
    let location = (stack.match(/(?:at .*?\()?((?:[A-Za-z]:)?[^\s()]+\.js:\d+(?::\d+)?)/) || [])[1];
    if (!location) {
        // console.error('...', e.message) loses the original stack;
        // fall back to the caller frame so report still names a file.
        const frames = String(new Error().stack || '').split('\n').slice(1);
        for (const frame of frames) {
            const m = frame.match(/((?:[A-Za-z]:)?[^\s()]+\.js:\d+:\d+)/);
            if (m && !/getErrorInfo|notifyOwnerError/.test(frame)) { location = m[1]; break; }
        }
    }
    location = location || 'লগে ফাইল/লাইন পাওয়া যায়নি';
    return { name, message, stack, location, detail };
}

function explainError(info) {
    const source = (info.name + ' ' + info.message + ' ' + info.detail).toLowerCase();
    if (/syntaxerror|unexpected token|unexpected identifier|missing\)/.test(source)) return 'কোডের Syntax ভুল—কোথাও bracket, quote, comma বা JavaScript লেখার নিয়মে সমস্যা আছে।';
    if (/referenceerror|is not defined/.test(source)) return 'কোনো variable/function ব্যবহার করা হয়েছে, কিন্তু সেটি declare বা import করা হয়নি।';
    if (/typeerror|cannot read propert|undefined|null/.test(source)) return 'কোনো value null/undefined বা ভুল type হওয়ায় তার property/function ব্যবহার করা যাচ্ছে না।';
    if (/enoent|no such file|not found/.test(source)) return 'প্রয়োজনীয় file বা folder পাওয়া যাচ্ছে না; path বা file name পরীক্ষা করতে হবে।';
    if (/econnrefused|enotfound|etimedout|network|socket hang up|fetch failed/.test(source)) return 'API/server/network connection ব্যর্থ হয়েছে; URL, server status বা internet connection পরীক্ষা করতে হবে।';
    if (/401|unauthorized|invalid api key|authentication/.test(source)) return 'API authentication ব্যর্থ—API key/token ভুল, expired বা অনুমতি নেই।';
    if (/403|forbidden/.test(source)) return 'Server access অনুমতি দেয়নি; permission, token বা provider restriction পরীক্ষা করতে হবে।';
    if (/enospc|no space left/.test(source)) return 'Hosting storage/temp space পূর্ণ হয়ে গেছে।';
    if (/heap out of memory|out of memory|allocation failed/.test(source)) return 'বটের memory/RAM শেষ হয়ে গেছে।';
    if (/rate.?limit|429|too many requests/.test(source)) return 'API rate limit অতিক্রম করেছে; কিছুক্ষণ অপেক্ষা বা request কমাতে হবে।';
    if (/bad decrypt|invalid.*session|logged.?out/.test(source)) return 'WhatsApp session/authentication সমস্যা; session status ও pairing পরীক্ষা করতে হবে।';
    return 'এই error-এর বিস্তারিত দেখে নির্দিষ্ট কারণ নির্ধারণ করতে হবে; নিচের message ও file/line দেখে সংশ্লিষ্ট অংশ পরীক্ষা করুন।';
}

async function notifyOwnerError(args, source = 'Console Error', opts = {}) {
    const info = getErrorInfo(Array.isArray(args) ? args : [args]);
    // Video download-er majher attempt fail (bot-check/format/search)
    // owner report-e jabe na; sob fallback sesh-e command-er final
    // error ekbar report hobe (2026-12-19 4:29 PM owner error).
    if (/\[VIDEO-DOWNLOAD\]/.test(info.message) || /\[VIDEO-DOWNLOAD\]/.test(info.detail)) return false;
    // Bhul backup file/key/kind sadharon user bhul — error report na.
    try { if (require('./lib/errorRouting').isUserBackupError(info.message + ' ' + info.detail)) return false; } catch {}
    // Transient WhatsApp disconnects self-reconnect; don't alarm the Owner.
    // (Logged-out / 401 still gets reported.)
    if (isTransientError(info.message) || isTransientError(info.detail)) return false;
    // Sub-bot error: slot context (botScope) ba log/source prefix
    // theke slot — report SHUDHU Bot Owner-er Telegram-e (sub-owner
    // na). WhatsApp copy shudhu
    // Bot Owner-er (main socket), sub user-ke kokhonoi na.
    let slot = Number(opts.slot) >= 1 ? Number(opts.slot) : null;
    if (!slot) { try { slot = require('./lib/botScope').slotOfScope(); } catch {} }
    if (!slot) slot = slotFromError(info.detail, source);
    const fingerprint = errorFingerprint(info.name, info.message) + (slot ? '|sub:' + slot : '');
    const now = Date.now();
    // একই error সর্বোচ্চ প্রতি ৪ ঘণ্টায় একবার Owner-কে পাঠানো হবে।
    if (now - (ownerErrorNoticeTimes.get(fingerprint) || 0) < 4 * 60 * 60 * 1000) return false;
    ownerErrorNoticeTimes.set(fingerprint, now);
    // Watchdog bot-কেও error signal (spam guard ওখানেও আছে)।
    try { void require('./lib/watchdogHeartbeat').sendWatchdogError(info.name + ': ' + info.message, source); } catch (_) {}

    const report = [
        '🚨 *MAHIRU ERROR REPORT*',
        '',
        '🔴 Error Name: ' + info.name,
        ...(slot ? ['🤖 Bot: Sub-Bot ' + slot] : []),
        '📍 Source: ' + source,
        '📂 File / Line: ' + info.location,
        // Never leak raw JID/LID/number in owner error reports.
        '🧾 Error: ' + info.message.replace(/\d{6,}@(lid|s\.whatsapp\.net|g\.us)/g, '[hidden]').slice(0, 700),
        '💡 সম্ভাব্য সমস্যা: ' + explainError(info),
        '⏰ সময়: ' + formatDhaka()
    ].join('\n');

    // Routing (owner 2026-12-14): Telegram bot errors ONLY to Telegram,
    // never WhatsApp. WhatsApp/other errors go to Telegram AND WhatsApp.
    const route = errorRoute(info.detail, source);
    let delivered = false;
    if (route.telegram) {
        try { delivered = await require('./lib/telegramControl').sendErrorReportNotice(report, { slot }) || delivered; }
        catch (e) { originalConsoleError('[ERROR REPORT] Telegram notice failed:', e?.message || e); }
    }
    if (route.whatsapp && activeSocket?.user) {
        try {
            const r = await sendToBotInboxAndOwner(activeSocket, { text: report });
            delivered = r.sent.length > 0 || delivered;
        } catch (sendError) {
            originalConsoleError('[ERROR REPORT] Could not notify owner:', sendError?.message || sendError);
        }
    }
    return delivered;
}

// Capture errors written through console.error, including errors caught inside commands.
console.error = (...args) => {
    originalConsoleError(...args);
    void notifyOwnerError(args, 'Console / Command Log');
};

const { Boom } = require('@hapi/boom')
const fs = require('fs')
const chalk = require('chalk')
const FileType = require('file-type')
const path = require('path')

// One-time storage filename migration: preserve existing runtime data after branding rename.
try {
    const dataDir = path.join(process.cwd(), 'data');
    const legacyFiles = [
        'maya_activity.json', 'maya_training.json', 'maya_live_models_cache.json',
        'maya_system_control.json', 'maya_web_watch.json', 'maya_phone_specs_cache.json',
        'maya_voice_studio.json', 'maya_schedules.json', 'maya_healer_state.json',
        'maya_outbox_queue.json', 'maya_style_dna.json', 'maya_vector_graph.json'
    ];
    for (const oldName of legacyFiles) {
        const oldPath = path.join(dataDir, oldName);
        const newPath = path.join(dataDir, oldName.replace(/^maya_/, 'mahiru_'));
        if (fs.existsSync(oldPath) && !fs.existsSync(newPath)) fs.renameSync(oldPath, newPath);
    }
    if (fs.existsSync(dataDir)) {
        for (const oldName of fs.readdirSync(dataDir)) {
            if (!oldName.startsWith('maya_backup_')) continue;
            const newPath = path.join(dataDir, oldName.replace(/^maya_backup_/, 'mahiru_backup_'));
            if (!fs.existsSync(newPath)) fs.renameSync(path.join(dataDir, oldName), newPath);
        }
    }
} catch (migrationError) {
    console.warn('[MAHIRU] Legacy data filename migration skipped:', migrationError?.message || migrationError);
}

// Recover missing/corrupt local data before loading modules that read JSON settings.
const persistentDataReady = require('./lib/persistent_data').start()
const axios = require('axios')
// Hot reload (Msk 2026-12-30): wrapper stable, bhitore handler
// global theke ashe — update-e socket na chhuye handler bodlay.
const handleMessages = (...a) => global.__mahiruHandlers.handleMessages(...a);
const handleGroupParticipantUpdate = (...a) => global.__mahiruHandlers.handleGroupParticipantUpdate(...a);
const handleStatus = (...a) => global.__mahiruHandlers.handleStatus(...a);
let _PhoneNumber = null;
const PhoneNumber = (...a) => (_PhoneNumber ??= require('awesome-phonenumber'))(...a); // lazy: heavy lib, only for name fallback
const { imageToWebp, videoToWebp, writeExifImg, writeExifVid } = require('./lib/exif')
const { smsg, isUrl, generateMessageTag, getBuffer, getSizeMedia, fetch, await, sleep, reSize } = require('./lib/myfunc')
const {
    default: makeWASocket,
    Browsers,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    fetchLatestWaWebVersion,
    generateForwardMessageContent,
    prepareWAMessageMedia,
    generateWAMessageFromContent,
    generateMessageID,
    downloadContentFromMessage,
    jidDecode,
    proto,
    jidNormalizedUser,
    makeCacheableSignalKeyStore,
    delay
} = require("@whiskeysockets/baileys")
const NodeCache = require("node-cache")
// Using a lightweight persisted store instead of makeInMemoryStore (compat across versions)
const pino = require("pino")
const readline = require("readline")
const { PHONENUMBER_MCC } = require('@whiskeysockets/baileys/lib/Utils/generics')
const { rmSync, existsSync } = require('fs')
const { join } = require('path')

// Import lightweight store
const store = require('./lib/lightweight_store')
const { startDailyBackup } = require('./commands/backup');

const { getOwnerInbox } = require('./lib/ownerNotify');

// Memory optimization - Force garbage collection if available
setInterval(() => {
    if (global.gc) {
        global.gc()
        console.log('🧹 Garbage collection completed')
    }
}, 60_000) // every 1 minute

// RAM monitoring/recovery is handled by lib/selfHealer.js.
// Avoid a second hard 400MB exit loop here: it bypasses cleanup,
// can race the self-healer, and causes unnecessary exit-code-1 restarts.

let phoneNumber = settings.ownerNumber || ''
let owner
let reconnectTimer = null
let startPromise = null

// Cross-process lock: only one Mahiru process may use this WhatsApp session
// from a shared hosting volume at a time.
let mahiruInstanceLockFd = null;
const mahiruInstanceLockPath = path.resolve('./.mahiru-instance.lock');
let mahiruInstanceLockToken = null;
let mahiruInstanceLockHeartbeat = null;

function acquireMahiruInstanceLock() {
    for (let attempt = 0; attempt < 3; attempt++) {
        const token = String(process.pid) + '-' + Date.now() + '-' + Math.random().toString(36).slice(2);
        const payload = { pid: process.pid, token, startedAt: new Date().toISOString(), heartbeatAt: Date.now() };
        try {
            const fd = fs.openSync(mahiruInstanceLockPath, 'wx', 0o600);
            fs.writeFileSync(fd, JSON.stringify(payload));
            mahiruInstanceLockFd = fd;
            mahiruInstanceLockToken = token;
            console.log('[INSTANCE LOCK] Acquired. PID=' + process.pid);
            mahiruInstanceLockHeartbeat = setInterval(() => {
                try {
                    payload.heartbeatAt = Date.now();
                    fs.ftruncateSync(fd, 0);
                    fs.writeSync(fd, JSON.stringify(payload), 0, 'utf8');
                    fs.fsyncSync(fd);
                } catch (error) {
                    originalConsoleError('[INSTANCE LOCK] Heartbeat failed:', error?.message || error);
                }
            }, 15000);
            if (typeof mahiruInstanceLockHeartbeat.unref === 'function') mahiruInstanceLockHeartbeat.unref();
            return true;
        } catch (error) {
            if (error.code !== 'EEXIST') throw error;
            let existing;
            let ageMs;
            try {
                ageMs = Date.now() - fs.statSync(mahiruInstanceLockPath).mtimeMs;
                existing = JSON.parse(fs.readFileSync(mahiruInstanceLockPath, 'utf8'));
            } catch {
                continue;
            }
            // Container restarts can reuse PID 7 (or another low PID) while
            // the lock file survives on the mounted volume. A lock written by
            // this same PID belongs to the previous process instance, not this
            // newly started Node process. Do not mistake its fresh mtime for a
            // live duplicate.
            const samePidFromPreviousInstance =
                Number(existing?.pid) === Number(process.pid) &&
                existing?.token !== mahiruInstanceLockToken;

            let ownerProcessAlive = false;
            if (!samePidFromPreviousInstance && Number.isInteger(Number(existing?.pid)) && Number(existing.pid) > 0) {
                try {
                    process.kill(Number(existing.pid), 0);
                    ownerProcessAlive = true;
                } catch (processError) {
                    ownerProcessAlive = processError?.code === 'EPERM';
                    if (processError?.code !== 'ESRCH' && processError?.code !== 'EPERM') {
                        throw processError;
                    }
                }
            }

            if (!samePidFromPreviousInstance && ownerProcessAlive) {
                throw new Error('Another Mahiru process is already using this session (PID ' +
                    (existing?.pid || 'unknown') + '). Stop the duplicate server/process before starting this instance.');
            }

            try {
                fs.unlinkSync(mahiruInstanceLockPath);
                console.log(samePidFromPreviousInstance
                    ? '[INSTANCE LOCK] Removed lock left by the previous container process (PID reused).'
                    : '[INSTANCE LOCK] Removed stale lock from a process that is no longer running.');
            } catch (unlinkError) {
                if (unlinkError.code !== 'ENOENT') throw unlinkError;
            }
        }
    }
    throw new Error('Could not acquire Mahiru instance lock after concurrent lock updates.');
}

function releaseMahiruInstanceLock() {
    if (mahiruInstanceLockHeartbeat) clearInterval(mahiruInstanceLockHeartbeat);
    mahiruInstanceLockHeartbeat = null;
    if (mahiruInstanceLockFd !== null) {
        try { fs.closeSync(mahiruInstanceLockFd); } catch {}
        mahiruInstanceLockFd = null;
    }
    try {
        const current = JSON.parse(fs.readFileSync(mahiruInstanceLockPath, 'utf8'));
        if (current?.token === mahiruInstanceLockToken) fs.unlinkSync(mahiruInstanceLockPath);
    } catch (error) {
        if (error.code !== 'ENOENT') originalConsoleError('[INSTANCE LOCK] Release warning:', error?.message || error);
    }
    mahiruInstanceLockToken = null;
}
process.once('exit', releaseMahiruInstanceLock);
process.once('SIGINT', () => { releaseMahiruInstanceLock(); process.exit(0); });
process.once('SIGTERM', () => { releaseMahiruInstanceLock(); process.exit(0); });
let conflictRetryDelay = 30000
let hasConnectedOnce = false
let reconnectAttempts = 0
let forbiddenHold = false // 403: reconnect loop bondho, owner ON/Restart-ei abar try
let pendingSessionRestoreNotice = null
let pendingFreshPairingNotice = false
function scheduleReconnect(reason = 'connection closed', delayMs = 5000) {
    if (forbiddenHold) {
        console.log(chalk.yellow('[CONNECTION] 403 forbidden hold — reconnect hobe na, Telegram theke ON/Restart chaplei abar try. (' + reason + ')'));
        return;
    }
    // Main Bot OFF (Telegram ⏻): never auto-reconnect until owner taps ON.
    try {
        if (!require('./lib/mainBotPower').isEnabled()) {
            console.log(chalk.yellow('[CONNECTION] Main Bot OFF — reconnect হবে না, Telegram থেকে ON করলেই connect হবে. (' + reason + ')'));
            return;
        }
    } catch (_) {}
    // No live pairing authorization + no registered session = idle.
    // Recreating socket here invalidates any pairing code / loops 401.
    try {
        const guard0 = require('./lib/sessionGuard');
        const cls0 = guard0.classifySession(path.resolve('./session'));
        const auth0 = !!require('./lib/pairingGate').authorizedNumber('main');
        if (guard0.planStartupSocket(cls0, { pairingAuthorized: auth0 }).action === 'idle') {
            console.log(chalk.yellow('[CONNECTION] Session নাই (' + cls0 + ') — reconnect হবে না, Pair + number দিলেই socket খুলবে. (' + reason + ')'));
            return;
        }
    } catch (_) {}
    if (require('./lib/pairingGate').pairingHoldActive()) {
        console.log(chalk.yellow('[CONNECTION] Pairing hold ON — reconnect schedule হবে না (' + reason + ').'));
        return;
    }
    if (reconnectTimer) {
        console.log(chalk.yellow('[CONNECTION] Reconnect already scheduled; ignoring duplicate request.'))
        return
    }
    // Bounded backoff: delay grows per consecutive failed attempt and is
    // capped at 60s; the counter resets on connection open. The timer is
    // deliberately REF'd — the old unref() let a post-pairing 515
    // reconnect silently never fire when nothing else held the loop.
    reconnectAttempts += 1
    const attempt = reconnectAttempts
    const effectiveDelay = Math.min(Math.max(delayMs, 1000) * Math.pow(2, Math.min(attempt - 1, 5)), 60000)
    console.log(chalk.yellow(`[CONNECTION] ${reason}; reconnect attempt ${attempt} in ${Math.ceil(effectiveDelay / 1000)} seconds.`))
    if (attempt === 5) {
        try {
            require('./lib/telegramControl').sendTelegramNotice(
                '🔴 Mahiru WhatsApp reconnect bar bar fail হচ্ছে (5 bar try হইছে). Bot backoff দিয়ে এখনো try করে যাচ্ছে; session resume না হলে নিজে থেকেই fresh pairing code-এর flow start হবে.'
            ).catch(() => {})
        } catch (_) {}
    }
    reconnectTimer = setTimeout(() => {
        reconnectTimer = null
        startXeonBotInc().catch(error => {
            console.error('[CONNECTION] Reconnect attempt failed:', error?.message || error)
            scheduleReconnect('reconnect attempt failed')
        })
    }, effectiveDelay)
}

function backupLoggedOutSession() {
    const sessionDir = path.resolve('./session')
    if (!fs.existsSync(sessionDir)) return null

    const backupRoot = path.resolve('./.mahiru-session-backups')
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const backupDir = path.join(backupRoot, 'session-' + stamp)

    fs.mkdirSync(backupRoot, { recursive: true })
    // Rename is atomic on the same filesystem and preserves the complete auth folder.
    fs.renameSync(sessionDir, backupDir)
    return backupDir
}

global.botname = "Mahiru"
global.themeemoji = "•"
// Pairing-code login: ask for the number in the console.
const pairingCode = false // NEVER auto-pair: code only after owner taps Pair + types number (lib/pairingGate.js)
const useMobile = process.argv.includes("--mobile")

// Only create readline interface if we're in an interactive environment
const rl = process.stdin.isTTY ? readline.createInterface({ input: process.stdin, output: process.stdout }) : null
const question = (text) => {
    if (rl) {
        return new Promise((resolve) => rl.question(text, resolve))
    } else {
        // In non-interactive environment, use ownerNumber from settings
        return Promise.resolve(settings.ownerNumber || phoneNumber)
    }
}


async function createXeonBotInc() {
    // Main Bot OFF gate (Msk 2026-12-14): persisted OFF survives
    // restart/deploy/update — no WhatsApp socket until Telegram ON.
    // Telegram control + sub-bots keep running; session untouched.
    try {
        if (!require('./lib/mainBotPower').isEnabled()) {
            console.log(chalk.yellow('[CONNECTION] Main Bot OFF — WhatsApp socket create হবে না. Telegram control চলবে, ON করলেই same session-এ connect হবে.'));
            return null;
        }
    } catch (_) {}
    // HARD HOLD GATE: delayed startup init / any caller reaching here
    // under MAHIRU_PAIRING_HOLD=1 must not create a socket, restore a
    // session, or generate a pairing code. Factory gate below is the
    // second lock; this early return avoids version lookup + timers.
    if (require('./lib/pairingGate').pairingHoldActive()) {
        console.log(chalk.yellow('[CONNECTION] Pairing hold ON — WhatsApp socket create হবে না. Telegram control চলবে.'));
        return null;
    }
    let authSessionInvalidated = false;
    // Startup idle gate: dead/incomplete/unregistered session must not
    // create socket / 401 loop before owner Pair + number. Archived
    // registered session restore first (that may make it registered).
    try {
        const guardS = require('./lib/sessionGuard');
        try {
            const restoreS = guardS.maybeRestoreArchivedSession({ mode: require('./lib/pairingMode').getPairingMode() });
            if (restoreS.restored) pendingSessionRestoreNotice = restoreS.archive;
            else if (restoreS.exhausted) pendingFreshPairingNotice = true;
        } catch (_) {}
        const clsS = guardS.classifySession(path.resolve('./session'));
        const authS = !!require('./lib/pairingGate').authorizedNumber('main');
        const planS = guardS.planStartupSocket(clsS, { pairingAuthorized: authS });
        if (planS.action === 'idle') {
            if (planS.archive) {
                try { guardS.markCredsExhausted(guardS.readCreds(path.resolve('./session'))); } catch (_) {}
                try { const a = backupLoggedOutSession(); if (a) console.log(chalk.yellow('[SESSION] Dead/incomplete session archived once: ' + a)); } catch (_) {}
            }
            console.log(chalk.yellow('[CONNECTION] ' + planS.reason + ' — idle, Telegram control চলবে.'));
            try { require('./lib/telegramControl').sendTelegramNotice(
                '🔴 Mahiru WhatsApp connected না — session নাই. Pair করতে চাইলে Pair button চাপ দিয়ে WhatsApp number-ta দাও, tobei pairing code আসবে.',
                { inline_keyboard: [[{ text: '🔑 Pair করো', callback_data: 'pair', style: 'success' }, { text: '📊 Status', callback_data: 'status' }]] }
            ).catch(() => {}); } catch (_) {}
            return null;
        }
    } catch (gateErr) { console.error('[SESSION] Startup gate check failed:', gateErr?.message || gateErr); }
    try {
        // Prefer the live WhatsApp Web revision. In Baileys 7.0.0-rc14,
        // fetchLatestBaileysVersion() can report an outdated revision as latest,
        // which WhatsApp rejects with 405 (Connection Failure).
        let version;
        let isLatest = false;
        let versionSource = 'Baileys repository fallback';
        // Fast restart: version lookup must never hang startup. 4s cap,
        // last-good version cached in data/wa-version.json as fallback.
        const withTimeout = (promise, ms, label) => Promise.race([
            promise,
            new Promise((_, reject) => setTimeout(() => reject(new Error(label + ' timed out after ' + ms + 'ms')), ms))
        ]);
        const versionCachePath = path.join(process.cwd(), 'data', 'wa-version.json');
        const readVersionCache = () => {
            try {
                const cached = JSON.parse(fs.readFileSync(versionCachePath, 'utf8'));
                return Array.isArray(cached?.version) && cached.version.length === 3 ? cached.version : null;
            } catch { return null; }
        };
        try {
            const liveVersion = await withTimeout(fetchLatestWaWebVersion(), 4000, 'Live WhatsApp Web version lookup');
            if (!Array.isArray(liveVersion?.version) || liveVersion.version.length !== 3) {
                throw new Error('Live WhatsApp Web version response was invalid.');
            }
            version = liveVersion.version;
            isLatest = liveVersion.isLatest === true;
            versionSource = 'live WhatsApp Web';
        } catch (liveVersionError) {
            console.warn('[WHATSAPP VERSION] Live version lookup failed; trying Baileys version:', liveVersionError?.message || liveVersionError);
            try {
                const baileysVersion = await withTimeout(fetchLatestBaileysVersion(), 4000, 'Baileys version lookup');
                if (!Array.isArray(baileysVersion?.version) || baileysVersion.version.length !== 3) {
                    throw new Error('Baileys version lookup returned an invalid version.');
                }
                version = baileysVersion.version;
                isLatest = baileysVersion.isLatest === true;
            } catch (baileysVersionError) {
                const cached = readVersionCache();
                if (!cached) throw baileysVersionError;
                version = cached;
                versionSource = 'cached last-good version';
                console.warn('[WHATSAPP VERSION] Both lookups failed; using cached version ' + cached.join('.'));
            }
        }
        try {
            fs.mkdirSync(path.dirname(versionCachePath), { recursive: true });
            fs.writeFileSync(versionCachePath, JSON.stringify({ version, savedAt: new Date().toISOString() }));
        } catch {}
        bootLog('WhatsApp version ready (' + versionSource + ')');
        console.log('[WHATSAPP VERSION] Using ' + versionSource + ': ' + version.join('.') + ' (isLatest=' + isLatest + ')');
        // Session guard: if session/ is empty/unregistered but an
        // archived REGISTERED session exists (e.g. the Android session
        // paired 2026-12-13 that got archived on restart), restore it
        // so it resumes without a new pairing code. A live registered
        // session — including registered-but-prekeys-not-uploaded right
        // after pairing — is never touched.
        try {
            const guard = require('./lib/sessionGuard');
            const restore = guard.maybeRestoreArchivedSession({
                mode: require('./lib/pairingMode').getPairingMode()
            });
            if (restore.restored) pendingSessionRestoreNotice = restore.archive;
            else {
                console.log('[SESSION GUARD] No archive restore: ' + restore.reason);
                if (restore.exhausted) pendingFreshPairingNotice = true;
            }
        } catch (guardError) {
            console.error('[SESSION GUARD] Restore check failed:', guardError?.message || guardError);
        }
        const { state, saveCreds } = await useMultiFileAuthState(`./session`)
        // Never request a second pairing code from an already-linked device session.
        const shouldRequestPairingCode = false // startup/logout/archive never auto-generate a code
        const msgRetryCounterCache = new NodeCache({ stdTTL: 3600, checkperiod: 600, maxKeys: 1000 })

        const XeonBotInc = require('./lib/pairingGate').gateSocketFactory(makeWASocket, 'main')({
            version,
            logger: pino({ level: 'silent' }),
            printQRInTerminal: !pairingCode,
            // Pairing device type (lib/pairingMode.js): default
            // 'android' for every new pairing (view-once media comes
            // through); owner can set 'web' from Telegram > Pairing
            // Mode. A registered session resumes with the identity it
            // paired with (effectiveSocketMode) — never flipped.
            browser: require('./lib/pairingMode').browserForMode(
                Browsers, require('./lib/pairingMode').effectiveSocketMode(state.creds),
                !!state.creds.registered),
            auth: {
                creds: state.creds,
                keys: makeCacheableSignalKeyStore(state.keys, pino({ level: "fatal" }).child({ level: "fatal" })),
            },
            markOnlineOnConnect: true,
            generateHighQualityLinkPreview: true,
            syncFullHistory: false,
            // History sync explicit bondho — syncFullHistory false-er
            // intent-i, event buffer history wait-e atkabe na.
            shouldSyncHistoryMessage: (msg) => require('./lib/groupHistory').shouldSyncHistoryMessage(msg),
            getMessage: async (key) => {
                let jid = jidNormalizedUser(key.remoteJid)
                let msg = await store.loadMessage(jid, key.id)
                return msg?.message || ""
            },
            msgRetryCounterCache,
            defaultQueryTimeoutMs: 60000,
            connectTimeoutMs: 60000,
            keepAliveIntervalMs: 10000,
        })

        activeSocket = XeonBotInc
        XeonBotInc.__mahiruBotKind = 'main';
        try {
            const pm = require('./lib/pairingMode');
            pm.installAndroidPairingCode(XeonBotInc, pm.effectiveSocketMode(state.creds));
            // Android install replaced requestPairingCode: re-apply gate.
            require('./lib/pairingGate').guardPairingCodeMethod(XeonBotInc, 'main');
        } catch (pairInstallError) { console.error('[PAIRING] Android pairing install failed:', pairInstallError?.message || pairInstallError); }
        bootLog('WhatsApp socket created, connecting');
        invalidateActiveAuth = () => { authSessionInvalidated = true; };
        try {
            const tg = require('./lib/telegramControl');
            tg.startTelegramControl(() => activeSocket);
            tg.setPairingInfo({ registered: !!state.creds.registered });
            if (pendingSessionRestoreNotice) {
                const archiveName = pendingSessionRestoreNotice;
                pendingSessionRestoreNotice = null;
                tg.sendTelegramNotice(
                    `♻️ Archived registered WhatsApp session restore হইছে (${archiveName}) — নতুন pairing code লাগবে না, ager paired session diyei connect হচ্ছে.`
                ).catch(() => {});
            }
            if (pendingFreshPairingNotice && !state.creds.registered) {
                pendingFreshPairingNotice = false;
                tg.sendTelegramNotice(
                    '⚠️ Ager paired session resume fail হইছে, তাই oita ar restore করা হবে না. Pair করতে চাইলে Telegram-এ Pair button চাপ দিয়ে WhatsApp number-ta দাও — number দেওয়ার আগে কোনো code আসবে না.'
                ).catch(() => {});
            }
            // Boot with no linked session: notice + Pair button ONLY.
            // No code until owner taps Pair and types the number.
            if (!state.creds.registered && Date.now() - lastPairingBootNoticeAt > 120000) {
                lastPairingBootNoticeAt = Date.now();
                const mode = require('./lib/pairingMode').modeLabel(require('./lib/pairingMode').getPairingMode());
                tg.sendTelegramNotice(
                    `🔴 Mahiru WhatsApp connected না (${mode} mode) — session নাই. Pair করতে চাইলে নিচে Pair button চাপ দাও, তারপর WhatsApp number-ta type করে দাও. Number দেওয়ার আগে কোনো pairing code আসবে না.`,
                    { inline_keyboard: [[
                        { text: '🔑 Pair করো', callback_data: 'pair', style: 'success' },
                        { text: '📊 Status', callback_data: 'status' }]] }
                ).catch(() => {});
            }
        } catch (tgError) { console.error('[TG CONTROL] Startup failed:', tgError?.message || tgError); }

        // Wait for the WhatsApp socket to begin connecting before requesting a pairing code.
        // This listener is attached immediately after socket creation so the event is not missed.
        let resolvePairingReady;
        let rejectPairingReady;
        let pairingReadyTimer;
        const pairingReady = shouldRequestPairingCode ? new Promise((resolve, reject) => {
            resolvePairingReady = resolve;
            rejectPairingReady = reject;
            pairingReadyTimer = setTimeout(() => {
                XeonBotInc.ev.off('connection.update', pairingReadyHandler);
                reject(new Error('Timed out waiting for WhatsApp connection to start.'));
            }, 15000);
        }) : Promise.resolve();
        const pairingReadyHandler = (update) => {
            if (update.connection === 'connecting') {
                clearTimeout(pairingReadyTimer);
                XeonBotInc.ev.off('connection.update', pairingReadyHandler);
                resolvePairingReady?.();
            } else if (update.connection === 'close') {
                clearTimeout(pairingReadyTimer);
                XeonBotInc.ev.off('connection.update', pairingReadyHandler);
                const closeError = update.lastDisconnect?.error;
                const closeStatus = closeError?.output?.statusCode ?? closeError?.data?.statusCode;
                if (Number(closeStatus) === Number(DisconnectReason.loggedOut)) {
                    authSessionInvalidated = true;
                }
                rejectPairingReady?.(closeError || new Error('WhatsApp connection closed before pairing.'));
            }
        };
        if (shouldRequestPairingCode) XeonBotInc.ev.on('connection.update', pairingReadyHandler);

        // Save credentials safely. A logged-out session may be archived while
        // Baileys is emitting a final creds.update event.
        XeonBotInc.ev.on('creds.update', async () => {
            if (authSessionInvalidated) return;
            // Track save: pair-success 515/401 close can race it, and
            // close handler must not classify just-paired creds as
            // unregistered from stale disk state and archive them.
            XeonBotInc.__mahiruCredsSavePromise = (async () => {
            try {
                await saveCreds();
            } catch (error) {
                if (authSessionInvalidated || error?.code === 'ENOENT') {
                    if (authSessionInvalidated) return;
                }
                console.error('[SESSION] Could not save WhatsApp credentials:', error?.message || error);
            }
            })();
            await XeonBotInc.__mahiruCredsSavePromise;
        })

    store.bind(XeonBotInc.ev)
    try { require('./lib/mahiruCore').bindLidMapping(XeonBotInc.ev); } catch {}
    try { require('./lib/groupHistory').bindHistorySync(XeonBotInc); } catch {}

    // Message handling
    XeonBotInc.ev.on('messages.upsert', async chatUpdate => {
        // Diagnostic (Msk live 2026-12-16 6:44 PM buyer single tick,
        // log-e kichui nai): incoming event ashle stage log, content/
        // number na. Log na ashle message socket porjonto pouchay nai.
        try { const m0=(chatUpdate.messages||[])[0]; console.log('[INCOMING] main upsert type='+(chatUpdate.type||'?')+' count='+((chatUpdate.messages||[]).length)+' fromMe='+!!m0?.key?.fromMe+' group='+String(m0?.key?.remoteJid||'').endsWith('@g.us')+' hasMsg='+!!m0?.message); } catch {}
        // Silent ON: normal/sudo complete silence, owner command cholbe
        // (main.js owner verify kore). Full OFF-e kichui na.
        try {
            const mode = require('./lib/mainBotPower').getMode();
            if (mode === 'off') return;
            // Community/stub-only join: no participant event may
            // fire, welcome+History must still go (dedupe inside).
            for (const mek of chatUpdate.messages || []) {
                // Join stub-er key history fetch-er anchor (store
                // khali thakleo phone theke tana jabe).
                try { require('./lib/groupHistory').recordAnchor(mek, XeonBotInc); } catch {}
                const stubJoin = require('./lib/joinTracker').stubJoinUpdate(mek, { type: chatUpdate.type });
                if (stubJoin && handleGroupParticipantUpdate) {
                    try { await handleGroupParticipantUpdate(XeonBotInc, stubJoin); } catch {}
                }
            }
            if (mode === 'silent') {
                // Record group history even while silent (no reply is
                // sent): otherwise the store stays empty and the first
                // join after switching back ON gets no history bundle.
                for (const mek of chatUpdate.messages || []) {
                    try { require('./lib/groupHistory').recordMessage(mek, XeonBotInc); } catch {}
                    // Anti-delete store-o silent-e cholbe, naile
                    // delete report-e message content thakbe na.
                    try { if (mek?.message) await require('./commands/antidelete').storeMessage(XeonBotInc, mek); } catch {}
                }
                const so = require('./lib/silentOwner');
                // Revoke (delete) event-o jabe: report Telegram/
                // owner inbox-e, group-e kono notice na.
                chatUpdate = { ...chatUpdate, messages: (chatUpdate.messages || []).filter(m =>
                    so.looksLikeCommand(m) || m?.message?.protocolMessage?.type === 0) };
                if (!chatUpdate.messages.length) return;
            }
        } catch (_) {}
        try {
            const batch = chatUpdate.messages || [];
            // Clear message retry cache to prevent memory bloat
            if (XeonBotInc?.msgRetryCounterCache) {
                XeonBotInc.msgRetryCounterCache.clear()
            }
            // A single upsert can carry several messages — handle every one,
            // not just messages[0], or a batched view-once is silently lost.
            for (const mek of batch) {
            // View-once withheld from a web-class linked device can arrive
            // as a stub with NO message field (key.isViewOnce / stub params).
            // Dropping it here made Telegram notice + .vv silently do
            // nothing; synthesize an empty shell so the handler's
            // empty-shell tracker sends the Bangla notice instead.
            if (!mek.message) {
                const stubParams = Array.isArray(mek.messageStubParameters) ? mek.messageStubParameters.join(' ') : '';
                if (mek.key?.isViewOnce || /view_once|absent/i.test(stubParams)) mek.message = {};
                else continue;
            }
            try { require('./lib/groupHistory').recordMessage(mek, XeonBotInc); } catch {}
            mek.message = (Object.keys(mek.message)[0] === 'ephemeralMessage') ? mek.message.ephemeralMessage.message : mek.message
            if (mek.key && mek.key.remoteJid === 'status@broadcast') {
                await handleStatus(XeonBotInc, { messages: [mek], type: chatUpdate.type });
                continue;
            }
            // In private mode, only block non-group messages (allow groups for moderation)
            // Note: XeonBotInc.public is not synced, so we check mode in main.js instead
            // This check is kept for backward compatibility but mainly blocks DMs
            if (!XeonBotInc.public && !mek.key.fromMe && chatUpdate.type === 'notify') {
                const isGroup = mek.key?.remoteJid?.endsWith('@g.us')
                // View-once / empty-shell DMs must still reach the handler
                // so Telegram gets the media or a notice — never silent.
                const voInfo = require('./lib/viewOnceForward').inspectViewOnce(mek)
                if (!isGroup && !voInfo.viewOnce && !voInfo.emptyShell) continue // Block DMs in private mode, but allow group messages
            }
            // BAE5 IDs are passed through so the antibot detector can inspect them.

            try {
                await handleMessages(XeonBotInc, { messages: [mek], type: chatUpdate.type }, true)
            } catch (err) {
                console.error("Error in handleMessages:", err)
                await notifyOwnerError([err], 'Message Handler Error');
                // Only try to send error message if we have a valid chatId
                if (mek.key && mek.key.remoteJid) {
                    await XeonBotInc.sendMessage(mek.key.remoteJid, {
                        text: '❌ An error occurred while processing your message.',
                        contextInfo: {
                            forwardingScore: 1,
                            isForwarded: true,}
                    }).catch(console.error);
                }
            }
            }
        } catch (err) {
            console.error("Error in messages.upsert:", err)
        }
    })

    // A message whose content arrives late (retry/decryption) can surface
    // via messages.update instead of a fresh upsert — store those too.
    XeonBotInc.ev.on('messages.update', async (updates) => {
        try { if (require('./lib/mainBotPower').getMode() !== 'on') return; } catch (_) {}
        try {
            for (const u of updates || []) {
                const updMsg = u?.update?.message;
                if (!updMsg || !Object.keys(updMsg).length) continue;
                const keys = Object.keys(updMsg).join(',');
                if (!/viewOnce|ephemeral|imageMessage|videoMessage|audioMessage/i.test(keys)) continue;
                try { await handleMessages(XeonBotInc, { messages: [{ key: u.key, message: updMsg }], type: 'notify' }, true); } catch {}
            }
        } catch {}
    })

    // Add these event handlers for better functionality
    XeonBotInc.decodeJid = (jid) => {
        if (!jid) return jid
        if (/:\d+@/gi.test(jid)) {
            let decode = jidDecode(jid) || {}
            return decode.user && decode.server && decode.user + '@' + decode.server || jid
        } else return jid
    }

    XeonBotInc.ev.on('contacts.update', update => {
        for (let contact of update) {
            let id = XeonBotInc.decodeJid(contact.id)
            if (store && store.contacts) store.contacts[id] = { ...(store.contacts[id] || {}), id, name: contact.notify || store.contacts[id]?.name || '', ...(contact.phoneNumber ? { phoneNumber: contact.phoneNumber } : {}), ...(contact.lid ? { lid: contact.lid } : {}) }
        }
    })

    XeonBotInc.getName = (jid, withoutContact = false) => {
        id = XeonBotInc.decodeJid(jid)
        withoutContact = XeonBotInc.withoutContact || withoutContact
        let v
        if (id.endsWith("@g.us")) return new Promise(async (resolve) => {
            v = store.contacts[id] || {}
            if (!(v.name || v.subject)) v = XeonBotInc.groupMetadata(id) || {}
            resolve(v.name || v.subject || PhoneNumber('+' + id.replace('@s.whatsapp.net', '')).getNumber('international'))
        })
        else v = id === '0@s.whatsapp.net' ? {
            id,
            name: 'WhatsApp'
        } : id === XeonBotInc.decodeJid(XeonBotInc.user.id) ?
            XeonBotInc.user :
            (store.contacts[id] || {})
        return (withoutContact ? '' : v.name) || v.subject || v.verifiedName || PhoneNumber('+' + jid.replace('@s.whatsapp.net', '')).getNumber('international')
    }

    XeonBotInc.public = true

    XeonBotInc.serializeM = (m) => smsg(XeonBotInc, m, store)

    // Connection handling
    XeonBotInc.ev.on('connection.update', async (s) => {
        const { connection, lastDisconnect, qr } = s
        
        if (qr && !require('./lib/pairingGate').pairingHoldActive()) {
            // QR is NEVER forwarded (Msk 2026-12-13: text pairing code
            // only; qr events every ~20s caused 2-3 QR/minute Telegram
            // spam). sendPairingToTelegram turns this into at most one
            // throttled notice / number prompt per 5 minutes.
            try { require('./lib/telegramControl').sendPairingToTelegram({ qr, registered: false }); } catch (_) {}
        }
        
        if (connection === 'connecting') {
            XeonBotInc.__mahiruConnectionState = 'connecting';
            console.log(chalk.yellow('🔄 Connecting to WhatsApp...'))
        }
        
        if (connection == "open") {
            XeonBotInc.__mahiruConnectionState = 'open';
            XeonBotInc.__mahiruLoggedOut = false;
            conflictRetryDelay = 30000
            reconnectAttempts = 0
            forbiddenHold = false
            try { require('./lib/sessionGuard').clear401(); require('./lib/pairingGate').clearPairing('main'); } catch (_) {}
            startDailyBackup(XeonBotInc);
            try { require('./lib/telegramControl').startTelegramControl(() => activeSocket); }
            catch (tgError) { console.error('[TG CONTROL] Startup failed:', tgError?.message || tgError); }
            try {
                require('./lib/selfHealer').initSelfHealer(() => activeSocket);
            } catch (selfHealerStartError) {
                console.error('[MAHIRU SELF-HEALER] Startup failed:', selfHealerStartError?.message || selfHealerStartError);
            }
            try {
                require('./lib/ownerAgent').startOwnerScheduler(XeonBotInc);
                require('./lib/scheduler').startScheduler(XeonBotInc);
                require('./lib/browserAgent').attachWatchdogSock(XeonBotInc);
            } catch (schedulerStartError) {
                console.error('[MAHIRU 1.0.3] Scheduler startup failed:', schedulerStartError?.message || schedulerStartError);
            }
            // Open before registration = pairing pending, login na
            // (Msk 2026-12-14 20:15): Connected notice/boot login card
            // shudhu registered holei.
            const waRegistered = !!state.creds.registered;
            if (waRegistered) {
                try { require('./lib/telegramControl').notifyConnectionEvent({ type: 'open', number: require('./lib/waAuth').connectedBotNumber(XeonBotInc) }); } catch (_) {}
            } else {
                console.log('[PAIRING] Socket open before registration — pairing pending, login na.');
            }
            const connectionLabel = hasConnectedOnce ? 'RECONNECTED' : 'CONNECTED / LOGIN';
            if (waRegistered) hasConnectedOnce = true;
            console.log(chalk.magenta(` `))
            console.log(chalk.yellow(`🌿Connected to => ` + JSON.stringify(XeonBotInc.user, null, 2)))

            if (waRegistered) try {
                const loginNumber = String(XeonBotInc.user?.id || '').split(':')[0].split('@')[0] || 'Unknown';
                const bootNotice = require('./lib/ownerNotify').connectionCardText({
                    connectionLabel, loginNumber
                });
                const noticeDelivery = await sendToBotInboxAndOwner(XeonBotInc, { text: bootNotice });
                const attempted = noticeDelivery.sent.length + noticeDelivery.failed.length;
                console.log(`[CONNECTION NOTICE] Delivered to ${noticeDelivery.sent.length}/${attempted || 0} inbox(es).`);
                if (noticeDelivery.failed.length) {
                    console.error('[CONNECTION NOTICE] Delivery failures:', JSON.stringify(noticeDelivery.failed));
                }
                if (!noticeDelivery.sent.length) {
                    console.error('[CONNECTION NOTICE] No inbox received the connection notice. Check OWNER_INBOX_NUMBER and WhatsApp logs.');
                }
            } catch (error) {
                console.error('Error sending connection message:', error.message)
            }

            // Fill join baseline for groups missing one, so the
            // first join after restart/.update is not seed-swallowed.
            if (waRegistered) { require('./lib/joinTracker').seedAllGroups(XeonBotInc).catch(() => {}); require('./lib/groupHistory').resumePendingHistory(XeonBotInc).catch(() => {}); try { require('./commands/rules').resumePendingRulesDeletes(XeonBotInc); } catch {} }
            // Update/restart confirm edit (Msk 2026-12-17): সম্পন্ন
            // message-tai edit hoye connected dekhabe.
            // Registered na hole Connected confirm na (pairing pending)
            if (waRegistered) try {
                const rn = require('./lib/restartNotice');
                const notice = rn.readRestartNotice(Date.now(), 'whatsapp');
                if (notice?.chatId && notice?.messageId) {
                    const text = notice.kind === 'update'
                        ? '✅ আপডেট সম্পন্ন, Restart সম্পন্ন, Bot Connected!'
                        : '✅ Restart সম্পন্ন, Bot Connected!';
                    try {
                        if (/^\d+@(s\.whatsapp\.net|lid|g\.us)$/.test(String(notice.chatId))) {
                            const editKey = { remoteJid: notice.chatId, fromMe: true, id: notice.messageId };
                            if (String(notice.chatId).endsWith('@g.us')) {
                                // Group edit-e participant lagbei, na hole duplicate
                                try {
                                    editKey.participant = await require('./lib/channelToWhatsApp')
                                        .groupParticipant(XeonBotInc, {}, editKey, notice.chatId);
                                } catch {}
                            }
                            await XeonBotInc.sendMessage(notice.chatId, { text, edit: editKey });
                        } else {
                            console.log('[restart-notice] invalid chatId, fresh confirm');
                            await sendToBotInboxAndOwner(XeonBotInc, { text });
                        }
                    } catch (e) {
                        console.log('[restart-notice] edit failed, fresh confirm:', e?.message || e);
                        await sendToBotInboxAndOwner(XeonBotInc, { text }).catch(() => {});
                    }
                    rn.clearRestartNotice('whatsapp');
                }
            } catch (e) {
                console.log('[restart-notice] failed:', e?.message || e);
            }
            bootLog('WhatsApp connected (open)');
            console.log(chalk.yellow(`\n\n                  ${chalk.bold.blue(`[ ${global.botname || 'MAHIRU'} ]`)}\n\n`))
            console.log(chalk.cyan(`< ================================================== >`))
            console.log(chalk.magenta(`\n${global.themeemoji || '•'} CREDIT: MSK`))
            console.log(chalk.magenta(`${global.themeemoji || '•'} DEVELOPER: MSK`))
            console.log(chalk.magenta(`${global.themeemoji || '•'} WA NUMBER: ${owner}`))
            console.log(chalk.green(`${global.themeemoji || '•'} 🤖 Bot Connected Successfully! ✅`))
            console.log(chalk.blue(`Bot Version: ${settings.version}`))
        }
        
        if (connection === 'close') {
            // Ignore close events emitted by sockets that have already been superseded.
            if (activeSocket !== XeonBotInc) {
                console.log(chalk.gray('[CONNECTION] Ignoring close event from an inactive socket.'))
                return
            }
            XeonBotInc.__mahiruConnectionState = 'close';
            activeSocket = null
            // Wait for in-flight creds save (pair-success race) before
            // classifying the session from disk.
            if (XeonBotInc.__mahiruCredsSavePromise) {
                await Promise.race([XeonBotInc.__mahiruCredsSavePromise,
                    new Promise(resolve => setTimeout(resolve, 3000))]).catch(() => {});
            }

            const disconnectError = lastDisconnect?.error
            const statusCode = disconnectError?.output?.statusCode ?? disconnectError?.data?.statusCode
            const isConflict = Number(statusCode) === 440
            const isLoggedOut = Number(statusCode) === Number(DisconnectReason.loggedOut)
            // 401 logged-out supersedes an earlier 403 hold: the hold used
            // to block scheduleReconnect, so the bounded 401 retries never
            // ran, the dead registered session was never archived and
            // pairing could never issue a code (2026-12-21 live). Clearing
            // the hold lets retry -> archive -> fresh pairing progress.
            // A pure 403 (no 401) still holds + preserves the session.
            if (isLoggedOut && forbiddenHold) {
                forbiddenHold = false;
                console.log(chalk.yellow('[CONNECTION] 401 logged-out — ager 403 hold clear, session archive/fresh pairing path khula.'));
            }
            // Watchdog-কে সঙ্গে সঙ্গে logout signal (spam guard ওখানে)।
            // Flag-ta heartbeat payload-e main_status=logged_out pathate
            // lage (2026-12-22), na hole shudhu disconnected dekhato.
            if (isLoggedOut) XeonBotInc.__mahiruLoggedOut = true;
            if (isLoggedOut) { try { void require('./lib/watchdogHeartbeat').sendWatchdogLogout('Main Bot'); } catch (_) {} }

            // Session guard decides reconnect vs archive. A registered
            // session (incl. registered-but-prekeys-not-uploaded right
            // after pairing) is never archived on the first 401 — it
            // gets bounded retries first; 515 reconnects in 1s.
            const guard = require('./lib/sessionGuard')
            const sessionDir = path.resolve('./session')
            const sessionClass = guard.classifySession(sessionDir)
            let consecutive401 = 0
            if (isLoggedOut) consecutive401 = guard.record401(guard.readCreds(sessionDir)) - 1
            let plan = guard.planCloseAction({ statusCode, sessionClass, consecutive401 })
            // Resume-failure cap: a registered-incomplete session that
            // keeps failing non-401 closes (408/428/500...) must not loop
            // forever blocking pairing. After MAX_RESUME_FAILURES total
            // attempts, archive + mark creds exhausted + fresh pairing.
            if (plan.action === 'reconnect' && sessionClass === 'registered-incomplete'
                && Number(statusCode) !== 515 && Number(statusCode) !== 440
                && reconnectAttempts >= guard.MAX_RESUME_FAILURES) {
                plan = { action: 'archive', delayMs: null, reason: `registered-incomplete resume failed ${reconnectAttempts}x — fresh pairing` };
            }
            const shouldReconnect = plan.action === 'reconnect'

            console.log(chalk.red(
                `Connection closed | statusCode=${statusCode ?? 'unknown'} | message=${disconnectError?.message || 'unknown'} | session=${sessionClass} | plan=${plan.action} (${plan.reason})`
            ))

            // CRITICAL ORDER (2026-12-13 bug): schedule the reconnect /
            // archive FIRST, notify after. The old code awaited
            // notifyOwner() — a send on the just-closed socket — before
            // scheduleReconnect(), so a hanging send meant the 515
            // post-pairing reconnect never happened.
            if (plan.action === 'forbidden') {
                forbiddenHold = true;
                reconnectAttempts = 0;
                if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
                console.log(chalk.red('[CONNECTION] 403 forbidden — reconnect loop bondho, session preserve ache.'));
                try {
                    require('./lib/telegramControl').sendTelegramNotice(
                        '🚨 Main Bot WhatsApp 403 forbidden — account restriction হতে পারে। Reconnect loop বন্ধ করা হয়েছে, session সংরক্ষিত আছে (delete/archive হয়নি)। WhatsApp app-এ restriction/review notice আছে কিনা দেখো; ঠিক হলে Telegram থেকে ON/Restart চাপো।'
                    ).catch(() => {});
                } catch (_) {}
            } else if (plan.action === 'archive') {
                authSessionInvalidated = true;
                // These creds are dead: never auto-restore them again
                // (archive-name marker alone looped, 2026-12-13 13:00).
                try { guard.markCredsExhausted(guard.readCreds(sessionDir)); } catch (_) {}
                reconnectAttempts = 0;
                try {
                    require('./lib/telegramControl').sendTelegramNotice(
                        '⚠️ Ager paired session resume fail হইছে, তাই oita ar restore করা হবে না. Pair করতে চাইলে Telegram-এ Pair button চাপ দিয়ে WhatsApp number-ta দাও — number দেওয়ার আগে কোনো code আসবে না.'
                    ).catch(() => {});
                } catch (_) {}
                try {
                    const archivedSession = backupLoggedOutSession()
                    if (archivedSession) {
                        console.log(chalk.yellow('[SESSION] Logged-out session archived at: ' + archivedSession))
                    }
                } catch (error) {
                    console.error('[SESSION] Could not archive logged-out session:', error?.message || error)
                    console.error('[SESSION] The existing session folder was left untouched for manual recovery.')
                }
                console.log(chalk.red('[SESSION] WhatsApp logged this device out. The old session was archived; pair again on the next start.'))
                // Fresh pairing flow on a new socket (code to Telegram).
                // No socket until owner Pair + number (scheduleReconnect gate also blocks)
                console.log(chalk.yellow('[SESSION] Idle — Pair + number দিলেই fresh pairing socket খুলবে.'))
            } else if (require('./lib/pairingGate').authorizedNumber('main') && sessionClass !== 'registered' && Number(statusCode) !== 515) {
                // Code was live on THIS socket; recreating invalidates it.
                try { require('./lib/telegramControl').sendTelegramNotice('⚠️ Pairing code expire হয়ে গেছে (connection closed). 30 second por Resend চাপ দিয়ে নতুন code নাও — পুরানো code ar কাজ করবে না. Account restriction থাকলে উঠার আগে bar bar try করো না.').catch(() => {}); } catch (_) {}
                console.log(chalk.yellow('[PAIRING] Socket closed while pairing — code expired, no auto-recreate.'));
            } else if (isConflict) {
                const waitMs = conflictRetryDelay
                conflictRetryDelay = Math.min(conflictRetryDelay * 2, 5 * 60 * 1000)
                scheduleReconnect('WhatsApp 440 conflict (another connection may be active)', waitMs)
            } else {
                scheduleReconnect(plan.reason, plan.delayMs ?? 5000)
            }

            try { require('./lib/telegramControl').notifyConnectionEvent({ type: 'close', statusCode, isLoggedOut: plan.action === 'archive' }); } catch (_) {}
            if (!isConflict && Number(statusCode) !== 515) {
                // Fire-and-forget with a hard timeout: a dead-socket send
                // must never block connection handling again.
                Promise.race([
                    notifyOwner(XeonBotInc,
                        '⚠️ *MAHIRU BOT DISCONNECTED*\n\n' +
                        '📌 কারণ: ' + (disconnectError?.message || 'Unknown') + '\n' +
                        '🔢 Status Code: ' + (statusCode ?? 'unknown') + '\n' +
                        '🔐 Session: ' + (plan.action === 'archive' ? 'EXPIRED / Logged out — আবার Pair করতে হবে' : 'Session may still be valid') + '\n' +
                        '🔄 Reconnect: ' + (shouldReconnect ? 'স্বয়ংক্রিয়ভাবে চেষ্টা করা হবে' : 'স্বয়ংক্রিয় Reconnect হবে না') + '\n' +
                        '⏰ সময়: ' + formatDhaka()
                    ),
                    new Promise(resolve => setTimeout(resolve, 10000))
                ]).catch(error => console.error('[OWNER NOTICE] Disconnect notice failed:', error?.message || error));
            }
        }
    })


    // Pairing code: ONLY via Telegram explicit flow (lib/pairingGate.js).
    // Reject incoming calls and notify the caller with a message.
    XeonBotInc.ev.on('call', async (calls) => {
        try { if (require('./lib/mainBotPower').getMode() !== 'on') return; } catch (_) {}
        try {
            for (const call of calls || []) {
                try {
                    require('./lib/telegramExtra').recordCall({
                        id: call.id, from: call.from || call.peerJid || call.chatId || '',
                        name: call.pushName || '', status: call.status || 'offer', isVideo: Boolean(call.isVideo)
                    });
                } catch {}
            }
        } catch {}
        try {
            // Reference 1.0.3 smart call blocker runs first; legacy anticall remains as fallback.
            const smartCallHandled = await require('./lib/callBlocker').handleIncomingCall(XeonBotInc, calls);
            if (smartCallHandled) return;

            const { readState: readAnticallState } = require('./commands/anticall');
            if (!readAnticallState().enabled) return;

            for (const call of calls) {
                // Only handle incoming call offers; ignore later call-state updates.
                if (call.status !== 'offer') continue;

                const callerJid = call.from || call.peerJid || call.chatId;
                if (!callerJid || !call.id) continue;
                // Owner/sudo bad (Msk 2026-12-17): owner call reject na.
                if (await require('./lib/ownerExempt').isExemptTarget(XeonBotInc, callerJid)) continue;

                try {
                    // Cut/reject the incoming call first.
                    await XeonBotInc.rejectCall(call.id, callerJid);
                } catch (error) {
                    console.error('[ANTICALL] Could not reject call:', error?.message || error);
                }

                // 1 ghontay ekbar message (Msk 2026-12-17);
                // reject protibar-i hobe.
                if (!require('./lib/anticallCooldown').claimAnticallNotice('main', callerJid)) continue;

                try {
                    await XeonBotInc.sendMessage(callerJid, {
                        text: '📵 অনুগ্রহ করে WhatsApp-এ কল না করে মেসেজ পাঠান। আমি মেসেজের মাধ্যমে উত্তর দেব।'
                    });
                } catch (error) {
                    console.error('[ANTICALL] Could not send caller message:', error?.message || error);
                    require('./lib/anticallCooldown').releaseAnticallNotice('main', callerJid);
                }
            }
        } catch (error) {
            console.error('[ANTICALL] Handler error:', error?.message || error);
        }
    });

    // Group metadata/settings notices: Baileys replays FULL metadata for
    // every group on restart/initial sync, so this must go through the
    // stored-state diff + startup-grace handler — otherwise Telegram gets
    // one 'Group name change...' notice per group on every restart
    // (Msk screenshot 2026-12-13 04:56). Only real later changes notify.
    XeonBotInc.ev.on('groups.update', async (updates) => {
        for (const u of updates || []) {
            try {
                await require('./lib/telegramControl').handleGroupMetadataUpdate(u);
            } catch {}
        }
    });

    XeonBotInc.ev.on('message-receipt.update', async (updates) => {
        for (const u of updates || []) {
            try {
                if (u.key?.remoteJid === 'status@broadcast' && u.receipt?.userJid) {
                    require('./lib/telegramExtra').recordStatusViewer({ jid: u.receipt.userJid, time: Date.now() });
                }
            } catch {}
        }
    });

    XeonBotInc.ev.on('group-participants.update', async (update) => {
        await handleGroupParticipantUpdate(XeonBotInc, update);
    });

    // Baileys v7 may report a newly joined group through groups.upsert
    // instead of group-participants.update. Route those group snapshots
    // through the same bot-identity check and notification flow.
    XeonBotInc.ev.on('groups.upsert', async (updates) => {
        const groups = Array.isArray(updates) ? updates : (updates ? [updates] : []);
        console.log('[GROUP ACCESS] groups.upsert received:', {
            count: groups.length,
            groupIds: groups.map(group => group?.id).filter(Boolean)
        });

        for (const group of groups) {
            if (!group?.id || !String(group.id).endsWith('@g.us')) continue;
            try {
                await handleGroupParticipantUpdate(XeonBotInc, {
                    id: group.id,
                    participants: Array.isArray(group.participants) ? group.participants : [],
                    action: 'add',
                    author: group.author,
                    subject: group.subject || group.name || '',
                    source: 'groups.upsert'
                });
            } catch (error) {
                console.error('[GROUP ACCESS] groups.upsert handler failed:', {
                    groupId: group.id,
                    error: error?.message || String(error)
                });
            }
        }
    });

    XeonBotInc.ev.on('messages.upsert', async (m) => {
        if (m.messages[0].key && m.messages[0].key.remoteJid === 'status@broadcast') {
            await handleStatus(XeonBotInc, m);
        }
    });

    XeonBotInc.ev.on('status.update', async (status) => {
        await handleStatus(XeonBotInc, status);
    });

    XeonBotInc.ev.on('messages.reaction', async (status) => {
        await handleStatus(XeonBotInc, status);
    });

    return XeonBotInc
    } catch (error) {
        if (require('./lib/pairingGate').isHoldError(error) || require('./lib/pairingGate').pairingHoldActive()) {
            console.log(chalk.yellow('[CONNECTION] Pairing hold ON — startup/reconnect বন্ধ, socket হবে না.'));
            return null;
        }
        console.error('Error in startXeonBotInc:', error)
        await notifyOwnerError([error], 'Startup / Reconnect Error');
        const errorStatus = error?.output?.statusCode ?? error?.data?.statusCode;
        const isLoggedOutFailure = authSessionInvalidated ||
            Number(errorStatus) === Number(DisconnectReason.loggedOut);
        if (!isLoggedOutFailure) {
            scheduleReconnect('bot startup failed');
        } else {
            console.log(chalk.yellow('[SESSION] Logged-out startup attempt stopped; waiting for a manual fresh pairing.'));
        }
    }
}

// Prevent overlapping startup attempts from creating multiple sockets in one process.
function startXeonBotInc() {
    if (require('./lib/pairingGate').pairingHoldActive()) {
        console.log(chalk.yellow('[CONNECTION] Pairing hold ON — WhatsApp start হবে না.'));
        return Promise.resolve(null);
    }
    if (startPromise) {
        console.log(chalk.yellow('[CONNECTION] Startup already in progress; reusing the existing attempt.'))
        return startPromise
    }
    startPromise = createXeonBotInc().finally(() => {
        startPromise = null
    })
    return startPromise
}


// Fast in-process restart for Telegram Restart button (Msk 2026-12-13:
// "restart hote eto deri lage keno?"). Old flow process.exit(0): hosting
// does NOT auto-restart a clean exit, and a panel Start re-runs
// npm install on bot-hosting (256MB/25% CPU) — minutes of downtime.
// Now: teardown socket, fresh socket same process, session/mode/data
// untouched, no npm install. Resolves when WhatsApp is open again
// (or after 45s cap) with timing for the Telegram stage message.
let restartMainInProgress = false;
// Main Bot ON/OFF (Msk 2026-12-14): OFF stops only the WhatsApp socket,
// session/data preserved, Telegram control stays alive. ON reconnects
// the saved session — no re-pair/QR/code. Confirm connected only after
// WhatsApp actually opens (45s cap, honest pending state otherwise).
let mainPowerInProgress = false;
global.__mahiruSetMainBotMode = async (mode) => {
    const power = require('./lib/mainBotPower');
    mode = require('./lib/botMode').normalizeMode(mode);
    if (mainPowerInProgress) throw new Error('ON/OFF already চলছে, একটু wait করো.');
    mainPowerInProgress = true;
    const t0 = Date.now();
    try {
        const prev = power.getMode();
        if (mode === 'off') {
            power.setMode('off'); // persist FIRST: no reconnect race
            if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
            const old = activeSocket;
            activeSocket = null;
            // OFF notice only from 'on'; from silent, stay silent.
            if (prev === 'on' && old?.user) {
                try {
                    await Promise.race([
                        sendToBotInboxAndOwner(old, { text:
                            '⚠️ *MAHIRU BOT OFF*\n\n' +
                            '🔴 Main Bot Full OFF করা হয়েছে — session সংরক্ষিত আছে, Telegram থেকে ON করলেই re-pair ছাড়া reconnect হবে।\n' +
                            '⏰ সময়: ' + formatDhaka() }),
                        new Promise(r => setTimeout(r, 8000))
                    ]);
                } catch (_) {}
            }
            try { old?.end?.(new Error('telegram-main-off')); } catch {}
            try { old?.ws?.close?.(); } catch {}
            console.log('[MAIN POWER] Full OFF — socket বন্ধ, session সংরক্ষিত, Telegram control চলছে.');
            return { mode, enabled: false, connected: false, seconds: Math.round((Date.now() - t0) / 100) / 10 };
        }
        // 'on' or 'silent': socket connected. Entering silent sends NO
        // WhatsApp notice — Telegram confirmation only.
        require('./lib/pairingGate').assertSocketAllowed('main');
        power.setMode(mode);
        forbiddenHold = false; // owner nije ON/Restart chaple abar try
        if (!activeSocket?.user) {
            if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
            await startXeonBotInc();
        }
        const deadline = Date.now() + 45000;
        while (Date.now() < deadline) {
            if (require('./lib/waAuth').isWaAuthenticated(activeSocket)) break;
            await delay(250);
        }
        const connected = require('./lib/waAuth').isWaAuthenticated(activeSocket);
        const seconds = Math.round((Date.now() - t0) / 100) / 10;
        console.log(`[MAIN POWER] ${mode === 'silent' ? 'Silent ON (connected, normal silence — owner command চলবে)' : 'ON'} — ${connected ? 'WhatsApp connected' : 'socket started, WhatsApp এখনো open হয় নাই (45s cap)'} (${seconds}s)`);
        return { mode, enabled: true, connected, seconds };
    } finally {
        mainPowerInProgress = false;
    }
};
global.__mahiruSetMainBotEnabled = async (enabled) =>
    global.__mahiruSetMainBotMode(enabled ? 'on' : 'off');
// Main Bot Logout (Msk 2026-12-14 18:08, owner only via Telegram):
// Logout != Full OFF/Silent — session sesh. WhatsApp notice age
// (silent-e na), sock.logout(), session data clear, mode 'on' jate
// /start-e pairing prompt ase. Telegram control + sub-bot cholbe.
let mainLogoutInProgress = false;
global.__mahiruLogoutMainBot = async () => {
    if (mainLogoutInProgress) throw new Error('Logout already চলছে, একটু wait করো.');
    if (mainPowerInProgress || restartMainInProgress || repairMainInProgress)
        throw new Error('Bot-এর অন্য কাজ চলছে, একটু পরে Logout try করো.');
    mainLogoutInProgress = true;
    try {
        const power = require('./lib/mainBotPower');
        const prevMode = power.getMode();
        if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
        try { invalidateActiveAuth?.(); } catch (_) {}
        const old = activeSocket;
        activeSocket = null; // old socket's close handler ignores itself
        if (prevMode === 'on' && old?.user) {
            try {
                await Promise.race([
                    sendToBotInboxAndOwner(old, { text:
                        '🚨 *MAHIRU BOT LOGGED OUT*\n\n' +
                        'Main Bot logout করা হয়েছে — session শেষ, আবার চালু করতে নতুন করে pair করতে হবে।\n' +
                        '⏰ সময়: ' + formatDhaka() }),
                    new Promise(r => setTimeout(r, 8000))
                ]);
            } catch (_) {}
        }
        try { await old?.logout?.(); } catch (_) {}
        try { old?.end?.(new Error('telegram-main-logout')); } catch (_) {}
        try { old?.ws?.close?.(); } catch (_) {}
        await delay(400);
        try { fs.rmSync(path.resolve('./session'), { recursive: true, force: true }); } catch (_) {}
        try { require('./lib/selfHealer').purgeCredsSnapshots('telegram-main-logout'); } catch (_) {}
        try { require('./lib/pairingGate').clearPairing('main'); } catch (_) {}
        try { require('./lib/telegramControl').setPairingInfo({ code: null, qr: null, registered: false, qrNoticeAt: 0, codeMessageId: null, sentCode: null, number: null }); } catch (_) {}
        power.setMode('on'); // /start-e pairing prompt dekhabe
        console.log('[MAIN LOGOUT] Session clear — Telegram theke pair korlei abar connect hobe.');
        return { loggedOut: true };
    } finally {
        mainLogoutInProgress = false;
    }
};
global.__mahiruRestartMainBot = async () => {
    require('./lib/pairingGate').assertSocketAllowed('main');
    forbiddenHold = false; // owner nije chaple abar try
    // Restart from Full OFF implies ON; Silent ON stays silent.
    try { const pw = require('./lib/mainBotPower'); if (pw.getMode() === 'off') pw.setMode('on'); } catch (_) {}
    if (restartMainInProgress) throw new Error('Restart already চলছে, একটু wait করো.');
    if (repairMainInProgress) throw new Error('Re-pair চলছে, restart এখন হবে না.');
    restartMainInProgress = true;
    const t0 = Date.now();
    try {
        console.log('[RESTART] requested at ' + new Date().toISOString());
        if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
        const old = activeSocket;
        activeSocket = null; // old socket's close handler ignores itself
        try { old?.end?.(new Error('telegram-restart')); } catch {}
        try { old?.ws?.close?.(); } catch {}
        console.log(`[RESTART +${((Date.now()-t0)/1000).toFixed(1)}s] old socket closed`);
        await delay(300);
        await startXeonBotInc();
        console.log(`[RESTART +${((Date.now()-t0)/1000).toFixed(1)}s] new socket started, waiting for WhatsApp open`);
        const deadline = Date.now() + 45000;
        while (Date.now() < deadline) {
            if (require('./lib/waAuth').isWaAuthenticated(activeSocket)) break;
            await delay(250);
        }
        const connected = require('./lib/waAuth').isWaAuthenticated(activeSocket);
        const seconds = Math.round((Date.now() - t0) / 100) / 10;
        console.log(`[RESTART +${seconds}s] ${connected ? 'WhatsApp connected' : 'socket started, WhatsApp not open yet (45s cap)'}`);
        return { connected, seconds };
    } finally {
        restartMainInProgress = false;
    }
};

// In-process main-bot re-pair for Telegram Pairing Mode (Msk 2026-12-13).
// The old flow archived the session then process.exit(0) hoping hosting
// would restart it — bot-hosting/Wispbyte do NOT auto-restart a clean exit,
// so the deployment stopped and no pairing code ever came. Now: teardown
// the socket, archive the session, save the mode, fresh socket in the same
// process; fresh socket waits; code only after owner taps Pair + types number.
global.__mahiruRepairMainBot = async (targetMode) => {
    // Before teardown/archive: re-pair under hold must not touch session.
    require('./lib/pairingGate').assertSocketAllowed('main');
    // Re-pair implies ON.
    forbiddenHold = false; // owner nije chaple abar try
    try { require('./lib/mainBotPower').setEnabled(true); } catch (_) {}
    if (repairMainInProgress) throw new Error('Re-pair already চলছে, একটু wait করো.');
    repairMainInProgress = true;
    try {
        const pm = require('./lib/pairingMode');
        const target = pm.normalizeMode(targetMode) || pm.getPairingMode();
        if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
        // Stop creds writes first so the archived session cannot be
        // recreated/half-written by the dying socket.
        try { invalidateActiveAuth?.(); } catch {}
        const old = activeSocket;
        activeSocket = null; // old socket's close handler now ignores itself
        try { old?.end?.(new Error('pairing-mode-repair')); } catch {}
        try { old?.ws?.close?.(); } catch {}
        await delay(400);
        pm.setPairingMode(target);
        const archived = pm.archiveSessionDir(path.resolve('./session'), path.resolve('.'), 'session');
        try { require('./lib/pairingGate').clearPairing('main'); require('./lib/telegramControl').setPairingInfo({ code: null, qr: null, registered: false, qrNoticeAt: 0, codeMessageId: null, sentCode: null, number: null }); } catch {}
        lastPairingBootNoticeAt = 0; // boot notice must fire for the fresh socket
        await startXeonBotInc();
        return { archived: archived ? path.basename(archived) : null, mode: target };
    } finally {
        repairMainInProgress = false;
    }
};

// Pairing socket readiness (2026-12-13: owner tapped pair during the
// restore/reconnect loop, activeSocket was null between attempts, and
// Telegram dead-ended with "socket ready na"). Owner-initiated pairing
// now waits for / recreates a socket instead of failing instantly.
global.__mahiruEnsurePairingSocket = async (timeoutMs = 25000) => {
    if (require('./lib/pairingGate').pairingHoldActive()) return null;
    forbiddenHold = false; // owner Pair chaple ON/Restart-er motoi abar try
    // Owner tapped Pair: pairing implies ON, even from OFF state.
    try { require('./lib/mainBotPower').setEnabled(true); } catch (_) {}
    const deadline = Date.now() + timeoutMs;
    if (activeSocket?.user) return activeSocket;
    if (!activeSocket && reconnectTimer) {
        // Owner is waiting now: do not sit out the backoff timer.
        clearTimeout(reconnectTimer); reconnectTimer = null;
    }
    if (!activeSocket && !startPromise) {
        startXeonBotInc().catch(error => console.error('[PAIRING] ensure socket start failed:', error?.message || error));
    }
    while (Date.now() < deadline) {
        const sock = activeSocket;
        if (sock?.user) return sock;
        if (sock?.requestPairingCode && (sock.ws?.readyState === 1 || sock.ws?.readyState === undefined)) return sock;
        if (!activeSocket && !startPromise && !reconnectTimer) {
            startXeonBotInc().catch(() => {});
        }
        await delay(500);
    }
    return activeSocket;
};

// Start the bot with error handling
persistentDataReady.then(async () => {
    bootLog('persistent data ready');
    // Encrypted session transfer import (Altare migration): must run before
    // handlers/sub-bots/socket read session/ or data/. If a transfer is
    // configured but fails, or this host exported its session, WhatsApp
    // must NOT connect here (no fresh pairing, no dual-host conflict);
    // Telegram control still starts so the owner can fix/rollback.
    let transferStatus = { status: 'none' };
    try {
        transferStatus = await require('./lib/sessionTransfer').maybeImportOnStartup();
    } catch (transferError) {
        console.error('[TRANSFER] Startup import error:', transferError?.message || transferError);
        transferStatus = { status: 'failed' };
    }
    // Export mode (source host): bundle uploaded + result file written.
    // Exit cleanly before any socket/lock — panel reads transfer-result.json
    // then stops the deployment. Restart is idempotent (no re-upload).
    if (['exported', 'export-already-done', 'export-failed'].includes(transferStatus.status)) {
        console.log('[TRANSFER] Export mode শেষ (' + transferStatus.status + ') — process exit, WhatsApp connect হবে না.');
        process.exit(transferStatus.status === 'export-failed' ? 1 : 0);
    }
    const pairingHold = require('./lib/pairingGate').pairingHoldActive();
    const transferBlocked = pairingHold || ['failed', 'source-stopped', 'pairing-hold'].includes(transferStatus.status);
    if (pairingHold && transferStatus.status !== 'pairing-hold') transferStatus = { ...transferStatus, status: 'pairing-hold' };
    if (transferStatus.status === 'imported') bootLog('transfer session imported');
    // Acquire before loading handlers or opening the WhatsApp socket.
    acquireMahiruInstanceLock();
    // Telegram control FIRST so buttons respond during WhatsApp connect
    // (started-guard inside prevents double polling on socket open).
    try { require('./lib/telegramControl').startTelegramControl(() => activeSocket); bootLog('Telegram control polling started'); }
    catch (tgError) { console.error('[TG CONTROL] Early startup failed:', tgError?.message || tgError); }
    try { require('./lib/watchdogBridge').setMainSocketGetter(() => activeSocket); } catch (_) {}
    try { require('./lib/watchdogHeartbeat').startWatchdogHeartbeat(() => activeSocket); } catch (_) {}
    // Load handlers and data-backed state only after local data recovery.
    global.__mahiruHandlers = require('./main');
    // Clean only dedicated temp folders; session, database and backups are excluded.
    require('./lib/safeAutoCleanup').start();
    if (transferBlocked) {
        console.log('[TRANSFER] WhatsApp connect blocked on this host (' + transferStatus.status + '). Telegram control only.');
        try { require('./lib/telegramControl').sendTelegramNotice(
            transferStatus.status === 'source-stopped'
                ? '⏸️ এই host session transfer export koreche, তাই ekhan থেকে WhatsApp connect বন্ধ. নতুন host start করো, ba rollback-এ marker delete করে restart দাও.'
                : transferStatus.status === 'pairing-hold'
                ? '⏸️ Mahiru pairing hold-এ আছে — data import শেষ, কিন্তু WhatsApp pairing এখনো বন্ধ (account restriction). Restriction উঠলে MAHIRU_PAIRING_HOLD remove করে restart দাও, তারপর Pair button চাপ দিয়ে number দিলে code আসবে.'
                : '❌ Session transfer import fail হইছে — fresh pairing-এ jawa হয় নাই. Env/key check করে restart দাও.'
        ).catch(() => {}); } catch {}
        return null;
    }
    try {
        require('./lib/subBots').initSubBots({
            handleMessages, handleGroupParticipantUpdate, handleStatus,
            notify: (text, opts) => require('./lib/telegramControl').sendTelegramNotice(text, null, opts || {}),
            notifyError: (errs, source) => notifyOwnerError(errs, source),
            notifyEvent: (ev) => require('./lib/telegramControl').notifySubBotEvent(ev)
        });
    } catch (subBotError) { console.error('[SUBBOT] Startup failed:', subBotError?.message || subBotError); }
    store.readFromFile();
    owner = JSON.parse(fs.readFileSync('./data/owner.json'));
    setInterval(() => store.writeToFile(), settings.storeWriteInterval || 10000);
    try {
        if (require('./lib/mainBotPower').isSilent()) {
            console.log('[MAIN POWER] Boot-এ Main Bot Silent ON আছে — connected থাকবে, normal silence, owner command চলবে.');
            require('./lib/telegramControl').sendTelegramNotice(
                '🔇 Main Bot Silent ON আছে — WhatsApp connected থাকবে, normal user/sudo-র জন্য silence, কিন্তু Bot Owner নিজের command use করতে পারবে. Normal করতে button চাপ দাও.',
                { inline_keyboard: [[{ text: '🟢 Main Bot ON করো', callback_data: 'mainpower:on', style: 'success' }, { text: '📊 Status', callback_data: 'status' }]] }
            ).catch(() => {});
        }
        if (!require('./lib/mainBotPower').isEnabled()) {
            console.log('[MAIN POWER] Boot-এ Main Bot OFF আছে — WhatsApp connect হবে না, Telegram control + Sub-Bot চলবে.');
            require('./lib/telegramControl').sendTelegramNotice(
                '🔴 Main Bot OFF আছে — WhatsApp connect হয় নাই, session সংরক্ষিত আছে. ON করতে চাইলে button চাপ দাও, re-pair লাগবে না.',
                { inline_keyboard: [[{ text: '🟢 Main Bot ON করো', callback_data: 'mainpower:on', style: 'success' }, { text: '📊 Status', callback_data: 'status' }]] }
            ).catch(() => {});
            return null;
        }
    } catch (_) {}
    return startXeonBotInc();
}).catch(error => {
    console.error('Fatal startup error:', error);
    process.exit(1);
});
process.on('uncaughtException', (err) => {
    console.error('Uncaught Exception:', err)
    notifyOwnerError([err], 'Uncaught Exception');
})

process.on('unhandledRejection', (err) => {
    console.error('Unhandled Rejection:', err)
    notifyOwnerError([err], 'Unhandled Promise Rejection');
})

// Do not hot-require the entrypoint: that creates a second WhatsApp socket
// with the same session and causes repeated 440 "type=replaced" disconnects.