const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const axios = require('axios');
const sharp = require('sharp');
const { startLoading } = require('../lib/loadingCard');

async function blurCommand(sock, chatId, message, quotedMessage) {
    let loading = null;
    try {
        // Get the image to blur
        let imageBuffer;
        
        if (quotedMessage) {
            // If replying to a message
            if (!quotedMessage.imageMessage) {
                await sock.sendMessage(chatId, { 
                    text: '❌ কোনো ছবির মেসেজে রিপ্লাই দিন।' 
                }, { quoted: message });
                return;
            }
            
            const quoted = {
                message: {
                    imageMessage: quotedMessage.imageMessage
                }
            };
            
            imageBuffer = await downloadMediaMessage(
                quoted,
                'buffer',
                { },
                { }
            );
        } else if (message.message?.imageMessage) {
            // If image is in current message
            imageBuffer = await downloadMediaMessage(
                message,
                'buffer',
                { },
                { }
            );
        } else {
            await sock.sendMessage(chatId, { 
                text: '❌ কোনো ছবিতে রিপ্লাই দিন অথবা .blur ক্যাপশন দিয়ে ছবি পাঠান।' 
            }, { quoted: message });
            return;
        }

        loading = await startLoading(sock, chatId, { kind: 'Blur Image', icon: '🎨', quoted: message });
        await loading.set(20);
        const resizedImage = await sharp(imageBuffer)
            .resize(800, 800, { // Resize to max 800x800
                fit: 'inside',
                withoutEnlargement: true
            })
            .jpeg({ quality: 80 }) // Convert to JPEG with 80% quality
            .toBuffer();

        // Apply blur effect directly using sharp
        const blurredImage = await sharp(resizedImage)
            .blur(10) // Blur radius of 10
            .toBuffer();

        await loading.complete();
        await sock.sendMessage(chatId, {
            image: blurredImage,
            caption: '*[ ✔ ] ছবিটি সফলভাবে ঝাপসা করা হয়েছে*',
            contextInfo: {
                forwardingScore: 1,
                isForwarded: true,}
        }, { quoted: message });
        await loading.remove();
    } catch (error) {
        console.error('Error in blur command:', error);
        if (loading && await loading.fail('ছবি ঝাপসা করা যায়নি। পরে আবার চেষ্টা করুন।')) return;
        await sock.sendMessage(chatId, { 
            text: '❌ ছবি ঝাপসা করা যায়নি। পরে আবার চেষ্টা করুন।' 
        }, { quoted: message });
    }
}

module.exports = blurCommand; 