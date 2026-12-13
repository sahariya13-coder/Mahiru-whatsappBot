'use strict';
const { normalizeFunMode, stripModeWord, pickFun, sendFunText } = require('../lib/funLang');
async function eightBallCommand(sock, chatId, question, opts = {}) {
    const mode = opts.mode || normalizeFunMode(question);
    const q = stripModeWord(question);
    if (!q && !opts.allowNoQuestion) {
        const text = mode === 'banglish' ? '🎱 Ekta proshno koro! Jemon: .8ball aaj ki bhalo din jabe?' : '🎱 একটি প্রশ্ন করো! যেমন: .8ball আজ কি ভালো দিন যাবে?';
        if (typeof opts.sendFn === 'function') await opts.sendFn(sock, chatId, { text });
        else await sock.sendMessage(chatId, { text });
        return false;
    }
    return sendFunText(sock, chatId, opts.message || null, pickFun('eightball', mode, opts.rand), opts);
}
module.exports = { eightBallCommand };
