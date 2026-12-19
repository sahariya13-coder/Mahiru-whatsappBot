'use strict';
/**
 * Telegram control roles (Msk 2026-12-14): Bot Owner ar Admin ALADA.
 * - Owner (original, config admin id): sob command.
 * - Bot Admin (added main admin): main + sob sub-bot control, kintu
 *   Owner command dekhteo parbe na, tap/callback dileo cholbe na.
 * - Sub-Bot Admin: shudhu sub-bot (isSubAdminActionAllowed).
 * - Normal user: shudhu nijer bot (guest/sub allowlist).
 * Owner-only = Owner Commands category + admin/user-limit manage +
 * backup/restore (normal+full) + update/restart/reconnect/maintenance
 * + Main Bot ON/Silent/OFF + main pairing/pairing-mode + channel
 * mapping + sensitive system tools (storage/session/env/local data).
 */
const OWNER_ONLY_ACTIONS = new Set([
    // Owner Commands category
    'owner', 'ownerlist', 'addowner', 'delowner', 'sudolist', 'addsudo', 'delsudo', 'tempadmin', 'tempadminadd',
    'lockdown', 'lockdown_yes', 'block', 'unblock', 'clearsession', 'clearsession_yes',
    'gactpick', 'cleantmp', 'cleartakeover', 'cleartakeover_yes',
    'tgadmins', 'tgadminadd', 'tgadmindel', 'maintransfer',
    'subadmins', 'subadminadd', 'subadmindelglobal', 'subowners', 'subadmin',
    // Backup / restore (normal + full)
    'backup', 'backup_normal', 'backup_full', 'backup_full_yes', 'backuplist',
    'restore', 'restore_yes', 'restore_cancel', 'fullrestore',
    // Bot lifecycle
    'update', 'update_yes', 'restart', 'restart_yes',
    'reconnect', 'reconnect_yes', 'maintenance', 'maintenance_yes',
    'mainpower', 'mainlogout', 'mainlogout_yes',
    // Main pairing + channel mapping + user limit
    'pair', 'pairmode', 'chanwa', 'sublimitmenu',
    // Sensitive system tools
    'storage', 'sessioninfo', 'envcheck', 'localdata', 'apitest',
]);
const OWNER_ONLY_PREFIXES = [
    'owncat:', 'ownmode:', 'chanwa:', 'mainpower:', 'pairmode:', 'pair_',
    'tgadmindel:', 'tgadmindel_yes:',
    'subadmindel:', 'subadmindel_yes:', 'subadmindelglobal:', 'subadmindelglobal_yes:',
    'subadmin:', 'subadminset:', 'subbind:', 'subtransfer:', 'maintransfer:',
    'sublimitdef:', 'sublimituser:', 'sublimitset:',
    'delowner:', 'delsudo:', 'tempadmindel:', 'gactpick:', 'block:', 'unblock:', 'lockdown:',
    'backup_', 'restore_', 'fullrestore', 'wahelp-owner:',
    // Owner notice / group activation button shudhu Boss-er
    // (Msk 2026-12-16 7:43 PM): admin/normal/sub user na.
    'ngact:', 'ngleave', 'shop:paid:', 'shop:deliver:', 'shop:invoice:',
    'shop:cancel:', 'shop:deliveryskip:',
];
// Pending text/file input kinds only the owner may complete.
const OWNER_ONLY_PENDING_KINDS = new Set([
    'chanwa-channel', 'chanwa-btn-add-text', 'chanwa-btn-add-link',
    'chanwa-btn-edit-text', 'chanwa-btn-edit-link', 'chanwa-wm-text', 'restore-file', 'restore-confirm',
    'full-restore-file', 'full-restore-key', 'full-restore-confirm',
    'main-admin-id', 'subbot-admin-id', 'subbot-owner-id', 'main-transfer-id', 'pair-number',
    'addowner', 'delowner', 'addsudo', 'delsudo', 'temp-admin-add', 'temp-admin-duration', 'block', 'unblock',
]);
function isOwnerOnlyAction(action) {
    const a = String(action || '');
    return OWNER_ONLY_ACTIONS.has(a) || OWNER_ONLY_PREFIXES.some(p => a.startsWith(p));
}
const isOwnerOnlyPendingKind = (kind) => OWNER_ONLY_PENDING_KINDS.has(String(kind || ''));
// Menu/Help category filter: non-owner never sees owner items;
// a category left empty disappears entirely.
function filterCatsForOwner(cats, isOwner) {
    if (isOwner) return cats;
    return (cats || [])
        .map(cat => Array.isArray(cat)
            ? [cat[0], cat[1], (cat[2] || []).filter(([, action]) => !isOwnerOnlyAction(action))]
            : { ...cat, items: (cat.items || []).filter(([, action]) => !isOwnerOnlyAction(action)) })
        .filter(cat => (Array.isArray(cat) ? cat[2] : cat.items).length);
}
module.exports = { OWNER_ONLY_ACTIONS, OWNER_ONLY_PREFIXES, OWNER_ONLY_PENDING_KINDS, isOwnerOnlyAction, isOwnerOnlyPendingKind, filterCatsForOwner };
