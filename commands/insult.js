'use strict';
const { normalizeFunMode, pickFun, sendFunText, targetFromMessage } = require('../lib/funLang');
async function insultCommand(sock, chatId, message, opts = {}) {
    const mode = opts.mode || normalizeFunMode(opts.args || opts.text || '');
    const targetJid = targetFromMessage(message, opts);
    if (!targetJid && !opts.allowNoTarget) {
        const text = mode === 'banglish'
            ? 'Kauke moja kore khocha dite take mention koro othoba tar message-e reply dao!'
            : 'কাউকে মজা করে খোঁচা দিতে তাকে মেনশন করো অথবা তার মেসেজে রিপ্লাই দাও!';
        if (typeof opts.sendFn === 'function') await opts.sendFn(sock, chatId, { text });
        else await sock.sendMessage(chatId, { text });
        return false;
    }
    let tag = opts.targetTag || '';
    if (targetJid && !tag) {
        try { const { formatUserLabel } = require('../lib/displayName');
            tag = (await formatUserLabel(sock, targetJid, { chatId })).tag;
        } catch { tag = '@' + String(targetJid).split('@')[0].split(':')[0]; }
    }
    const roast = pickFun('insult', mode, opts.rand);
    return sendFunText(sock, chatId, message, tag ? `😜 ${tag}, ${roast}` : `😜 ${roast}`,
        { ...opts, targetJid, targetTag: '' });
}
module.exports = { insultCommand };
