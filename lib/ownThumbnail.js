const fs = require('fs');
const path = require('path');

// Group card image: group profile picture if available, otherwise Mahiru's
// own local thumbnail/logo (assets/bot_image.jpg). Never an external
// placeholder (the old Imgur default is broken).
async function groupCardImage(sock, chatId) {
    try {
        const pp = await sock.profilePictureUrl(chatId, 'image');
        if (pp) return { url: pp };
    } catch {}
    return fs.readFileSync(path.join(__dirname, '..', 'assets', 'bot_image.jpg'));
}

module.exports = { groupCardImage };
