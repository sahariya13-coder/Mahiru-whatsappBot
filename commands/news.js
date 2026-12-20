const axios = require('axios');
const { startLoading } = require('../lib/loadingCard');

module.exports = async function (sock, chatId, message) {
    let loading = null;
    try {
        loading = await startLoading(sock, chatId, { kind: 'News', icon: '📰', quoted: message }).catch(() => null);
        const apiKey = 'dcd720a6f1914e2d9dba9790c188c08c';  // Replace with your NewsAPI key
        const response = await axios.get(`https://newsapi.org/v2/top-headlines?country=us&apiKey=${apiKey}`, { timeout: 15000 });
        const articles = response.data.articles.slice(0, 5); // Get top 5 articles
        let newsMessage = '📰 *সর্বশেষ খবর*:\n\n';
        articles.forEach((article, index) => {
            newsMessage += `${index + 1}. *${article.title || 'শিরোনাম নেই'}*${article.description ? '\n' + article.description : ''}\n\n`;
        });
        await sock.sendMessage(chatId, { text: newsMessage });
        if (loading) { await loading.complete().catch(() => {}); await loading.remove().catch(() => {}); }
    } catch (error) {
        console.error('Error fetching news:', error?.message || error);
        if (!(loading && await loading.fail('দুঃখিত, এই মুহূর্তে খবর আনা যাচ্ছে না।').catch(() => false)))
            await sock.sendMessage(chatId, { text: '❌ দুঃখিত, এই মুহূর্তে খবর আনা যাচ্ছে না।' });
    }
};
