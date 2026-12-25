/**
 * Session gate (Msk 2026-12-13 15:30 +06): pairing/session na thakle
 * WhatsApp-er baki command cholbe na. Age check session ache naki;
 * session na thakle WhatsApp-dependent command kaj korbe na, shudhu
 * session pairing korte bolbe (Pair button -> number -> code).
 * Safe non-WhatsApp screens (Status/Logs/Backup/Menu/Pairing/Sub-Bots
 * manage) keep working. MAHIRU_PAIRING_HOLD=1: restriction notice, no code.
 * NOTE: sock.user alone is NOT proof of auth — an unauthenticated
 * pairing socket can carry creds.me. Require registered creds.
 * Update/Restart/Restore confirm actions MUST stay safe (Msk 2026-12-13
 * 18:40): main session pair kortei latest code lagte pare, tai Update
 * WhatsApp session charai cholbe. Confirm button-er callback alada
 * (update_yes/restore/reconnect_yes/maintenance_yes) — segulo-o safe.
 */
const fs = require('fs');
const path = require('path');
const { pairingHoldActive } = require('./pairingGate');

function credsRegistered(sock, sessionDir) {
    const creds = sock?.authState?.creds;
    if (creds && typeof creds.registered === 'boolean') return creds.registered;
    if (sessionDir) {
        try {
            const c = JSON.parse(fs.readFileSync(path.join(sessionDir, 'creds.json'), 'utf8'));
            return c?.registered === true;
        } catch { return false; }
    }
    return null; // unknown (no authState, no dir to check)
}
function isAuthenticated(sock, sessionDir) {
    if (!sock?.user?.id) return false;
    // Same truth as lib/waAuth: registered alone is not login — pair
    // success registers before connection open (515), and a pairing
    // socket carries user/me. Require tracked state 'open' + ws open.
    if (sock.__mahiruConnectionState !== 'open') return false;
    const rs = sock.ws?.readyState;
    if (rs !== undefined && rs !== 1) return false;
    return credsRegistered(sock, sessionDir) === true;
}
// Owner rule (2026-12-21): pairing/session na thakleo owner/admin-er
// SOB kaj cholbe. Gate shudhu sei kaj atkabe jeta-te sotti-i live
// WhatsApp socket lage (WhatsApp-e message/media pathano, live group
// action, profile/presence, block/kick/promote...). Baki sob — menu,
// status, logs, update, restart, backup/restore, sub-bot manage,
// settings/toggles, catalog/order/payment, channel mapping, giveaway
// vault, notes, shadow/fedban list, admin/sudo manage — local data /
// Telegram diyei chole, pairing prompt diye atkabe na. Role check
// (guest/sub-owner/owner-only) telegramControl-e agei hoy, ei gate
// sei chhar kauke dey na.
const SOCKET_EXACT = new Set([
    'wa','groups','broadcast','broadcast_yes','custbtn:send','block','unblock',
    'gtoggles','gactpick','ngleave','tempadmin:wa',
]);
const SOCKET_PREFIX = [
    // WhatsApp chat/group live actions + send flows
    'wa:','waact:','wagroup:','wagroups','wamember','wamembers','wamsg:',
    'wachatact:','wasend:','groups:','gtoggles:','gactpick:','ga:','ngleave:','ngleaveyes:',
    'inboxreply:','inboxmsgreply:','inboxchatreply:','inboxpreset:','inboxmsgpreset:','inboxchatpreset:',
    'fwd:reply:','fwd:react:','fwd:delete:',
    // order/payment actions that message the buyer on WhatsApp
    'shop:paid:','shop:deliver:','shop:invoice:','shop:cancel:',
    'shop:biz:sync','pay:approve:','pay:reject:',
    // report/shadow actions that act on WhatsApp
    'rpt:kick:','rpt:warn:','shadow:approve:','shadow:reject:',
    // giveaway live start/end (poll + winner delivery on WhatsApp)
    'giveaway:start:','giveaway:end:','giveaway:endyes:',
    'apkdl:send:',
    // Extra Control actions that send/act on WhatsApp
    'x:statusmedia','x:profilepic','x:pick:media:','x:pick:poll:','x:pick:location:',
    'x:pick:pinchat:','x:pick:archive:','x:pick:disappear:','x:pick:savestatus:',
    'x:pick:runcmd:','x:msgpick:forward','x:msgpick:edit','x:groupcreate','x:groupjoin',
    'x:gpick:announce:','x:gpick:joinreq:','x:gpick:invite:','x:gpick:hidetag:',
    'x:gpick:tagnotadmin:','x:joinreq:','x:archive:','x:disappear:','x:announce:',
    'x:contactmsg:','x:vote',
    'x:groupnoticesunmuteall','x:callreject:',
];
function isSafeAction(action) {
    const a = String(action || '');
    if (!a) return true;
    if (a.startsWith('subctx:')) {
        const target = a.split(':')[2] || 'menu';
        // Sub-bot screens/settings/local admin cholbe pairing charai;
        // shudhu live WhatsApp target-gulo gated (nijer slot-er socket).
        return !['inbox','groups','wa','broadcast','profile'].includes(target);
    }
    if (SOCKET_EXACT.has(a)) return false;
    return !SOCKET_PREFIX.some(p => a.startsWith(p));
}
function isWhatsAppDependent(action) { return !isSafeAction(action); }
function pairingPromptText(opts) {
    // Registered session thakleo 403/restriction-e disconnected hote pare —
    // tokhon "session nai" bola bhul (Msk 2026-12-21 screenshot).
    if (opts && opts.registered) {
        return '🔴 WhatsApp session আছে, কিন্তু connected নয়.\n' +
            'Restriction ba reconnect problem হতে পারে — Status দেখো, দরকার হলে Restart/Update দাও. আবার pair করার দরকার নাই.\n' +
            'Admin-এর বাকি সব কাজ (Status/Logs/Backup/Update/Settings/Catalog/Sub-Bots) pairing ছাড়াই চলবে; শুধু WhatsApp-এ পাঠানোর কাজে pairing লাগবে.';
    }
    if (pairingHoldActive()) {
        return '⏸️ WhatsApp connected নয়, ar account restriction-এর জন্য এখন pairing hold ON আছে.\n' +
            'Session না থাকলে restriction উঠলে Pair button চাপ দিয়ে WhatsApp number type করে দিলে tobei pairing code আসবে.\n' +
            'Admin-এর বাকি সব কাজ (Status/Logs/Backup/Update/Settings/Catalog/Sub-Bots) pairing ছাড়াই চলবে; শুধু WhatsApp-এ পাঠানোর কাজে pairing লাগবে.';
    }
    return '🔑 WhatsApp connected নয়.\n' +
        'Session না থাকলে Pair button চাপ দাও, তারপর WhatsApp number-ta type করে দাও, tobei pairing code আসবে. Session থাকলে restriction/reconnect problem হতে পারে — Status দেখো.\n' +
        'Admin-এর বাকি সব কাজ (Status/Logs/Backup/Update/Settings/Catalog/Sub-Bots) pairing ছাড়াই চলবে; শুধু WhatsApp-এ পাঠানোর কাজে pairing লাগবে.';
}
function pairingPromptKeyboard() {
    return { inline_keyboard: [
        [{ text: '🔑 Pair করো', callback_data: 'pair' }],
        [{ text: '📊 Status', callback_data: 'status' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] };
}
// Pending typed/media flows: shudhu WhatsApp-e pathano flow gated;
// baki sob admin input (catalog, channel mapping, notes, restore,
// pairing number, settings...) pairing charai cholbe.
const SOCKET_PENDING = new Set(['broadcast','inbox-reply','inbox-msg-reply','inbox-chat-reply',
    'wa-send','wa-group-name','wa-group-desc','x-fwd-reply','x-sticker-send']);
function isWhatsAppDependentPending(kind) {
    const k = String(kind || '');
    if (!k) return false;
    if (SOCKET_PENDING.has(k)) return true;
    // x-media-* = status/profile/chat media upload to WhatsApp;
    // x-media-transcribe / x-media-sticker Telegram-side, safe.
    if (k.startsWith('x-media-') && k !== 'x-media-transcribe' && k !== 'x-media-sticker') return true;
    return false;
}
module.exports = { isAuthenticated, credsRegistered, isSafeAction, isWhatsAppDependent, isWhatsAppDependentPending, pairingPromptText, pairingPromptKeyboard };
