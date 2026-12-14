'use strict';
/** 📱 APK Downloader (Msk 2026-12-15): .apk <নাম> দিলে APK file
 * WhatsApp-এ আসবে। সব ধরনের APK যেন পাওয়া যায় — এক source-এ
 * না পাইলে পরেরটা (fallback chain):
 *   1. Aptoide public API (direct APK, version/size/trust rank)
 *   2. F-Droid (search + package API, official repo APK)
 *   3. GitHub Releases (open-source app-এর .apk asset)
 *   4. APKPure search page (best-effort scrape)
 *   5. Uptodown search page (best-effort scrape)
 * Message-এ source নাম/link দেখানো হয় না (Msk) — শুধু
 * নাম/version/size + file. বড় file হইলেও link না, file হিসেবেই
 * যাবে (Msk 2026-12-15) — WhatsApp limit 2GB পর্যন্ত. Download
 * stream কইরা temp file-এ নামে (RAM-এ buffer না), পাঠানোর পর
 * temp clean. 2GB-এর বেশি হইলে WhatsApp নেয় না, error জানানো হয়.
 * Mod/অজানা APK-তে warning, virus scan claim করা হয় না। */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pipeline } = require('stream/promises');
const { Readable, Transform } = require('stream');
const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024; // WhatsApp document limit 2GB
const UA = 'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36';
const MOD_RE = /\b(mod|premium|unlocked|hack|hacked|cracked|pro\s*mod|vip|gold\s*mod|no\s*ads\s*mod)\b/i;

const fmtSize = (n) => {
    n = Number(n) || 0;
    if (!n) return 'জানা নাই';
    if (n >= 1024 ** 3) return (n / 1024 ** 3).toFixed(2) + ' GB';
    if (n >= 1024 ** 2) return (n / 1024 ** 2).toFixed(1) + ' MB';
    if (n >= 1024) return (n / 1024).toFixed(0) + ' KB';
    return n + ' B';
};
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9\u0980-\u09FF]+/g, ' ').trim();
function scoreName(query, name) {
    const q = norm(query), n = norm(name);
    if (!q || !n) return 0;
    if (n === q) return 100;
    if (n.startsWith(q + ' ') || n.startsWith(q)) return 80;
    if (n.includes(q)) return 60;
    const qw = q.split(' ').filter(Boolean);
    const hit = qw.filter(w => n.split(' ').includes(w)).length;
    return hit ? Math.round(40 * hit / qw.length) : 0;
}
const isModName = (name, query) => MOD_RE.test(String(name || '')) && !MOD_RE.test(String(query || ''));
function makeResult(r) {
    if (!r?.downloadUrl || !r?.name) return null;
    return {
        name: String(r.name).slice(0, 80),
        version: String(r.version || 'জানা নাই').slice(0, 40),
        sizeBytes: Number(r.sizeBytes) || 0,
        sizeText: fmtSize(r.sizeBytes),
        downloadUrl: r.downloadUrl,
        fileName: (String(r.name).replace(/[^\w\u0980-\u09FF .-]+/g, '').trim().replace(/\s+/g, '-') || 'app')
            + (r.version ? '-' + String(r.version).replace(/[^\w.-]+/g, '') : '') + '.apk',
        warning: Boolean(r.warning),
        _score: r._score || 0,
    };
}
async function fetchJson(fetchImpl, url, opts = {}) {
    const res = await fetchImpl(url, { ...opts, headers: { 'User-Agent': UA, Accept: 'application/json', ...(opts.headers || {}) },
        signal: AbortSignal.timeout(opts.timeout || 20000) });
    if (!res?.ok) throw new Error('http ' + res?.status);
    return res.json();
}
async function fetchText(fetchImpl, url) {
    const res = await fetchImpl(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
    if (!res?.ok) throw new Error('http ' + res?.status);
    return res.text();
}

/* 1) Aptoide */
async function fromAptoide(query, fetchImpl) {
    const url = 'https://ws75.aptoide.com/api/7/apps/search/query='
        + encodeURIComponent(query) + '/limit=10';
    const j = await fetchJson(fetchImpl, url);
    const list = j?.datalist?.list || [];
    // Vul app atkano: exact naam, ba trusted, ba onek download —
    // na hole oi candidate bad, porer source-e khujbe. User nije
    // pura naam (jemon "bKash DSO") likhle exact bole cholbe.
    const okList = list.filter(a => norm(a.name) === norm(query)
        || a?.file?.malware?.rank === 'TRUSTED'
        || (a?.stats?.downloads || 0) >= 1000000);
    const cands = okList.map(a => {
        const rank = a?.file?.malware?.rank || '';
        return makeResult({
            name: a.name, version: a?.file?.vername,
            sizeBytes: a?.file?.filesize || a.size,
            downloadUrl: a?.file?.path,
            warning: isModName(a.name, query) || (rank && rank !== 'TRUSTED'),
            // Vul app jeno na ase: unknown/warning rank, debug/beta
            // package, kom download — score kombe, exact+trusted jitbe.
            _score: scoreName(query, a.name) + (rank === 'TRUSTED' ? 5 : -15)
                + Math.min(10, Math.log10((a?.stats?.downloads || 0) + 1))
                - (/\.(debug|beta|test)$/i.test(a.package || '') ? 25 : 0)
                - (/beta/i.test(a?.file?.vername || '') ? 10 : 0),
        });
    }).filter(Boolean).sort((x, y) => y._score - x._score);
    return cands[0] && cands[0]._score >= 60 ? cands[0] : null;
}

/* 2) F-Droid */
async function fromFdroid(query, fetchImpl) {
    const j = await fetchJson(fetchImpl,
        'https://search.f-droid.org/api/search_apps?q=' + encodeURIComponent(query));
    const apps = (j?.apps || []).map(a => {
        const pkg = String(a.url || '').split('/packages/')[1]?.replace(/\/$/, '');
        return { name: a.name, pkg, _score: scoreName(query, a.name) };
    }).filter(a => a.pkg && a._score >= 40).sort((x, y) => y._score - x._score);
    if (!apps.length) return null;
    const top = apps[0];
    const pj = await fetchJson(fetchImpl, 'https://f-droid.org/api/v1/packages/' + top.pkg);
    const ver = (pj?.packages || [])[0];
    if (!ver?.versionCode) return null;
    return makeResult({
        name: top.name, version: ver.versionName, sizeBytes: 0,
        downloadUrl: `https://f-droid.org/repo/${top.pkg}_${ver.versionCode}.apk`,
        warning: isModName(top.name, query), _score: top._score,
    });
}

/* 3) GitHub Releases (.apk asset) */
async function fromGithub(query, fetchImpl) {
    const gh = { headers: { Accept: 'application/vnd.github+json' } };
    const j = await fetchJson(fetchImpl, 'https://api.github.com/search/repositories?q='
        + encodeURIComponent(query + ' in:name') + '&per_page=5&sort=stars', gh);
    const repos = (j?.items || []).filter(r => scoreName(query, r.name) >= 40)
        .sort((a, b) => scoreName(query, b.name) - scoreName(query, a.name)
            || (b.stargazers_count || 0) - (a.stargazers_count || 0));
    for (const repo of repos.slice(0, 3)) {
        try {
            const rel = await fetchJson(fetchImpl,
                `https://api.github.com/repos/${repo.full_name}/releases/latest`, gh);
            const asset = (rel?.assets || []).find(a => /\.apk$/i.test(a.name || ''));
            if (!asset?.browser_download_url) continue;
            return makeResult({
                name: repo.name, version: String(rel.tag_name || '').replace(/^v/i, ''),
                sizeBytes: asset.size, downloadUrl: asset.browser_download_url,
                warning: isModName(repo.name, query), _score: scoreName(query, repo.name),
            });
        } catch { /* পরের repo */ }
    }
    return null;
}

/* 4) APKPure (best-effort scrape — page structure বদলাইলে skip) */
async function fromApkpure(query, fetchImpl) {
    const html = await fetchText(fetchImpl,
        'https://apkpure.com/search?q=' + encodeURIComponent(query));
    const m = html.match(/href="(https:\/\/apkpure\.com\/[^"]+\/download[^"]*)"/i)
        || html.match(/href="(\/[^"]+\/download[^"]*)"/i);
    if (!m) return null;
    const pageUrl = m[1].startsWith('http') ? m[1] : 'https://apkpure.com' + m[1];
    const page = await fetchText(fetchImpl, pageUrl);
    const dl = page.match(/href="(https:\/\/[^"]+\.apk[^"]*)"/i);
    if (!dl) return null;
    const ver = page.match(/Version[:\s]*([\d][\w.-]*)/i)?.[1];
    const size = page.match(/([\d.]+)\s*(MB|GB)/i);
    return makeResult({
        name: query, version: ver,
        sizeBytes: size ? parseFloat(size[1]) * (size[2].toUpperCase() === 'GB' ? 1024 ** 3 : 1024 ** 2) : 0,
        downloadUrl: dl[1].replace(/&amp;/g, '&'),
        warning: isModName(query, ''), _score: 50,
    });
}

/* 5) Uptodown (best-effort scrape) */
async function fromUptodown(query, fetchImpl) {
    const html = await fetchText(fetchImpl,
        'https://en.uptodown.com/android/search/' + encodeURIComponent(query));
    const m = html.match(/href="(https:\/\/[\w-]+\.en\.uptodown\.com\/android[^"]*)"/i);
    if (!m) return null;
    const page = await fetchText(fetchImpl, m[1].replace(/\/?$/, '/download'));
    const dl = page.match(/href="(https:\/\/[^"]+\.apk[^"]*)"/i)
        || page.match(/data-url="(https:\/\/[^"]+)"/i);
    if (!dl) return null;
    const ver = page.match(/([\d]+\.[\d][\w.-]*)/)?.[1];
    return makeResult({
        name: query, version: ver, sizeBytes: 0,
        downloadUrl: dl[1].replace(/&amp;/g, '&'),
        warning: isModName(query, ''), _score: 50,
    });
}

const SOURCES = [fromAptoide, fromFdroid, fromGithub, fromApkpure, fromUptodown];
/** একটার পর একটা source — প্রথম পাওয়াটাই result. */
async function searchApk(query, fetchImpl = fetch) {
    const q = String(query || '').trim().slice(0, 80);
    if (!q) return null;
    for (const src of SOURCES) {
        try { const r = await src(q, fetchImpl); if (r) return r; }
        catch { /* পরের source */ }
    }
    return null;
}

/** Caption: শুধু নাম/version/size (+ দরকার হইলে warning).
 *  Source নাম/link কখনোই না (Msk). */
function apkCaption(r) {
    const lines = [`📱 *${r.name}*`, `• Version: ${r.version}`, `• Size: ${r.sizeText}`];
    if (r.warning) lines.push('', '⚠️ এইটা mod/অজানা version হইতে পারে — নিজ দায়িত্বে install করো।');
    return lines.join('\n');
}

/** WhatsApp-এ পাঠাও: বড় হইলেও file-ই, link কখনোই না (Msk).
 *  Stream download -> temp file -> document {url} -> temp clean.
 *  RAM-এ পুরা file ওঠে না; disk-এ জায়গা না থাকলে আগেই error. */
async function sendApk(sock, chatId, r, opts = {}) {
    const fetchImpl = opts.fetchImpl || fetch;
    const quoted = opts.message ? { quoted: opts.message } : undefined;
    if (r.sizeBytes && r.sizeBytes > MAX_FILE_BYTES)
        throw new Error('apk-too-big:' + r.sizeText);
    // Disk guard: jana size-er jonno jayga na thakle download shuru-i na
    try {
        const st = fs.statfsSync(os.tmpdir());
        const free = st.bavail * st.bsize;
        if (r.sizeBytes && free < r.sizeBytes + 100 * 1024 * 1024)
            throw new Error('apk-disk-full');
    } catch (e) { if (/apk-disk-full/.test(e.message)) throw e; }
    const res = await fetchImpl(r.downloadUrl, {
        headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(1800000) });
    if (!res?.ok) throw new Error('download http ' + res?.status);
    const declared = Number(res.headers?.get?.('content-length')) || 0;
    if (declared > MAX_FILE_BYTES) throw new Error('apk-too-big:' + fmtSize(declared));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-apk-'));
    const tmpPath = path.join(tmpDir, r.fileName || 'app.apk');
    try {
        let bytes = 0;
        const counter = new Transform({
            transform(chunk, enc, cb) {
                bytes += chunk.length;
                if (bytes > MAX_FILE_BYTES) return cb(new Error('apk-too-big:' + fmtSize(bytes)));
                cb(null, chunk);
            },
        });
        if (res.body && typeof res.body.getReader === 'function') {
            await pipeline(Readable.fromWeb(res.body), counter, fs.createWriteStream(tmpPath));
        } else if (res.body && typeof res.body.pipe === 'function') {
            await pipeline(res.body, counter, fs.createWriteStream(tmpPath));
        } else {
            const buf = Buffer.from(await res.arrayBuffer());
            if (buf.length > MAX_FILE_BYTES) throw new Error('apk-too-big:' + fmtSize(buf.length));
            bytes = buf.length;
            await fs.promises.writeFile(tmpPath, buf);
        }
        if (!r.sizeBytes) r = { ...r, sizeBytes: bytes, sizeText: fmtSize(bytes) };
        await sock.sendMessage(chatId, {
            document: { url: tmpPath },
            mimetype: 'application/vnd.android.package-archive',
            fileName: r.fileName,
            caption: apkCaption(r),
        }, quoted);
        return 'file';
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
}

module.exports = { searchApk, sendApk, apkCaption, fmtSize, scoreName, isModName,
    MAX_FILE_BYTES, _sources: SOURCES };
