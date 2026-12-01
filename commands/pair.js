const axios = require('axios');
const { sleep } = require('../lib/myfunc');

async function getPairingCode(number) {
    const maxAttempts = 3;
    let lastError;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            const response = await axios.get(
                'https://knight-bot-paircode.onrender.com/code',
                {
                    params: { number },
                    timeout: 45000,
                    headers: { Accept: 'application/json' }
                }
            );

            const code = response.data?.code;
            if (typeof code === 'string' && code.trim() && code !== 'Service Unavailable') {
                return code.trim();
            }

            const error = new Error('Pairing API returned an invalid response');
            error.response = response;
            throw error;
        } catch (error) {
            lastError = error;
            const status = error.response?.status;

            // Retry temporary provider/network failures, but not normal client errors.
            const retryable = !status || status === 408 || status === 429 || status >= 500;
            if (!retryable || attempt === maxAttempts) break;

            console.warn(`[PAIR API] Attempt ${attempt}/${maxAttempts} failed (HTTP ${status || 'network'}); retrying...`);
            await sleep(attempt * 3000);
        }
    }

    throw lastError || new Error('Pairing API unavailable');
}

async function pairCommand(sock, chatId, message, q) {
    try {
        if (!q) {
            return await sock.sendMessage(chatId, {
                text: "সঠিক WhatsApp নম্বর দিন।\nউদাহরণ: .pair 8801XXXXXXXXX",
                contextInfo: {
                    forwardingScore: 1,
                    isForwarded: true,}
            });
        }

        const numbers = q.split(',')
            .map((v) => v.replace(/[^0-9]/g, ''))
            .filter((v) => v.length > 5 && v.length < 20);

        if (numbers.length === 0) {
            return await sock.sendMessage(chatId, {
                text: "নম্বরটি সঠিক নয় ❌️ সঠিক ফরম্যাটে নম্বর দিন!",
                contextInfo: {
                    forwardingScore: 1,
                    isForwarded: true,}
            });
        }

        for (const number of numbers) {
            const whatsappID = number + '@s.whatsapp.net';
            const result = await sock.onWhatsApp(whatsappID);

            if (!result[0]?.exists) {
                return await sock.sendMessage(chatId, {
                    text: `এই নম্বরটি WhatsApp-এ নিবন্ধিত নয়❗️`,
                    contextInfo: {
                        forwardingScore: 1,
                        isForwarded: true,}
                });
            }

            await sock.sendMessage(chatId, {
                text: "কোড পাওয়ার জন্য একটু অপেক্ষা করুন",
                contextInfo: {
                    forwardingScore: 1,
                    isForwarded: true,}
            });

            try {
                const code = await getPairingCode(number);
                await sleep(1500);
                await sock.sendMessage(chatId, {
                    text: `Your pairing code: ${code}`,
                    contextInfo: {
                        forwardingScore: 1,
                        isForwarded: true
                    }
                });
            } catch (apiError) {
                const status = apiError.response?.status;
                const providerMessage = typeof apiError.response?.data === 'string'
                    ? apiError.response.data.slice(0, 180)
                    : JSON.stringify(apiError.response?.data || {}).slice(0, 180);

                console.error('[PAIR API] Failed to generate pairing code:', {
                    message: apiError.message,
                    status,
                    response: providerMessage
                });

                let errorMessage = "পেয়ারিং কোড তৈরি করা যায়নি। কিছুক্ষণ পর আবার চেষ্টা করুন।";
                if (status === 503 || status >= 500) {
                    errorMessage = "Pairing সার্ভার বর্তমানে বন্ধ বা ব্যস্ত আছে (HTTP " + status + ")। কিছুক্ষণ পর আবার চেষ্টা করুন।";
                } else if (status === 429) {
                    errorMessage = "Pairing সার্ভারে অতিরিক্ত request যাচ্ছে। ১ মিনিট পর আবার চেষ্টা করুন।";
                } else if (!status && (apiError.code === 'ECONNABORTED' || apiError.code === 'ETIMEDOUT')) {
                    errorMessage = "Pairing সার্ভার response দিচ্ছে না। কিছুক্ষণ পর আবার চেষ্টা করুন।";
                }

                await sock.sendMessage(chatId, {
                    text: errorMessage,
                    contextInfo: {
                        forwardingScore: 1,
                        isForwarded: true
                    }
                });
            }
            }
        }
    } catch (error) {
        console.error(error);
        await sock.sendMessage(chatId, {
            text: "একটি সমস্যা হয়েছে। পরে আবার চেষ্টা করুন।",
            contextInfo: {
                forwardingScore: 1,
                isForwarded: true,}
        });
    }
}

module.exports = pairCommand; 