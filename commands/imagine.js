const axios = require('axios');
const { startLoading } = require('../lib/loadingCard');
const { fetchBuffer } = require('../lib/myfunc');

async function imagineCommand(sock, chatId, message) {
    let loading = null;
    try {
        // Get the prompt from the message
        const prompt = message.message?.conversation?.trim() || 
                      message.message?.extendedTextMessage?.text?.trim() || '';
        
        // Remove the command prefix and trim
        const imagePrompt = prompt.slice(8).trim();
        
        if (!imagePrompt) {
            await sock.sendMessage(chatId, {
                text: 'ছবি তৈরির বর্ণনা দিন।\nউদাহরণ: .imagine পাহাড়ের ওপর সুন্দর সূর্যাস্ত'
            }, {
                quoted: message
            });
            return;
        }

        loading = await startLoading(sock, chatId, { kind: 'AI Image', icon: '🎨', quoted: message });
        await loading.set(20);

        // Enhance the prompt with quality keywords
        const enhancedPrompt = enhancePrompt(imagePrompt);

        // Make API request
        const response = await axios.get(`https://shizoapi.onrender.com/api/ai/imagine?apikey=shizo&query=${encodeURIComponent(enhancedPrompt)}`, {
            responseType: 'arraybuffer'
        });

        // Convert response to buffer
        const imageBuffer = Buffer.from(response.data);

        await loading.complete();
        await sock.sendMessage(chatId, {
            image: imageBuffer,
            caption: `🎨 আপনার বর্ণনা অনুযায়ী তৈরি ছবি: "${imagePrompt}"`
        }, {
            quoted: message
        });
        await loading.remove();
    } catch (error) {
        console.error('Error in imagine command:', error);
        if (loading && await loading.fail('ছবি তৈরি করা যায়নি। পরে আবার চেষ্টা করুন।')) return;
        await sock.sendMessage(chatId, {
            text: '❌ ছবি তৈরি করা যায়নি। পরে আবার চেষ্টা করুন।'
        }, {
            quoted: message
        });
    }
}

// Function to enhance the prompt
function enhancePrompt(prompt) {
    // Quality enhancing keywords
    const qualityEnhancers = [
        'high quality',
        'detailed',
        'masterpiece',
        'best quality',
        'ultra realistic',
        '4k',
        'highly detailed',
        'professional photography',
        'cinematic lighting',
        'sharp focus'
    ];

    // Randomly select 3-4 enhancers
    const numEnhancers = Math.floor(Math.random() * 2) + 3; // Random number between 3-4
    const selectedEnhancers = qualityEnhancers
        .sort(() => Math.random() - 0.5)
        .slice(0, numEnhancers);

    // Combine original prompt with enhancers
    return `${prompt}, ${selectedEnhancers.join(', ')}`;
}

module.exports = imagineCommand; 