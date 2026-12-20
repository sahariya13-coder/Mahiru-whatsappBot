'use strict';
// Menu number-reply index: menuMessageId -> ordered entries.
// In-memory only; entries expire after 30 minutes (restart clears them).
// Hierarchy: an entry listing several distinct actions (e.g.
// 'truth / dare / 8ball', 'adm add / del / list') resolves to a
// SUBMENU — main.js sends those options as a new numbered message and
// registers it, so replying to THAT message runs the chosen option.
// Mapping is keyed by the exact quoted message ID + chat ID, so one
// list's number can never run another list's command.
const TTL_MS = 30 * 60 * 1000;
const MAX_ENTRIES = 200;
const store = new Map();

function prune(now = Date.now()) {
    for (const [id, entry] of store) {
        if (entry.expiresAt <= now) store.delete(id);
    }
    while (store.size > MAX_ENTRIES) {
        store.delete(store.keys().next().value);
    }
}

function firstCommandToken(entry) {
    const raw = typeof entry === 'object' && entry ? entry.cmd : entry;
    const token = String(raw || '').trim().replace(/^\.+/, '').split(/[\s/<(]/)[0];
    return token.toLowerCase();
}

function dispatchForEntry(entry) {
    if (entry && typeof entry === 'object' && entry.run) {
        return String(entry.run).trim().replace(/^\.+/, '').toLowerCase();
    }
    return firstCommandToken(entry);
}

// Explicit sub-options where plain derivation would be wrong/unsafe.
const SUB_OVERRIDES = {
    'rules': [
        { label: 'rules — Rules দেখা', run: 'rules' },
        { label: 'rules set — নতুন Rules বসানো (Admin)', run: 'rules set' },
        { label: 'rules reset — Default Rules (Admin)', run: 'rules reset' },
        { label: 'rules delete — Default-এ ফেরত (Admin)', run: 'rules delete' }
    ],
    'rule <নিয়ম> / rule clear': [
        { label: 'rule status — বর্তমান rule দেখা', run: 'rule status' },
        { label: 'rule clear — rule মুছে ফেলা', run: 'rule clear' }
    ],
    'antilink / antibadword / antitag': [
        { label: 'antilink toggle — AntiLink ON/OFF', run: 'antilink toggle' },
        { label: 'antibadword toggle — AntiBadword ON/OFF', run: 'antibadword toggle' },
        { label: 'antitag toggle — AntiTag ON/OFF', run: 'antitag toggle' }
    ],
    'welcome / goodbye / groupinfo': [
        { label: 'welcome toggle — Welcome ON/OFF', run: 'welcome toggle' },
        { label: 'testwelcome — Welcome preview test', run: 'testwelcome' },
        { label: 'goodbye toggle — Goodbye ON/OFF', run: 'goodbye toggle' },
        { label: 'groupinfo — গ্রুপের তথ্য', run: 'groupinfo' }
    ],
    'mode public / private': [
        { label: 'mode — বর্তমান মোড দেখা', run: 'mode' },
        { label: 'mode public — Public মোড', run: 'mode public' },
        { label: 'mode private — Private মোড', run: 'mode private' }
    ],
    'lockdown / unlockdown': [
        { label: 'lockdown status — অবস্থা দেখা', run: 'lockdown status' },
        { label: 'lockdown — Lockdown চালু', run: 'lockdown' },
        { label: 'unlockdown — Lockdown বন্ধ', run: 'unlockdown' }
    ],
    'anticall / pmblocker / antidelete / antiedit': [
        { label: 'anticall toggle — AntiCall ON/OFF', run: 'anticall toggle' },
        { label: 'pmblocker toggle — PM Blocker ON/OFF', run: 'pmblocker toggle' },
        { label: 'antidelete toggle — AntiDelete ON/OFF', run: 'antidelete toggle' },
        { label: 'antiedit — Anti-Edit ON/OFF + group report', run: 'antiedit' }
    ],
    'autoread / autotyping / autostatus': [
        { label: 'autoread — AutoRead ON/OFF', run: 'autoread' },
        { label: 'autotyping — AutoTyping ON/OFF', run: 'autotyping' },
        { label: 'autostatus toggle — AutoStatus ON/OFF', run: 'autostatus toggle' }
    ],
    'dcmd / trigger / brand / orule': [
        { label: 'dcmd list — Dynamic command তালিকা', run: 'dcmd list' },
        { label: 'trigger — Trigger কন্ট্রোল', run: 'trigger' },
        { label: 'brand — Branding কন্ট্রোল', run: 'brand' },
        { label: 'orule list — Owner নিয়ম তালিকা', run: 'orule list' }
    ],
    'sch / remind / tasks': [
        { label: 'sch list — Schedule তালিকা', run: 'sch list' },
        { label: 'remind — Reminder বসানো', run: 'remind' },
        { label: 'tasks — Task তালিকা', run: 'tasks' }
    ],
    'doc / bk / clearsession / cleartmp': [
        { label: 'doc — Health check', run: 'doc' },
        { label: 'bk — Backup/Health', run: 'bk' },
        { label: 'clearsession — ⚠️ Session cleanup (Owner)', run: 'clearsession' },
        { label: 'cleartmp — Temp cleanup', run: 'cleartmp' }
    ]
};

function cleanPart(part) {
    return String(part || '')
        .replace(/<[^>]*>/g, ' ')
        .replace(/\([^)]*\)/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

// Derive sub-options from an entry's cmd string:
//  'adm add / del / list'      -> adm add, adm del, adm list (inherit base)
//  'chatbot on / off / status' -> chatbot on, chatbot off, chatbot status
//  'play <নাম> / song <নাম>'   -> play, song
//  'truth / dare / 8ball'      -> truth, dare, 8ball
//  'style tui|tumi|apni|auto'  -> style tui, style tumi, ...
// Single-action entries return [] and run directly as before.
function subOptionsForEntry(entry) {
    if (!entry || typeof entry !== 'object') return [];
    if (Array.isArray(entry.subs) && entry.subs.length > 1) {
        return entry.subs.map((s) => ({
            label: String(s.label || s.run || '').trim(),
            run: String(s.run || '').trim().replace(/^\.+/, '').toLowerCase()
        })).filter((s) => s.run);
    }
    // Explicit run thakle derivation na: run-tai asol dispatch,
    // cmd lekha theke nonsense submenu hobe na.
    if (entry.run) return [];
    const cmd = String(entry.cmd || '').trim();
    if (SUB_OVERRIDES[cmd]) return SUB_OVERRIDES[cmd].slice();

    if (cmd.includes('/')) {
        // Bondhoni/placeholder-er bhetorer '/' submenu na
        const noParen = cmd.replace(/\([^)]*\)/g, ' ').replace(/<[^>]*>/g, ' ');
        const parts = noParen.split('/').map(cleanPart).filter(Boolean);
        if (parts.length < 2) return [];
        const firstTokens = parts[0].split(' ');
        const base = firstTokens[0];
        const inherit = firstTokens.length > 1;
        const subs = parts.map((part, i) => {
            const tokens = part.split(' ');
            let run = part;
            if (i > 0 && inherit && tokens.length === 1) run = `${base} ${part}`;
            return { label: run, run };
        });
        const valid = subs.filter((x) =>
            x.run.split(' ').every((t) => /^[a-z0-9][a-z0-9_-]*$/i.test(t)));
        const unique = [...new Map(valid.map((s) => [s.run, s])).values()];
        return unique.length > 1 ? unique : [];
    }

    if (cmd.includes('|')) {
        const cleaned = cleanPart(cmd.replace(/\|/g, ' | '));
        const tokens = cleaned.split(' ');
        const pipeAt = tokens.indexOf('|');
        if (pipeAt < 1) return [];
        const base = tokens.slice(0, pipeAt - 1).join(' ');
        const choices = [tokens[pipeAt - 1], ...tokens.slice(pipeAt + 1).filter((t) => t !== '|')];
        const subs = choices.filter(Boolean).map((choice) => ({
            label: `${base} ${choice}`.trim(),
            run: `${base} ${choice}`.trim()
        }));
        return subs.length > 1 ? subs : [];
    }

    return [];
}

function normalizeEntry(entry) {
    const cmd = typeof entry === 'object' && entry ? String(entry.cmd || '') : String(entry || '');
    return {
        title: cmd,
        desc: (entry && typeof entry === 'object' && entry.desc) || '',
        run: dispatchForEntry(entry),
        subs: subOptionsForEntry(entry)
    };
}

function registerMenuMessage(messageId, chatId, commandEntries) {
    if (!messageId || !Array.isArray(commandEntries) || !commandEntries.length) return false;
    prune();
    store.set(String(messageId), {
        chatId: String(chatId || ''),
        entries: commandEntries.map(normalizeEntry),
        expiresAt: Date.now() + TTL_MS
    });
    return true;
}

function registerSubmenuMessage(messageId, chatId, options) {
    if (!messageId || !Array.isArray(options) || !options.length) return false;
    prune();
    store.set(String(messageId), {
        chatId: String(chatId || ''),
        entries: options.map((o) => ({ title: o.label || o.run, desc: '', run: o.run, subs: [] })),
        expiresAt: Date.now() + TTL_MS
    });
    return true;
}

// Same typography as the main .menu / Full Index sections
// (lib/buttonEngine buildCommandSection): boxed border lines,
// `│❖│ \`01.\` *.COMMAND*` rows, section header, hint at bottom.
const SMALL_CAPS_MAP = Object.freeze({
    a: 'ᴀ', b: 'ʙ', c: 'ᴄ', d: 'ᴅ', e: 'ᴇ', f: 'ғ', g: 'ɢ', h: 'ʜ', i: 'ɪ',
    j: 'ᴊ', k: 'ᴋ', l: 'ʟ', m: 'ᴍ', n: 'ɴ', o: 'ᴏ', p: 'ᴘ', q: 'ǫ', r: 'ʀ',
    s: 's', t: 'ᴛ', u: 'ᴜ', v: 'ᴠ', w: 'ᴡ', x: 'x', y: 'ʏ', z: 'ᴢ'
});
function toSmallCaps(text = '') {
    return String(text || '').replace(/[a-zA-Z]/g, (ch) => SMALL_CAPS_MAP[ch.toLowerCase()] || ch);
}

function buildSubmenuText(selection, prefix = '.') {
    const p = prefix || '.';
    const title = String(selection.title || '').replace(/^\.+/, '');
    const lines = [`╭━━━━〔 *📋 ${p}${toSmallCaps(title)}* 〕━━━••○`];
    if (selection.desc) lines.push(`│ _${selection.desc}_`);
    selection.options.forEach((option, i) => {
        const num = String(i + 1).padStart(2, '0');
        const label = String(option.label || option.run || '').replace(/^\.+/, '');
        const [cmdPart, ...descParts] = label.split(' — ');
        const desc = descParts.join(' — ').trim();
        lines.push(`│❖│ \`${num}.\` *${p}${toSmallCaps(cmdPart.trim())}*${desc ? ` — _${desc}_` : ''}`);
    });
    lines.push('│❖╰━━━━━━━━━━━━━━━━○');
    lines.push('╰━━━━━━━━━━━━━━━━••○');
    lines.push('', '🔢 _কোনো কমান্ড চালাতে এই মেসেজে Reply করে শুধু তার নম্বরটা লিখো (যেমন: 1)_');
    return lines.join('\n');
}

// Private mode: menu number-reply must NOT work for normal users.
// The ONLY exception is rules (view): the rules entry's submenu may
// open and `.rules` itself may run in any mode. Rules editing
// (set/reset/delete) is not exempt. Owner/sudo keep existing
// private-mode behaviour; public mode allows everything.
function isMenuSelectionAllowed(selection, { isPublic = true, isPrivileged = false } = {}) {
    if (!selection) return false;
    if (isPublic || isPrivileged) return true;
    if (selection.kind === 'submenu') {
        return String(selection.title || '').trim().toLowerCase() === 'rules';
    }
    if (selection.kind === 'command') {
        return String(selection.run || '').trim().toLowerCase() === 'rules';
    }
    return false;
}

// Returns null (silent) or:
//  { kind: 'command', run }                    -> dispatch directly
//  { kind: 'submenu', title, desc, options }   -> send submenu, register it
function resolveMenuSelection({ quotedId, chatId, text }) {
    if (!quotedId) return null;
    const body = String(text || '').trim();
    if (!/^\d{1,3}$/.test(body)) return null;
    prune();
    const entry = store.get(String(quotedId));
    if (!entry) return null;
    if (entry.chatId && chatId && entry.chatId !== String(chatId)) return null;
    const num = parseInt(body, 10);
    if (num < 1 || num > entry.entries.length) return null;
    const chosen = entry.entries[num - 1];
    if (!chosen) return null;
    if (chosen.subs && chosen.subs.length > 1) {
        return { kind: 'submenu', title: chosen.title, desc: chosen.desc, options: chosen.subs };
    }
    return chosen.run ? { kind: 'command', run: chosen.run } : null;
}

function resolveMenuNumberReply(args) {
    const selection = resolveMenuSelection(args);
    return selection && selection.kind === 'command' ? selection.run : '';
}

module.exports = {
    registerMenuMessage,
    registerSubmenuMessage,
    resolveMenuSelection,
    resolveMenuNumberReply,
    buildSubmenuText,
    isMenuSelectionAllowed,
    subOptionsForEntry,
    firstCommandToken,
    dispatchForEntry,
    TTL_MS,
    _store: store
};
