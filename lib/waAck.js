'use strict';
/**
 * WhatsApp send acknowledgement (Msk 2026-12-13 08:04 +06):
 * "reply message WhatsApp এ confirm হওয়ার পরেই Telegram bot এ confirm
 * দেখাবে" — Telegram may show ✅ ONLY after WhatsApp confirms.
 *
 * Definition of confirm: Baileys sendMessage resolves WITH a message
 * key/id. Baileys relays the message and resolves once the WhatsApp
 * server accepts it (server-accepted); the returned key is that proof.
 * A resolve without a key, a throw, or a timeout is NOT a success:
 * timeout means "confirm পাওয়া যায়নি" (message may or may not have
 * landed — owner must check WhatsApp), never a fake ✅.
 */
const DEFAULT_ACK_TIMEOUT_MS = 45000;

async function sendWithAck(sock, chatId, content, opts, { timeoutMs = DEFAULT_ACK_TIMEOUT_MS } = {}) {
    if (!sock?.sendMessage) {
        const e = new Error('WhatsApp connected na');
        e.code = 'WA_NOT_CONNECTED';
        throw e;
    }
    let timer;
    try {
        const result = await Promise.race([
            sock.sendMessage(chatId, content, opts),
            new Promise((_, rej) => {
                timer = setTimeout(() => {
                    const e = new Error('WhatsApp confirm পাওয়া যায়নি (timeout) — message গেছে কিনা WhatsApp-এ check করো, confirm ছাড়া success ধরা হয় নাই');
                    e.code = 'WA_ACK_TIMEOUT';
                    rej(e);
                }, timeoutMs);
            })
        ]);
        if (!result?.key?.id) {
            const e = new Error('WhatsApp confirm পাওয়া যায়নি (message key আসে নাই) — WhatsApp-এ check করো, confirm ছাড়া success ধরা হয় নাই');
            e.code = 'WA_ACK_NO_KEY';
            throw e;
        }
        return result;
    } finally { clearTimeout(timer); }
}

module.exports = { sendWithAck, DEFAULT_ACK_TIMEOUT_MS };
