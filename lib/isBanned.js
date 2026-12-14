const { readScopedJson } = require('./botScope');

function isBanned(userId) {
    const bannedUsers = readScopedJson('banned.json', []);
    return Array.isArray(bannedUsers) && bannedUsers.includes(userId);
}

module.exports = { isBanned };
