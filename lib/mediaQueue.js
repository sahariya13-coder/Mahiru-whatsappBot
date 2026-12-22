'use strict';
/**
 * Bhari command unlimited parallel (Msk 2026-12-22).
 *
 * Age per-chat serial queue chilo: .video 92%-e atke thakle
 * .play queue-te opekkha korto. Ekhon queue nai:
 *  - ek-i chat-e jotogulo command, sob ekhoni parallel shuru,
 *    cap nai, queue message nai, reject nai
 *  - main/sub/prottek sub-bot-er data scope runWithSock-e alada
 *  - prottek job-er nijer timeout, ekta atkle bakigulo chole
 */
const { runWithSock } = require('./botScope');

const MAX_PER_CHAT = Infinity; // unlimited parallel (Msk 2026-12-22)
const TASK_TIMEOUT_MS = 15 * 60 * 1000;

/**
 * task ekhoni shuru kore (queue/serial na, cap na).
 * Return { accepted:true, position:0, promise }.
 * Prottek job-er nijer timeout: somoy par hoile promise reject,
 * onno job atkabe na. Scope (main/sub/sub-bot data) runWithSock-e
 * thik thake.
 */
function enqueueMedia(sock, chatId, task, opts = {}) {
  const timeoutMs = opts.timeoutMs || TASK_TIMEOUT_MS;
  const promise = runWithSock(sock, () => Promise.race([
    Promise.resolve().then(() => task()),
    new Promise((_, reject) => {
      const t = setTimeout(() => {
        const e = new Error('media task timeout');
        e.code = 'MEDIA_TIMEOUT';
        reject(e);
      }, timeoutMs);
      t.unref?.();
    }),
  ]));
  return { accepted: true, position: 0, promise };
}

async function queuedMedia(sock, chatId, message, task, opts = {}) {
  // Naam purano (main dispatch), kaj ekhon unlimited parallel:
  // queue message nai, ekta cholleo porerta ekhoni shuru.
  const { promise } = enqueueMedia(sock, chatId, task, opts);
  try {
    await promise;
  } catch (e) {
    if (e?.code !== 'MEDIA_TIMEOUT') throw e;
    await sock.sendMessage(chatId, {
      text: '⏳ কাজটা বেশি সময় নিচ্ছে বলে থামিয়ে দেওয়া হয়েছে। আবার চেষ্টা করুন।'
    }, { quoted: message }).catch(() => {});
  }
}


// Bhari command-er talika: egulo unlimited parallel pothe jay
// (prottek job-er nijer timeout soho). Download/AI/image/
// sticker/text-effect — jekhane process hote somoy lage.
// Halka command (.ping/.menu/.kick/button tap/prompt reply)
// ei potheo na, sorasori chole.
const HEAVY_COMMANDS = new Set((
  'play song mp3 ytmp3 video ytmp4 ytv ytvid music spotify ' +
  'tiktok tt instagram insta ig igsc igs fb facebook twitter x ' +
  'imagine flux dalle ocr or qr sora ai gpt gemini translate trt lyrics apk ' +
  'sticker s sticker-alt simage crop attp tts gif meme blur ' +
  'tourl url emojimix emix tg stickertelegram tgsticker telesticker ' +
  'vv vv2 take steal savestatus ss ssweb screenshot ' +
  'removebg rmbg nobg remini enhance upscale textmaker ' +
  'metallic ice snow impressive matrix light neon devil purple ' +
  'thunder leaves 1917 arena hacker sand blackpink glitch fire ' +
  'heart circle lgbt lolice simpcard tonikawa its-so-stupid ' +
  'namecard oogway oogway2 tweet ytcomment comrade gay glass ' +
  'jail passed triggered animu nom poke cry kiss pat hug wink ' +
  'facepalm face-palm animuquote loli pies china indonesia japan ' +
  'korea india malaysia thailand anime weather news research ' +
  'character ship wasted waste simp stupid itssostupid iss ' +
  'roseday goodnight lovenight gn shayari shayri ' +
  'apitest api backup bk broadcast github git setpp transfer'
).split(' '));

function commandNameOf(text) {
  const m = /^\.\s*([a-z0-9][a-z0-9-]*)/i.exec(String(text || '').trim());
  return m ? m[1].toLowerCase() : '';
}
function isHeavyCommand(text) {
  return HEAVY_COMMANDS.has(commandNameOf(text));
}

module.exports = { enqueueMedia, queuedMedia, MAX_PER_CHAT, TASK_TIMEOUT_MS, HEAVY_COMMANDS, commandNameOf, isHeavyCommand };
