const axios = require('axios');
const { startLoading } = require('../lib/loadingCard');

async function spotifyCommand(sock, chatId, message) {
    let loading = null;
    try {
        const rawText = message.message?.conversation?.trim() ||
            message.message?.extendedTextMessage?.text?.trim() ||
            message.message?.imageMessage?.caption?.trim() ||
            message.message?.videoMessage?.caption?.trim() ||
            '';

        const used = (rawText || '').split(/\s+/)[0] || '.spotify';
        const query = rawText.slice(used.length).trim();

        if (!query) {
            await sock.sendMessage(chatId, { text: 'ব্যবহার: .spotify <গান/শিল্পী/শব্দ>\nউদাহরণ: .spotify con calma' }, { quoted: message });
            return;
        }

        loading = await startLoading(sock, chatId, { kind: 'Spotify Audio', icon: '🎵', info: '🎵 *' + query + '*', quoted: message });
        await loading.set(20);
        const apiUrl = `https://okatsu-rolezapiiz.vercel.app/search/spotify?q=${encodeURIComponent(query)}`;
        const { data } = await axios.get(apiUrl, { timeout: 20000, headers: { 'user-agent': 'Mozilla/5.0' } });

        if (!data?.status || !data?.result) {
            throw new Error('No result from Spotify API');
        }

        const r = data.result;
        const audioUrl = r.audio;
        if (!audioUrl) {
            if (!(await loading.fail('এই অনুসন্ধানে ডাউনলোডযোগ্য অডিও পাওয়া যায়নি।')))
                await sock.sendMessage(chatId, { text: '❌ এই অনুসন্ধানে ডাউনলোডযোগ্য অডিও পাওয়া যায়নি।' }, { quoted: message });
            return;
        }

        const caption = `🎵 ${r.title || r.name || 'Unknown Title'}\n👤 ${r.artist || ''}\n⏱ ${r.duration || ''}\n🔗 ${r.url || ''}`.trim();

        await loading.complete();
        await sock.sendMessage(chatId, {
            audio: { url: audioUrl },
            mimetype: 'audio/mpeg',
            fileName: `${(r.title || r.name || 'track').replace(/[\\/:*?"<>|]/g, '')}.mp3`
        }, { quoted: message });
        await loading.remove();
    } catch (error) {
        console.error('[SPOTIFY] error:', error?.message || error);
        if (loading && await loading.fail('Spotify থেকে অডিও আনা যায়নি। পরে অন্যভাবে খুঁজে দেখুন।')) return;
        await sock.sendMessage(chatId, { text: 'Spotify থেকে অডিও আনা যায়নি। পরে অন্যভাবে খুঁজে দেখুন।' }, { quoted: message });
    }
}

module.exports = spotifyCommand;
