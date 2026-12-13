'use strict';
const { normalizeFunMode, pickFun, sendFunText, targetFromMessage } = require('../lib/funLang');
async function quoteCommand(sock, chatId, message, opts = {}) {
    const mode = opts.mode || normalizeFunMode(opts.args || opts.text || '');
    const targetJid = targetFromMessage(message, opts);
    try {
        return await sendFunText(sock, chatId, message, pickFun('quote', mode, opts.rand),
            { ...opts, targetJid });
    } catch (e) {
        console.error('Error in quote command:', e.message);
        if (typeof opts.sendFn === 'function') throw e;
        await sock.sendMessage(chatId, { text: '❌ মেসেজ পাঠানো যায়নি। পরে আবার চেষ্টা করো।' }).catch(() => {});
        return false;
    }
}
module.exports = quoteCommand;
module.exports.quoteCommand = quoteCommand;
