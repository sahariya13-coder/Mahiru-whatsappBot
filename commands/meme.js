// Node 24 global fetch (node-fetch dependency lagbe na).

async function memeCommand(sock, chatId, message, opts = {}) {
    const banglish = opts.mode === 'banglish' || /\bbanglish\b/i.test((opts.args || []).join(' '));
    try {
        const response = await fetch('https://shizoapi.onrender.com/api/memes/cheems?apikey=shizo');
        
        // Check if response is an image
        const contentType = response.headers.get('content-type');
        if (contentType && contentType.includes('image')) {
            const imageBuffer = Buffer.from(await response.arrayBuffer());
            
            const buttons = [
                { buttonId: '.meme', buttonText: { displayText: banglish ? '🎭 Aro Meme' : '🎭 আরো মিম' }, type: 1 },
                { buttonId: '.joke', buttonText: { displayText: '😄 Joke' }, type: 1 }
            ];

            const mentions = opts.targetJid ? [opts.targetJid] : [];
            await sock.sendMessage(chatId, {
                ...(mentions.length ? { mentions } : {}),
                image: imageBuffer,
                caption: '',
                buttons: buttons,
                headerType: 1
            },{ quoted: message});
        } else {
            throw new Error('Invalid response type from API');
        }
    } catch (error) {
        console.error('Error in meme command:', error);
        await sock.sendMessage(chatId, { 
            text: '❌ মিম আনা যায়নি। পরে আবার চেষ্টা করুন।'
        },{ quoted: message });
    }
}

module.exports = memeCommand;
