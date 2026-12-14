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
 */
const { isOwnerOnlyAction } = require('./telegramRoles');
const TG_DETAILS = {
    status: 'WhatsApp bot-er connection, mode, RAM/disk, uptime, group count — sob status ek screen-e.',
    details: 'Status-er-i bistarito screen.',
    ping: 'Bot koto fast response kore (ms) check kore.',
    logs: 'Recent error/warning log dekha jay, problem bujhte kaj kore.',
    health: 'Bot/hosting health check — connection, RAM, session thik ache kina.',
    topcmd: 'Sobcheye beshi use howa WhatsApp command-er list.',
    groups: 'Bot je group-gulote ache tar list; tap korle oi group-er chat/control khule.',
    inbox: 'WhatsApp inbox chat list; tap kore message dekha + reply (text/media/voice) pathano jay. Inbox/group-e AI/chatbot auto-reply gele sei reply Telegram-e card hishebe asbe — kon group/inbox, kar message-er reply, AI ki reply dilo, time shoho. Card-er Chat Thread button-e tap korle oi chat khulbe. Inbox Mode public thakle normal user-er message-e AI reply jabe; private hole chup thakbe.',
    wa: 'WhatsApp control: group control, chat action, message pathano, profile/status, presence.',
    broadcast: 'Select kora group/chat-gulote ekshathe announcement message pathay. Pathanor age confirm chaibe.',
    chanwa: 'Telegram channel-er post auto WhatsApp group-e post kore. Channel select + group select + ON/OFF ekhane.',
    replyopts: 'Reply deyar somoy preset option-gulo manage kora; nijer custom option add/delete.',
    banlist: 'Bot theke ban kora user-der list; unban-o ekhan theke.',
    anticall: 'Keu WhatsApp call dile auto reject + message pathabe kina ON/OFF.',
    mode: 'Group/Inbox public-private mode: private hole normal user bot-er response pabe na.',
    toggles: 'Sob feature ON/OFF ek jaygay: anticall, autoread, autotyping, chatbot, antilink shoho.',
    owner: 'Owner/Sudo manage, lockdown, block/unblock, session cleanup shoho owner control.',
    tools: 'Health, error log, storage cleanup, session info, env check, stats shoho system tools.',
    backup: 'Normal Backup (data/settings, session chara) ba Full Backup (session shoho, encrypted) — file Telegram-e asbe.',
    restore: 'Backup file diye data/session restore. Age safety backup neya hoy.',
    pair: 'WhatsApp number type kore pairing code nao; code WhatsApp Linked Devices-e dile bot connect hobe.',
    pairmode: 'Pairing mode (Web/Android) select + re-pair. Android mode-e view-once media pawa jay.',
    subbots: 'Extra WhatsApp number-er bot add/manage: status, ON/Silent/Full OFF, restart, rename, remove.',
    mainpower: 'Main Bot-er 3 mode: 🟢 ON normal, 🔇 Silent ON (connected kintu kono kichute response na), 🔴 Full OFF (socket bondho, session preserve).',
    restart: 'Bot fast restart kore, session thake, re-pair lage na.',
    update: 'GitHub theke latest code ene update + auto restart. Session/data/settings preserve thake.',
    'x:daily': 'Protiddin nirdishto somoye bot-er daily report Telegram-e pathabe kina + time set.',
    ownerlist: 'Bot Owner list dekha.', addowner: 'WhatsApp number diye notun Owner add.',
    delowner: 'Owner list theke remove.', sudolist: 'Sudo user list dekha.',
    addsudo: 'Sudo add kora (limited owner power).', delsudo: 'Sudo remove kora.',
    lockdown: 'Emergency lockdown: owner chara sobar command bondho / unlock.',
    block: 'WhatsApp number block kora.', unblock: 'Block kora number unblock.',
    clearsession: '⚠️ Session cleanup — sabdhane, pairing lagte pare.',
    gactpick: 'Group activate/leave control.', cleantmp: 'Temp file cleanup kore storage khali kore.',
    cleartakeover: 'Takeover/manual mode clear kore AI abar chalu.',
    tgadmins: 'Bot Admin (Main+Sub sob control) list.', tgadminadd: 'Telegram ID diye Bot Admin add.',
    tgadmindel: 'Bot Admin remove.', subadmins: 'Sub-Bot Admin (sob sub-bot) list.',
    subadminadd: 'Sub-Bot Admin add.', subadmindelglobal: 'Sub-Bot Admin remove.',
    subowners: 'Proti sub-bot-er owner list.',
    wagroups: 'Group list theke group select kore group control (member, setting, toggle).',
    'wa:sendpick': 'Chat select kore message pathano.',
    'wa:status': 'WhatsApp status post kora (text/photo/video).',
    'wa:profilename': 'WhatsApp profile name change.', 'wa:profileabout': 'WhatsApp profile about change.',
    'x:fun': 'Fun command-gulo button diye chalano: joke, shayari, quiz, hangman shoho.',
    'x:downloader': 'Link dile video/audio download kore pathay.',
    'x:lyrics': 'Ganer nam dile lyrics dey.',
    help: 'Ei Help screen: sob command kivabe kaj kore, category onujayi.',
    backup_normal: 'Normal Backup: data/settings (session chara) file Telegram-e asbe. Daily auto backup-o ei normal-tai hoy.',
    backup_full: 'Full Backup: main + sub-bot session shoho sob data, encrypted file Telegram-e asbe. Restore-e re-pair lagbe na.',
    mybackup: 'Normal user nijer Bot-er backup/restore: Normal (settings/data) ba Full (session shoho encrypted) file + key pabe, restore-e safety backup niye shudhu nijer Bot-ei firbe. Onno karo backup restore hobe na.',
    'mainpower:on': 'Main Bot normal ON kore — connected + sob command-e response.',
    'mainpower:silent': 'Silent ON: connected thakbe kintu WhatsApp-e kono kichute response na (owner shoho). Telegram theke ON korlei normal.',
    'mainpower:off': 'Full OFF: socket puropuri bondho, session preserve. ON korlei re-pair chara reconnect.',
    mode_group: 'Group Mode Public/Private toggle. Private hole group-e normal user response pabe na.',
    mode_inbox: 'Inbox Mode Public/Private toggle. Private hole inbox-e normal user response pabe na.',
    gtoggles: 'Group select kore oi group-er toggle: Welcome, Goodbye, Antilink, Antitag, Antibadword, Chatbot, Antibot ON/OFF.',
    'subcat:list': 'Sub-Bot list + status; ekta select korle tar Status/Restart/Rename/ON-Silent-OFF/Full Control button asbe.',
    subadd: 'Notun Sub-Bot add: WhatsApp number type korle pairing code asbe, code dile connect hobe.',
    'subcat:remove': 'Sub-Bot remove — session delete hobe, abar pair korte hobe.',
    sublimitmenu: 'Per-user Sub-Bot limit: global default + nirdishto user-er limit barano/komano. Shudhu Bot Owner.',
    'tg:anticall': 'WhatsApp call ashle auto reject + message ON/OFF.',
    'tg:callblock': 'Call blocker ON/OFF.',
    'tg:pmblocker': 'Private message blocker ON/OFF.',
    'tg:antidelete': 'Delete kora message dhore notice pathano ON/OFF.',
    'tg:autoread': 'Message auto read (blue tick) ON/OFF.',
    'tg:autotyping': 'Reply-er age typing... dekhano ON/OFF.',
    'tg:autostatus': 'Status auto dekha ON/OFF.',
    'tg:human': 'Human mode: chatbot manush-er moto reply dibe kina ON/OFF.',
    'tg:guard': 'Anti-abuse guard ON/OFF.',
    'tg:owneralert': 'Owner alert notice ON/OFF.',
};

const detailFor = (label, action) =>
    TG_DETAILS[action] || TG_DETAILS[String(action || '').split(':').slice(0, 2).join(':')]
    || `${label.replace(/^[^\w]+/, '')} — ei button tap korlei screen khulbe, sekhan theke button diyei kaj hobe (type lagbe na, jekhane dorkar sekhane bot nijei chaibe).`;

// Help tree (Msk 2026-12-14 16:44): bot-e ekhon inline button
// jvabe sajano ache thik sei structure — Main Menu category ->
// sei button-e dhukle vitore kon kon button/screen, prottekta
// kivabe kaj kore. Node: {title, items:[[label, action, children?]]}
// children = oi button tap korle je screen khule tar category list.
function buildNode(node, isOwner, pathTitles) {
    const items = [];
    for (const [label, action, children] of node.items || []) {
        if (!isOwner && isOwnerOnlyAction(action)) continue; // owner button + tar vitorer sob admin dekhbe na
        const path = [...pathTitles, label]
            .filter((t, i, a) => i === 0 || t.replace(/ \(\d+ta button\)$/, '') !== a[i - 1].replace(/ \(\d+ta button\)$/, ''))
            .join(' > ');
        // Children age filter kore banao — admin-er Help-e category-r
        // vitorer list diyeo owner button-er nam leak hobe na.
        const builtChildren = (children || [])
            .map(c => buildNode(c, isOwner, [...pathTitles, label, c.title]))
            .filter(c => c.items.length);
        const inside = builtChildren.flatMap(c => c.items.map(i => i.name));
        const item = {
            name: label, action, path,
            work: TG_DETAILS[action] || (inside.length
                ? `Tap korle vitore paba: ${inside.join(', ')}.`
                : detailFor(label, action)),
            use: path,
            who: isOwnerOnlyAction(action) ? 'Shudhu Bot Owner' : 'Bot Owner / Bot Admin',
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
// prothom screen -> Amar Bot Control -> Status & Manage. Admin/
// owner/Main-Sub kichui nai.
function normalUserTree() {
    const item = (name, work, path, children) => ({
        name, work, path, use: path, example: path,
        who: 'Tumi (nijer Bot-er malik)', children: children || [],
    });
    const P = 'Amar Bot Control';
    return [{
        title: '🏠 Prothom Screen',
        items: [
            item('➕ Amar Bot Add Koro', 'Nijer WhatsApp number diye nijer Bot pair kora — Bot-ta tomar Telegram ID-tei bind hobe, shudhu tumi-i dekhte/control korte parba. Button tap kore number type koro, text pairing code paba (QR na). WhatsApp > Linked Devices > Link with phone number-e code dao. Edit Number diye number bodlano jay, Resend 30 second por kaj kore. Default limit 1ta Bot; jayga khali na thakle pair hobe na.', 'Prothom Screen > ➕ Amar Bot Add Koro'),
            item('🤖 Amar Bot List', 'Tomar add kora Bot-gulo dekha + select kore control.', 'Prothom Screen > 🤖 Amar Bot List'),
            item('🎛️ Amar Bot Control', 'Tap korle tomar Bot-er control screen khulbe — vitore niche button-gulo paba.', 'Prothom Screen > 🎛️ Amar Bot Control', [{
                title: '🎛️ Amar Bot Control Screen',
                items: [
                    item('1. 📊 Status & Manage', 'Bot connected kina, mode, RAM — sob status. Tap korle vitore ON/Silent/OFF, Restart, Rename button paba.', `${P} > 1. 📊 Status & Manage`, [{
                        title: '📊 Status & Manage Screen',
                        items: [
                            item('⏻ ON / Silent / Full OFF', '🟢 ON = normal. 🔇 Silent ON = connected thakbe kintu kono command/kichute response korbe na. 🔴 Full OFF = puropuri bondho, session thakbe, ON korlei re-pair chara reconnect. Silent/Full OFF theke normal korte ekhan thekei ON chap dao.', `${P} > Status & Manage > ⏻ ON / Silent / Full OFF`),
                            item('🔁 Restart / Reconnect', 'Bot reconnect kore, session thake, re-pair lage na.', `${P} > Status & Manage > 🔁 Restart / Reconnect`),
                            item('✏️ Rename / Edit', 'Tomar Bot-er nam change kora. Rename tap kore notun nam type koro.', `${P} > Status & Manage > ✏️ Rename / Edit`),
                        ],
                    }]),
                    item('2. 👥 Groups', 'Tomar Bot je group-e ache tar list + group control. Group select kore control koro.', `${P} > 2. 👥 Groups`),
                    item('3. 📱 WA Control', 'Group control, message pathano, profile/status, presence.', `${P} > 3. 📱 WA Control`),
                    item('4. 📢 Broadcast / Send', 'Select kora group/chat-e ekshathe message pathano. Chat select + message dao, confirm koro.', `${P} > 4. 📢 Broadcast / Send`),
                    item('5. 👤 Profile & Status', 'WhatsApp profile name/about change, status post.', `${P} > 5. 👤 Profile & Status`),
                    item('6. 🎉 Fun / Tools', 'Joke, shayari, quiz, lyrics, downloader shoho fun/tool button diye chalano.', `${P} > 6. 🎉 Fun / Tools`),
                    item('7. 💾 Amar Bot Backup / Restore', 'Tap korle vitore: 1. Normal Backup (settings/data, session chara), 2. Full Backup (session shoho encrypted — restore-e re-pair lagbe na), 3. Restore (backup file + key dao, Confirm koro). Bot pair/connect na thakleo Prothom Screen-er Restore button ba /restore diye restore hobe — Full hole session shoho connect, Normal hole pair korte hobe. File encrypted asbe, key alada save rakho. Shudhu tomar nijer Bot-er backup — onno karo ta restore hobe na. Restore-er age safety backup neya hoy.', `${P} > 7. 💾 Amar Bot Backup / Restore`),
                    item('🤖 AI Reply Notice', 'Tomar Bot inbox/group-e AI auto-reply dile sei reply ekhane Telegram-e card hishebe asbe — kon group/inbox, kar message-er reply, AI ki reply dilo, time shoho. Silent ON / Full OFF thakle AI reply-o hobe na, notice-o asbe na.', `${P} > 🤖 AI Reply Notice`),
                    item('🏓 Ping', 'Bot koto fast response kore check.', `${P} > 🏓 Ping`),
                ],
            }]),
            item('❓ Help', 'Sob button kivabe kaj kore — text-ei sob details. /help type korleo hobe, Next/Prev diye page ultao.', 'Prothom Screen > ❓ Help'),
        ],
    }];
}
function normalUserCategories() { return flattenTree(normalUserTree()); }

function helpTree(role, tgCats) {
    if (role === 'owner' || role === 'main') return telegramTree(tgCats, true);
    if (role === 'admin') return telegramTree(tgCats, false);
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
// Barati kotha/filler nai. Paginated; shudhu Prev/Next +
// Back/Main Menu button.
function renderTree(tree) {
    const blocks = [];
    const walk = (nodes, prefix, depth) => {
        nodes.forEach((node, ni) => {
            const num = prefix ? `${prefix}.${ni + 1}` : `${ni + 1}`;
            const indent = '  '.repeat(depth);
            blocks.push({ header: true, text: `${indent}${num}. ${node.title} (${node.items.length}ta button) — tap korle vitore:` });
            node.items.forEach((it, ii) => {
                const inum = `${num}.${ii + 1}`;
                const lines = [
                    `${indent}  ${inum} ${it.name}`,
                    `${indent}  • Ki kaj kore: ${it.work}`,
                    `${indent}  • Kivabe jaba: ${it.path}`,
                    `${indent}  • Ke parbe: ${it.who}`,
                ];
                if (it.children?.length)
                    lines.push(`${indent}  • Ei button-e tap korle vitore paba:`);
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
        `❓ Help — Kon Button-e Tap Korle Ki Hobe (${i + 1}/${pages.length})`,
        `• Mot: ${total}ta button/command`,
        ...lines,
    ].join('\n'));
}
module.exports = { helpCategories, helpCounts, helpPages, helpTree, TG_DETAILS };
