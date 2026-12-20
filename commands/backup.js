/**
 * Mahiru owner backup and restore.
 * Exports persistent data/ files and the lightweight WhatsApp store.
 * WhatsApp authentication/session secrets are excluded; bot configuration is included.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const settings = require('../settings');
const { startLoading } = require('../lib/loadingCard');
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const { sendToBotInboxAndOwner, notifyOwner } = require('../lib/ownerNotify');
const { formatDhaka } = require('../lib/timeFormat');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const STORE_FILE = path.join(ROOT, 'baileys_store.json');
const BACKUP_DIR = path.join(ROOT, '.mahiru-backup');
const REQUESTS = new Map();
let dailyStarted = false;
let activeSock = null;

function ownerJid() {
    const number = String(settings.ownerNumber || '').replace(/\D/g, '');
    if (!number) throw new Error('settings.ownerNumber is not configured');
    return number + '@s.whatsapp.net';
}

async function isOwnerMessage(senderId, message, sock, chatId) {
    if (message?.key?.fromMe) return true;
    try {
        return await require('../lib/isOwner').isConfiguredOwner(senderId, sock, chatId, message);
    } catch (error) {
        console.error('[BACKUP] Owner verification failed:', error.message);
        return false;
    }
}

// Only persistent application data is backed up. Media, generated files,
// caches and temporary files are intentionally excluded to keep backups small.
const BACKUP_DATA_EXTENSIONS = new Set([
    '.json', '.json5', '.jsonl', '.db', '.sqlite', '.sqlite3',
    '.txt', '.csv', '.yaml', '.yml', '.ini', '.conf', '.xml'
]);
const EXCLUDED_DATA_DIRS = new Set([
    'cache', 'caches', 'tmp', 'temp', 'media', 'images', 'image',
    'audio', 'voice', 'voices', 'video', 'videos', 'uploads',
    'downloads', 'thumbnails'
]);

function shouldBackupDataFile(filePath) {
    return BACKUP_DATA_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

function collectFiles(dir, relative = 'data') {
    const output = {};
    if (!fs.existsSync(dir)) return output;

    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        const rel = path.posix.join(relative, entry.name);

        if (entry.isDirectory()) {
            if (!EXCLUDED_DATA_DIRS.has(entry.name.toLowerCase())) {
                Object.assign(output, collectFiles(full, rel));
            }
        } else if (entry.isFile() && shouldBackupDataFile(entry.name)) {
            output[rel] = fs.readFileSync(full).toString('base64');
        } else if (entry.isSymbolicLink() && shouldBackupDataFile(entry.name)) {
            const stat = fs.statSync(full);
            if (stat.isFile()) output[rel] = fs.readFileSync(full).toString('base64');
        }
    }
    return output;
}

function createBackupBuffer() {
    try { require('../lib/lightweight_store').writeToFile(); }
    catch (error) { console.warn('[BACKUP] Store flush warning:', error.message); }

    const files = collectFiles(DATA_DIR);
    for (const configFile of ['settings.js', 'config.js', '.env']) {
        const fullPath = path.join(ROOT, configFile);
        if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
            files[configFile] = fs.readFileSync(fullPath).toString('base64');
        }
    }
    if (fs.existsSync(STORE_FILE)) files['baileys_store.json'] = fs.readFileSync(STORE_FILE).toString('base64');
    const payload = {
        app: 'Mahiru WhatsApp Bot',
        format: 1,
        createdAt: new Date().toISOString(),
        files
    };
    return zlib.gzipSync(Buffer.from(JSON.stringify(payload)), { level: 6 });
}

async function sendBackup(sock, destination = null, label = 'ম্যানুয়াল') {
    const buffer = createBackupBuffer();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const fileName = 'Mahiru-Backup-' + stamp + '.json.gz';
    const backupDocument = {
        document: buffer,
        mimetype: 'application/gzip',
        fileName,
        caption: 'Mahiru ' + label + ' ব্যাকআপ\nতৈরির সময়: ' +
            formatDhaka() +
            '\nযা রয়েছে: ব্যবহারকারী, গ্রুপ, ইনবক্স ও বটের তথ্য'
    };
    let delivery;
    if (destination) {
        delivery = await sock.sendMessage(destination, backupDocument);
    } else {
        delivery = await sendToBotInboxAndOwner(sock, backupDocument);
        if (!delivery.sent.length) throw new Error('Backup could not be delivered to either inbox.');
    }
    markLastBackup(fileName);
    // Watchdog-e backup event + file URL (Msk 2026-12-18): daily
    // auto backup-o ei pothei watchdog-e pouchay, restore_last-er
    // jonno shesh backup Mahiru-te save thake.
    try {
        void require('../lib/watchdogBridge').notifyBackup(buffer, fileName, label)
            .catch(e => console.warn('[BACKUP] watchdog notice warning:', e.message));
    } catch {}
    // Owner rule: backup Telegram-eo jabe, local copy hosting-e thakbe na.
    try {
        await require('../lib/backupCleanup').sendBackupToTelegram(buffer, fileName,
            '💾 Mahiru ' + label + ' Backup');
    } catch (error) { console.warn('[BACKUP] Telegram copy warning:', error.message); }
    try { require('../lib/backupCleanup').cleanupLocalBackups(ROOT); } catch (_) {}
    return { fileName, size: buffer.length, delivery };
}

function readDocument(message) {
    const root = message?.message?.ephemeralMessage?.message ||
        message?.message?.viewOnceMessage?.message ||
        message?.message?.viewOnceMessageV2?.message ||
        message?.message;
    return root?.documentMessage || root?.documentWithCaptionMessage?.message?.documentMessage || null;
}

async function downloadDocument(document) {
    const stream = await downloadContentFromMessage(document, 'document');
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    return Buffer.concat(chunks);
}

function writeRestoreFiles(payload) {
    if (!payload || !payload.files || typeof payload.files !== 'object' || Array.isArray(payload.files)) {
        throw new Error('Invalid Mahiru backup file');
    }

    let entries;
    // Current native format: { app, format, files: { "data/name.json": "<base64>" } }
    if (payload.app === 'Mahiru WhatsApp Bot' && payload.format === 1) {
        entries = Object.entries(payload.files);
    // Legacy Mahiru export format: { meta: { bot, version, createdAt }, files: { "name.json": <JSON value> } }
    } else if (payload.meta && typeof payload.meta === 'object' &&
        typeof payload.meta.bot === 'string' && /mahiru|মাহিরু/i.test(payload.meta.bot)) {
        entries = Object.entries(payload.files).map(([name, value]) => {
            if (typeof name !== 'string' || path.basename(name) !== name ||
                !shouldBackupDataFile(name) || name.startsWith('.')) {
                throw new Error('Backup contains an unsupported data filename');
            }
            return ['data/' + name, Buffer.from(JSON.stringify(value), 'utf8').toString('base64')];
        });
        payload.createdAt = payload.createdAt || payload.meta.createdAt;
    } else {
        throw new Error('Invalid Mahiru backup file format');
    }

    if (!entries.length) throw new Error('Backup is empty');

    const decoded = [];
    for (const [relative, encoded] of entries) {
        if (typeof relative !== 'string' ||
            !(relative === 'baileys_store.json' || relative === 'settings.js' ||
              relative === 'config.js' || relative === '.env' || relative.startsWith('data/')) ||
            relative.includes('..') || path.isAbsolute(relative) || typeof encoded !== 'string' ||
            (relative.startsWith('data/') && !shouldBackupDataFile(relative))) {
            throw new Error('Backup contains an unsafe file path');
        }
        const bytes = Buffer.from(encoded, 'base64');
        if (relative.endsWith('.json') || relative.endsWith('.json5') || relative.endsWith('.jsonl')) {
            JSON.parse(bytes.toString('utf8'));
        }
        decoded.push({ relative, bytes });
    }

    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const safetyName = 'pre-restore-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json.gz';
    // Safety backup local-e na rekhe Telegram-e pathao.
    { const gate = require('../lib/autoBackupGate');
      if (!gate.autoBackupAlreadySentToday('main')) {
          require('../lib/backupCleanup').sendBackupToTelegram(createBackupBuffer(), safetyName,
              '🛡️ Pre-restore Safety Backup')
              .then(() => gate.markAutoBackupSent('main', 'pre-restore'))
              .catch(error => console.warn('[BACKUP] Safety Telegram warning:', error.message));
      } }

    const stageRoot = path.join(BACKUP_DIR, 'restore-stage-' + process.pid);
    const stageData = path.join(stageRoot, 'data');
    fs.rmSync(stageRoot, { recursive: true, force: true });
    fs.mkdirSync(stageData, { recursive: true });
    for (const item of decoded) {
        const staged = path.resolve(stageRoot, item.relative);
        if (!staged.startsWith(stageRoot + path.sep)) throw new Error('Unsafe restore destination');
        fs.mkdirSync(path.dirname(staged), { recursive: true });
        fs.writeFileSync(staged, item.bytes);
    }

    const oldData = path.join(BACKUP_DIR, 'pre-restore-data-' + process.pid);
    fs.rmSync(oldData, { recursive: true, force: true });
    if (fs.existsSync(DATA_DIR)) fs.renameSync(DATA_DIR, oldData);
    try {
        fs.renameSync(stageData, DATA_DIR);
    } catch (error) {
        if (fs.existsSync(oldData) && !fs.existsSync(DATA_DIR)) fs.renameSync(oldData, DATA_DIR);
        throw error;
    }

    for (const item of decoded.filter(entry => entry.relative !== 'data/' && !entry.relative.startsWith('data/'))) {
        const target = path.resolve(ROOT, item.relative);
        const temp = target + '.restore-' + process.pid;
        fs.writeFileSync(temp, item.bytes);
        fs.renameSync(temp, target);
    }
    fs.rmSync(stageRoot, { recursive: true, force: true });
    fs.rmSync(oldData, { recursive: true, force: true });
    try { require('../lib/backupCleanup').cleanupLocalBackups(ROOT); } catch (_) {}
}


async function handleBackupMessage(sock, message, chatId, senderId, rawText) {
    // System command (Msk 2026-12-14): global backup/restore
    // sub-bot-e cholbe na, pending restore document-o na.
    if (sock?.__mahiruBotKind === 'sub') return false;
    const text = String(rawText || '').trim();
    const owner = await isOwnerMessage(senderId, message, sock, chatId);
    const requestKey = String(senderId || chatId);
    const document = readDocument(message);

    if (/^\.backup(?:\s|$)/i.test(text)) {
        if (String(chatId || '').endsWith('@g.us')) {
            await sock.sendMessage(chatId, { text: '🔒 নিরাপত্তার জন্য Backup/Restore শুধু Bot Owner-এর ব্যক্তিগত ইনবক্সে ব্যবহার করুন।' }, { quoted: message });
            return true;
        }
        if (!owner) {
            await sock.sendMessage(chatId, { text: 'এই কমান্ডটি শুধু Bot Owner ব্যবহার করতে পারবেন।' }, { quoted: message });
            return true;
        }
        const action = text.split(/\s+/)[1]?.toLowerCase();
        if (action === 'restore') {
            REQUESTS.set(requestKey, { chatId, requestedAt: Date.now() });
            await sock.sendMessage(chatId, {
                text: 'রিস্টোর করতে এখন Mahiru Backup ফাইলটি Document হিসেবে পাঠান অথবা এই মেসেজে রিপ্লাই দিয়ে ফাইলটি পাঠান।\n\nসব format-ই চলবে: .bin (key লাগবে) / .json.gz / .json / .gz / .zip।'
            }, { quoted: message });
            return true;
        }
        if (action && action !== 'now') {
            await sock.sendMessage(chatId, { text: 'ব্যবহার:\n.backup — এখনই ব্যাকআপ পাঠাবে\n.backup restore — ব্যাকআপ ফাইল চাইবে' }, { quoted: message });
            return true;
        }
        let loading = null;
        try {
            loading = await startLoading(sock, chatId, { kind: 'Backup File', icon: '💾', quoted: message });
        await loading.set(20);
            const result = await sendBackup(sock, null, 'ম্যানুয়াল');
            await sock.sendMessage(chatId, {
                text: 'Backup Owner-এর WhatsApp-এ পাঠানো হয়েছে।\nFile: ' + result.fileName +
                    '\nSize: ' + (result.size / 1024 / 1024).toFixed(2) + ' MB'
            }, { quoted: message });
            await loading.complete();
            await loading.remove();
        } catch (error) {
            console.error('[BACKUP] Manual backup failed:', error);
            if (loading && await loading.fail('ব্যাকআপ তৈরি বা পাঠানো যায়নি: ' + error.message)) return true;
            await sock.sendMessage(chatId, { text: 'ব্যাকআপ তৈরি বা পাঠানো যায়নি: ' + error.message }, { quoted: message });
        }
        return true;
    }

    const pending = REQUESTS.get(requestKey);
    if (!pending || pending.chatId !== chatId || !document || !owner) return false;

    REQUESTS.delete(requestKey);
    let loading = null;
    try {
        loading = await startLoading(sock, chatId, { kind: 'Backup Restore', icon: '♻️', quoted: message });
        await loading.set(20);
        const compressed = await downloadDocument(document);
        const payload = require('../lib/backupFormats').parsePlainBackup(compressed);
        writeRestoreFiles(payload);
        await sock.sendMessage(chatId, {
            text: '✅ রিস্টোর সফল হয়েছে।\nব্যাকআপের তারিখ: ' +
                (payload.createdAt ? formatDhaka(payload.createdAt) : 'জানা নেই') +
                '\nনিরাপদে Restore সম্পন্ন করতে বট Restart হচ্ছে।'
        }, { quoted: message });
        await loading.complete();
        await loading.remove();
        // Hosts do not auto-restart a clean exit: spawn replacement first.
        setTimeout(() => { try { require('../lib/selfRestart').selfRestart({ reason: 'backup-restore' }); } catch { process.exit(0); } }, 1000);
    } catch (error) {
        console.error('[BACKUP] Restore failed:', error);
        if (loading && await loading.fail('রিস্টোর ব্যর্থ হয়েছে: ' + error.message)) return true;
        await sock.sendMessage(chatId, {
            text: '❌ রিস্টোর ব্যর্থ হয়েছে: ' + error.message + '\nসঠিক Mahiru Backup ফাইল পাঠান।'
        }, { quoted: message });
    }
    return true;
}

// Daily auto backup is ALWAYS Normal backup (Msk 2026-12-14) — never Full/session.
// Full backup is manual, owner-only, Telegram button only (lib/fullBackup.js).
function startDailyBackup(sock) {
    activeSock = sock;
    if (dailyStarted) return;
    dailyStarted = true;
    const moment = require('moment-timezone');
    const scheduleNext = () => {
        const nextMidnight = moment.tz('Asia/Dhaka').clone().add(1, 'day').startOf('day');
        const delay = Math.max(1000, nextMidnight.valueOf() - Date.now());
        const timer = setTimeout(async () => {
            try {
                // Daily exempt (Msk 2026-12-15): raat 12:00 AM-er daily
                // backup oidn age automatic backup hoileo ashbei — gate nai.
                const result = await sendBackup(activeSock, null, 'দৈনিক');
                require('../lib/autoBackupGate').markAutoBackupSent('main', 'daily');
                console.log('[BACKUP] Daily backup sent:', result.fileName);
            } catch (error) {
                console.error('[BACKUP] Daily backup failed:', error.message);
                try { await notifyOwner(activeSock, 'Mahiru-র দৈনিক ব্যাকআপ ব্যর্থ হয়েছে: ' + error.message); }
                catch (_) {}
            }
            scheduleNext();
        }, delay);
        if (typeof timer.unref === 'function') timer.unref();
    };
    scheduleNext();
    console.log('[BACKUP] Daily backup scheduled for 12:00 AM Asia/Dhaka.');
}

function markLastBackup(fileName) {
    try {
        fs.mkdirSync(BACKUP_DIR, { recursive: true });
        fs.writeFileSync(path.join(BACKUP_DIR, 'last-backup.json'),
            JSON.stringify({ at: new Date().toISOString(), fileName }));
    } catch (_) {}
}

// Restore from a raw .json.gz buffer (Telegram control bot). Same validation
// and pre-restore safety backup as the WhatsApp restore flow.
function restoreBackupBuffer(compressed) {
    if (!Buffer.isBuffer(compressed) || !compressed.length) throw new Error('Empty backup file');
    // Sob plain format: .json.gz/.json/.gz/.zip — content diye chena.
    const payload = require('../lib/backupFormats').parsePlainBackup(compressed);
    writeRestoreFiles(payload);
    return { createdAt: payload.createdAt || payload.meta?.createdAt || null };
}
function inspectBackupBuffer(compressed) {
    const d = require('../lib/backupFormats').detectBackup(compressed);
    if (d.kind !== 'plain') return { kind: 'encrypted', format: d.format };
    return { kind: 'plain', format: d.format,
        createdAt: d.payload.createdAt || d.payload.meta?.createdAt || null,
        fileCount: Object.keys(d.payload.files || {}).length };
}

// Build a backup archive for Telegram delivery (no WhatsApp send).
async function createTelegramBackup() {
    try { require('../lib/backupCleanup').cleanupLocalBackups(ROOT); } catch (_) {}
    const buffer = createBackupBuffer();
    const fileName = 'Mahiru-Backup-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json.gz';
    markLastBackup(fileName);
    return { buffer, fileName, size: buffer.length };
}

module.exports = { handleBackupMessage, startDailyBackup, sendBackup, restoreBackupBuffer, inspectBackupBuffer, createTelegramBackup };
