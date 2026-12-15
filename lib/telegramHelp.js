'use strict';
/**
 * Telegram Help (Msk 2026-12-14): bot-e ekhon inline button jvabe
 * sajano ache thik sei structure-e — Main Menu category -> sei
 * button-e dhukle vitore kon kon button/screen, prottekta kivabe
 * kaj kore, kivabe jaba (path), ke parbe. Derived from the real
 * registries (telegramControl helpTgCats tree), never invented.
 * Role filter: Owner sob; Bot Admin owner command chara (button +
 * tar vitorer screen-o na); normal user shudhu nijer bot-er
 * button structure — admin/owner/Main-Sub kichui na.
 *
 * STYLE NOTE (Msk video 2026-12-16, TelebotCreator style — next
 * time SOB command/screen emon korei banano hobe, STYLE.md):
 * heading, tarpor category heading, prottek item ⌄ dropdown row
 * (click-e expand, ekta khulle baki bondho — details name group),
 * 📋 Copy pill button (tap-e copy), rich card. Barati lekha na.
 * Next/Prev button nai (Msk 2026-12-16 pura bad): Help home-e
 * category button, tap-e oi category-r ⌄ dropdown scroll-e sob;
 * boro category hole vitore item button diye dhuke dropdown.
 */
const { isOwnerOnlyAction } = require('./telegramRoles');
const TG_DETAILS = {
    status: 'WhatsApp bot-এর connection, mode, RAM/disk, uptime, group count — সব status এক screen-এ।',
    details: 'Status-এরই বিস্তারিত screen।',
    ping: 'Bot কত fast response করে (ms) check করে।',
    logs: 'Recent error/warning log দেখা যায়, problem বুঝতে কাজ করে। নিজের Bot-এর group/inbox message, AI reply, connect/logout report Telegram-এই আসবে, সেখান থেকে reply-ও দেওয়া যাবে। Error report শুধু Bot Owner-এর কাছে যাবে।',
    health: 'Bot/hosting health check — connection, RAM, session ঠিক আছে কিনা।',
    topcmd: 'সবচেয়ে বেশি use হওয়া WhatsApp command-এর list।',
    groups: 'Bot যে group-গুলোতে আছে তার list; tap করলে ওই group-এর chat/control খুলবে।',
    inbox: 'WhatsApp inbox chat list; tap করে message দেখা + reply (text/media/voice) পাঠানো যায়। Inbox/group-এ AI/chatbot auto-reply গেলে সেই reply Telegram-এ card হিসেবে আসবে — কোন group/inbox, কার message-এর reply, AI কী reply দিলো, time সহ। Card-এর Chat Thread button-এ tap করলে ওই chat খুলবে। Inbox Mode public থাকলে normal user-এর message-এ AI reply যাবে; private হলে চুপ থাকবে।',
    wa: 'WhatsApp control: group control, chat action, message পাঠানো, profile/status, presence।',
    broadcast: 'WhatsApp group-গুলোতে একসাথে announcement message পাঠায়। ভিতরে Telegram Users Broadcast section-ও আছে। পাঠানোর আগে preview + confirm চাইবে।',
    tgbroadcast: 'Bot start করা সব Telegram user-কে একসাথে message পাঠায় — text ba photo/video/file/voice + caption। আগে preview + confirm, তারপর progress সহ success/fail/blocked count দেখাবে; blocked user পরের বার skip হবে। Owner সবসময় পারবে; Bot Admin + Sub-Bot Admin পারবে শুধু Owner-এর Admin Broadcast toggle ON থাকলে (default ON, Broadcast screen-এ Owner toggle বদলাতে পারবে)। Normal user পারবে না।',
    apkdl: 'APK Downloader: APK-র নাম লিখলেই খুঁইজা নাম/version/size দেখাইবো, তারপর group select (serial) করলেই APK file ওই WhatsApp group-এ যাবে। সব ধরনের APK খোঁজা হয় — এক জায়গায় না পাইলে পরের জায়গায় খোঁজে। File বড় হইলেও file হিসেবেই যাবে, link না (WhatsApp limit 2GB পর্যন্ত)। Mod/অজানা version হইলে warning দেখাইবো। WhatsApp-এও .apk <নাম> লিখলেই ওই chat/group-এ APK আসবে। Sub-bot owner শুধু নিজের Bot-এর group-এ পাঠাইতে পারবে।',
    reports: 'Report List: group-এ কেউ খারাপ message-এ reply দিয়া .report লিখলে এখানে card আসবে — কে, কি লিখছে, কোন group, time সহ। Card-এর button-এ Delete/Warn (3 বার হইলে auto kick)/Kick/Ignore — group-এ যাওয়া লাগবে না। Sub-bot-এর report শুধু sub-owner-এর কাছেই যাবে।',
    postsajano: 'Post Sajano: এলোমেলো লেখা পাঠাইলেই সুন্দর post সাজাইয়া Preview দেখাইবো — link/number বদলাবে না। Approve করলে group select কইরা post পাঠানো যাবে। WhatsApp-এও .sajano <লেখা>, তারপর .sajano ok/cancel। Sub-bot owner শুধু নিজের Bot-এর group-এ পাঠাইতে পারবে।',
    logdoctor: 'Log Doctor: error-এর লেখা পাঠাইলেই সহজ বাংলায় বলবে কি হইছে, কত serious, কি করবা। Main Bot-এ Recent Log button-ও আছে। WhatsApp-এও .logdoctor <error>। Sub-bot-এ শুধু error লেখা দিয়া check (main-এর log দেখা যাবে না)।',
    srvstatus: 'Server Live Status + Down Alert: নিজের server add করো (নাম + link বা host:port), Monitor ON/OFF, এখনই Check, Delete — সব button-এ। Server down হইলে Telegram alert আসবে, আবার up হইলেও জানাইবো। Group Notice ON কইরা group select করলে ওই WhatsApp group-এও down/up notice যাবে। WhatsApp-এও .serverstatus / .serverstatus check। Sub-bot owner-এর server list আলাদা, শুধু নিজেরটাই।',
    learn: 'ভুল থেকে শেখে: Bot ভুল reply দিলে WhatsApp-এ ওই reply-তে ❌ reaction দাও — bot সঠিকটা জিগাইবো, লিখে দিলেই মনে রাখবে, পরেরবার একই প্রশ্নে সঠিকটাই যাবে। এখানে শেখানো list, নতুন শেখানো (প্রশ্ন + উত্তর), Delete। WhatsApp-এও ভুল reply-তে reply দিয়া .learn <সঠিক উত্তর>, .learn list। শুধু Bot Owner/sub-owner/Sudo শেখাইতে পারবে।',
    errdoctor: 'Screenshot Error Doctor: error-এর screenshot এই chat-এ পাঠাইলেই সমস্যা কি, কেন হইছে, কোন ৩টা setting check করবা — বাংলায় বইলা দিবে। ON/OFF toggle-ও আছে। WhatsApp-এ screenshot-এ reply দিয়া .errdoctor লিখলেও চলবে।',
    giveaway: 'WhatsApp group Giveaway control: group select (serial) করে Prize, সময় (minute) আর Winner সংখ্যা (1, 2, 3...) দিয়ে Start, Join List দেখা, Winner সংখ্যা বদলানো, End/Winner announce আর Cancel — সব inline button-এ। Group-এ 🎁 Join option tap করলেই join হইবো — কোনো message/reply যাবে না, link-ও খুলবে না, admin-only group-এও সবাই join পারবে। সময় শেষে নিজেই random Winner announce করবে, Winner join-এর চাইতে বেশি হইলে সবাই Winner। Prize Vault: আগে text/link/file রাইখা Start-এ select, বা Prize select step-এই file পাঠাইলে Vault-এ add হইয়া select হইবো; winner private-এ পাইবো group-এ না, দেওয়া শেষে Vault file delete হইয়া যাইবো (fail হইলে থাকবো)। কে Join করলো group-এ hide, শুধু সংখ্যা — নাম শুধু Telegram Join List-এ। WhatsApp-এও .giveaway start <prize> [minute] [w<winner>] [p<vault>], .giveaway prize list/add/del, .giveaway winners <number>, .giveaway join/list/end/cancel। Sub-bot owner শুধু নিজের Bot-এর group-এ পারবে।',
    chanwa: 'Telegram channel-এর post auto WhatsApp group-এ post করে, channel post edit করলে WhatsApp post-ও edit হয়। ছবি বদলালে unofficial media edit try হয়, না হইলে পুরানো post-ই থাকবো (delete/new post না), শুধু caption/text edit হইবো। Post হইলে report আসে — কে post করছে আর কি post হইছে সহ। Channel select + group select + ON/OFF এখানে। 🔘 Button System: post-এ নির্দিষ্ট text থাকলে ওই text post-এর লেখা থেকে সরে নিচে button row-তে আসবে, tap করলে link খুলবে — entry Add/Edit text/Edit link/Delete/ON-OFF সব এখান থেকে customize করা যায়।',
    replyopts: 'Reply দেওয়ার সময় preset option-গুলো manage করা; নিজের custom option add/delete।',
    banlist: 'Bot থেকে ban করা user-দের list; unban-ও এখান থেকে।',
    anticall: 'কেউ WhatsApp call দিলে auto reject + message পাঠাবে কিনা ON/OFF।',
    mode: 'Group/Inbox public-private mode: private হলে normal user bot-এর response পাবে না।',
    toggles: 'সব feature ON/OFF এক জায়গায়: anticall, autoread, autotyping, chatbot, inboxchatbot (Inbox Chatbot আলাদা — OFF করলে inbox AI reply বন্ধ, Group Chatbot চলবে), antilink সহ।',
    owner: 'Owner/Sudo manage, lockdown, block/unblock, session cleanup সহ owner control।',
    tools: 'Health, error log, storage cleanup, session info, env check, stats সহ system tools।',
    backup: 'Normal Backup (data/settings, session ছাড়া) বা Full Backup (session সহ, encrypted) — file Telegram-এ আসবে।',
    restore: 'Backup file দিয়ে data/session restore। সব format চলবে: .bin (key লাগবে) / .json.gz / .json / .gz / .zip। আগে safety backup নেওয়া হয়।',
    pair: 'WhatsApp number type করে pairing code নাও; code WhatsApp Linked Devices-এ দিলে bot connect হবে।',
    pairmode: 'Pairing Mode select: Web/Android। Default Web — নতুন Bot Web mode-এ pair হবে। চাইলে Android select করা যাবে, choice save থাকবে। Mode বদলালে পরের pairing/re-pair থেকে কাজ করবে, connected session ভাঙবে না। Android mode-এ view-once media পাওয়া যায়। নিজের Bot-এর mode user নিজেই বদলাতে পারবে।',
    subbots: 'Extra WhatsApp number-এর bot add/manage: status, ON/Silent/Full OFF, restart, rename, remove। Slot limit RAM অনুযায়ী বাড়বে/কমবে (fixed cap নাই) — Status/Sub-Bots screen-এ কয়টা slot use, কয়টা খালি, মোট কয়টা পারবে দেখা যাবে। RAM কমলে existing Bot বন্ধ হবে না, শুধু নতুন add বন্ধ।',
    mainlogout: 'Main Bot Logout (শুধু Bot Owner): WhatsApp session শেষ হয়ে যাবে, আবার pairing লাগবে। Full OFF/Silent ON-এ session থাকে — Logout-এ থাকে না। Confirm screen-এ আগে Normal/Full Backup নেওয়ার option-ও আছে।',
    sublogout: 'Sub-Bot Logout: user শুধু নিজের Bot, Bot Owner যেকোনো Sub-Bot logout করতে পারবে। Session শেষ হয়ে যাবে, আবার pairing লাগবে। Full OFF/Silent ON-এ session থাকে — Logout-এ থাকে না। Confirm screen-এ আগে Backup নেওয়ার option-ও আছে।',
    mainpower: 'Main Bot-এর 3 mode: 🟢 ON normal, 🔇 Silent ON (normal user/sudo-র জন্য complete silence, কিন্তু Bot Owner নিজের command use করতে পারবে), 🔴 Full OFF (socket বন্ধ, session preserve)।',
    restart: 'Bot fast restart করে, session থাকে, re-pair লাগে না।',
    update: 'GitHub থেকে latest code এনে update + auto restart। Session/data/settings preserve থাকে।',
    'x:daily': 'প্রতিদিন নির্দিষ্ট সময়ে bot-এর daily report Telegram-এ পাঠাবে কিনা + time set।',
    ownerlist: 'Bot Owner list দেখা।', addowner: 'WhatsApp number দিয়ে নতুন Owner add।',
    delowner: 'Owner list থেকে remove।', sudolist: 'Sudo user list দেখা।',
    addsudo: 'Sudo add করা (limited owner power)।', delsudo: 'Sudo remove করা।',
    payments: 'Payment Screenshot Verify: payment screenshot এই chat-এ পাঠাইলেই amount/TrxID পড়বে, format ঠিক আছে কিনা আর পুরানো screenshot/TrxID আবার আসছে কিনা (duplicate) check কইরা card দিবে — Approve/Reject তুমিই চাপবা, bot নিজে confirm করবে না। WhatsApp-এ screenshot-এ reply দিয়া .payverify-ও চলবে। Sub-bot-এর payment শুধু sub-owner-এর কাছে যাবে।',
    custnotes: 'Customer Note & Tag: customer-এর private note save রাখো (Add tap কইরা number + note, বা WhatsApp-এ customer-এর message-এ reply দিয়া .note <লেখা>) — পরেরবার ওই customer message দিলেই Telegram-এ note card আসবে। List থাইকা Delete-ও করা যাবে। Note শুধু তোমার কাছেই থাকবে, customer দেখবে না।',
    shop: 'Catalog / Order Book / Invoice: Catalog Item-এ ধাপে ধাপে নাম → দাম → Time (কয় মাস/দিন/ঘণ্টা/মিনিট) → details দিয়া item add/edit/OFF/delete (দাম তুমিই fix করবা), Trigger Word-এ কোন লেখা লিখলে catalog আসবে সেটা add/edit/delete — buyer paid file / bypass file লিখলেই .catalog ছাড়াই catalog দেখবে, number বললেই Order Pending হইয়া এখানে card আসবে। Payment নিয়মে number set করলে order card-এ 📋 Copy Number button সহ যাবে, buyer proof screenshot দিলে Pending check card proof সহ এখানে আসবে। Order Book-এ Paid চাপলেই buyer-এর কাছে Invoice card, তারপর Delivery file/media/text/link পাঠাইতে পারবা বা Skip চাপলেই কিছু না দিয়া Delivered; item-এ Delivery আগেই set থাকলে Paid-এই auto যাবে। Cancel-ও button-এ। WhatsApp-এ .catalog/.order/.invoice-ও চলবে। Sub-bot-এর catalog/order শুধু sub-owner-এর।',
    shadowadmin: 'Shadow Admin: নতুন Admin-কে Shadow list-এ রাখলে ওর kick/delete সরাসরি হবে না — আগে তোমার Telegram-এ approval card আসবে, Approve করলেই কাজটা হবে। Add/Remove এখান থাইকা, WhatsApp-এ .shadowadmin add/del/list-ও চলবে। শিখে গেলে Remove কইরা full ক্ষমতা দাও।',
    tempadmin: 'Temporary Admin — শুধু Bot admin (group admin না), সময় মনমতো fix (30m/3h/1d/7d), মেয়াদ শেষে auto remove + alert। Add tap করে number + সময় দাও, list থেকে Remove। WhatsApp-এ .tempadmin add/del/list দিয়াও হবে।',
    lockdown: 'Emergency lockdown: owner ছাড়া সবার command বন্ধ / unlock।',
    block: 'WhatsApp number block করা।', unblock: 'Block করা number unblock।',
    clearsession: '⚠️ Session cleanup — সাবধানে, pairing লাগতে পারে।',
    gactpick: 'Group activate/leave control।', cleantmp: 'Temp file cleanup করে storage খালি করে।',
    cleartakeover: 'Takeover/manual mode clear করে AI আবার চালু।',
    tgadmins: 'Bot Admin (Main+Sub সব control) list।', tgadminadd: 'Telegram ID দিয়ে Bot Admin add।',
    tgadmindel: 'Bot Admin remove।', subadmins: 'Sub-Bot Admin (সব sub-bot) list।',
    subadminadd: 'Sub-Bot Admin add।', subadmindelglobal: 'Sub-Bot Admin remove।',
    subowners: 'প্রতি sub-bot-এর owner list।',
    wagroups: 'Group list থেকে group select করে group control (member, setting, toggle)।',
    'wa:sendpick': 'Chat select করে message পাঠানো।',
    'wa:status': 'WhatsApp status post করা (text/photo/video)।',
    'wa:profilename': 'WhatsApp profile name change।', 'wa:profileabout': 'WhatsApp profile about change।',
    'x:fun': 'Fun command-গুলো button দিয়ে চালানো: joke, shayari, quiz, hangman সহ।',
    'x:downloader': 'Link দিলে video/audio download করে পাঠায়।',
    'x:lyrics': 'গানের নাম দিলে lyrics দেয়।',
    help: 'এই Help screen: সব command কিভাবে কাজ করে, category অনুযায়ী।',
    backup_normal: 'Normal Backup: data/settings (session ছাড়া) file Telegram-এ আসবে। Daily auto backup-ও এই normal-টাই হয়। Automatic backup file (update / re-pair / pairing mode change / restore safety) দিনে একবারই আসবে; রাত 12:00 AM-এর Daily auto backup আগে backup হইলেও সবসময় আসবে — Manual Backup button চাপলেও সবসময় আসবে।',
    backup_full: 'Full Backup: main + sub-bot session সহ সব data, encrypted file Telegram-এ আসবে। Restore-এ re-pair লাগবে না।',
    mybackup: 'Normal user নিজের Bot-এর backup/restore: Normal (settings/data) বা Full (session সহ encrypted)। Restore-এ সব format চলবে: .bin (key লাগবে) / .json.gz / .json / .gz / .zip, safety backup নিয়ে শুধু নিজের Bot-এই ফিরবে। অন্য কারো backup restore হবে না।',
    'mainpower:on': 'Main Bot normal ON করে — connected + সব command-এ response।',
    'mainpower:silent': 'Silent ON: normal user/sudo-র জন্য complete silence, কিন্তু Bot Owner WhatsApp-এ নিজের command use করতে পারবে। Telegram থেকে ON করলেই normal।',
    'mainpower:off': 'Full OFF: socket পুরোপুরি বন্ধ, session preserve। ON করলেই re-pair ছাড়া reconnect।',
    mode_group: 'Group Mode Public/Private toggle। Private হলে group-এ normal user response পাবে না।',
    mode_inbox: 'Inbox Mode Public/Private toggle। Private হলে inbox-এ normal user response পাবে না।',
    gtoggles: 'Group select করে ওই group-এর toggle: Welcome, Goodbye, Antilink, Antitag, Antibadword, Chatbot, Antibot, Anti-Spam ON/OFF।',
    'subcat:list': 'Sub-Bot list + status; একটা select করলে তার Status/Restart/Rename/ON-Silent-OFF/Full Control button আসবে।',
    subadd: 'নতুন Sub-Bot add: WhatsApp number type করলে pairing code আসবে, code দিলে connect হবে।',
    'subcat:remove': 'Sub-Bot remove — session delete হবে, আবার pair করতে হবে।',
    sublimitmenu: 'Per-user Sub-Bot limit: global default + নির্দিষ্ট user-এর limit বাড়ানো/কমানো। শুধু Bot Owner।',
    'tg:anticall': 'WhatsApp call আসলে auto reject + message ON/OFF।',
    'tg:callblock': 'Call blocker ON/OFF।',
    'tg:pmblocker': 'Private message blocker ON/OFF।',
    'tg:antidelete': 'Delete করা message ধরে notice পাঠানো ON/OFF।',
    'tg:antiedit': 'Anti-Edit ON/OFF: কেউ message edit করলে আগের text + নতুন text report Telegram-এ আসবে। WhatsApp-এ .antiedit on/off।',
    'tg:antieditgroup': 'Anti-Edit Group Report ON/OFF: ON থাকলে edit report group-এও যাবে, OFF থাকলে শুধু Telegram-এ। WhatsApp-এ .antiedit group on/off।',
    'tg:autoread': 'Message auto read (blue tick) ON/OFF।',
    'tg:autotyping': 'Reply-এর আগে typing... দেখানো ON/OFF।',
    'tg:autostatus': 'Status auto দেখা ON/OFF।',
    'tg:chatbot': 'Chatbot (AI Reply) global ON/OFF। Default অবস্থায় ON থাকে; নিজে OFF করলে restart/update-এর পরেও OFF-ই থাকবে। OFF থাকলে inbox/group কোথাও AI reply যাবে না; ON থাকলে Inbox Mode public থাকলে inbox-এ, group-এ wake word/mention/reply-তে AI reply যাবে।',
    'tg:human': 'Human mode: chatbot মানুষের মতো reply দিবে কিনা ON/OFF।',
    'tg:guard': 'Anti-abuse guard ON/OFF।',
    'tg:owneralert': 'Owner alert notice ON/OFF।',
};

const detailFor = (label, action) =>
    TG_DETAILS[action] || TG_DETAILS[String(action || '').split(':').slice(0, 2).join(':')]
    || `${label.replace(/^[^\w]+/, '')} — এই button tap করলেই screen খুলবে, সেখান থেকে button দিয়েই কাজ হবে (type লাগবে না, যেখানে দরকার সেখানে bot নিজেই চাইবে)।`;

// Help tree (Msk 2026-12-14 16:44): bot-e ekhon inline button
// jvabe sajano ache thik sei structure — Main Menu category ->
// sei button-e dhukle vitore kon kon button/screen, prottekta
// kivabe kaj kore. Node: {title, items:[[label, action, children?]]}
// children = oi button tap korle je screen khule tar category list.
function buildNode(node, isOwner, pathTitles) {
    const items = [];
    for (const [label, action, children, workText] of node.items || []) {
        if (!isOwner && isOwnerOnlyAction(action)) continue; // owner button + tar vitorer sob admin dekhbe na
        const disp = t => String(t).replace(/(\d+)ta button/g, '$1টি button');
        const path = [...pathTitles, label].map(disp)
            .filter((t, i, a) => i === 0 || t.replace(/ \(\d+টি button\)$/, '') !== a[i - 1].replace(/ \(\d+টি button\)$/, ''))
            .join(' > ');
        // Children age filter kore banao — admin-er Help-e category-r
        // vitorer list diyeo owner button-er nam leak hobe na.
        const builtChildren = (children || [])
            .map(c => buildNode(c, isOwner, [...pathTitles, label, c.title]))
            .filter(c => c.items.length);
        const inside = builtChildren.flatMap(c => c.items.map(i => i.name));
        const item = {
            name: disp(label), action, path,
            work: workText || TG_DETAILS[action] || (inside.length
                ? `Tap করলে ভিতরে পাবা: ${inside.join(', ')}.`
                : detailFor(label, action)),
            use: path,
            who: isOwnerOnlyAction(action) ? 'শুধু Bot Owner' : 'Bot Owner / Bot Admin',
            example: path,
            children: builtChildren,
        };
        items.push(item);
    }
    return { title: node.title, items };
}
function telegramTree(tgCats, isOwner = true) {
    return (tgCats || [])
        .filter(cat => isOwner || !/Owner Commands/.test(cat.title))
        .map(cat => buildNode(cat, isOwner, [cat.title]))
        .filter(cat => cat.items.length);
}
// Flattened leaf sections (coverage/count compat): path title shoho.
function flattenTree(tree, out = []) {
    for (const node of tree) {
        out.push({ id: node.title, title: node.title, items: node.items });
        for (const it of node.items) if (it.children?.length) flattenTree(it.children, out);
    }
    return out;
}
function telegramCategories(tgCats, isOwner = true) {
    return flattenTree(telegramTree(tgCats, isOwner));
}
const countItems = (tree) => tree.reduce((n, node) =>
    n + node.items.length + node.items.reduce((m, it) => m + countItems(it.children || []), 0), 0);

// Normal user (guest/sub): nijer bot-er asol button structure-i —
// prothom screen -> আমার Bot Control -> Status & Manage. Admin/
// owner/Main-Sub kichui nai.
function normalUserTree() {
    const item = (name, work, path, children) => ({
        name, work, path, use: path, example: path,
        who: 'তুমি (নিজের Bot-এর মালিক)', children: children || [],
    });
    const P = 'আমার Bot Control';
    return [{
        title: '🏠 First Screen',
        items: [
            item('➕ আমার Bot add করো', 'নিজের WhatsApp number দিয়ে নিজের Bot pair করা — Bot-টা তোমার Telegram ID-তেই bind হবে, শুধু তুমিই দেখতে/control করতে পারবা। Button tap করে number type করো, text pairing code পাবা (QR না)। WhatsApp > Linked Devices > Link with phone number-এ code দাও। Edit Number দিয়ে number বদলানো যায়, Resend 30 second পর কাজ করে। Default limit 1টা Bot; জায়গা খালি না থাকলে pair হবে না।', 'First Screen > ➕ আমার Bot add করো'),
            item('.pair (WhatsApp)', 'WhatsApp group/inbox-এ .pair দিলে ধাপে ধাপে: number লিখো → pairing code ওই chat-এই আসবে (group-এ বললে group-এ) 📋 Copy Code (tap-এ copy) / Resend (30 second পর) / Number Change / Cancel button সহ → connect হইলে শেষে TG ID চাইবে, Skip করা যাবে, TG ID বাইর করো button-এ tap করলে সরাসরি এই control bot খুলবে আর তোমার TG ID card আসবে (ID tap/copy button-এ copy)। @username দিলেও ID বাইর করার try হবে। Bind হইলে Telegram থাইকা নিজের Bot control। পরে bind: .pair bind <TG ID>। Bot Owner-এর .pair <number> / .subbot আগের মতোই private chat-এ। System command (.update, .restart, global .backup ইত্যাদি) sub-bot-এ চলবে না — শুধু main Bot-এ Bot Owner use করতে পারবে। তুমি শুধু নিজের Bot-এর feature command use করতে পারবা, আর নিজের Bot-এর জন্য আলাদা Sudo add করতে পারবা (.sudo add/del/list বা 14. 🛡️ আমার Bot Sudo button) — ওই Sudo শুধু তোমার Bot-এই চলবে, main/অন্য Bot-এ না, system command-ও পাবে না।', 'WhatsApp private chat > .pair <number>'),
            item('🤖 আমার Bot List', 'তোমার add করা Bot-গুলো দেখা + select করে control।', 'First Screen > 🤖 আমার Bot List'),
            item('🎛️ আমার Bot Control', 'Tap করলে তোমার Bot-এর control screen খুলবে — ভিতরে নিচের button-গুলো পাবা।', 'First Screen > 🎛️ আমার Bot Control', [{
                title: '🎛️ আমার Bot Control Screen',
                items: [
                    item('1. 📊 Status & Manage', 'Bot connected কিনা, mode, RAM — সব status। Tap করলে ভিতরে ON/Silent/OFF, Restart, Rename button পাবা।', `${P} > 1. 📊 Status & Manage`, [{
                        title: '📊 Status & Manage Screen',
                        items: [
                            item('⏻ ON / Silent / Full OFF', '🟢 ON = normal। 🔇 Silent ON = normal user/sudo-র জন্য complete silence, কিন্তু তুমি (Bot-এর মালিক) নিজের command use করতে পারবা। 🔴 Full OFF = পুরোপুরি বন্ধ, session থাকবে, ON করলেই re-pair ছাড়া reconnect। Silent/Full OFF থেকে normal করতে এখান থেকেই ON চাপ দাও।', `${P} > Status & Manage > ⏻ ON / Silent / Full OFF`),
                            item('🔁 Restart / Reconnect', 'Bot reconnect করে, session থাকে, re-pair লাগে না।', `${P} > Status & Manage > 🔁 Restart / Reconnect`),
                            item('✏️ Rename / Edit', 'তোমার Bot-এর নাম change করা। Rename tap করে নতুন নাম type করো।', `${P} > Status & Manage > ✏️ Rename / Edit`),
                            item('🚪 Logout', 'তোমার Bot Logout: WhatsApp session শেষ হয়ে যাবে, আবার চালু করতে নতুন করে pairing করতে হবে। Full OFF / Silent ON-এ session থাকে, ON করলেই re-pair ছাড়া reconnect হয় — Logout-এ তা হবে না। Confirm screen-এ আগে Backup নেওয়ার option-ও পাবা। শুধু তোমার নিজের Bot-ই logout হবে, অন্য কারোটা না।', `${P} > Status & Manage > 🚪 Logout`),
                        ],
                    }]),
                    item('2. 📥 Inbox / Chats', 'তোমার Bot-এর WhatsApp inbox chat list; tap করে message দেখা + reply (text/media/voice) পাঠানো যায়। শুধু তোমার Bot-এর chat-ই দেখবা, অন্য Bot-এর না।', `${P} > 2. 📥 Inbox / Chats`),
                    item('3. 👥 Groups', 'তোমার Bot যে group-এ আছে তার list + group control। Group select করে control করো।', `${P} > 3. 👥 Groups`),
                    item('4. 📱 WA Control', 'Group control, message পাঠানো, profile/status, presence।', `${P} > 4. 📱 WA Control`),
                    item('5. 📢 Broadcast / Send', 'Select করা group/chat-এ একসাথে message পাঠানো। Chat select + message দাও, confirm করো।', `${P} > 5. 📢 Broadcast / Send`),
                    item('6. 👤 Profile & Status', 'WhatsApp profile name/about change, status post।', `${P} > 6. 👤 Profile & Status`),
                    item('7. ⚙️ Toggles', 'তোমার Bot-এর ON/OFF setting: Anticall, PM Blocker, Chatbot (AI Reply), Antidelete, Anti-Edit (+ Group Report), Autoread, Autotyping, Autostatus + Group Toggles (welcome/antilink/chatbot ইত্যাদি প্রতি group-এ)। WhatsApp group-এ নতুন ৫টা feature: .duplicate on/off/set delete|warn (একই post দুইবার যাবে না), .antispam on/off/set/slow (flood ঠেকানো + slowmode), .watermark on/off/set/color/position/size/opacity/channel (ছবিতে watermark, default উপরে ডান পাশে, color নাম/hex, position 4 corner+center), .poll create/vote/result/end, .giveaway start/join/list/winners/end/cancel (multi-input command খালি দিলে WhatsApp-এ ধাপে ধাপে জিজ্ঞেস করবে: .poll create → Question → Option একটা একটা → Done; পুরানো এক-লাইন format-ও চলবে) (Telegram control-এ 🎁 Giveaway থাইকাও start/list/end/cancel + Winner সংখ্যা) — setting Group Admin/Owner, vote/join সবাই, শুধু নিজের Bot-এর group-এই কাজ করবে। Tap করলেই ON/OFF বদলাবে, শুধু তোমার Bot-এই কাজ করবে।', `${P} > 7. ⚙️ Toggles`),
                    item('8. 🔐 Mode', 'তোমার Bot-এর Group Mode + Inbox Mode Public/Private। Private হলে normal user তোমার Bot-এর response পাবে না। শুধু তোমার Bot-এর mode-ই বদলাবে।', `${P} > 8. 🔐 Mode`),
                    item('9. ✨ Extra Tools', 'Chat/group tool, automation (scheduled message, auto-reply, reminder, AFK), AI & fun tool — সব তোমার নিজের Bot দিয়ে চলবে।', `${P} > 9. ✨ Extra Tools`),
                    item('10. 🎉 Fun / Tools', 'Joke, shayari, quiz, lyrics, downloader সহ fun/tool button দিয়ে চালানো।', `${P} > 10. 🎉 Fun / Tools`),
                    item('11. 🏓 Ping', 'Bot কত fast response করে check।', `${P} > 11. 🏓 Ping`),
                    item('12. 💾 আমার Bot Backup / Restore', 'Tap করলে ভিতরে: 1. Normal Backup (settings/data, session ছাড়া), 2. Full Backup (session সহ encrypted — restore-এ re-pair লাগবে না), 3. Restore (backup file দাও — .bin / .json.gz / .json / .gz / .zip সব format চলবে, .bin হলে key লাগবে — তারপর Confirm করো)। Bot pair/connect না থাকলেও /restore type করে restore হবে — Full হলে session সহ connect, Normal হলে pair করতে হবে। File encrypted আসবে, key আলাদা save রাখো। শুধু তোমার নিজের Bot-এর backup — অন্য কারোটা restore হবে না। Restore-এর আগে safety backup নেওয়া হয়।', `${P} > 12. 💾 আমার Bot Backup / Restore`),
                    item('13. 📱 Pairing Mode', 'তোমার Bot-এর Pairing Mode: Web (Default) / Android। চাইলে Android বদলানো যাবে, choice save থাকবে। Android-এ view-once media আসবে, Web-এ আসবে না। Mode বদলালে পরের pairing/re-pair থেকে কাজ করবে — connected থাকলে session ভাঙবে না। এখনই নতুন করে pair করতে চাইলে ভিতরে Re-pair Now আছে। শুধু নিজের Bot-এর mode-ই বদলাতে পারবা।', `${P} > 13. 📱 Pairing Mode`),
                    item('🤖 AI Reply Notice', 'তোমার Bot inbox/group-এ AI auto-reply দিলে সেই reply এখানে Telegram-এ card হিসেবে আসবে — কোন group/inbox, কার message-এর reply, AI কী reply দিলো, time সহ। Silent ON / Full OFF থাকলে AI reply-ও হবে না, notice-ও আসবে না।', `${P} > 🤖 AI Reply Notice`),
                    item('15. 🎁 Giveaway', 'তোমার Bot-এর group-এ Giveaway: group select করে Prize, সময় আর Winner সংখ্যা (1, 2, 3...) দিয়ে Start, Join List, Winner সংখ্যা বদলানো, End/Winner আর Cancel। Group-এ Join button tap করলেই join হইবো, link খুলবে না। শুধু তোমার Bot-এর group-এই চলবে।', `${P} > 15. 🎁 Giveaway`),
                    item('16. 📱 APK Downloader', 'APK-র নাম লিখলেই খুঁইজা নাম/version/size দেখাইবো, group select করলেই APK file তোমার Bot-এর ওই WhatsApp group-এ যাবে। বড় file হইলেও file-ই যাবে, link না, mod/অজানা হইলে warning দেখাইবো। WhatsApp-এ .apk <নাম> লিখলেও আসবে। শুধু তোমার Bot-এর group-এই পাঠাইতে পারবা।', `${P} > 16. 📱 APK Downloader`),
                    item('17. 🚨 Report List', 'তোমার Bot-এর group-এ কেউ খারাপ message-এ reply দিয়া .report লিখলে card এখানে আসবে — Delete/Warn/Kick/Ignore button সহ। শুধু তোমার Bot-এর report-ই তুমি পাবা।', `${P} > 17. 🚨 Report List`),
                    item('19. ✨ Post Sajano', 'এলোমেলো লেখা পাঠাইলেই সুন্দর post Preview — link/number বদলাবে না, Approve কইরা তোমার Bot-এর group-এ পাঠাও। WhatsApp-এ .sajano-ও চলবে।', `${P} > 19. ✨ Post Sajano`),
                    item('20. 🩺 Log Doctor', 'Error-এর লেখা পাঠাইলেই সহজ বাংলায় কি হইছে, কত serious, কি করবা। WhatsApp-এ .logdoctor-ও চলবে।', `${P} > 20. 🩺 Log Doctor`),
                    item('21. 🖥️ Server Status', 'নিজের server add কইরা Monitor ON রাখো — down/up হইলে Telegram alert, চাইলে তোমার Bot-এর group-এও notice। WhatsApp-এ .serverstatus চলবে।', `${P} > 21. 🖥️ Server Status`),
                    item('22. 🧠 ভুল থেকে শেখে', 'Bot ভুল reply দিলে ❌ reaction দিয়া সঠিকটা শেখাও — মনে রাখবে। এখানে list/শেখানো/Delete।', `${P} > 22. 🧠 ভুল থেকে শেখে`),
                    item('18. 🩺 Error Doctor', 'Error screenshot পাঠাইলেই সমস্যা + কোন ৩টা setting check করবা বইলা দিবে। WhatsApp-এ .errdoctor-ও চলবে।', `${P} > 18. 🩺 Error Doctor`),
                    item('14. 🛡️ আমার Bot Sudo', 'তোমার Bot-এর আলাদা Sudo list: Add Sudo tap করে WhatsApp number/LID দাও, list থেকে Remove-ও করা যাবে। WhatsApp-এ .sudo add <number/@mention/reply> / .sudo del / .sudo list দিয়াও হবে। এই Sudo শুধু তোমার Bot-এই privilege পাবে — main Bot বা অন্য কারো Bot-এ না, আর .update-এর মতো system command Sudo দিয়াও চলবে না। অন্য Bot-এর Sudo list-এ তুমি হাত দিতে পারবা না।', `${P} > 14. 🛡️ আমার Bot Sudo`),
                    item('24. 💳 Payment Verify', 'Payment screenshot পাঠাইলেই amount/TrxID format+duplicate check, Approve/Reject তুমিই। WhatsApp-এ .payverify চলবে।', `${P} > 24. 💳 Payment Verify`),
                    item('25. 📝 Customer Note', 'Customer-এর private note — message দিলেই Telegram card। WhatsApp-এ .note চলবে।', `${P} > 25. 📝 Customer Note`),
                    item('26. 👤 Shadow Admin', 'নতুন Admin-এর kick/delete আগে তোমার approval। WhatsApp-এ .shadowadmin চলবে।', `${P} > 26. 👤 Shadow Admin`),
                    item('27. 🛒 Catalog / Order', 'নিজের Bot-এর Catalog item/dam fix, trigger word add/edit/delete (paid/bypass file লিখলেই catalog), payment number Copy সহ order, proof দিলে Pending check, Paid-এ Invoice + Delivery (file/text/link/Skip, preset auto)। শুধু তোমার Bot-এর order-ই দেখবা।', `${P} > 27. 🛒 Catalog / Order`),
                    item('23. ⏳ Temporary Admin', 'তোমার Bot-এর Temporary Admin: Add tap করে number + সময় (30m/3h/1d/7d, মনমতো) দাও, list থেকে Remove। শুধু Bot admin — group admin না, শুধু তোমার Bot-এই চলবে, system command চলবে না। মেয়াদ শেষে auto remove + alert আসবে। WhatsApp-এ .tempadmin add <number/@mention/reply> <সময়> / del / list দিয়াও হবে।', `${P} > 23. ⏳ Temporary Admin`),
                ],
            }]),
            item('❓ Help', 'সব button কিভাবে কাজ করে — category tap করলেই ⌄ dropdown-এ সব details, scroll করেই দেখা যাবে। /help type করলেও হবে।', 'First Screen > ❓ Help'),
        ],
    }];
}
function normalUserCategories() { return flattenTree(normalUserTree()); }

function helpTree(role, tgCats) {
    if (role === 'owner' || role === 'main') return telegramTree(tgCats, true);
    if (role === 'admin') return telegramTree(tgCats, false);
    if (role === 'subadmin') return [...normalUserTree(), {
        title: '📣 Telegram Broadcast',
        items: [{
            name: '📣 Telegram Users Broadcast',
            work: 'Bot start করা সব Telegram user-কে একসাথে message পাঠায় — text ba photo/video/file/voice + caption। আগে preview + confirm, তারপর progress সহ success/fail/blocked count; blocked user পরের বার skip হবে। Sub-Bot Admin হিসেবে তুমি পারবা শুধু Owner-এর Admin Broadcast toggle ON থাকলে (default ON)।',
            path: 'Broadcast > 📣 Telegram Users Broadcast', use: 'Broadcast > 📣 Telegram Users Broadcast',
            example: 'Broadcast > 📣 Telegram Users Broadcast', who: 'Bot Owner / Bot Admin / Sub-Bot Admin (toggle ON থাকলে)', children: [],
        }],
    }];
    return normalUserTree();
}
function helpCategories(role, tgCats) { return flattenTree(helpTree(role, tgCats)); }
function helpCounts(role, tgCats) {
    const tree = helpTree(role, tgCats);
    const cats = flattenTree(tree);
    return { categories: cats.length, items: countItems(tree), cats, tree };
}

// Text Help, button structure onujayi (Msk 16:44): category ->
// button -> tap korle vitore ki paba, prottektar details.
// Barati kotha/filler nai. Plain fallback/coverage text (UI-te
// page nav nai — category dropdown/scroll, Next/Prev bad).
function renderTree(tree) {
    const blocks = [];
    const walk = (nodes, prefix, depth) => {
        nodes.forEach((node, ni) => {
            const num = prefix ? `${prefix}.${ni + 1}` : `${ni + 1}`;
            const indent = '  '.repeat(depth);
            blocks.push({ header: true, text: `${indent}${num}. ${String(node.title).replace(/(\d+)ta button/g, '$1টি button')} (${node.items.length}টি button) — tap করলে ভিতরে:` });
            node.items.forEach((it, ii) => {
                const inum = `${num}.${ii + 1}`;
                const lines = [
                    `${indent}  ${inum} ${it.name}`,
                    `${indent}  • কী কাজ করে: ${it.work}`,
                    `${indent}  • কিভাবে যাবা: ${it.path}`,
                    `${indent}  • কে পারবে: ${it.who}`,
                ];
                if (it.children?.length)
                    lines.push(`${indent}  • এই button-এ tap করলে ভিতরে পাবা:`);
                blocks.push({ text: lines.join('\n') });
                if (it.children?.length) walk(it.children, inum, depth + 2);
            });
        });
    };
    walk(tree, '', 0);
    return blocks;
}
function helpPages(role, tgCats, budget = 3200) {
    const tree = helpTree(role, tgCats);
    const total = countItems(tree);
    const raw = renderTree(tree);
    // Header porer item-er sathe jora, page-er sheshe eka porbe na.
    const blocks = [];
    for (let i = 0; i < raw.length; i++) {
        if (raw[i].header && raw[i + 1]) { blocks.push(raw[i].text + '\n' + raw[i + 1].text); i++; }
        else blocks.push(raw[i].text);
    }
    const pages = [];
    let cur = [], len = 0;
    for (const b of blocks) {
        if (cur.length && len + b.length > budget) { pages.push(cur); cur = []; len = 0; }
        cur.push(b); len += b.length + 2;
    }
    if (cur.length) pages.push(cur);
    return pages.map((lines, i) => [
        `❓ Help — কোন Button-এ Tap করলে কী হবে (${i + 1}/${pages.length})`,
        `• মোট: ${total}টি button/command`,
        ...lines,
    ].join('\n'));
}
// TelebotCreator-style rich Help (Msk video 2026-12-16): category
// heading + prottek item ⌄ dropdown row, click-e expand; details
// name group = ekta khulle baki auto bondho (accordion). Plain
// helpPages() plain fallback/coverage hishebe thaklo.
const escHtml = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function itemRichHtml(it, depth = 0, withKids = true) {
    // Ghor/table sajano (Msk screenshot 2026-12-16): EN/BN milaiya
    // label ghor + details ghor — Work/Path/Who.
    const rows = [
        ['Work — কী কাজ করে', it.work],
        ['Path — কিভাবে যাবা', it.path],
        ['Who — কে পারবে', it.who],
    ].map(([k, v]) => `<tr><td>${escHtml(k)}</td><td>${escHtml(v)}</td></tr>`);
    const kids = !withKids ? '' : (it.children || []).flatMap(c => [
        `<h4>${escHtml(c.title)}</h4>`,
        ...c.items.map(k => itemRichHtml(k, depth + 1)),
    ]).join('');
    return `<details name="mahiru-help${depth ? '-sub' : ''}"><summary>⌄ ${escHtml(it.name)}</summary><table bordered striped compact>${rows.join('')}</table>${kids}</details>`;
}
function helpRichPages(role, tgCats, budget = 14000) {
    const tree = helpTree(role, tgCats);
    const total = countItems(tree);
    // Category heading + item dropdown blocks, page budget-e sajano.
    const blocks = [];
    for (const node of tree) {
        blocks.push({ html: `<h3>${escHtml(node.title)}</h3>`, header: true, names: [] });
        for (const it of node.items)
            blocks.push({ html: itemRichHtml(it), names: [it.name] });
    }
    const pages = [];
    let cur = [], len = 0;
    for (const b of blocks) {
        if (cur.length && len + b.html.length > budget && !b.header) {
            pages.push(cur); cur = []; len = 0;
        }
        // Header page-er sheshe eka porbe na: porer item na dhukle
        // header-ta porer page-e jabe.
        if (b.header && cur.length && len + b.html.length > budget - 400) {
            pages.push(cur); cur = []; len = 0;
        }
        cur.push(b); len += b.html.length;
    }
    if (cur.length) pages.push(cur);
    return pages.map((bs, i) => ({
        html: `<h2>❓ Help — কোন Button-এ Tap করলে কী হবে (${i + 1}/${pages.length})</h2>`
            + `<p>• মোট: ${total}টি button/command</p>`
            + bs.map(b => b.html).join(''),
        copyText: bs.flatMap(b => b.names).join('\n').slice(0, 256),
    }));
}

// Help screen, Next/Prev chara (Msk 2026-12-16: "Next button
// thakbe nh", pura bad): root-e category button, category tap-e
// oi category-r sob item ⌄ dropdown row scroll-e (rich card,
// ekta khulle baki bondho). Rich message limit-e (sendRaw slice
// 30000) na dhukle shudhu tokhon vitore item/category button
// diye dhuke dropdown — page ultano nai, sob-i scroll/dropdown.
// path: index array, jora node/item: [] root, [ci] category node,
// [ci, ii] item, [ci, ii, ki] child node, ...
const HELP_RICH_BUDGET = 26000;
function helpScreen(role, tgCats, path = []) {
    const tree = helpTree(role, tgCats);
    const total = countItems(tree);
    const idx = (Array.isArray(path) ? path : []).map(Number)
        .filter(n => Number.isInteger(n) && n >= 0);
    // Path dhore node/item ber koro; vul path hole root.
    let node = null, item = null, valid = true;
    if (idx.length) {
        node = tree[idx[0]] || null;
        if (!node) valid = false;
        for (let d = 1; valid && d < idx.length; d++) {
            if (d % 2 === 1) { item = node.items[idx[d]] || null; if (!item) valid = false; }
            else { node = (item.children || [])[idx[d]] || null; item = null; if (!node) valid = false; }
        }
    }
    if (!valid) { node = null; item = null; idx.length = 0; }
    const head = (title) => `<h2>❓ Help — ${escHtml(title)}</h2><p>• মোট: ${total}টি button/command</p>`;
    const plainHead = (title) => `❓ Help — ${title}\n• মোট: ${total}টি button/command`;
    if (!idx.length) {
        // Root: category button list (Next/Prev nai).
        return {
            title: 'সব Category', total, path: [],
            html: head('কোন Button-এ Tap করলে কী হবে')
                + tree.map(n => `<h3>${escHtml(n.title)}</h3>`).join(''),
            text: [plainHead('কোন Button-এ Tap করলে কী হবে'),
                ...tree.map((n, i) => `${i + 1}. ${n.title}`)].join('\n'),
            buttons: tree.map((n, i) => ({ label: n.title, path: [i] })),
        };
    }
    if (item) {
        const full = head(item.name) + itemRichHtml(item);
        if (full.length <= HELP_RICH_BUDGET || !(item.children || []).length) {
            return {
                title: item.name, total, path: idx, html: full,
                text: [plainHead(item.name),
                    `• কী কাজ করে: ${String(item.work).slice(0, 900)}`,
                    `• কিভাবে যাবা: ${item.path}`, `• কে পারবে: ${item.who}`].join('\n'),
                buttons: [],
            };
        }
        // Boro item: nijer table + vitore category button.
        return {
            title: item.name, total, path: idx,
            html: head(item.name) + itemRichHtml(item, 0, false)
                + item.children.map(c => `<h3>${escHtml(c.title)}</h3>`).join(''),
            text: [plainHead(item.name),
                ...item.children.map((c, i) => `${i + 1}. ${c.title}`)].join('\n'),
            buttons: item.children.map((c, i) => ({ label: c.title, path: [...idx, i] })),
        };
    }
    // Node/category: sob item ⌄ dropdown scroll-e, dhukle.
    const full = head(node.title) + node.items.map(it => itemRichHtml(it)).join('');
    if (full.length <= HELP_RICH_BUDGET) {
        return {
            title: node.title, total, path: idx, html: full,
            text: [plainHead(node.title),
                ...node.items.map((it, i) => `${i + 1}. ${it.name}`)].join('\n'),
            buttons: [],
        };
    }
    return {
        title: node.title, total, path: idx,
        html: head(node.title) + node.items.map(it => `<h3>${escHtml(it.name)}</h3>`).join(''),
        text: [plainHead(node.title),
            ...node.items.map((it, i) => `${i + 1}. ${it.name}`)].join('\n'),
        buttons: node.items.map((it, i) => ({ label: it.name, path: [...idx, i] })),
    };
}
module.exports = { helpCategories, helpCounts, helpPages, helpRichPages, helpScreen, helpTree, TG_DETAILS, HELP_RICH_BUDGET };
