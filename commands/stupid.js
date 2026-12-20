const fetch = require('node-fetch');
const { startLoading } = require('../lib/loadingCard');
const { formatUserLabel } = require('../lib/displayName');

async function stupidCommand(sock, chatId, quotedMsg, mentionedJid, sender, args) {
    let loading = null;
    try {
        loading = await startLoading(sock, chatId, { kind: 'Stupid Card', icon: '🎨' });
        await loading.set(20);
        // Determine the target user
        let who = quotedMsg 
            ? quotedMsg.sender 
            : mentionedJid && mentionedJid[0] 
                ? mentionedJid[0] 
                : sender;

        // Get the text for the stupid card (default to "im+stupid" if not provided)
        let text = args && args.length > 0 ? args.join(' ') : 'im+stupid';
        
        // Get the profile picture URL
        let avatarUrl;
        try {
            avatarUrl = await sock.profilePictureUrl(who, 'image');
        } catch (error) {
            console.error('Error fetching profile picture:', error);
            avatarUrl = 'https://telegra.ph/file/24fa902ead26340f3df2c.png'; // Default avatar
        }

        // Fetch the stupid card from the API
        const apiUrl = `https://some-random-api.com/canvas/misc/its-so-stupid?avatar=${encodeURIComponent(avatarUrl)}&dog=${encodeURIComponent(text)}`;
        const response = await fetch(apiUrl, { signal: AbortSignal.timeout(20000) });
        
        if (!response.ok) {
            throw new Error(`API responded with status: ${response.status}`);
        }

        // Get the image buffer
        const imageBuffer = await response.buffer();

        const whoLabel = await formatUserLabel(sock, who, { chatId });

        // Send the image with caption
        await loading.complete();
        await sock.sendMessage(chatId, {
            image: imageBuffer,
            caption: `*${whoLabel.label}*`,
            mentions: whoLabel.mentions.length ? whoLabel.mentions : [who]
        });
        await loading.remove();
    } catch (error) {
        console.error('Error in stupid command:', error);
        if (loading && await loading.fail('কার্ড তৈরি করা যায়নি। পরে আবার চেষ্টা করুন!')) return;
        await sock.sendMessage(chatId, { 
            text: '❌ কার্ড তৈরি করা যায়নি। পরে আবার চেষ্টা করুন!'
        });
    }
}

module.exports = { stupidCommand }; 