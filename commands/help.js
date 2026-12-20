/**
 * MSK • Mahiru v1.0 ULTIMATE — Hybrid Interactive Popup Menu & Category Command Hub
 * Features: Zero-Upload MAHIRU Banner Header + 10-Category single_select Popup + Quick Action Buttons
 * Security: 100% Link-Free (Group Anti-Link Shield Safe) + Zero MSK/Mahiru Leak | 256MB RAM Optimized
 */
const settings = require('../settings');
const buttonEngine = require('../lib/buttonEngine');
const ownerAccess = require('../lib/isOwner');
const menuIndex = require('../lib/menuIndex');

async function isPrivilegedMenuRequest(sock, chatId, message) {
    // Sub-bot-e owner/system category dekhabe na (Msk 2026-12-14):
    // sub-owner fromMe holeo system command sub-e nai.
    if (sock?.__mahiruBotKind === 'sub') return false;
    if (message?.key?.fromMe === true) return true;

    const key = message?.key || {};
    const candidates = [
        key.participant,
        key.participantAlt,
        key.remoteJid,
        key.remoteJidAlt,
        key.senderPn,
        message?.participant,
        message?.participantAlt,
        message?.senderPn,
        chatId
    ].filter((value, index, list) =>
        typeof value === 'string' &&
        value &&
        !value.endsWith('@g.us') &&
        list.indexOf(value) === index
    );

    for (const senderId of candidates) {
        try {
            if (await ownerAccess.isBotOwner(senderId, sock, chatId, message)) return true;
        } catch (error) {
            console.error('[MENU] Role check failed:', error?.message || error);
        }
    }
    return false;
}

const {
    READ_MORE,
    toSmallCaps,
    getDhakaTimeInfo,
    formatUptime,
    getRamUsageText,
    getRuntimeLabel,
    buildInfoFrame,
    buildCommandSection,
    sendInteractiveCard,
    extractInteractiveCommand
} = buttonEngine;

// ==================================================
// ১. ১০টি সাজানো আল্টিমেট কমান্ড ক্যাটাগরি (শর্টকাটসহ)
// ==================================================
const MENU_CATEGORIES = Object.freeze({
    shortcuts: {
        id: 'shortcuts',
        icon: '⚡',
        title: 'PRO SHORTCUTS',
        subtitle: 'প্রতিদিনের কাজের সরাসরি শর্টকাট',
        commands: [
            { cmd: 'menu / help', desc: 'মেইন ইন্টারঅ্যাক্টিভ মেনু' },
            { cmd: 'alive', desc: 'বটের লাইভ স্ট্যাটাস' },
            { cmd: 'ping', desc: 'রেসপন্স টাইম ও স্পিড' },
            { cmd: 'apitest', desc: 'সব API চালু/বন্ধ test (Owner)' },
            { cmd: 'owner', desc: 'বট Owner-এর তথ্য' },
            { cmd: 'jid / uid', desc: 'চ্যাট বা ইউজারের আইডি' }
        ]
    },
    group: {
        id: 'group',
        icon: '👥',
        title: 'MASTER GROUP CONTROL',
        subtitle: 'গ্রুপ কিল-সুইচ, অ্যাডমিন ও শিল্ড',
        commands: [
            { cmd: 'tagall / hidetag', run: 'tagall', desc: 'সবার কাছে মেনশন/মেসেজ' },
            { cmd: 'kick / ban / unban', desc: 'মেম্বার রিমুভ ও ব্যান (এক group)' },
            { cmd: 'fban / unfban / fbanlist (reply/@mention)', desc: 'Federation Ban — সব group থাইকা kick, আবার join করলে auto kick; Telegram Federation Ban-এও list/unban' },
            { cmd: 'promote / demote', desc: 'অ্যাডমিন বানানো বা সরানো' },
            { cmd: 'mute / unmute', desc: 'গ্রুপ লক বা আনলক' },
            { cmd: 'antilink / antibadword / antitag', run: 'antilink toggle', desc: 'গ্রুপ প্রোটেকশন শিল্ড' },
            { cmd: 'welcome / goodbye / groupinfo', run: 'welcome toggle', desc: 'গ্রুপ ওয়েলকাম ও তথ্য' },
            { cmd: 'testwelcome / twelc', run: 'testwelcome', desc: 'Welcome message preview test — tag, Name, ID, rules লেখা, RULES 📜 button (Admin)' },
            { cmd: 'duplicate on / off / set', run: 'duplicate', desc: 'একই post দুইবার যাবে না' },
            { cmd: 'report (খারাপ message-এ reply)', desc: 'Admin-এর Telegram-এ Report Card — Delete/Warn/Kick/Ignore' },
            { cmd: 'antispam on / off / set / slow', run: 'antispam', desc: 'Flood ঠেকানো + Slowmode' },
            { cmd: 'watermark on / off / set / color / position / size / opacity / channel', run: 'watermark', desc: 'ছবিতে Auto Watermark (default উপরে ডান পাশে, color/position/size/opacity customize)' },
            { cmd: 'poll create / vote / result / end', run: 'poll', desc: 'Group Poll / Vote — .poll খালি দিলে ধাপে ধাপে Question → Option একটা একটা → Done → Confirm; এক লাইনেও: .poll create প্রশ্ন | Option1 | Option2' },
            { cmd: 'giveaway start / join / list / winners / end / cancel', run: 'giveaway', desc: 'Giveaway 🎁 Join tap (message যাবে না, admin-only group-এও সবাই) + random winner — .giveaway start খালি দিলে ধাপে ধাপে Prize → Minute → Winner → Prize Vault; এক লাইনেও হয় (p<নম্বর>). Prize আগে রাখো: .giveaway prize add <name> | <text/link> বা file-এ reply; winner private-এ পাইবো, group-এ না, দেওয়া শেষে Vault file delete; কে Join করলো group-এ hide (শুধু সংখ্যা), নাম শুধু Telegram Join List-এ' },
            { cmd: 'rules', desc: 'গ্রুপের Rules দেখা (Admin: .rules set / reset / delete)' },
            { cmd: 'sudo add / del / list', run: 'sudo list', desc: 'নিজের Bot-এর আলাদা Sudo (শুধু Bot-এর মালিক)' },
            { cmd: 'tempadmin add / del / list <সময়>', run: 'tempadmin list', desc: 'Temporary Admin — শুধু Bot admin (group admin না), সময় মনমতো (30m/3h/1d), মেয়াদ শেষে auto remove' },
            { cmd: 'payverify (payment screenshot-এ reply)', desc: 'Payment Verify — amount/TrxID format+duplicate check, Telegram-এ Approve card' },
            { cmd: 'note <লেখা> / note list / note del (reply/@mention)', run: 'note list', desc: 'Customer Note & Tag — private note, message দিলেই Telegram card' },
            { cmd: 'shadowadmin add / del / list', run: 'shadowadmin list', desc: 'Shadow Admin — নতুন Admin-এর kick/delete আগে approval' },
            { cmd: 'inboxchatbot on / off', run: 'inboxchatbot', desc: 'Inbox Chatbot আলাদা toggle (Inbox OFF, Group ON থাকবে)' },
            { cmd: 'pair / pair bind <TG ID>', desc: 'নিজের Bot Pair — group/inbox-এ .pair, number ধাপে ধাপে, code ওই chat-এই Resend/Number Change/Cancel button সহ, শেষে TG ID bind (Skip-ও আছে, TG ID button-এ সরাসরি Telegram control bot)' },
            { cmd: 'catalog / buy <নম্বর> / order <ID> / invoice <ID>', run: 'catalog', desc: 'Catalog+Order+Invoice — paid/bypass file লিখলেই catalog (.catalog লাগবে না), number বললেই order, payment number আলাদা লাইনে long press copy + নিজের 🔘 Order Button (link/reply, .catalog orderbtn) সহ order এক card-এ (Order ID proof-এর আগে না), proof দিলেই Order ID + report (আগে না), WhatsApp report reply-এ buyer answer, Paid হইলে invoice + Delivery (file/text/link বা Skip, item-এ set থাকলে auto); item/dam/trigger Owner fix করে' },
            { cmd: 'antibot on / off', desc: 'অন্য Bot ঠেকানো' },
            { cmd: 'setpp / resetlink', desc: 'Group ছবি / invite link reset' },
            { cmd: 'setgname / setgdesc / setgpp', desc: 'Group নাম / বিবরণ / ছবি' },
            { cmd: 'warnings / staff / listadmin', desc: 'Warning ও Admin list' },
            { cmd: 'tagnotadmin', desc: 'শুধু member-দের tag' }
        ]
    },
    ai: {
        id: 'ai',
        icon: '🧠',
        title: 'MAHIRU AI & VOICE STUDIO',
        subtitle: 'এআই চ্যাট, রিসার্চ ও স্টুডিও ভয়েস',
        commands: [
            { cmd: 'gpt <প্রশ্ন> / gemini <প্রশ্ন>', desc: 'AI প্রশ্নের উত্তর' },
            { cmd: 'imagine <প্রম্পট>', desc: 'AI ইমেজ জেনারেটর' },
            { cmd: 'ocr / or (ছবির caption / reply)', desc: 'ছবি থেকে লেখা বের করা (OCR) — Copy card' },
            { cmd: 'qr (ছবির caption / reply)', desc: 'QR code-এর ভিতরের message বের করা — Copy card' },
            { cmd: 'tts <টেক্সট>', desc: 'টেক্সট থেকে অডিও' },
            { cmd: 'remini / removebg', desc: 'ফটো Enhance ও Background remove' },
            { cmd: 'namecard / tweet / ytcomment', desc: 'Card / Tweet / Comment ছবি' },
            { cmd: 'sora <প্রম্পট> / character', desc: 'AI video / character' },
        ]
    },
    owner: {
        id: 'owner',
        icon: '👑',
        title: 'BOT OWNER & SECURITY',
        subtitle: 'শুধু Bot Owner • Private Owner controls',
        commands: [
            { cmd: 'adm add / del / list / status / purge', run: 'adm list', desc: 'Owner-only Sudo কন্ট্রোল' },
            { cmd: 'prefix <চিহ্ন>', run: 'prefix', desc: 'কমান্ড Prefix বদলানো (যেমন prefix !) — main/sub আলাদা' },
            { cmd: 'tempadmin add / del / list <সময়>', run: 'tempadmin list', desc: 'Temporary Admin — শুধু Bot admin (group admin না), সময় মনমতো (30m/3h/1d/7d), মেয়াদ শেষে auto remove + alert; Telegram Owner Commands থেকেও control' },
            { cmd: 'chatbot on / off / status', run: 'chatbot toggle', desc: 'Mahiru AI কন্ট্রোল' },
            { cmd: 'payverify (payment screenshot-এ reply)', desc: 'Payment Screenshot Verify — amount/TrxID format+duplicate, Approve তুমিই' },
            { cmd: 'note <লেখা> / note list / note del', run: 'note list', desc: 'Customer Note & Tag — private note, Telegram card' },
            { cmd: 'shadowadmin add / del / list', run: 'shadowadmin list', desc: 'Shadow Admin — নতুন Admin-এর kick/delete আগে তোমার approval' },
            { cmd: 'inboxchatbot on / off', run: 'inboxchatbot', desc: 'Inbox Chatbot আলাদা toggle — Inbox OFF, Group Chatbot ON থাকবে; Telegram Toggles-এও আছে' },
            { cmd: 'catalog add/edit/del, catalog biz sync/list/image/del, catalog trigger add/edit/del, catalog orderbtn add/edit/on/off/del, order list/paid/delivered', run: 'catalog', desc: 'Catalog item/dam আর trigger word (কোন লেখা লিখলে catalog আসবে) তুমি fix করবা; Order Pending (proof check)→Paid→Delivery/Delivered, Paid-এ Invoice card, Delivery file/text/link বা Skip, item delivery preset auto; 🛍️ catalog biz sync দিলে Mahiru item official WhatsApp Business catalog-এ add/update (ছবি set না থাকলে default ছবি, ছবিতে reply দিয়া catalog biz image <নম্বর> দিলে নিজের ছবি), catalog biz list official list, catalog biz del official থাইকা বাদ; Telegram Catalog/Order → Business Catalog button-এও সব' },
            { cmd: 'gai on / off', run: 'gai toggle', desc: 'Group AI কন্ট্রোল' },
            { cmd: 'iai on / off', run: 'iai toggle', desc: 'Inbox AI কন্ট্রোল' },
            { cmd: 'human on / off', run: 'human toggle', desc: 'Human persona কন্ট্রোল' },
            { cmd: 'takeover on / off / status', run: 'takeover toggle', desc: 'এই ইনবক্সে AI থামিয়ে Manual Mode চালু/বন্ধ' },
            { cmd: 'voice test <কথা>', run: 'voice test', desc: 'ভয়েস রিপ্লাই পরীক্ষা' },
            { cmd: 'role <নম্বর> gf|friend|family|client', desc: 'চ্যাটের AI রোল সেট' },
            { cmd: 'style tui|tumi|apni|auto', desc: 'AI সম্বোধনের ধরন সেট' },
            { cmd: 'cmd list / off / on', run: 'cmd list', desc: 'কমান্ড চালু বা বন্ধ' },
            { cmd: 'summary', desc: 'ইনবক্স ও গ্রুপের অ্যাক্টিভিটি রিপোর্ট' },
            { cmd: 'rule <নিয়ম> / rule clear', run: 'rule status', desc: 'এই চ্যাটের AI custom rule' },
            { cmd: 'orule add / del / list', run: 'orule list', desc: 'স্থায়ী Owner নিয়ম' },
            { cmd: 'guard on / off', run: 'guard toggle', desc: 'Anti-abuse সুরক্ষা' },
            { cmd: 'resetapi', desc: 'AI API cooldown reset' },
            { cmd: 'lang bn|banglish|en|auto', desc: 'AI ভাষা মোড সেট' },
            { cmd: 'research <বিষয়>', desc: 'লাইভ ওয়েব রিসার্চ' },
            { cmd: 'mode public / private', run: 'mode', desc: 'বটের Public/Private মোড' },
            { cmd: 'settings / update', run: 'settings', desc: 'সেটিংস ও আপডেট' },
            { cmd: 'doc / bk / clearsession / cleartmp', run: 'doc', desc: 'Health, Backup ও Cleanup' },
            { cmd: 'clean / deepclean', run: 'clean', desc: 'Owner-only safe temporary-file cleanup' },
            { cmd: 'fx / fix / recover', run: 'fx', desc: 'Owner-only system integrity recovery check' },
            { cmd: 'maint', desc: 'Owner-only maintenance and SRE report' },
            { cmd: 'reload', desc: 'Owner-only AI provider configuration reload' },
            { cmd: 'cmdstats / topcmd', run: 'cmdstats', desc: 'কমান্ড ব্যবহারের পরিসংখ্যান' },
            { cmd: 'block / unblock', desc: 'Owner-only WhatsApp user block control' },
            { cmd: 'addowner / delowner / ownerlist', run: 'ownerlist', desc: 'Dynamic Owner access management' },
            { cmd: 'lockdown / unlockdown', run: 'lockdown status', desc: 'Dynamic Owner emergency access lockdown' },
            { cmd: 'owneralert on / off', run: 'owneralert toggle', desc: 'Security alert notification control' },
            { cmd: 'setpin / pin / lockpin', run: 'pin', desc: 'Master PIN protection for sensitive controls' },
            { cmd: 'firewall / styleinfo / stylereset', run: 'firewall', desc: 'Privacy firewall and style-learning controls' },
            { cmd: 'dcmd / trigger / brand / orule', run: 'dcmd list', desc: 'Dynamic commands, triggers, branding and owner rules' },
            { cmd: 'sch / remind / tasks', run: 'sch list', desc: 'শিডিউল তৈরি, তালিকা দেখা ও বাতিল' },
            { cmd: 'anticall / pmblocker / antidelete / antiedit', run: 'anticall toggle', desc: 'কল ও ইনবক্স সুরক্ষা' },
            { cmd: 'autoread / autotyping / autostatus', run: 'autoread', desc: 'অটোমেশন কন্ট্রোল' },
            { cmd: 'ownerpref / voicestudio / memory', desc: 'Owner পছন্দ / voice / memory' },
            { cmd: 'syshealth / subbot', desc: 'System health / Sub-Bot control' },
            { cmd: 'antiabuse / areact / autoreact', desc: 'Abuse guard / auto reaction' }
        ]
    },
    media: {
        id: 'media',
        icon: '📥',
        title: 'MEDIA & DOWNLOADER',
        subtitle: 'গান, ভিডিও ও সোশ্যাল মিডিয়া',
        commands: [
            { cmd: 'play <নাম> / song <নাম>', desc: 'হাই-কোয়ালিটি অডিও গান' },
            { cmd: 'video <নাম> / ytmp4 <লিংক>', desc: 'ইউটিউব ভিডিও ডাউনলোড' },
            { cmd: 'apk <নাম>', run: 'apk', desc: 'APK খুঁইজা file পাঠানো (নাম/version/size সহ, বড় হইলেও file-ই, link না)' },
            { cmd: 'errdoctor (error screenshot-এ reply)', desc: 'Screenshot দেখে সমস্যা + কোন setting check করবা' },
            { cmd: 'sajano <লেখা> / sajano ok', desc: 'Post Sajano Preview Approve (link/number বদলাবে না)' },
            { cmd: 'logdoctor <error>', desc: 'Log Doctor — error সহজ বাংলায়, কত serious, কি করবা' },
            { cmd: 'serverstatus / serverstatus check', desc: 'Server Live Status + Down Alert (Telegram-এ server select)' },
            { cmd: 'learn <সঠিক উত্তর> (ভুল reply-তে reply)', desc: 'ভুল থেকে শেখে — ❌ reaction দিয়াও শেখানো যায়' },
            { cmd: 'tiktok <লিংক>', desc: 'ওয়াটারমার্ক ছাড়া টিকটক' },
            { cmd: 'fb <লিংক>', desc: 'ফেসবুক HD ভিডিও' },
            { cmd: 'ig <লিংক> / igs <লিংক>', desc: 'ইনস্টাগ্রাম রিলস ও স্টোরি' },
            { cmd: 'spotify <নাম>', desc: 'স্পটিফাই ট্র্যাক ডাউনলোড' },
            { cmd: 'lyrics <গানের নাম>', desc: 'যেকোনো গানের লিরিক্স' },
            { cmd: 'twitter <লিংক>', desc: 'Twitter/X video download' },
            { cmd: 'savestatus', desc: 'Status save করা' }
        ]
    },
    tools: {
        id: 'tools',
        icon: '🛠️',
        title: 'SMART UTILITIES',
        subtitle: 'দৈনন্দিন কাজের স্মার্ট টুলস',
        commands: [
            { cmd: 'vv (রিপ্লাই দিয়ে)', desc: 'View-Once ছবি/ভিডিও আনলক' },
            { cmd: 'vv2 (রিপ্লাই দিয়ে)', desc: 'View-Once মিডিয়া নিজের ইনবক্সে পাঠানো' },
            { cmd: 'trt <টেক্সট> <ভাষা>', desc: 'যেকোনো ভাষায় অনুবাদ' },
            { cmd: 'ss <লিংক>', desc: 'ওয়েবসাইট লাইভ স্ক্রিনশট' },
            { cmd: 'weather <শহর>', desc: 'লাইভ আবহাওয়া আপডেট' },
            { cmd: 'news', desc: 'সর্বশেষ সংবাদ' },
            { cmd: 'url (ছবিতে রিপ্লাই)', desc: 'ছবি থেকে ডাইরেক্ট লিংক' },
            { cmd: 'jid / uid', desc: 'চ্যাট বা ইউজারের আইডি দেখা' },
            { cmd: 'github <user/repo> / gid / botstats', desc: 'GitHub তথ্য / group ID / bot stats' },
            { cmd: 'translate <টেক্সট>', desc: 'অনুবাদ' },

        ]
    },
    sticker: {
        id: 'sticker',
        icon: '🎨',
        title: 'STICKER & IMAGE STUDIO',
        subtitle: 'স্টিকার, ক্রপ ও ফটো এডিট',
        commands: [
            { cmd: 'sticker (রিপ্লাই)', desc: 'ছবি/ভিডিও থেকে স্টিকার' },
            { cmd: 'crop (রিপ্লাই)', desc: 'স্কয়ার ক্রপ স্টিকার' },
            { cmd: 'simage (স্টিকারে রিপ্লাই)', desc: 'স্টিকার থেকে ছবি' },
            { cmd: 'take <প্যাক নাম>', desc: 'স্টিকারের প্যাক নাম বদলানো' },
            { cmd: 'attp <টেক্সট>', desc: 'অ্যানিমেটেড টেক্সট স্টিকার' },
            { cmd: 'emojimix <ইমোজি১>+<ইমোজি২>', desc: 'দুটি ইমোজি মিক্স' },
            { cmd: 'blur (ছবিতে রিপ্লাই)', desc: 'ছবি ব্লার ইফেক্ট' },
            { cmd: 'removebg / remini', desc: 'Background remove ও photo enhance' }
        ]
    },
    textmaker: {
        id: 'textmaker',
        icon: '🔤',
        title: '3D TEXTMAKER LOGOS',
        subtitle: 'স্টাইলিশ টেক্সট আর্ট ও লোগো',
        commands: [
            { cmd: 'metallic / ice / snow <টেক্সট>', desc: 'মেটালিক, বরফ ও স্নো ইফেক্ট' },
            { cmd: 'impressive / matrix / light <টেক্সট>', desc: 'স্টাইলিশ টেক্সট ইফেক্ট' },
            { cmd: 'neon / devil / purple <টেক্সট>', desc: 'নিয়ন ও কালার ইফেক্ট' },
            { cmd: 'thunder / leaves / 1917 <টেক্সট>', desc: 'স্পেশাল টেক্সট ইফেক্ট' },
            { cmd: 'arena / hacker / sand <টেক্সট>', desc: 'আর্ট ও লোগো ইফেক্ট' },
            { cmd: 'blackpink / glitch / fire <টেক্সট>', desc: 'স্টাইলিশ ব্যানার ও গ্লিচ' }
        ]
    },
    games: {
        id: 'games',
        icon: '🎮',
        title: 'GAMES & FUN ARENA',
        subtitle: 'গ্রুপ গেম, মিম ও এন্টারটেইনমেন্ট',
        commands: [
            { cmd: 'ttt @user', desc: 'টিক-ট্যাক-টো গেম' },
            { cmd: 'hangman / guess <অক্ষর|শব্দ> / hangman hint|stop', desc: 'Hangman শব্দ খোঁজার গেম' },
            { cmd: 'trivia / answer <উত্তর>', desc: 'কুইজ চ্যালেঞ্জ' },
            { cmd: 'truth / dare / 8ball', desc: 'ট্রুথ অ্যান্ড ডেয়ার ও ম্যাজিক বল' },
            { cmd: 'meme / joke / quote / fact', desc: 'মজার মিম, জোকস ও ফ্যাক্ট' },
            { cmd: 'ship / flirt / shayari / compliment', desc: 'আড্ডা ও ফান কমান্ড' },
            { cmd: 'animu <ধরন>', desc: 'Anime reaction GIF: 40 ধরন (nom/hug/kiss/slap/dance/quote সহ, .animu দিলে পুরা list)' },
            { cmd: 'truthdare / roast @user', desc: 'ট্রুথ-ডেয়ার ও মজার রোস্ট' },
            { cmd: 'quiz / answer <উত্তর>', desc: 'বাংলা কুইজ, পয়েন্ট ও কয়েন' },
            { cmd: 'wyr / wyr 1|2', desc: 'কোনটা বেছে নেবে? ভোট ও %' },
            { cmd: 'guessgame number|word / gnum / gword', desc: 'সংখ্যা ও শব্দ অনুমান গেম' },
            { cmd: 'slot / spin [বাজি]', desc: 'স্লট স্পিন, কয়েন জেতা-হারা' },
            { cmd: 'fortune / pickup', desc: 'আজকের ভাগ্য ও পিকআপ লাইন' },
            { cmd: 'voicefun <টেক্সট>', desc: 'টেক্সট থেকে মজার ভয়েস নোট' },
            { cmd: 'birthday add @user MM-DD / list', desc: 'জন্মদিন সেভ ও অটো শুভেচ্ছা' },
            { cmd: 'leaderboard / topmembers', desc: 'গ্রুপ লিডারবোর্ড: সক্রিয়তা + পয়েন্ট' },
            { cmd: 'goodnight / insult / simp', desc: 'Fun reply' },
            { cmd: 'pies / roseday / stickertelegram', desc: 'Fun / sticker' }
        ]
    },
    all: {
        id: 'all',
        icon: '📚',
        title: 'FULL COMMAND INDEX',
        subtitle: 'সব কমান্ড এক নজরে'
    }
});

const CATEGORY_ALIASES = Object.freeze({
    short: 'shortcuts', shortcut: 'shortcuts', shortcuts: 'shortcuts', pro: 'shortcuts',
    group: 'group', grp: 'group', g: 'group', admin: 'group',
    ai: 'ai', mahiru: 'ai', voice: 'ai', chatbot: 'ai',
    owner: 'owner', root: 'owner', security: 'owner', sudo: 'owner', adm: 'owner', tempadmin: 'owner', tadmin: 'owner', payverify: 'owner', paymentverify: 'owner', note: 'owner', custnote: 'owner', shadowadmin: 'owner', shadow: 'owner', inboxchatbot: 'owner', catalog: 'owner', shop: 'owner', order: 'owner', invoice: 'owner', buy: 'owner', fban: 'owner', unfban: 'owner', fbanlist: 'owner',
    media: 'media', dl: 'media', download: 'media', downloader: 'media', music: 'media',
    tools: 'tools', tool: 'tools', util: 'tools', general: 'tools',
    sticker: 'sticker', img: 'sticker', image: 'sticker',
    textmaker: 'textmaker', text: 'textmaker', logo: 'textmaker',
    games: 'games', game: 'games', fun: 'games',
    all: 'all', full: 'all', list: 'all'
});

function getRequestedCategory(message) {
    let raw = '';
    if (typeof extractInteractiveCommand === 'function') {
        raw = extractInteractiveCommand(message);
    }
    if (!raw) {
        let m = message?.message || {};
        if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
        if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
        raw = String(
            m.conversation ||
            m.extendedTextMessage?.text ||
            m.imageMessage?.caption ||
            ''
        ).trim();
    }
    const parts = raw.split(/\s+/).filter(Boolean);
    const arg = (parts[1] || '').toLowerCase();
    return CATEGORY_ALIASES[arg] || '';
}

// Sub-bot owner-er nijer control command (full isolation: main-er
// system command ekhane nai, shudhu nijer bot-er gula).
const SUB_CONTROL_CATEGORY = {
    id: 'owner', icon: '🎛️', title: 'আমার BOT CONTROL',
    subtitle: 'শুধু নিজের Bot-এর মালিক/Sudo',
    commands: [
        { cmd: 'chatbot on / off / status', run: 'chatbot status', desc: 'নিজের Bot-এর AI Reply কন্ট্রোল' },
        { cmd: 'mode public / private', run: 'mode', desc: 'নিজের Bot-এর Group/Inbox Mode' },
        { cmd: 'prefix <চিহ্ন>', run: 'prefix', desc: 'নিজের Bot-এর কমান্ড Prefix বদলানো (শুধু মালিক)' },
        { cmd: 'anticall / pmblocker / antidelete / antiedit', run: 'anticall status', desc: 'কল ও ইনবক্স সুরক্ষা' },
        { cmd: 'autoread / autotyping / autostatus', run: 'autoread status', desc: 'অটোমেশন কন্ট্রোল' },
        { cmd: 'pairmode web / android', run: 'pairmode status', desc: 'নিজের Bot-এর Pairing Mode' },
        { cmd: 'sudo add / del / list', run: 'sudo list', desc: 'নিজের Bot-এর আলাদা Sudo' },
        { cmd: 'mention on / off', desc: 'Mention reply কন্ট্রোল' },
        { cmd: 'block / unblock', desc: 'নিজের WhatsApp-এ user block কন্ট্রোল' },
        { cmd: 'broadcast <বার্তা>', desc: 'নিজের সব গ্রুপে broadcast (reply দিলে ওই message/media যাবে)' },
        { cmd: 'sch / schedule / remind / tasks', run: 'sch list', desc: 'নিজের Bot-এর শিডিউল তৈরি, তালিকা ও বাতিল' },
        { cmd: 'lang bn|banglish|en|auto', desc: 'নিজের Bot-এর AI ভাষা মোড' },
        { cmd: 'voice on/off, voice auto|edge|gemini', run: 'voice', desc: 'নিজের Bot-এর ভয়েস রিপ্লাই ও ইঞ্জিন মোড' },
        { cmd: 'role <নম্বর> gf|friend|family|client', desc: 'নিজের Bot-এর AI রোল সেট' },
        { cmd: 'style tui|tumi|apni|auto', desc: 'নিজের Bot-এর AI সম্বোধন সেট' },
    ]
};
function getTotalCommandCount(isPrivileged = true, isSubOwner = false) {
    let count = 0;
    for (const [key, cat] of Object.entries(MENU_CATEGORIES)) {
        if (key !== 'all' && key !== 'owner' && Array.isArray(cat.commands)) count += cat.commands.length;
    }
    if (isPrivileged) count += MENU_CATEGORIES.owner.commands.length;
    if (isSubOwner) count += SUB_CONTROL_CATEGORY.commands.length;
    return count;
}

function buildPopupSections(prefix, isPrivileged = false, isSubOwner = false) {
    const cats = Object.values(MENU_CATEGORIES).filter((cat) => cat.id !== 'owner');
    if (isPrivileged) cats.push(MENU_CATEGORIES.owner);
    if (isSubOwner) cats.push(SUB_CONTROL_CATEGORY);
    const rows = cats.map((cat) => ({
        header: '',
        title: `${cat.icon} ${cat.title}`,
        description: cat.subtitle,
        id: `${prefix}menu ${cat.id}`
    }));

    return [
        {
            title: `⚡ MAHIRU v${settings.version || '3.0.11'} ULTIMATE • কমান্ড ক্যাটাগরি`,
            highlight_label: 'PRO HUB',
            rows
        }
    ];
}

// ==================================================
// ২. মূল মেনু কমান্ড হ্যান্ডলার (.menu / .help / .m)
// ==================================================
async function helpCommand(sock, chatId, message) {
    const p = settings.prefix || '.';
    const botName = settings.botName || 'Mahiru Shiina';
    const botTitle = toSmallCaps(botName);
    const ownerName = settings.ownerDisplayName || 'MSK';
    const verClean = String(settings.version || '1.0.0-ULTIMATE').replace(/^v/i, '');
    const footer = settings.mahiru?.ui?.footerText || `Powered By ${botTitle} • মাহিরু v${settings.version || '3.0.11'}`;
    const timeInfo = getDhakaTimeInfo();
    const userName = message?.pushName || 'Friend';
    const catKey = getRequestedCategory(message);
    const isPrivileged = await isPrivilegedMenuRequest(sock, chatId, message);
    const isSub = sock?.__mahiruBotKind === 'sub';
    let isSubOwner = false;
    if (isSub) {
        if (message?.key?.fromMe === true) isSubOwner = true;
        else {
            const senderId = message?.key?.participant || message?.key?.remoteJid || chatId;
            try { isSubOwner = await ownerAccess(senderId, sock, chatId, message); } catch {}
        }
    }
    if (catKey === 'owner' && !isPrivileged && !isSubOwner) {
        await sock.sendMessage(chatId, { text: '❌ এই ক্যাটাগরিটি শুধু Bot Owner দেখতে পারবে।' }, { quoted: message });
        return;
    }

    try {
        // ক) নির্দিষ্ট ক্যাটাগরি ভিউ (.menu group / .menu ai / .menu owner ইত্যাদি)
        if (catKey && catKey !== 'all' && MENU_CATEGORIES[catKey]) {
            const cat = (catKey === 'owner' && isSubOwner) ? SUB_CONTROL_CATEGORY : MENU_CATEGORIES[catKey];
            const sec = buildCommandSection(`${cat.icon} ${cat.title}`, cat.commands, 1, p);
            const body = [
                `${sec.text}`,
            ].join('\n');

            const sentCat = await sendInteractiveCard(sock, chatId, {
                body: body + '\n\n🔢 _কোনো কমান্ড চালাতে এই মেসেজে Reply করে শুধু তার নম্বরটা লিখো (যেমন: 1)_',
                footer,
                headerTitle: `${botTitle} • ${cat.title}`,
                headerSubtitle: `${cat.icon} ${cat.subtitle}`,
                headerType: 'image',
                useVerifiedQuote: true,
                buttons: [
                    { text: '📋 অন্য ক্যাটাগরি', type: 'single_select', sections: buildPopupSections(p, isPrivileged, isSubOwner) },
                    { text: '🏠 MAIN MENU', id: `${p}menu`, type: 'quick_reply' },
                    { text: '⚡ ALIVE', id: `${p}alive`, type: 'quick_reply' },
                    ...(isPrivileged ? [...(isPrivileged ? [{ text: '👑 OWNER', id: `${p}owner`, type: 'quick_reply' }] : [])] : [])
                ],
                quoted: message
            });
            menuIndex.registerMenuMessage(sentCat?.key?.id, chatId, cat.commands);
            return;
        }

        // খ) .menu all — কমপ্যাক্ট ফুল ইনডেক্স (Read More ফোল্ডসহ, ১০০% লিংক-ফ্রি)
        if (catKey === 'all') {
            const headerFrame = buildInfoFrame(`Mahiru v${settings.version || '3.0.11'} Command Index`, [
                { icon: '🤖', label: 'ASSISTANT', value: `মাহিরু v${verClean}` },
                { icon: '👑', label: 'OWNER', value: ownerName },
                { icon: '📦', label: 'MODULES', value: `${getTotalCommandCount(isPrivileged, isSubOwner)}+ Active Commands` },
                { icon: '☁️', label: 'RUNTIME', value: getRuntimeLabel() }
            ]);

            const sections = [];
            const allEntries = [];
            let idx = 1;
            for (const key of ['shortcuts', 'group', 'ai', ...(isPrivileged || isSubOwner ? ['owner'] : []), 'media', 'tools', 'sticker', 'textmaker', 'games']) {
                const cat = (key === 'owner' && isSubOwner) ? SUB_CONTROL_CATEGORY : MENU_CATEGORIES[key];
                const built = buildCommandSection(`${cat.icon} ${cat.title}`, cat.commands.map((c) => c.cmd), idx, p);
                sections.push(built.text);
                allEntries.push(...cat.commands);
                idx = built.nextIndex;
            }

            // Partial-first 10-12 line (Msk 2026-12-15): header +
            // prothom command line-gula visible, baki Read More-e.
            const allLines = `${headerFrame}\n\n${sections.join('\n\n')}`.split('\n');
            const body = allLines.slice(0, 11).join('\n') + '\n' + READ_MORE + '\n' +
                allLines.slice(11).join('\n') +
                '\n\n🔢 _কোনো কমান্ড চালাতে এই মেসেজে Reply করে শুধু তার নম্বরটা লিখো (যেমন: 1)_';
            const sentAll = await sendInteractiveCard(sock, chatId, {
                body,
                footer,
                headerTitle: `${botTitle} • FULL INDEX`,
                headerSubtitle: `📚 ${getTotalCommandCount()}+ ${toSmallCaps('COMMANDS')}`,
                headerType: 'image',
                useVerifiedQuote: true,
                buttons: [
                    { text: '📋 ক্যাটাগরি বাছুন', type: 'single_select', sections: buildPopupSections(p, isPrivileged, isSubOwner) },
                    { text: '⚡ ALIVE', id: `${p}alive`, type: 'quick_reply' },
                    { text: '🚀 PING', id: `${p}ping`, type: 'quick_reply' },
                    ...(isPrivileged ? [{ text: '👑 OWNER', id: `${p}owner`, type: 'quick_reply' }] : [])
                ],
                quoted: message
            });
            menuIndex.registerMenuMessage(sentAll?.key?.id, chatId, allEntries);
            return;
        }

        // গ) মেইন প্রিমিয়াম হোম মেনু (.menu / .help / .m) — শর্ট, ক্লিন, কখনো Read More কাটবে না!
        const modeText = String(settings.commandMode || 'public').toUpperCase();
        const homeFrame = buildInfoFrame(`Mahiru v${settings.version || '3.0.11'} Command Hub`, [
            { raw: `${timeInfo.greetEmoji} *${toSmallCaps(timeInfo.greeting)}, ${userName}!*` },
            { icon: '🤖', label: 'SYSTEM', value: `মাহিরু v${verClean}` },
            { icon: '👑', label: 'OWNER', value: ownerName },
            { icon: '🕒', label: 'TIME', value: `${timeInfo.time} (${timeInfo.date})` },
            { icon: '⏱️', label: 'UPTIME', value: formatUptime() },
            { icon: '🐏', label: 'RAM', value: getRamUsageText() },
            { icon: '☁️', label: 'HOST', value: getRuntimeLabel() },
            { icon: '🔓', label: 'MODE', value: `${toSmallCaps(modeText)} • Prefix: \`${p}\`` }
        ]);

        const quickHighlights = [
            '╭───「 ⚡ *কুইক শর্টকাট* 」───╮',
            '│ • ' + p + 'menu all — সব কমান্ডের তালিকা',
            '│ • ' + p + 'ping — বটের রেসপন্স টাইম',
            '│ • ' + p + 'alive — বটের লাইভ স্ট্যাটাস',
            ...(isPrivileged ? [
                '│ • ' + p + 'adm list — Owner/Sudo তালিকা',
                '│ • ' + p + 'summary — ইনবক্স ও গ্রুপ অ্যাক্টিভিটি রিপোর্ট'
            ] : []),
            '╰────────────────────╯'
        ].join('\n');

        const bodyText = `${homeFrame}\n\n${quickHighlights}`;

        await sendInteractiveCard(sock, chatId, {
            body: bodyText,
            footer,
            headerTitle: `${botTitle} • মাহিরু v${settings.version || '3.0.11'}`,
            headerSubtitle: `⚡ ${toSmallCaps('ULTIMATE AI & BOT ENGINE')}`,
            headerType: 'image',
            useVerifiedQuote: true,
            buttons: [
                { text: '📋 কমান্ড মেনু', type: 'single_select', sections: buildPopupSections(p, isPrivileged, isSubOwner) },
                { text: '⚡ ALIVE', id: `${p}alive`, type: 'quick_reply' },
                { text: '🚀 PING', id: `${p}ping`, type: 'quick_reply' },
                ...(isPrivileged ? [{ text: '👑 OWNER', id: `${p}owner`, type: 'quick_reply' }] : []),
                ...(!isSub ? [{ text: '⚙️ SETTINGS', id: `${p}settings`, type: 'quick_reply' }] : [])
            ],
            quoted: message
        });
    } catch (error) {
        console.error('❌ [help] Error in menu command:', error?.message || error);
        try {
            await sock.sendMessage(
                chatId,
                { text: `🤖 *${botName} • মাহিরু v${verClean}*\nকমান্ড দেখতে লিখো: \`${p}menu all\` • \`${p}alive\` • \`${p}ping\` • \`${p}owner\`` },
                { quoted: message }
            );
        } catch {}
    }
}

helpCommand.MENU_CATEGORIES = MENU_CATEGORIES;
helpCommand.SUB_CONTROL_CATEGORY = SUB_CONTROL_CATEGORY;
module.exports = helpCommand;
