'use strict';
/**
 * .play/.video per-chat queue (Msk 2026-12-19).
 *
 * Age .play ek-i chat-e ekta cholle porerta reject hoye jeto
 * ("onno ekti gan process hocche"), .video-te kono queue-i chilo
 * na. Ekhon duita-i ek-i queue diye jay:
 *  - ek-i chat-e play/video serial-e ashe, reject na hoye
 *    queue-te thake (user-ke serial janano hoy)
 *  - alada chat parallel chole, ek chat onno chat-ke atkay na
 *  - main/sub/prottek sub-bot alada queue (scopeOfSock key),
 *    ek-i group-e main cholle sub atkabe na
 * Queue-te thaka task-er data scope-o thik thake (runWithSock).
 */
const { scopeOfSock, runWithSock } = require('./botScope');

const MAX_PER_CHAT = 6; // choloman + opekkha miliye
const queues = new Map(); // key -> { chain, pending }

function keyOf(sock, chatId) {
  return scopeOfSock(sock) + ':' + String(chatId);
}

/**
 * task queue-te rakhe.
 * Return { accepted, position, promise }:
 *  position 0 = ekhoni shuru, >=1 = opekkhay koto number.
 *  accepted false = queue full (promise null).
 */
const TASK_TIMEOUT_MS = 10 * 60 * 1000;
function enqueueMedia(sock, chatId, task, opts = {}) {
  const key = keyOf(sock, chatId);
  let state = queues.get(key);
  if (!state) {
    state = { chain: Promise.resolve(), pending: 0 };
    queues.set(key, state);
  }
  if (state.pending >= MAX_PER_CHAT) {
    return { accepted: false, position: -1, promise: null };
  }
  const position = state.pending; // age joto ache, tar pore
  state.pending++;
  // Hang kora task queue chirokal atkabe na: timeout-e slot chharbe,
  // porer task cholbe (zombie task pore sesh holeo queue atkabena).
  const timeoutMs = opts.timeoutMs || TASK_TIMEOUT_MS;
  const run = () => runWithSock(sock, () => Promise.race([
    Promise.resolve().then(() => task()),
    new Promise((_, reject) => {
      const t = setTimeout(() => {
        const e = new Error('queue task timeout');
        e.code = 'QUEUE_TIMEOUT';
        reject(e);
      }, timeoutMs);
      t.unref?.();
    }),
  ]));
  const promise = state.chain.then(run, run);
  state.chain = promise.then(
    () => { state.pending--; if (!state.pending && queues.get(key) === state) queues.delete(key); },
    () => { state.pending--; if (!state.pending && queues.get(key) === state) queues.delete(key); }
  );
  return { accepted: true, position, promise };
}

async function queuedMedia(sock, chatId, message, task, opts = {}) {
  const { accepted, position, promise } = enqueueMedia(sock, chatId, task);
  if (!accepted) {
    await sock.sendMessage(chatId, {
      text: '⏳ এই chat-এর queue ভরে গেছে। আগেরগুলো শেষ হলে আবার চেষ্টা করুন।'
    }, { quoted: message }).catch(() => {});
    return;
  }
  if (position >= 1 && opts.notify !== false) {
    await sock.sendMessage(chatId, {
      text: '⏳ Queue-তে রাখা হয়েছে (অপেক্ষায় ' + position + ' নম্বর) — আগেরটা শেষ হলেই শুরু হবে।'
    }, { quoted: message }).catch(() => {});
  }
  try {
    await promise;
  } catch (e) {
    if (e?.code !== 'QUEUE_TIMEOUT') throw e;
    await sock.sendMessage(chatId, {
      text: '⏳ আগের কাজটা বেশি সময় নিচ্ছে বলে queue ছেড়ে দেওয়া হয়েছে। আবার চেষ্টা করুন।'
    }, { quoted: message }).catch(() => {});
  }
}


// .play/.video-er moto baki bhari command-o ek-i queue-te
// (Msk 2026-12-19: "erokom joto command ache sob serial by
// serial asbe, shudhu play/video noy"). Download/AI/image/
// sticker/text-effect — jekhane process hote somoy lage.
// Halka command (.ping/.menu/.kick/button tap/prompt reply)
// queue-te na, ekhoni chole.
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
