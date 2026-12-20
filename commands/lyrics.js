// .lyrics <song> — LRCLIB (free, no key) primary, lyrics.ovh fallback.
// Old API (lyricsapi.fly.dev) is dead/unreachable, replaced 2026-12-13.
const { startLoading } = require('../lib/loadingCard');
let fetch;
try { fetch = require('node-fetch'); } catch { fetch = globalThis.fetch; }

async function fetchLyrics(songTitle) {
    const q = String(songTitle || '').trim();
    if (!q) return null;
    try {
        const res = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`, {
            headers: { 'User-Agent': 'MahiruBot/3.0' },
            signal: AbortSignal.timeout(15000)
        });
        if (res.ok) {
            const data = await res.json();
            const hits = Array.isArray(data) ? data.filter(d => d && d.plainLyrics) : [];
            const hit = hits.find(d => d.artistName && d.artistName !== d.trackName) || hits[0] || null;
            if (hit) return { title: hit.trackName || hit.name || q, artist: hit.artistName || '', lyrics: hit.plainLyrics };
        }
    } catch {}
    const m = q.match(/^(.+?)\s*[-–]\s*(.+)$/);
    if (m) {
        try {
            const res = await fetch(`https://api.lyrics.ovh/v1/${encodeURIComponent(m[1].trim())}/${encodeURIComponent(m[2].trim())}`, { signal: AbortSignal.timeout(15000) });
            if (res.ok) {
                const data = await res.json();
                if (data && data.lyrics) return { title: m[2].trim(), artist: m[1].trim(), lyrics: data.lyrics };
            }
        } catch {}
    }
    return null;
}

async function lyricsCommand(sock, chatId, songTitle, message) {
    if (!songTitle) {
        await sock.sendMessage(chatId, { text: '🔍 গানের লিরিক্স পেতে গানের নাম লিখুন! ব্যবহার: *.lyrics <গানের নাম>*' }, { quoted: message });
        return;
    }
    let loading = null;
    try {
        loading = await startLoading(sock, chatId, { kind: 'Lyrics', icon: '🎵', quoted: message }).catch(() => null);
        const result = await fetchLyrics(songTitle);
        if (!result) {
            const t = `দুঃখিত, এই গানের লিরিক্স পাওয়া যায়নি: "${songTitle}".\n💡 Artist সহ লিখে try করো: .lyrics Artist - Song`;
            if (!(loading && await loading.fail(t).catch(() => false)))
                await sock.sendMessage(chatId, { text: '❌ ' + t }, { quoted: message });
            return;
        }
        const header = `🎵 *${result.title}*${result.artist ? ` — ${result.artist}` : ''}\n\n`;
        const maxChars = 6000;
        const body = result.lyrics.length > maxChars ? result.lyrics.slice(0, maxChars - 3) + '...' : result.lyrics;
        await sock.sendMessage(chatId, { text: header + body }, { quoted: message });
        if (loading) { await loading.complete().catch(() => {}); await loading.remove().catch(() => {}); }
    } catch (error) {
        console.error('Error in lyrics command:', error);
        if (!(loading && await loading.fail(`গানের লিরিক্স আনতে সমস্যা হয়েছে: "${songTitle}".`).catch(() => false)))
            await sock.sendMessage(chatId, { text: `❌ গানের লিরিক্স আনতে সমস্যা হয়েছে: "${songTitle}".` }, { quoted: message });
    }
}

module.exports = { lyricsCommand, fetchLyrics };
