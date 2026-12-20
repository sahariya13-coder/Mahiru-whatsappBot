const fetch = require('node-fetch');
const { startLoading } = require('../lib/loadingCard');

async function rosedayCommand(sock, chatId, message) {
    let loading = null;
    try {
        loading = await startLoading(sock, chatId, { kind: 'Rose Day', icon: '🌹', quoted: message }).catch(() => null);
        
        const res = await fetch(`https://api.princetechn.com/api/fun/roseday?apikey=prince`, { signal: AbortSignal.timeout(15000) });
        
        if (!res.ok) {
            throw await res.text();
        }
        
        const json = await res.json();
        const rosedayMessage = json.result;
        if (!rosedayMessage) throw new Error('empty result');

        // Send the roseday message
        await sock.sendMessage(chatId, { text: rosedayMessage }, { quoted: message });
        if (loading) { await loading.complete().catch(() => {}); await loading.remove().catch(() => {}); }
    } catch (error) {
        console.error('Error in roseday command:', error?.message || error);
        if (!(loading && await loading.fail('গোলাপ দিবসের উক্তি পাওয়া যায়নি। পরে আবার চেষ্টা করুন!').catch(() => false)))
            await sock.sendMessage(chatId, { text: '❌ গোলাপ দিবসের উক্তি পাওয়া যায়নি। পরে আবার চেষ্টা করুন!' }, { quoted: message });
    }
}

module.exports = { rosedayCommand };
