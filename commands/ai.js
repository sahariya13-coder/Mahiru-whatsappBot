const { chatWithMahiruAI } = require('../lib/mahiruAI');
const { startLoading } = require('../lib/loadingCard');
async function aiCommand(sock, chatId, message) {
  let loading = null;
  try {
    const raw = message.message?.conversation || message.message?.extendedTextMessage?.text || '';
    let query = raw.replace(/^\.(?:ai|gpt|gemini)\s*/i, '').trim();
    // .ai <provider> <question> — provider optional; first word question hole
    // (jemon .ai hello) seta provider na, proshnoi. Provider thakle bad diye
    // baki ongsho proshno (Msk 2026-12-19).
    const PROVIDERS = new Set(['auto','gemini','groq','openrouter','backup','deepseek','gpt','gpts5','gpt5','cerebras','sambanova','mistral']);
    const firstWord = (query.split(/\s+/)[0] || '').toLowerCase();
    if (PROVIDERS.has(firstWord) && query.length > firstWord.length) {
      query = query.slice(firstWord.length).trim();
    }
    if (!query) return sock.sendMessage(chatId, { text: 'ব্যবহার: .ai <প্রশ্ন>' }, { quoted: message });
    loading = await startLoading(sock, chatId, { kind: 'Mahiru AI', icon: '🤖', quoted: message });
        await loading.set(20);
    const sender = message.key?.participant || message.key?.remoteJid || chatId;
    const answer = await chatWithMahiruAI({ uid: chatId + ':' + sender, text: query, system: 'তুমি Mahiru। ব্যবহারকারীর ভাষায় স্বাভাবিক ও সহায়কভাবে উত্তর দেবে।' });
    await loading.complete();
    await sock.sendMessage(chatId, { text: answer }, { quoted: message });
    await loading.remove();
  } catch (error) {
    console.error('[Mahiru AI API]', error.message);
    if (loading && await loading.fail('Mahiru AI API থেকে উত্তর পাওয়া যায়নি। পরে আবার চেষ্টা করুন।')) return;
    await sock.sendMessage(chatId, { text: '❌ Mahiru AI API থেকে উত্তর পাওয়া যায়নি। পরে আবার চেষ্টা করুন।' }, { quoted: message });
  }
}
module.exports = aiCommand;
