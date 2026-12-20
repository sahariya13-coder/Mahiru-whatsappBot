const fetch = require('node-fetch');
const { startLoading } = require('../lib/loadingCard');

async function simpCommand(sock, chatId, quotedMsg, mentionedJid, sender) {
    let loading = null;
    try {
        loading = await startLoading(sock, chatId, { kind: 'Simp Card', icon: '🎨' });
        await loading.set(20);
        // Determine the target user
        let who = quotedMsg
            ? quotedMsg.sender
            : mentionedJid && mentionedJid[0]
                ? mentionedJid[0]
                : sender;

        // Get profile picture URL
        let avatarUrl;

        try {
            avatarUrl = await sock.profilePictureUrl(who, 'image');
        } catch (error) {
            console.error('Error fetching profile picture:', error);
            avatarUrl = 'https://telegra.ph/file/24fa902ead26340f3df2c.png';
        }

        // Fetch simp card from API
        const apiUrl = `https://some-random-api.com/canvas/misc/simpcard?avatar=${encodeURIComponent(avatarUrl)}`;
        const response = await fetch(apiUrl, { signal: AbortSignal.timeout(20000) });

        if (!response.ok) {
            throw new Error(`API responded with status: ${response.status}`);
        }

        // Get image buffer
        const imageBuffer = await response.buffer();

        // Send image without channel forwarding
        await loading.complete();
        await sock.sendMessage(chatId, {
            image: imageBuffer,
            caption: '*তোমার ধর্মই হলো সিম্পিং*'
        });
        await loading.remove();
    } catch (error) {
        console.error('Error in simp command:', error);
        if (loading && await loading.fail('কার্ড তৈরি করা যায়নি। পরে আবার চেষ্টা করুন!')) return;

        await sock.sendMessage(chatId, {
            text: '❌ Sorry, I couldn\'t generate the simp card. Please try again later!'
        });
    }
}

module.exports = { simpCommand };
