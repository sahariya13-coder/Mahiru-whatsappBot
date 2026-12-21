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
// Actions that never need a live WhatsApp session.
const SAFE_EXACT = new Set([
    'menu','guestmenu','guesthelp','noslot','status','details','statusfull','statuscollapse','ping',
    'logs','logs20','errorlogs','health','backup','backup_normal','backup_full','backup_full_yes','restore','restore_yes','restore_cancel','fullrestore','fullrestore_yes',
    'pair','pair_edit','pair_saved','pair_cancel','pair_resend','pairmode',
    'subbots','subadd','subowners','subadmins','subadminadd','subadmindelglobal',
    'tgadmins','tgadminadd','tgadmindel','owner','ownerlist','sudolist',
    'addowner','delowner','addsudo','delsudo','toggles','tools',
    'mode','mode_group','mode_inbox','topcmd','banlist','tgbroadcast','tgbroadcast_yes','tgbroadcast_admin_toggle',
    'cleantmp','cleantmp_yes','restart','restart_yes','update','update_yes','update_private_yes','bots',
    'mainpower','mainpower:on','mainpower:off','mainpower:silent','mainlogout','mainlogout_yes','help','guesthelp',
    'reconnect','reconnect_yes','maintenance','maintenance_yes',
    'localdata','sessioninfo','envcheck','storage','cmdstats','backuplist','versioncheck',
    'lockdown','lockdown_yes','clearsession','clearsession_yes',
    'cleartakeover','cleartakeover_yes','inboxclear','inboxclear_yes',
    'replyopts','replyoptadd','nav:back','eph:revert','x:menu','x:backupmenu',
    'x:backuptoggle','x:daily','x:dailytoggle','x:language','x:night',
    'x:alerts','x:notes','x:reminder','x:birthday','x:whitelist','x:autoreply',
]);
const SAFE_PREFIX = [
    'help:','ownmode:','mcat:','toolcat:','owncat:','togcat:','tg:','substatus:','substatusfull:','subpower:',
    'subremove:','sublogout:','subrename:','subrestart:','subedit:','subpairmode:','pairmode:','mybackup:',
    'subresend:','subadmin:','subadmindel:','subadminset:','subcat:',
    'tgadmindel:','tgadmindel_yes:','subadmindelglobal:','subadmindelglobal_yes:',
    'subadmindel_yes:','replyoptdel:','typenum:',
    'x:cat:','x:backuptime:','x:dailytime:','x:lang:','x:nighttoggle',
    'x:nighthours:','x:kwadd','x:kwdel:','x:alerttoggle:','x:noteadd',
    'x:notedel:','x:bdadd','x:bddel:','x:wladd','x:wldel:','x:aradd',
    'x:artoggle:','x:ardelete:','x:restorefile:','x:subcontrol','x:subslot:',
    'x:hatoggle','x:hadisk:','x:cdtoggle','x:cdsec:','x:joinleavetoggle',
    'x:groupnotices','x:mediafwd','x:msgnotice:','x:mediafwdtoggle','x:mediafwdscope:','x:votoggle',
    'x:pwtoggle','x:afktoggle',
];
function isSafeAction(action) {
    const a = String(action || '');
    if (!a) return true;
    if (SAFE_EXACT.has(a)) return true;
    if (a.startsWith('subctx:')) {
        const target = a.split(':')[2] || 'menu';
        // Category screens only render that sub-bot's button list; the
        // WhatsApp-dependent buttons inside stay gated on their own
        // callbacks. Without this, main/sub disconnected hid Status &
        // Info, so Status & Manage -> ON/Silent/OFF was unreachable.
        return ['menu','toggles','mode'].includes(target) || /^cat-[a-z]+$/.test(target);
    }
    return SAFE_PREFIX.some(p => a.startsWith(p));
}
function isWhatsAppDependent(action) { return !isSafeAction(action); }
function pairingPromptText(opts) {
    // Registered session thakleo 403/restriction-e disconnected hote pare —
    // tokhon "session nai" bola bhul (Msk 2026-12-21 screenshot).
    if (opts && opts.registered) {
        return '🔴 WhatsApp session আছে, কিন্তু connected নয়.\n' +
            'Restriction ba reconnect problem হতে পারে — Status দেখো, দরকার হলে Restart/Update দাও. আবার pair করার দরকার নাই.\n' +
            'Connected না howa পর্যন্ত WhatsApp-এর baki command চলবে না. Status / Logs / Backup / Update / Restart এখন-ও চলবে.';
    }
    if (pairingHoldActive()) {
        return '⏸️ WhatsApp connected নয়, ar account restriction-এর জন্য এখন pairing hold ON আছে.\n' +
            'Session না থাকলে restriction উঠলে Pair button চাপ দিয়ে WhatsApp number type করে দিলে tobei pairing code আসবে.\n' +
            'Connected না howa পর্যন্ত WhatsApp-এর baki command চলবে না. Status / Logs / Backup / Update / Restart এখন-ও চলবে.';
    }
    return '🔑 WhatsApp connected নয়.\n' +
        'Session না থাকলে Pair button চাপ দাও, তারপর WhatsApp number-ta type করে দাও, tobei pairing code আসবে. Session থাকলে restriction/reconnect problem হতে পারে — Status দেখো.\n' +
        'Connected না howa পর্যন্ত WhatsApp-এর baki command চলবে না. Status / Logs / Backup / Update / Restart এখন-ও চলবে.';
}
function pairingPromptKeyboard() {
    return { inline_keyboard: [
        [{ text: '🔑 Pair করো', callback_data: 'pair' }],
        [{ text: '📊 Status', callback_data: 'status' }, { text: '🏠 Main Menu', callback_data: 'menu' }]] };
}
const SAFE_PENDING = new Set(['pair-number','subbot-number','subbot-repair-number','subbot-rename','subbot-admin-id','subbot-owner-id','main-admin-id','restore-file','restore-confirm','full-restore-file','full-restore-key','full-restore-confirm','my-restore-file','my-restore-key','my-restore-confirm','replyopt-add','x-media-transcribe','tg-broadcast']);
function isWhatsAppDependentPending(kind) {
    const k = String(kind || '');
    if (!k || SAFE_PENDING.has(k)) return false;
    return true; // wa-*, inbox-*, broadcast, x-* send/fun/media flows
}
module.exports = { isAuthenticated, credsRegistered, isSafeAction, isWhatsAppDependent, isWhatsAppDependentPending, pairingPromptText, pairingPromptKeyboard };
