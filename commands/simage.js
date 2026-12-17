const sharp = require('sharp');
const fs = require('fs');
const fsPromises = require('fs/promises');
const fse = require('fs-extra');
const path = require('path');
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const { startLoading } = require('../lib/loadingCard');

const tempDir = './temp';
if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir);

const scheduleFileDeletion = (filePath) => {
    setTimeout(async () => {
        try {
            await fse.remove(filePath);
            console.log(`File deleted: ${filePath}`);
        } catch (error) {
            console.error(`Failed to delete file:`, error);
        }
    }, 10000); // 5 minutes
};

const convertStickerToImage = async (sock, quotedMessage, chatId) => {
    let loading = null;
    try {
        const stickerMessage = quotedMessage.stickerMessage;
        if (!stickerMessage) {
            await sock.sendMessage(chatId, { text: 'স্টিকারকে ছবিতে রূপান্তর করতে সেটিতে রিপ্লাই দিয়ে .simage লিখুন।' });
            return;
        }

        const stickerFilePath = path.join(tempDir, `sticker_${Date.now()}.webp`);
        const outputImagePath = path.join(tempDir, `converted_image_${Date.now()}.png`);

        loading = await startLoading(sock, chatId, { kind: 'Sticker Image', icon: '🖼️' });
        await loading.set(20);
        const stream = await downloadContentFromMessage(stickerMessage, 'sticker');
        let buffer = Buffer.from([]);
        for await (const chunk of stream) buffer = Buffer.concat([buffer, chunk]);

        await fsPromises.writeFile(stickerFilePath, buffer);
        await sharp(stickerFilePath).toFormat('png').toFile(outputImagePath);

        const imageBuffer = await fsPromises.readFile(outputImagePath);
        await loading.complete();
        await sock.sendMessage(chatId, { image: imageBuffer, caption: 'স্টিকার থেকে তৈরি ছবিটি দেওয়া হলো!' });
        await loading.remove();

        scheduleFileDeletion(stickerFilePath);
        scheduleFileDeletion(outputImagePath);
    } catch (error) {
        console.error('Error converting sticker to image:', error);
        if (loading && await loading.fail('স্টিকারকে ছবিতে রূপান্তর করতে সমস্যা হয়েছে।')) return;
        await sock.sendMessage(chatId, { text: 'স্টিকারকে ছবিতে রূপান্তর করতে সমস্যা হয়েছে।' });
    }
};

module.exports = convertStickerToImage;
