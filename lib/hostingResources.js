'use strict';

const fs = require('fs');
const path = require('path');

function readText(file) {
    try { return fs.readFileSync(file, 'utf8').trim(); } catch { return ''; }
}
function readNumber(files) {
    for (const file of files) {
        const raw = readText(file);
        if (!raw || raw === 'max') continue;
        const n = Number(raw);
        if (Number.isFinite(n) && n > 0) return n;
    }
    return null;
}
function readCpuSet(raw) {
    if (!raw) return null;
    let total = 0;
    for (const part of raw.trim().split(',')) {
        const [a, b] = part.split('-').map(Number);
        if (!Number.isFinite(a)) continue;
        total += Number.isFinite(b) ? Math.max(0, b - a + 1) : 1;
    }
    return total || null;
}
function readEnvLimit(keys, multiplier = 1) {
    for (const key of keys) {
        const raw = process.env[key];
        if (raw == null || String(raw).trim() === '') continue;
        const value = Number(String(raw).trim());
        if (Number.isFinite(value) && value > 0) return value * multiplier;
    }
    return null;
}


// Host provider automatic চেনা: panel/host env-এর চিহ্ন দেখে নাম বের
// করা হয়, যাতে host বদলালে নামও নিজে থেকে বদলায়। HOST_PROVIDER
// env দিলে সেটাই সবার আগে। চিনতে না পারলে null — তখন caller নিজের
// branding label দেখাবে, ভুল provider নাম নয়।
function detectHostProvider(env = process.env, hostname = '') {
    const e = env || {};
    if (e.HOST_PROVIDER && String(e.HOST_PROVIDER).trim()) return String(e.HOST_PROVIDER).trim().slice(0, 40);
    const host = String(hostname || '').toLowerCase();
    if (e.ALTARE || e.ALTARE_ENV || host.includes('altare')) return 'Altare';
    if (e.RAILWAY_ENVIRONMENT || e.RAILWAY_PROJECT_ID) return 'Railway';
    if (e.RENDER || e.RENDER_SERVICE_ID) return 'Render';
    if (e.FLY_APP_NAME || e.FLY_REGION) return 'Fly.io';
    if (e.DYNO) return 'Heroku';
    if (e.VERCEL) return 'Vercel';
    if (e.KOYEB_APP_NAME) return 'Koyeb';
    if (e.REPL_ID || e.REPLIT_DB_URL) return 'Replit';
    if (host.includes('bot-hosting')) return 'Bot-Hosting';
    if (host.includes('wispbyte')) return 'Wispbyte';
    if (e.SERVER_MEMORY || e.SERVER_DISK || e.P_SERVER_UUID) return 'Panel Host';
    return null;
}

const FALLBACK_RAM_BYTES = 662 * 1024 * 1024; // known Wispbyte allocation
const FALLBACK_DISK_BYTES = 1024 * 1024 * 1024; // known Wispbyte 1 GB disk
function getMemoryLimitBytes() {
    // Altare/Pterodactyl-style templates commonly expose SERVER_MEMORY in MiB.
    const panelLimit = readEnvLimit(['SERVER_MEMORY', 'HOSTING_MEMORY_MB'], 1024 ** 2);
    if (panelLimit) return panelLimit;

    const v2 = readNumber(['/sys/fs/cgroup/memory.max']);
    const v1 = readNumber(['/sys/fs/cgroup/memory/memory.limit_in_bytes']);
    const candidate = v2 || v1;
    return candidate && candidate < 8 * 1024 ** 4 ? candidate : null;
}
function getCpuLimit() {
    // SERVER_CPU is generally expressed as a percentage of one CPU core.
    const panelPercent = readEnvLimit(['SERVER_CPU', 'SERVER_CPU_LIMIT', 'HOSTING_CPU_PERCENT']);
    if (panelPercent) return panelPercent / 100;

    let quota = null, period = null;
    const v2 = readText('/sys/fs/cgroup/cpu.max').split(/\s+/);
    if (v2.length >= 2 && v2[0] !== 'max') {
        quota = Number(v2[0]); period = Number(v2[1]);
    } else {
        quota = readNumber(['/sys/fs/cgroup/cpu/cpu.cfs_quota_us']);
        period = readNumber(['/sys/fs/cgroup/cpu/cpu.cfs_period_us']);
    }
    const quotaCpus = quota > 0 && period > 0 ? quota / period : null;
    const cpuset = readCpuSet(
        readText('/sys/fs/cgroup/cpuset.cpus.effective') ||
        readText('/sys/fs/cgroup/cpuset/cpuset.cpus')
    );
    const limits = [quotaCpus, cpuset].filter(n => Number.isFinite(n) && n > 0);
    return limits.length ? Math.min(...limits) : null;
}
function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return 'Unknown';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let value = bytes, index = 0;
    while (value >= 1024 && index < units.length - 1) { value /= 1024; index++; }
    return index === 0 ? value.toFixed(0) + ' ' + units[index] : value.toFixed(2) + ' ' + units[index];
}
let diskCache = null;
let diskCacheAt = 0;
function getDiskInfo() {
    if (diskCache && Date.now() - diskCacheAt < 30000) return diskCache;
    try {
        const stat = fs.statfsSync(process.cwd());
        const total = Number(stat.blocks) * Number(stat.bsize);
        const free = Number(stat.bavail) * Number(stat.bsize);
        const used = Math.max(0, total - Number(stat.bfree) * Number(stat.bsize));
        let projectBytes = 0;
        let scannedFiles = 0;
        const walk = (dir, depth = 0) => {
            if (depth > 5 || scannedFiles >= 60000) return;
            let entries;
            try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
            for (const entry of entries) {
                if (scannedFiles++ >= 60000) break;
                if (entry.isSymbolicLink() || entry.name === '.git') continue;
                const full = path.join(dir, entry.name);
                try {
                    const st = fs.statSync(full);
                    if (st.isDirectory()) walk(full, depth + 1);
                    else projectBytes += st.size;
                } catch {}
            }
        };
        walk(process.cwd());
        const diskQuotaBytes = readEnvLimit(['SERVER_DISK', 'SERVER_DISK_LIMIT', 'HOSTING_DISK_MB'], 1048576);
        diskCache = {
            total: total,
            free: free,
            used: used,
            projectBytes: projectBytes,
            quotaBytes: diskQuotaBytes || FALLBACK_DISK_BYTES,
            source: 'filesystem',
            quotaKnown: true, quotaSource: diskQuotaBytes ? 'panel-env' : 'wispbyte-fallback-1gb'
        };
        diskCacheAt = Date.now();
        return diskCache;
    } catch {
        const diskQuotaBytes = readEnvLimit(['SERVER_DISK', 'SERVER_DISK_LIMIT', 'HOSTING_DISK_MB'], 1048576);
        diskCache = {
            total: null,
            free: null,
            used: null,
            projectBytes: null,
            quotaBytes: diskQuotaBytes || FALLBACK_DISK_BYTES,
            source: 'unavailable',
            quotaKnown: true, quotaSource: diskQuotaBytes ? 'panel-env' : 'wispbyte-fallback-1gb'
        };
        diskCacheAt = Date.now();
        return diskCache;
    }
}
function getResourceSnapshot() {
    const mem = process.memoryUsage();
    const containerMemoryUsed = readNumber(['/sys/fs/cgroup/memory.current', '/sys/fs/cgroup/memory/memory.usage_in_bytes']);
    const memoryUsed = containerMemoryUsed || mem.rss;
    const detectedLimit = getMemoryLimitBytes();
    const memoryLimit = detectedLimit || FALLBACK_RAM_BYTES;
    const cpuLimit = getCpuLimit();
    const disk = getDiskInfo();
    return {
        ram: {
            usedBytes: memoryUsed,
            limitBytes: memoryLimit,
            used: formatBytes(memoryUsed),
            limit: formatBytes(memoryLimit), freeBytes: Math.max(0, memoryLimit - memoryUsed), free: formatBytes(Math.max(0, memoryLimit - memoryUsed)), limitSource: detectedLimit ? 'detected' : 'wispbyte-fallback-662mb',
            percent: memoryLimit > 0 ? Math.min(100, memoryUsed / memoryLimit * 100) : null,
            source: containerMemoryUsed ? 'cgroup' : 'process-rss'
        },
        cpu: { cores: cpuLimit, label: Number.isFinite(cpuLimit) ? (Number.isInteger(cpuLimit) ? String(cpuLimit) : cpuLimit.toFixed(2)) : 'Not exposed' },
        disk: {
            total: formatBytes(disk.quotaBytes || FALLBACK_DISK_BYTES), totalBytes: disk.quotaBytes || FALLBACK_DISK_BYTES, usedBytes: disk.projectBytes, freeBytes: Number.isFinite(disk.projectBytes) ? Math.max(0, (disk.quotaBytes || FALLBACK_DISK_BYTES) - disk.projectBytes) : null, percent: Number.isFinite(disk.projectBytes) ? Math.min(100, disk.projectBytes / (disk.quotaBytes || FALLBACK_DISK_BYTES) * 100) : null,
            used: formatBytes(disk.projectBytes),
            free: Number.isFinite(disk.projectBytes) ? formatBytes(Math.max(0, (disk.quotaBytes || FALLBACK_DISK_BYTES) - disk.projectBytes)) : 'Unknown',
            project: formatBytes(disk.projectBytes),
            filesystemTotal: formatBytes(disk.total),
            quotaKnown: Boolean(disk.quotaBytes),
            note: disk.quotaBytes ? 'Panel quota detected; used is a bounded project-folder estimate excluding node_modules' : 'Hosting disk quota is not exposed; filesystem size is not shown as allocation'
        },
        memoryLimitBytes: memoryLimit,
        diskRaw: disk
    };
}

function fmtMbGb(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '0 MB (0.00 GB)';
    return `${Math.round(bytes / 1048576)} MB (${(bytes / 1073741824).toFixed(2)} GB)`;
}
function getResourceLines(snapshot) {
    const snap = snapshot || getResourceSnapshot();
    const ramUsed = snap.ram.usedBytes || 0;
    const ramTotal = snap.ram.limitBytes || FALLBACK_RAM_BYTES;
    const ramFree = Math.max(0, ramTotal - ramUsed);
    const ramPct = ramTotal > 0 ? Math.min(100, ramUsed / ramTotal * 100) : 0;
    const diskTotal = snap.disk.totalBytes || snap.diskRaw?.quotaBytes || FALLBACK_DISK_BYTES;
    const diskUsed = Number.isFinite(snap.disk.usedBytes) ? snap.disk.usedBytes : (snap.diskRaw?.projectBytes || 0);
    const diskFree = Math.max(0, diskTotal - diskUsed);
    const diskPct = diskTotal > 0 ? Math.min(100, diskUsed / diskTotal * 100) : 0;
    return {
        ram: `🧠 RAM: ${fmtMbGb(ramUsed)} / ${fmtMbGb(ramTotal)} used (${ramPct.toFixed(1)}%), free ${fmtMbGb(ramFree)}`,
        disk: `💽 Disk: ${fmtMbGb(diskUsed)} / ${fmtMbGb(diskTotal)} used (${diskPct.toFixed(1)}%), free ${fmtMbGb(diskFree)}`,
        ramUsedBytes: ramUsed, ramTotalBytes: ramTotal, ramFreeBytes: ramFree, ramPercent: ramPct,
        diskUsedBytes: diskUsed, diskTotalBytes: diskTotal, diskFreeBytes: diskFree, diskPercent: diskPct
    };
}
module.exports = { detectHostProvider, getResourceSnapshot, formatBytes, getMemoryLimitBytes, getCpuLimit, getDiskInfo, getResourceLines, fmtMbGb, FALLBACK_RAM_BYTES, FALLBACK_DISK_BYTES };
