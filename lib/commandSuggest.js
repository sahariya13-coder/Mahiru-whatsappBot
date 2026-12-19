// Did-you-mean for mistyped dot-commands: if the typed command is close to a
// real one, suggest it instead of staying silent.
const KNOWN_COMMANDS = ["1917", "8ball", "adm", "animu", "apitest", "api", "animuquote", "answer", "antiabuse", "antibadword", "antibot", "anticall", "antidelete", "antiedit", "apk", "report", "errdoctor", "ssdoctor", "sajano", "postsajano", "logdoctor", "logdoc", "serverstatus", "srvstatus", "learn", "shikho", "antilink", "antitag", "areact", "arena", "attp", "autoreact", "autoreaction", "autoread", "autostatus", "autotyping", "ban", "blackpink", "block", "blur", "callblock", "character", "chatbot", "circle", "clean", "cmd", "compliment", "comrade", "cry", "dalle", "deepclean", "del", "delete", "demote", "devil", "emix", "emojimix", "enhance", "face-palm", "facebook", "facepalm", "fb", "fire", "flux", "gact", "gai", "gay", "gdeact", "gdelete", "gemini", "gif", "glass", "glitch", "goodbye", "gpt", "guard", "guess", "hacker", "hangman", "heart", "hidetag", "horny", "hug", "human", "iai", "ice", "ig", "igs", "igsc", "imagine", "impressive", "insta", "instagram", "insult", "iss", "its-so-stupid", "itssostupid", "jail", "kick", "kiss", "lang", "leaves", "lgbt", "light", "loli", "lolice", "lyrics", "matrix", "memory", "mention", "menu", "metallic", "mode", "move", "mp3", "music", "mute", "namecard", "neon", "nobg", "nom", "oogway", "oogway2", "orule", "ownerpref", "ownerrule", "pair", "passed", "pat", "pies", "play", "pmblocker", "poke", "promote", "purple", "quote", "remind", "remini", "removebg", "research", "resetapi", "rmbg", "role", "rule", "rules", "sand", "savestatus", "sch", "schedule", "screenshot", "setgdesc", "setgname", "setgpp", "simp", "simpcard", "slice", "snow", "song", "sora", "split", "spotify", "ss", "ssweb", "starts", "steal", "stickertelegram", "stupid", "style", "subbot", "sudo", "tempadmin", "tadmin", "payverify", "paymentverify", "note", "custnote", "shadowadmin", "shadow", "inboxchatbot", "catalog", "shop", "buy", "order", "invoice", "summary", "tag", "take", "tasks", "telesticker", "tg", "tgsticker", "thunder", "tictactoe", "tiktok", "tonikawa", "tourl", "translate", "triggered", "trim", "trivia", "trt", "tt", "tts", "ttt", "tweet", "twitter", "uid", "unban", "unblock", "update", "upscale", "url", "video", "voice", "voicestudio", "warn", "warnings", "waste", "watch", "weather", "welcome", "testwelcome", "twelc", "wink", "ytcomment", "ytmp3", "ytmp4"];

function editDistance(a, b) {
    const m = a.length, n = b.length;
    if (Math.abs(m - n) > 2) return 99;
    const dp = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
    for (let j = 0; j <= n; j++) dp[0][j] = j;
    for (let i = 1; i <= m; i++) {
        for (let j = 1; j <= n; j++) {
            dp[i][j] = Math.min(
                dp[i - 1][j] + 1,
                dp[i][j - 1] + 1,
                dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
            );
        }
    }
    return dp[m][n];
}

function suggestCommand(typed) {
    const t = String(typed || '').toLowerCase().replace(/^\./, '').trim();
    if (t.length < 2 || KNOWN_COMMANDS.includes(t)) return null;
    let best = null, bestScore = 99;
    for (const cmd of KNOWN_COMMANDS) {
        let score = editDistance(t, cmd);
        // Prefix / missing-letter typos count as very close.
        if (cmd.startsWith(t) || t.startsWith(cmd)) score = Math.min(score, 1);
        if (score < bestScore) { bestScore = score; best = cmd; }
    }
    const limit = t.length <= 4 ? 1 : 2;
    return bestScore <= limit ? best : null;
}

module.exports = { suggestCommand, KNOWN_COMMANDS };
