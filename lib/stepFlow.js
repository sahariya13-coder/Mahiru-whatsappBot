'use strict';
/** Step-by-step command format (Msk 2026-12-15 ~04:50):
 * "যেই command-এ এক লাইনে অনেক কিছু লিখতে হয়, খালি command দিলে
 * bot ধাপে ধাপে একটা একটা জিজ্ঞেস করবে, user একটা message
 * পাঠাইবো তারপর পরের ধাপ। পুরানো এক-লাইন format-ও থাকবে।
 * নতুন command/code লিখলেও এই format-এই দিবা।"
 *
 * Engine: bare/incomplete multi-input command -> question by question.
 * Done = repeat-step finish, Cancel = বাতিল, Back = আগের ধাপ,
 * Skip = ঐচ্ছিক ধাপ বাদ. Timeout 5 min. শেষে পুরানো এক-লাইন
 * command-টাই synthetic ভাবে dispatch হয় — পুরানো format ভাঙে না,
 * role/private/Silent/system gate সব আবার check হয়।
 * Pending key scope+chat+sender — main/sub আলাদা, অন্যের answer
 * অন্যের flow-তে ঢুকবে না। */
const botScope = require('./botScope');

const TIMEOUT_MS = 5 * 60 * 1000;
const pending = new Map(); // key -> {flow, answers, idx, expiresAt, contextInfo}
const keyOf = (chatId, senderId) => botScope.scopedKey(chatId + ':' + senderId);
const clean = (s) => String(s || '').replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
const num = (s) => { const n = Number(String(s).replace(/[০-৯]/g, d => '০১২৩৪৫৬৭৮৯'.indexOf(d))); return Number.isFinite(n) ? n : NaN; };

const V = {
    text: (s) => clean(s) ? null : 'লেখাটা খালি — আবার লিখো।',
    int: (min, max, label) => (s) => {
        const n = num(s);
        return Number.isInteger(n) && n >= min && n <= max ? null
            : `${label} ${min}-${max}-এর মধ্যে number দাও।`;
    },
    price: (s) => { const n = num(s); return n >= 0 && n <= 1e7 ? null : 'দামটা number-এ দাও, যেমন 100'; },
    date: (s) => /^(0?[1-9]|1[0-2])-(0?[1-9]|[12]\d|3[01])$/.test(s.trim()) ? null
        : 'তারিখ MM-DD format-এ দাও, যেমন 05-20',
    duration: (s) => /^\d+\s*(m|min|h|hr|d|day)?$/i.test(s.trim()) ? null
        : 'সময় এমনভাবে দাও: 30m / 3h / 1d',
    lang: (s) => /^[a-z]{2,3}$/i.test(s.trim()) ? null
        : 'ভাষার code দাও: bn / en / ar / hi',
    scope: (s) => /^(all|group|inbox)$/i.test(s.trim()) ? null
        : 'Scope দাও: all / group / inbox',
};

/** Flow registry. match: bare/incomplete command regex (rawText).
 *  role: 'admin'|'owner'|null (start-এই check; final dispatch-এও
 *  আসল gate আবার চলবে). steps: {q, validate?, optional?, repeat?,
 *  min?, max?}. build(answers) -> পুরানো এক-লাইন command। */
const FLOWS = [
    { id: 'poll', title: '🗳️ Group Vote', role: 'admin', groupOnly: true,
      match: /^\.poll(\s+create)?\s*$/i,
      steps: [
          { key: 'q', q: '🗳️ Question লিখো', validate: V.text },
          { key: 'options', q: 'Option লিখো (একটা একটা কইরা পাঠাও, শেষ হইলে Done লিখো)',
            repeat: true, min: 2, max: 10, validate: V.text }],
      build: (a) => `.poll create ${clean(a.q)} | ${a.options.map(clean).join(' | ')}` },
    { id: 'giveaway', title: '🎁 Giveaway', role: 'admin', groupOnly: true,
      match: /^\.(giveaway|ga)\s+start\s*$/i,
      steps: [
          { key: 'prize', q: '🎁 Prize কি? লিখো', validate: V.text },
          { key: 'mins', q: '⏰ কত minute চলবে? (0 = নিজে end করবা)', validate: V.int(0, 10080, 'Minute') },
          { key: 'winners', q: '🏆 Winner কয়জন?', validate: V.int(1, 50, 'Winner') },
          { key: 'vault', q: '🎁 Prize Vault নম্বর? (.giveaway prize list; না থাকলে Skip)', optional: true,
            validate: V.int(0, 999, 'Vault নম্বর') }],
      build: (a) => `.giveaway start ${clean(a.prize)} ${num(a.mins) || 0} w${num(a.winners) || 1}` +
          (num(a.vault) > 0 ? ` p${num(a.vault)}` : '') },
    { id: 'catalog-add', title: '🛒 Catalog Item Add', role: 'owner',
      match: /^\.(catalog|shop)\s+add\s*$/i,
      steps: [
          { key: 'name', q: '🛒 Item-এর নাম লিখো', validate: V.text },
          { key: 'price', q: '💰 দাম কত টাকা?', validate: V.price },
          { key: 'duration', q: '⏰ Time কত? কয় মাস/দিন/ঘণ্টা/মিনিট লিখো (যেমন 1 মাস, 7 দিন, 12 ঘণ্টা, 30 মিনিট; না থাকলে Skip)', optional: true },
          { key: 'desc', q: '📝 Details লিখো (না থাকলে Skip)', optional: true }],
      build: (a) => `.catalog add ${clean(a.name)} | ${num(a.price) || 0} | ${clean(a.duration) || '-'}${a.desc ? ' | ' + clean(a.desc) : ''}` },
    { id: 'catalog-edit', title: '🛒 Catalog Item Edit', role: 'owner',
      match: /^\.(catalog|shop)\s+edit\s*$/i,
      steps: [
          { key: 'n', q: '🔢 কোন নম্বর item edit করবা?', validate: V.int(1, 999, 'নম্বর') },
          { key: 'name', q: '🛒 নতুন নাম লিখো', validate: V.text },
          { key: 'price', q: '💰 নতুন দাম কত টাকা?', validate: V.price },
          { key: 'duration', q: '⏰ Time কত? কয় মাস/দিন/ঘণ্টা/মিনিট লিখো (যেমন 1 মাস, 7 দিন, 12 ঘণ্টা, 30 মিনিট; না থাকলে Skip)', optional: true },
          { key: 'desc', q: '📝 Details লিখো (না থাকলে Skip)', optional: true }],
      build: (a) => `.catalog edit ${num(a.n)} ${clean(a.name)} | ${num(a.price) || 0} | ${clean(a.duration) || '-'}${a.desc ? ' | ' + clean(a.desc) : ''}` },
    { id: 'catalog-trigger-edit', title: '🔤 Trigger Word Edit', role: 'owner',
      match: /^\.(catalog|shop)\s+trigger\s+edit\s*$/i,
      steps: [
          { key: 'n', q: '🔢 কোন নম্বর trigger edit করবা?', validate: V.int(1, 999, 'নম্বর') },
          { key: 'word', q: '🔤 নতুন trigger লেখাটা লিখো', validate: V.text }],
      build: (a) => `.catalog trigger edit ${num(a.n)} ${clean(a.word)}` },
    { id: 'order-status', title: '🧾 Order Status', role: 'owner',
      match: /^\.order\s+(paid|delivered|cancel)\s*$/i,
      steps: [{ key: 'id', q: '🧾 Order ID লিখো (যেমন MSK-1024)', validate: V.text }],
      build: (a, m) => `.order ${m[1].toLowerCase()} ${clean(a.id).split(' ')[0]}` },
    { id: 'schedule', title: '⏰ Schedule', role: 'owner',
      match: /^\.(sch|schedule|remind)\s+(new|add)\s*$/i,
      steps: [
          { key: 'target', q: '👤 কাকে পাঠামু? নাম / নম্বর / here লিখো', validate: V.text },
          { key: 'time', q: '🕒 কখন? (যেমন: বিকাল ৫টা / ১০ মিনিট পর)', validate: V.text },
          { key: 'msg', q: '💬 Message-টা লিখো', validate: V.text },
          { key: 'extra', q: '🔁 প্রতিদিন হইলে daily, voice হইলে voice লিখো (না হইলে Skip)', optional: true }],
      build: (a) => `.sch ${clean(a.target)} | ${clean(a.time)} | ${clean(a.msg)}${a.extra ? ' | ' + clean(a.extra) : ''}` },
    { id: 'rule-add', title: '📜 AI Rule Add', role: 'owner',
      match: /^\.rule\s+add\s*$/i,
      steps: [
          { key: 'name', q: '📜 Rule-এর নাম লিখো', validate: V.text },
          { key: 'text', q: '✍️ Rule-এর লেখাটা লিখো', validate: V.text }],
      build: (a) => `.rule add ${clean(a.name)} | ${clean(a.text)}` },
    { id: 'rule-edit', title: '📜 AI Rule Edit', role: 'owner',
      match: /^\.rule\s+edit\s*$/i,
      steps: [
          { key: 'name', q: '📜 কোন Rule edit করবা? নাম লিখো', validate: V.text },
          { key: 'text', q: '✍️ নতুন লেখাটা লিখো', validate: V.text }],
      build: (a) => `.rule edit ${clean(a.name)} | ${clean(a.text)}` },
    { id: 'misc-namecard', title: '🪪 Name Card', role: null,
      match: /^\.misc\s+namecard\s*$/i,
      steps: [
          { key: 'name', q: '🪪 নাম লিখো', validate: V.text },
          { key: 'birthday', q: '🎂 জন্মদিন লিখো', validate: V.text },
          { key: 'desc', q: '📝 বিবরণ লিখো (না থাকলে Skip)', optional: true }],
      build: (a) => `.misc namecard ${clean(a.name)}|${clean(a.birthday)}${a.desc ? '|' + clean(a.desc) : ''}` },
    { id: 'misc-tweet', title: '🐦 Tweet Card', role: null,
      match: /^\.misc\s+tweet\s*$/i,
      steps: [
          { key: 'name', q: '🐦 নাম লিখো', validate: V.text },
          { key: 'username', q: '👤 Username লিখো', validate: V.text },
          { key: 'comment', q: '💬 মন্তব্য লিখো', validate: V.text },
          { key: 'theme', q: '🎨 Theme: light নাকি dark? (Skip = light)', optional: true,
            validate: (s) => /^(light|dark)$/i.test(s.trim()) ? null : 'light বা dark লিখো, নাইলে Skip' }],
      build: (a) => `.misc tweet ${clean(a.name)}|${clean(a.username)}|${clean(a.comment)}${a.theme ? '|' + a.theme.trim().toLowerCase() : ''}` },
    { id: 'misc-ytcomment', title: '▶️ YouTube Comment Card', role: null,
      match: /^\.misc\s+youtube-comment\s*$/i,
      steps: [
          { key: 'username', q: '👤 Username লিখো', validate: V.text },
          { key: 'comment', q: '💬 মন্তব্য লিখো', validate: V.text }],
      build: (a) => `.misc youtube-comment ${clean(a.username)}|${clean(a.comment)}` },
    { id: 'dcmd-add', title: '🤖 Dynamic Command Add', role: 'owner',
      match: /^\.dcmd\s+add\s*$/i,
      steps: [
          { key: 'name', q: '🤖 Command-এর নাম লিখো (যেমন .price)', validate: V.text },
          { key: 'reply', q: '💬 Reply-তে কি যাবে লিখো', validate: V.text }],
      build: (a) => `.dcmd add ${clean(a.name)} | ${clean(a.reply)}` },
    { id: 'dcmd-ai', title: '🤖 Dynamic AI Command', role: 'owner',
      match: /^\.dcmd\s+ai\s*$/i,
      steps: [
          { key: 'name', q: '🤖 Command-এর নাম লিখো', validate: V.text },
          { key: 'prompt', q: '🧠 AI-কে কি বলা থাকবে লিখো', validate: V.text }],
      build: (a) => `.dcmd ai ${clean(a.name)} | ${clean(a.prompt)}` },
    { id: 'trigger-add', title: '⚡ Auto Trigger Add', role: 'owner',
      match: /^\.trigger\s+add\s*$/i,
      steps: [
          { key: 'keyword', q: '⚡ কোন লেখা লিখলে reply যাবে?', validate: V.text },
          { key: 'reply', q: '💬 Reply-তে কি যাবে লিখো', validate: V.text }],
      build: (a) => `.trigger add ${clean(a.keyword)} | ${clean(a.reply)}` },
    { id: 'kb-add', title: '📚 Knowledge Add', role: 'owner',
      match: /^\.(kb|knowledge)\s+add\s*$/i,
      steps: [
          { key: 'title', q: '📚 Title লিখো', validate: V.text },
          { key: 'content', q: '✍️ ভিতরের লেখাটা লিখো', validate: V.text }],
      build: (a) => `.kb add ${clean(a.title)} | ${clean(a.content)}` },
    { id: 'antispam-set', title: '🛡️ Anti-Spam Set', role: 'admin', groupOnly: true,
      match: /^\.(antispam|spam)\s+set\s*$/i,
      steps: [
          { key: 'limit', q: '🛡️ কয়টা message হইলেই spam ধরবো?', validate: V.int(2, 50, 'Limit') },
          { key: 'window', q: '⏱️ কত second-এর মধ্যে?', validate: V.int(3, 300, 'Second') }],
      build: (a) => `.antispam set ${num(a.limit)} ${num(a.window)}` },
    { id: 'translate', title: '🌐 Translate', role: null,
      match: /^\.(translate|trt)\s*$/i,
      steps: [
          { key: 'text', q: '🌐 কোন লেখাটা অনুবাদ করবো লিখো', validate: V.text },
          { key: 'lang', q: '🗣️ কোন ভাষায়? code দাও (bn/en/ar/hi)', validate: V.lang }],
      build: (a) => `.translate ${clean(a.text)} ${a.lang.trim().toLowerCase()}` },
    { id: 'emojimix', title: '😀 Emoji Mix', role: null,
      match: /^\.(emojimix|emix)\s*$/i,
      steps: [
          { key: 'e1', q: '😀 প্রথম emoji-টা পাঠাও', validate: V.text },
          { key: 'e2', q: '🥰 দ্বিতীয় emoji-টা পাঠাও', validate: V.text }],
      build: (a) => `.emojimix ${a.e1.trim()}+${a.e2.trim()}` },
    { id: 'birthday-add', title: '🎂 Birthday Add', role: null, groupOnly: true,
      match: /^\.birthday\s+add\s*$/i,
      steps: [{ key: 'date', q: '🎂 জন্মদিনের তারিখ দাও (MM-DD, যেমন 05-20)', validate: V.date }],
      build: (a) => `.birthday add ${a.date.trim()}` },
    { id: 'tempadmin-add', title: '⏳ Temporary Admin', role: 'owner',
      match: /^\.(tempadmin|tadmin)\s+add\s*$/i,
      steps: [{ key: 'duration', q: '⏳ কতক্ষণের জন্য? (30m / 3h / 1d)', validate: V.duration }],
      build: (a) => `.tempadmin add ${a.duration.trim().replace(/\s+/g, '')}` },
    { id: 'note-add', title: '📝 Customer Note', role: 'owner',
      match: /^\.(note|custnote)\s+add\s*$/i,
      steps: [{ key: 'text', q: '📝 Note-এর লেখাটা লিখো', validate: V.text }],
      build: (a) => `.note ${clean(a.text)}` },
    { id: 'fban', title: '🛡️ Federation Ban', role: 'owner', groupOnly: true,
      match: /^\.fban\s*$/i,
      steps: [{ key: 'reason', q: '🛡️ Ban-এর কারণ লিখো', validate: V.text }],
      build: (a) => `.fban ${clean(a.reason)}` },
    { id: 'cmd-toggle', title: '⚙️ Command ON/OFF', role: 'owner',
      match: /^\.cmd\s+(off|on)\s*$/i,
      steps: [
          { key: 'cmd', q: '⚙️ কোন command? নাম লিখো (যেমন .play)', validate: V.text },
          { key: 'scope', q: '📍 কোথায়? all / group / inbox (Skip = all)', optional: true, validate: V.scope }],
      build: (a, m) => `.cmd ${m[1].toLowerCase()} ${clean(a.cmd).split(' ')[0]}${a.scope ? ' ' + a.scope.trim().toLowerCase() : ''}` },
    // --- Audit-e baki multi-input + khali single-input (2026-12-15) ---
    { id: 'watermark-set', title: '💧 Watermark', role: 'admin', groupOnly: true,
      match: /^\.(watermark|wm)\s+(set|color|colour|position|pos|size|opacity)\s*$/i,
      steps: [{ key: 'value', q: '💧 Value লিখো (Text / red / #ff4081 / top-right / Size 1-20 / Opacity 10-100)', validate: V.text }],
      build: (a, m) => `.watermark ${m[2].toLowerCase()} ${clean(a.value)}` },
    { id: 'duplicate-set', title: '♻️ Duplicate Action', role: 'admin', groupOnly: true,
      match: /^\.(duplicate|dup)\s+set\s*$/i,
      steps: [{ key: 'action', q: '♻️ Duplicate আসলে কি হবে: delete নাকি warn?',
          validate: (x) => /^(delete|warn)$/i.test(x.trim()) ? null : 'delete বা warn লিখো' }],
      build: (a) => `.duplicate set ${a.action.trim().toLowerCase()}` },
    { id: 'antispam-slow', title: '🛡️ Slowmode', role: 'admin', groupOnly: true,
      match: /^\.(antispam|spam)\s+slow\s*$/i,
      steps: [{ key: 'sec', q: '🛡️ কত second পর পর message? (0 = বন্ধ)', validate: V.int(0, 3600, 'Second') }],
      build: (a) => `.antispam slow ${num(a.sec)}` },
    { id: 'rules-set', title: '📜 Group Rules Set', role: 'admin', groupOnly: true,
      match: /^\.rules\s+(set|add)\s*$/i,
      steps: [{ key: 'text', q: '📜 Rules-এর লেখাটা লিখো', validate: V.text }],
      build: (a) => `.rules set ${String(a.text).trim()}` },
    { id: 'welcome-set', title: '👋 Welcome Set', role: 'admin', groupOnly: true,
      match: /^\.(welcome|goodbye)\s+set\s*$/i,
      steps: [{ key: 'text', q: '👋 Message-টা লিখো', validate: V.text }],
      build: (a, m) => `.${m[1].toLowerCase()} set ${String(a.text).trim()}` },
    { id: 'setgname', title: '👥 Group Name', role: 'admin', groupOnly: true,
      match: /^\.setgname\s*$/i,
      steps: [{ key: 'text', q: '👥 Group-এর নতুন নাম লিখো', validate: V.text }],
      build: (a) => `.setgname ${clean(a.text)}` },
    { id: 'setgdesc', title: '👥 Group Description', role: 'admin', groupOnly: true,
      match: /^\.setgdesc\s*$/i,
      steps: [{ key: 'text', q: '👥 Group-এর description লিখো', validate: V.text }],
      build: (a) => `.setgdesc ${String(a.text).trim()}` },
    { id: 'hidetag', title: '📣 Hidetag', role: 'admin', groupOnly: true,
      match: /^\.hidetag\s*$/i,
      steps: [{ key: 'text', q: '📣 সবাইকে tag কইরা কি message যাবে লিখো', validate: V.text }],
      build: (a) => `.hidetag ${String(a.text).trim()}` },
    { id: 'catalog-trigger-add', title: '🔤 Trigger Word Add', role: 'owner',
      match: /^\.(catalog|shop)\s+trigger\s+add\s*$/i,
      steps: [{ key: 'word', q: '🔤 কোন লেখা লিখলে catalog আসবে?', validate: V.text }],
      build: (a) => `.catalog trigger add ${clean(a.word)}` },
    { id: 'ownerpref', title: '👑 Owner Preference', role: 'owner',
      match: /^\.ownerpref\s*$/i,
      steps: [
          { key: 'title', q: '👑 Owner title লিখো', validate: V.text },
          { key: 'instruction', q: '✍️ Instruction লিখো', validate: V.text }],
      build: (a) => `.ownerpref ${clean(a.title)} | ${clean(a.instruction)}` },
    { id: 'addowner', title: '👑 Add Owner', role: 'owner',
      match: /^\.(addowner|grant|giveaccess)\s*$/i,
      steps: [
          { key: 'number', q: '👑 কার number add করবা? (country code সহ)', validate: V.text },
          { key: 'name', q: '📛 নাম লিখো (না থাকলে Skip)', optional: true }],
      build: (a) => `.addowner ${a.number.replace(/[^\d+]/g, '')}${a.name ? ' ' + clean(a.name) : ''}` },
    { id: 'sudo-add', title: '🛡️ Sudo Add', role: 'owner', replyTarget: true,
      match: /^\.(sudo|adm)\s+add\s*$/i,
      steps: [{ key: 'number', q: '🛡️ কাকে Sudo করবা? number লিখো (country code সহ)', validate: V.text }],
      build: (a) => `.sudo add ${a.number.replace(/[^\d+]/g, '')}` },
    { id: 'gset', title: '👥 Group Feature Set', role: 'owner',
      match: /^\.gset\s*$/i,
      steps: [
          { key: 'gid', q: '👥 Group ID লিখো (.gid দিলে পাবা)', validate: V.text },
          { key: 'feature', q: '⚙️ Feature: chatbot / antilink / antitag / antibadword / welcome / goodbye',
              validate: (x) => /^(chatbot|antilink|antitag|antibadword|welcome|goodbye)$/i.test(x.trim()) ? null : 'ওই list থাইকা একটা লিখো' },
          { key: 'onoff', q: '🔘 on নাকি off?',
              validate: (x) => /^(on|off)$/i.test(x.trim()) ? null : 'on বা off লিখো' }],
      build: (a) => `.gset ${clean(a.gid).split(' ')[0]} ${a.feature.trim().toLowerCase()} ${a.onoff.trim().toLowerCase()}` },
    { id: 'mode-step', title: '⚙️ Mode', role: 'owner',
      match: /^\.mode\s+step\s*$/i,
      steps: [
          { key: 'where', q: '⚙️ কোথায় mode বদলাবা: group / inbox / both',
              validate: (x) => /^(group|inbox|both)$/i.test(x.trim()) ? null : 'group / inbox / both লিখো' },
          { key: 'mode', q: '🔘 public নাকি private?',
              validate: (x) => /^(public|private)$/i.test(x.trim()) ? null : 'public বা private লিখো' }],
      build: (a) => a.where.trim().toLowerCase() === 'both'
          ? `.mode ${a.mode.trim().toLowerCase()}`
          : `.mode ${a.where.trim().toLowerCase()} ${a.mode.trim().toLowerCase()}` },
    { id: 'pair', title: '🔗 Pair', role: 'owner',
      match: /^\.pair\s*$/i,
      steps: [{ key: 'number', q: '🔗 Pair করার WhatsApp number লিখো (country code সহ)', validate: V.text }],
      build: (a) => `.pair ${a.number.replace(/[^\d+]/g, '')}` },
    { id: 'namecard', title: '🪪 Name Card', role: null,
      match: /^\.namecard\s*$/i,
      steps: [
          { key: 'name', q: '🪪 নাম লিখো', validate: V.text },
          { key: 'birthday', q: '🎂 জন্মদিন লিখো', validate: V.text },
          { key: 'desc', q: '📝 বিবরণ লিখো (না থাকলে Skip)', optional: true }],
      build: (a) => `.misc namecard ${clean(a.name)}|${clean(a.birthday)}${a.desc ? '|' + clean(a.desc) : ''}` },
    { id: 'tweet', title: '🐦 Tweet Card', role: null,
      match: /^\.tweet\s*$/i,
      steps: [
          { key: 'name', q: '🐦 নাম লিখো', validate: V.text },
          { key: 'username', q: '👤 Username লিখো', validate: V.text },
          { key: 'comment', q: '💬 মন্তব্য লিখো', validate: V.text },
          { key: 'theme', q: '🎨 Theme: light নাকি dark? (Skip = light)', optional: true,
              validate: (x) => /^(light|dark)$/i.test(x.trim()) ? null : 'light বা dark লিখো, নাইলে Skip' }],
      build: (a) => `.misc tweet ${clean(a.name)}|${clean(a.username)}|${clean(a.comment)}${a.theme ? '|' + a.theme.trim().toLowerCase() : ''}` },
    { id: 'ytcomment', title: '▶️ YouTube Comment Card', role: null,
      match: /^\.ytcomment\s*$/i,
      steps: [
          { key: 'username', q: '👤 Username লিখো', validate: V.text },
          { key: 'comment', q: '💬 মন্তব্য লিখো', validate: V.text }],
      build: (a) => `.misc youtube-comment ${clean(a.username)}|${clean(a.comment)}` },
    // Khali single-input command: age usage error asto, ekhon jiggesh
    ...[
        ['apk', '📱 APK Downloader', '📱 কোন APK লাগবে? নাম লিখো'],
        ['play', '🎵 Song', '🎵 কোন গান লাগবে? নাম লিখো'],
        ['song', '🎵 Song', '🎵 কোন গান লাগবে? নাম লিখো'],
        ['video', '🎥 Video', '🎥 কোন video লাগবে? নাম বা link লিখো'],
        ['lyrics', '🎤 Lyrics', '🎤 কোন গানের lyrics? নাম লিখো'],
        ['weather', '🌦️ Weather', '🌦️ কোন জায়গার weather? নাম লিখো'],
        ['imagine', '🎨 Image', '🎨 কি ছবি বানামু লিখো'],
        ['gpt', '🤖 AI', '🤖 কি জিজ্ঞেস করবা লিখো'],
        ['sajano', '✨ Post Sajano', '✨ এলোমেলো লেখাটা লিখো, সাজাইয়া দিমু'],
        ['buy', '🛒 Buy', '🛒 Catalog-এর item নম্বর লিখো'],
        ['invoice', '🧾 Invoice', '🧾 Invoice / Order ID লিখো'],
    ].map(([cmd, title, q]) => ({
        id: 'single-' + cmd, title, role: null,
        match: new RegExp('^\\.' + cmd + '\\s*$', 'i'),
        steps: [{ key: 'text', q, validate: V.text }],
        build: (a) => '.' + cmd + ' ' + String(a.text).trim(),
    })),
];

/** Reply/mention-e target thakle bare command-i complete —
 *  step flow number cheye atkabe na (Msk 2026-12-19: reply diye
 *  .sudo add hoto na). contextInfo jekono message type-e thakte pare. */
function hasReplyTarget(message) {
    let m = message?.message || message || {};
    for (const key of ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension']) {
        if (m[key]?.message) m = m[key].message;
    }
    const ctx = Object.values(m)
        .map(part => part && typeof part === 'object' ? part.contextInfo : null)
        .find(Boolean) || {};
    return Boolean(ctx.participant || ctx.participantAlt || ctx.mentionedJid?.length);
}
function findFlow(rawText, message) {
    const t = String(rawText || '').trim();
    for (const f of FLOWS) {
        const m = f.match.exec(t);
        if (!m) continue;
        if (f.replyTarget && hasReplyTarget(message)) return null;
        return { flow: f, match: m };
    }
    return null;
}
function questionText(p) {
    const step = p.flow.steps[p.idx];
    const total = p.flow.steps.length;
    const head = `${p.flow.title} — ধাপ ${p.idx + 1}/${total}`;
    let q = step.q;
    if (step.repeat) {
        const got = (p.answers[step.key] || []).length;
        q = got ? `Option ${got + 1} লিখো (আরো দিতে পারো, শেষ হইলে Done)` : step.q;
    }
    return `${head}\n${q}\n\n↩️ Back = আগের ধাপ • ❌ Cancel = বাতিল`;
}
function start(chatId, senderId, flow, match, contextInfo) {
    const p = { flow, match, answers: {}, idx: 0,
        expiresAt: Date.now() + TIMEOUT_MS, contextInfo: contextInfo || null };
    pending.set(keyOf(chatId, senderId), p);
    return questionText(p);
}
function getPending(chatId, senderId) {
    const k = keyOf(chatId, senderId);
    const p = pending.get(k);
    if (!p) return null;
    if (Date.now() > p.expiresAt) { pending.delete(k); return null; }
    return p;
}
const hasPending = (chatId, senderId) => Boolean(getPending(chatId, senderId));
/** Silent gate-এর জন্য: message থাইকা pending আছে কিনা। */
function hasPendingForMessage(sock, message) {
    try {
        const chatId = message?.key?.remoteJid || '';
        const cands = [message?.key?.participantAlt, message?.key?.remoteJidAlt,
            message?.key?.participant, message?.key?.remoteJid].filter(Boolean);
        return cands.some(c => hasPending(chatId, c));
    } catch { return false; }
}
/** Answer নাও। Return: {reply} | {done: syntheticCommand, contextInfo} | null */
function answer(chatId, senderId, rawAnswer) {
    const k = keyOf(chatId, senderId);
    const p = getPending(chatId, senderId);
    if (!p) return null;
    const text = String(rawAnswer || '').trim();
    const low = text.toLowerCase();
    if (p.confirm) {
        if (['হ্যাঁ', 'ha', 'yes', 'y', 'ok', 'okay', 'confirm', 'করো', 'koro'].includes(low)) {
            pending.delete(k);
            return { done: p.flow.build(p.answers, p.match),
                contextInfo: p.contextInfo, title: p.flow.title };
        }
        if (['না', 'na', 'no', 'n', 'cancel', 'বাতিল'].includes(low)) {
            pending.delete(k);
            return { reply: `❌ ${p.flow.title} বাতিল করা হইছে।` };
        }
        if (['back', 'পিছনে', 'আগের'].includes(low)) {
            p.confirm = false;
            p.idx = p.flow.steps.length - 1;
            const step = p.flow.steps[p.idx];
            if (step.repeat && (p.answers[step.key] || []).length) p.answers[step.key].pop();
            else delete p.answers[step.key];
            p.expiresAt = Date.now() + TIMEOUT_MS;
            return { reply: questionText(p) };
        }
        return { reply: confirmText(p) };
    }
    if (['cancel', 'বাতিল', 'বাদ'].includes(low)) {
        pending.delete(k);
        return { reply: `❌ ${p.flow.title} বাতিল করা হইছে।` };
    }
    if (['back', 'পিছনে', 'আগের'].includes(low)) {
        const step = p.flow.steps[p.idx];
        if (step.repeat && (p.answers[step.key] || []).length) p.answers[step.key].pop();
        else if (p.idx > 0) { p.idx--; delete p.answers[p.flow.steps[p.idx].key]; }
        p.expiresAt = Date.now() + TIMEOUT_MS;
        return { reply: questionText(p) };
    }
    const step = p.flow.steps[p.idx];
    if (step.repeat && ['done', 'শেষ', 'হইছে'].includes(low)) {
        const got = (p.answers[step.key] || []).length;
        if (got < (step.min || 1))
            return { reply: `⚠️ কমপক্ষে ${step.min}টা Option লাগবে — আরো ${step.min - got}টা দাও, তারপর Done লিখো।` };
        return advance(k, p);
    }
    if (step.optional && ['skip', 'বাদ দাও', 'নাই'].includes(low)) {
        p.answers[step.key] = '';
        return advance(k, p);
    }
    if (!text) return { reply: '⚠️ খালি message — লেখাটা পাঠাও, নাইলে Cancel লিখো।' };
    const err = step.validate ? step.validate(text) : null;
    if (err) return { reply: `⚠️ ${err}\n\n${questionText(p)}` };
    if (step.repeat) {
        p.answers[step.key] = [...(p.answers[step.key] || []), text];
        if (p.answers[step.key].length >= (step.max || 99)) return advance(k, p);
        p.expiresAt = Date.now() + TIMEOUT_MS;
        return { reply: questionText(p) };
    }
    p.answers[step.key] = text;
    return advance(k, p);
}
function confirmText(p) {
    const lines = [`${p.flow.title} — Confirm`, ''];
    for (const step of p.flow.steps) {
        const v = p.answers[step.key];
        if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) continue;
        lines.push('• ' + (Array.isArray(v) ? v.join(', ') : v));
    }
    lines.push('', 'ঠিক থাকলে "হ্যাঁ" লিখো, বাতিল করতে "না" লিখো, আগের ধাপে যাইতে Back।');
    return lines.join('\n');
}
function advance(k, p) {
    p.idx++;
    p.expiresAt = Date.now() + TIMEOUT_MS;
    if (p.idx < p.flow.steps.length) return { reply: questionText(p) };
    p.confirm = true;
    return { reply: confirmText(p) };
}
const cancelPending = (chatId, senderId) => pending.delete(keyOf(chatId, senderId));
module.exports = { FLOWS, findFlow, hasReplyTarget, start, answer, hasPending,
    hasPendingForMessage, cancelPending, questionText, TIMEOUT_MS };
