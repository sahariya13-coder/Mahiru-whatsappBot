const fs = require('fs');
const path = require('path');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const webp = require('node-webpmux');
const crypto = require('crypto');
const { startLoading } = require('../lib/loadingCard');

async function takeCommand(sock, chatId, message, args) {
    try {
        // Check if message is a reply to a sticker
        const quotedMessage = message.message?.extendedTextMessage?.contextInfo?.quotedMessage;
        if (!quotedMessage?.stickerMessage) {
            await sock.sendMessage(chatId, { text: '❌ কোনো স্টিকারে রিপ্লাই দিয়ে .take <প্যাকের নাম> লিখুন' });
            return;
        }

        // Get the packname from args or use default
        const packname = args.join(' ') || 'Mahiru Shiina';

        let loading = null;
        try {
            loading = await startLoading(sock, chatId, { kind: 'Sticker Pack', icon: '🏷️', quoted: message });
        await loading.set(20);
            const stickerBuffer = await downloadMediaMessage(
                {
                    key: message.message.extendedTextMessage.contextInfo.stanzaId,
                    message: quotedMessage,
                    messageType: 'stickerMessage'
                },
                'buffer',
                {},
                {
                    logger: console,
                    reuploadRequest: sock.updateMediaMessage
                }
            );

            if (!stickerBuffer) {
                await sock.sendMessage(chatId, { text: '❌ স্টিকার ডাউনলোড করা যায়নি' });
                return;
            }

            // Add metadata using webpmux
            const img = new webp.Image();
            await img.load(stickerBuffer);

            // Create metadata
            const json = {
                'sticker-pack-id': crypto.randomBytes(32).toString('hex'),
                'sticker-pack-name': packname,
                'emojis': ['🤖']
            };

            // Create exif buffer
            const exifAttr = Buffer.from([0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00]);
            const jsonBuffer = Buffer.from(JSON.stringify(json), 'utf8');
            const exif = Buffer.concat([exifAttr, jsonBuffer]);
            exif.writeUIntLE(jsonBuffer.length, 14, 4);

            // Set the exif data
            img.exif = exif;

            // Get the final buffer with metadata
            const finalBuffer = await img.save(null);

            await loading.complete();
            await sock.sendMessage(chatId, {
                sticker: finalBuffer
            }, {
                quoted: message
            });
            await loading.remove();

        } catch (error) {
            console.error('Sticker processing error:', error);
            if (loading && await loading.fail('স্টিকার প্রক্রিয়া করতে সমস্যা হয়েছে')) return;
            await sock.sendMessage(chatId, { text: '❌ স্টিকার প্রক্রিয়া করতে সমস্যা হয়েছে' });
        }

    } catch (error) {
        console.error('Error in take command:', error);
        await sock.sendMessage(chatId, { text: '❌ কমান্ডটি চালাতে সমস্যা হয়েছে' });
    }
}

module.exports = takeCommand; 