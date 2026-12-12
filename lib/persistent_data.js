/**
 * Mahiru runtime data protection (local files only).
 * Live data stays in data/ + baileys_store.json; a snapshot is kept in
 * .mahiru-backup/ and used only to recover missing/corrupt live files.
 * Historical backup archives are pruned after 10 days.
 * Secrets/session files are excluded.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const STORE_FILE = path.join(ROOT, 'baileys_store.json');
const BACKUP_DIR = path.join(ROOT, '.mahiru-backup');
const BACKUP_DATA_DIR = path.join(BACKUP_DIR, 'data');
const BACKUP_STORE_FILE = path.join(BACKUP_DIR, 'baileys_store.json');

const TEN_DAYS_MS = 10 * 24 * 60 * 60 * 1000;
const MAX_LOCAL_ARCHIVES = 3;
const ALLOWED_EXTENSIONS = new Set([
    '.json', '.json5', '.jsonl', '.db', '.sqlite', '.sqlite3',
    '.txt', '.csv', '.yaml', '.yml', '.ini', '.conf', '.xml'
]);
const EXCLUDED_DIRS = new Set([
    'cache', 'caches', 'tmp', 'temp', 'media', 'images', 'image',
    'audio', 'voice', 'voices', 'video', 'videos', 'uploads',
    'downloads', 'thumbnails', 'antidelete-media', 'voice_cache',
    'voice-cache', 'media-cache'
]);

let backupTimer = null;
let started = false;

function isValidJson(file) {
    try {
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
        const raw = fs.readFileSync(file, 'utf8');
        if (!raw.trim()) return false;
        JSON.parse(raw);
        return true;
    } catch (_) {
        return false;
    }
}

function isAllowedRelative(relative) {
    if (typeof relative !== 'string' || !relative || relative.includes('..') ||
        path.isAbsolute(relative) || relative.includes('\\')) return false;
    const parts = relative.split('/');
    if (parts.some(part => !part || EXCLUDED_DIRS.has(part.toLowerCase()))) return false;
    return ALLOWED_EXTENSIONS.has(path.extname(relative).toLowerCase());
}

function copyDirectory(source, destination, relative = '') {
    if (!fs.existsSync(source)) return;
    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
        const from = path.join(source, entry.name);
        const rel = relative ? relative + '/' + entry.name : entry.name;

        if (entry.isDirectory()) {
            if (EXCLUDED_DIRS.has(entry.name.toLowerCase())) continue;
            copyDirectory(from, path.join(destination, entry.name), rel);
        } else if (entry.isFile() && isAllowedRelative(rel)) {
            const to = path.join(destination, entry.name);
            fs.mkdirSync(path.dirname(to), { recursive: true });
            const temp = to + '.tmp-' + process.pid;
            fs.copyFileSync(from, temp);
            fs.renameSync(temp, to);
        }
    }
}

function restoreDirectory(backupDir, targetDir) {
    if (!fs.existsSync(backupDir)) return;
    fs.mkdirSync(targetDir, { recursive: true });
    for (const entry of fs.readdirSync(backupDir, { withFileTypes: true })) {
        const backupPath = path.join(backupDir, entry.name);
        const targetPath = path.join(targetDir, entry.name);
        if (entry.isDirectory()) {
            restoreDirectory(backupPath, targetPath);
        } else if (entry.isFile()) {
            if (entry.name.endsWith('.json') && isValidJson(backupPath) && !isValidJson(targetPath)) {
                // Recover only missing/corrupt live files; never overwrite live data.
                fs.mkdirSync(path.dirname(targetPath), { recursive: true });
                const temp = targetPath + '.restore-' + process.pid;
                fs.copyFileSync(backupPath, temp);
                fs.renameSync(temp, targetPath);
            } else if (!fs.existsSync(targetPath)) {
                fs.mkdirSync(path.dirname(targetPath), { recursive: true });
                fs.copyFileSync(backupPath, targetPath);
            }
        }
    }
}

function restoreLocal() {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    restoreDirectory(BACKUP_DATA_DIR, DATA_DIR);
    if (isValidJson(BACKUP_STORE_FILE) && !isValidJson(STORE_FILE)) {
        const temp = STORE_FILE + '.restore-' + process.pid;
        fs.copyFileSync(BACKUP_STORE_FILE, temp);
        fs.renameSync(temp, STORE_FILE);
    }
}

function backup() {
    try {
        fs.mkdirSync(BACKUP_DIR, { recursive: true });
        // Remove legacy media/cache copies from the backup snapshot (never from live data).
        for (const dirName of EXCLUDED_DIRS) {
            const legacyPath = path.join(BACKUP_DATA_DIR, dirName);
            try { fs.rmSync(legacyPath, { recursive: true, force: true }); } catch (_) {}
        }
        if (fs.existsSync(DATA_DIR)) copyDirectory(DATA_DIR, BACKUP_DATA_DIR);
        if (isValidJson(STORE_FILE)) {
            const temp = BACKUP_STORE_FILE + '.tmp-' + process.pid;
            fs.copyFileSync(STORE_FILE, temp);
            fs.renameSync(temp, BACKUP_STORE_FILE);
        }
        pruneOldArchives();
    } catch (error) {
        console.error('[DATA BACKUP] Backup failed:', error.message);
    }
}

function pruneOldArchives() {
    try {
        if (!fs.existsSync(BACKUP_DIR)) return;
        const cutoff = Date.now() - TEN_DAYS_MS;
        const archives = fs.readdirSync(BACKUP_DIR, { withFileTypes: true })
            .filter(entry => entry.isFile() && entry.name.endsWith('.json.gz'))
            .map(entry => {
                const full = path.join(BACKUP_DIR, entry.name);
                let mtimeMs = 0;
                try { mtimeMs = fs.statSync(full).mtimeMs; } catch (_) {}
                return { full, mtimeMs };
            })
            .sort((a, b) => b.mtimeMs - a.mtimeMs);
        for (const archive of archives.slice(MAX_LOCAL_ARCHIVES)) {
            try { fs.rmSync(archive.full, { force: true }); } catch (_) {}
        }
        for (const entry of fs.readdirSync(BACKUP_DIR, { withFileTypes: true })) {
            const full = path.join(BACKUP_DIR, entry.name);
            if (entry.isFile() && entry.name.endsWith('.json.gz')) {
                try {
                    if (fs.statSync(full).mtimeMs < cutoff) fs.rmSync(full, { force: true });
                } catch (_) {}
            }
            if (entry.isDirectory() && /^(restore-stage-|pre-restore-data-)/.test(entry.name)) {
                try {
                    if (fs.statSync(full).mtimeMs < cutoff) fs.rmSync(full, { recursive: true, force: true });
                } catch (_) {}
            }
        }
    } catch (error) {
        console.warn('[DATA BACKUP] Old backup cleanup warning:', error.message);
    }
}

async function start() {
    if (started) return;
    started = true;
    // Recover any missing/corrupt live files from the local snapshot.
    try { restoreLocal(); }
    catch (error) { console.error('[DATA BACKUP] Local restore failed:', error.message); }

    backup();
    backupTimer = setInterval(backup, 5 * 60 * 1000);
    if (typeof backupTimer.unref === 'function') backupTimer.unref();

    process.once('beforeExit', backup);
    process.once('SIGINT', () => { backup(); process.exit(0); });
    process.once('SIGTERM', () => { backup(); process.exit(0); });
    console.log('[DATA BACKUP] Local data protection enabled (data/ + .mahiru-backup snapshot).');
}

function getLocalDataStatus() {
    let snapshotFiles = 0;
    let lastSnapshotAt = null;
    try {
        const walk = (dir) => {
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) walk(full);
                else if (entry.isFile()) {
                    snapshotFiles++;
                    const mtime = fs.statSync(full).mtimeMs;
                    if (!lastSnapshotAt || mtime > lastSnapshotAt) lastSnapshotAt = mtime;
                }
            }
        };
        if (fs.existsSync(BACKUP_DIR)) walk(BACKUP_DIR);
    } catch (_) {}
    return { mode: 'local', snapshotFiles, lastSnapshotAt };
}

module.exports = { start, backup, restore: restoreLocal, getLocalDataStatus };
