const fs = require('fs');
const path = require('path');
const { formatUserLabel } = require('../lib/displayName');

const countsFile = () => require('../lib/botScope').scopedDataPath('messageCount.json');

function loadMessageCounts() {
    if (fs.existsSync(countsFile())) {
        const data = fs.readFileSync(countsFile());
        return JSON.parse(data);
    }
    return {};
}

function saveMessageCounts(messageCounts) {
    fs.writeFileSync(countsFile(), JSON.stringify(messageCounts, null, 2));
}

function incrementMessageCount(groupId, userId) {
    const messageCounts = loadMessageCounts();

    if (!messageCounts[groupId]) {
        messageCounts[groupId] = {};
    }

    if (!messageCounts[groupId][userId]) {
        messageCounts[groupId][userId] = 0;
    }

    messageCounts[groupId][userId] += 1;

    saveMessageCounts(messageCounts);
}

async function topMembers(sock, chatId, isGroup) {
    if (!isGroup) {
        sock.sendMessage(chatId, { text: 'এই কমান্ডটি শুধু গ্রুপে ব্যবহার করা যাবে।' });
        return;
    }

    const messageCounts = loadMessageCounts();
    const groupCounts = messageCounts[chatId] || {};

    const sortedMembers = Object.entries(groupCounts)
        .sort(([, a], [, b]) => b - a)
        .slice(0, 5); // Get top 5 members

    if (sortedMembers.length === 0) {
        sock.sendMessage(chatId, { text: 'এখনো কোনো মেসেজের কার্যক্রম রেকর্ড করা হয়নি।' });
        return;
    }

    let metadata = null;
    try {
        metadata = await sock.groupMetadata(chatId);
    } catch {}
    const memberInfos = await Promise.all(
        sortedMembers.map(([userId]) => formatUserLabel(sock, userId, { chatId, metadata }))
    );

    let message = '🏆 Top Members Based on Message Count:\n\n';
    sortedMembers.forEach(([, count], index) => {
        message += `${index + 1}. ${memberInfos[index].label} - ${count} messages\n`;
    });

    sock.sendMessage(chatId, { text: message, mentions: [...new Set(memberInfos.flatMap(u => u.mentions))] });
}

module.exports = { incrementMessageCount, topMembers };
