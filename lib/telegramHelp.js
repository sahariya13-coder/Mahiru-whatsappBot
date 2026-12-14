'use strict';
/**
 * Telegram Help (Msk 2026-12-14): EVERY command/button, how it works,
 * how to use, who can use, example — derived from the real registries
 * (Telegram category lists passed in + WhatsApp MENU_CATEGORIES from
 * commands/help.js), never invented. Role filter: normal users
 * (guest/sub) see ONLY their own bot's normal features — no admin/
 * owner commands, no admin panel/details, no Main/Sub distinction.
 * Owner (role 'owner') sees everything. Bot Admin (role 'admin')
 * sees main+sub control but NO Owner command (Msk 2026-12-14:
 * Owner ar Admin alada). Legacy role 'main' = owner.
 */

// How-it-works details for Telegram buttons, keyed by callback action.
// Any registry item without an entry still gets a full generated
// detail (work/use/who/example) from its label — coverage check in
// scripts/check-telegram-help.js proves none is missing.
const { isOwnerOnlyAction } = require('./telegramRoles');
const TG_DETAILS = {
    status: 'WhatsApp bot-er connection, mode, RAM/disk, uptime, group count — sob status ek screen-e.',
    details: 'Status-er-i bistarito screen.',
    ping: 'Bot koto fast response kore (ms) check kore.',
    logs: 'Recent error/warning log dekha jay, problem bujhte kaj kore.',
    health: 'Bot/hosting health check — connection, RAM, session thik ache kina.',
    topcmd: 'Sobcheye beshi use howa WhatsApp command-er list.',
    groups: 'Bot je group-gulote ache tar list; tap korle oi group-er chat/control khule.',
    inbox: 'WhatsApp inbox chat list; tap kore message dekha + reply (text/media/voice) pathano jay.',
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
};
const detailFor = (label, action) =>
    TG_DETAILS[action] || TG_DETAILS[String(action || '').split(':').slice(0, 2).join(':')]
    || `${label.replace(/^[^\w]+/, '')} — ei button tap korlei screen khulbe, sekhan theke button diyei kaj hobe (type lagbe na, jekhane dorkar sekhane bot nijei chaibe).`;

// tgCats: [{title, items:[[label, action],...]}] from telegramControl
// registries (MAIN/WA/TOOLS/OWNER/EXTRA cats + slash commands).
function telegramCategories(tgCats, isOwner = true) {
    return (tgCats || []).filter(cat => isOwner || !/Owner Commands/.test(cat.title)).map(cat => ({
        id: 'tg-' + cat.title, title: '📱 Telegram: ' + cat.title,
        items: cat.items
            .filter(([, action]) => isOwner || !isOwnerOnlyAction(action))
            .map(([label, action]) => ({
                name: label, action,
                work: detailFor(label, action),
                use: `Telegram menu theke "${label}" button tap koro. Slash command thakle setao type kora jay.`,
                who: isOwnerOnlyAction(action) ? 'Shudhu Bot Owner' : 'Bot Owner / Bot Admin',
                example: `Button: ${label}`,
            })),
    })).filter(cat => cat.items.length);
}

function whatsappCategories(role) {
    let cats = {};
    try { cats = require('../commands/help').MENU_CATEGORIES || {}; } catch {}
    const out = [];
    for (const [id, cat] of Object.entries(cats)) {
        if (!cat.commands?.length) continue; // 'all' index entry
        if (role !== 'main' && (id === 'owner' || id === 'group')) continue; // admin/owner: normal user pabe na
        out.push({
            id: 'wa-' + id, title: `💬 WhatsApp: ${cat.icon || ''} ${cat.title}`,
            items: cat.commands.map(c => ({
                name: '.' + c.cmd,
                work: c.desc,
                use: `WhatsApp chat-e likho: .${c.cmd.split(' / ')[0]}${/<|\(/.test(c.cmd) ? ' — <...> jaygay nijer lekha/number/link dao, (reply) thakle oi message-e reply diye command dao' : ''}. Telegram theke chalate chaile Run Any Command / Fun screen thekeo hobe.`,
                who: id === 'owner' ? 'Shudhu Bot Owner'
                    : id === 'group' ? 'Group Admin / Bot Owner (group-e)'
                    : 'Sobai (public mode-e)',
                example: '.' + c.cmd.replace(/<[^>]*>/g, '...'),
            })),
        });
    }
    return out;
}

// Normal user (guest/sub): ONLY own bot's normal features. No admin,
// no owner, no Main/Sub words anywhere.
function normalUserCategories() {
    const item = (name, work, use, example) => ({ name, work, use, who: 'Tumi (nijer Bot-er malik)', example });
    return [{
        id: 'mybot', title: '🤖 Amar Bot',
        items: [
            item('➕ Amar Bot Add Koro', 'Nijer WhatsApp number diye nijer Bot pair kora.', 'Button tap kore number type koro, pairing code paba. WhatsApp > Linked Devices > Link with phone number-e code dao.', 'Number: 01712345678'),
            item('🤖 Amar Bot List', 'Tomar add kora Bot-gulo dekha + select kore control.', 'Button tap koro, Bot select koro.', 'Amar Bot List'),
            item('📊 Status', 'Tomar Bot connected kina, mode, RAM — sob status.', 'Bot select kore Status tap koro.', 'Status'),
            item('⏻ ON / Silent / Full OFF', '🟢 ON = normal. 🔇 Silent ON = connected thakbe kintu kono command/kichute response korbe na. 🔴 Full OFF = puropuri bondho, session thakbe, ON korlei re-pair chara reconnect.', 'Bot-er screen theke ON / Silent / Full OFF button tap koro. Silent/Full OFF theke normal korte ekhan thekei ON chap dao.', 'Silent ON'),
            item('🔁 Restart / Reconnect', 'Bot reconnect kore, session thake, re-pair lage na.', 'Restart button tap koro.', 'Restart'),
            item('✏️ Rename / Edit', 'Tomar Bot-er nam change kora.', 'Rename tap kore notun nam type koro.', 'Rename'),
            item('👥 Groups', 'Tomar Bot je group-e ache tar list + group control.', 'Groups tap kore group select koro.', 'Groups'),
            item('📱 WA Control', 'Group control, message pathano, profile/status, presence.', 'WA Control tap kore option select koro.', 'WA Control'),
            item('📢 Broadcast / Send', 'Select kora group/chat-e ekshathe message pathano.', 'Broadcast tap kore chat select + message dao, confirm koro.', 'Broadcast'),
            item('👤 Profile & Status', 'WhatsApp profile name/about change, status post.', 'Profile & Status theke option tap koro.', 'Post Status'),
            item('🎉 Fun / Tools', 'Joke, shayari, quiz, lyrics, downloader shoho fun/tool button diye chalano.', 'Fun / Tools tap kore select koro.', 'Fun'),
            item('🏓 Ping', 'Bot koto fast response kore check.', 'Ping tap koro.', 'Ping'),
            item('❓ Help', 'Sob command kivabe kaj kore — text-ei sob details.', '/help type koro, Next/Prev diye page ultao.', '/help'),
        ],
    }];
}

// Help = Telegram bot diye kivabe control korbo (Msk 16:35):
// shudhu Telegram control screen/button/feature, WhatsApp command na.
function helpCategories(role, tgCats) {
    if (role === 'owner' || role === 'main') return telegramCategories(tgCats, true);
    if (role === 'admin') return telegramCategories(tgCats, false);
    return normalUserCategories();
}
function helpCounts(role, tgCats) {
    const cats = helpCategories(role, tgCats);
    return { categories: cats.length, items: cats.reduce((n, c) => n + c.items.length, 0), cats };
}

// Text-first Help (Msk 2026-12-14 16:33): NO command/category button
// grid. Sob command-er details uporer text-ei: ki kaj kore, kivabe
// use, ke use korte parbe, example. Barati kotha/filler nai.
// Paginated by char budget; shudhu Prev/Next + Back/Main Menu button.
function helpPages(role, tgCats, budget = 3200) {
    const cats = helpCategories(role, tgCats);
    const total = cats.reduce((n, c) => n + c.items.length, 0);
    const blocks = [];
    let serial = 0;
    for (const cat of cats) {
        blocks.push({ header: true, text: `\n${cat.title} (${cat.items.length}ta)` });
        for (const it of cat.items) {
            serial++;
            blocks.push({ text: [
                `${serial}. ${it.name}`,
                `• Ki kaj kore: ${it.work}`,
                `• Kivabe use: ${it.use}`,
                `• Ke use korte parbe: ${it.who}`,
                `• Example: ${it.example}`,
            ].join('\n') });
        }
    }
    const pages = [];
    let cur = [];
    let len = 0;
    for (const b of blocks) {
        if (cur.length && len + b.text.length > budget && !b.header) {
            pages.push(cur); cur = []; len = 0;
        }
        cur.push(b.text); len += b.text.length + 2;
    }
    if (cur.length) pages.push(cur);
    return pages.map((lines, i) => [
        `❓ Help — Telegram Bot Diye Kivabe Control Korbo (${i + 1}/${pages.length})`,
        `• Mot: ${total}ta command/feature, ${cats.length} category`,
        ...lines,
    ].join('\n'));
}
module.exports = { helpCategories, helpCounts, helpPages, TG_DETAILS };

