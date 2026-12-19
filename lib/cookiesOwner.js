'use strict';
/**
 * Owner-er personal YouTube cookies sudhu owner-er nijer request-e
 * cholbe (MSK shorto). Sudo/dynamic owner/sub-bot owner keu pabe na:
 * sudhu asol BotOwner. Main bot-e owner nije type korle fromMe,
 * onno chat theke owner command dile isBotOwner identity check.
 * Sub-bot-e fromMe mane sub owner, tai sekhane fromMe cholbe na.
 */
const isOwnerOrSudo = require('./isOwner');

async function isCookiesOwner(sock, chatId, message) {
  try {
    const subSudo = require('./subSudo');
    const isSub = typeof subSudo.isSubSock === 'function' && subSudo.isSubSock(sock);
    if (!isSub && message && message.key && message.key.fromMe) return true;
    const senderId = (message && message.key
      && (message.key.participant || message.key.participantAlt)) || chatId;
    return await isOwnerOrSudo.isBotOwner(senderId, sock, chatId, message);
  } catch {
    return false;
  }
}

module.exports = { isCookiesOwner };
