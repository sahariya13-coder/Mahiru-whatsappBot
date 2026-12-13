const assert = require('assert'); const fs = require('fs');
const ryze = fs.readFileSync('ryze/ryze_bot.py', 'utf8');
// Back + Main injected on every render path (edit-in-place + send)
assert((ryze.match(/_nav_inject\(/g) || []).length >= 4, 'nav inject on render_view/ui_send/ui_edit');
assert(ryze.includes('callback_data="nav_back"'), 'nav_back button');
assert(ryze.includes('_NAV_STACKS') && ryze.includes('_NAV_CURRENT'), 'per-message history stack');
// Exact previous screen: stack pop + replay in same message
assert(ryze.includes('target = stack.pop() if stack else "main_menu"'), 'back pops exact previous');
assert(ryze.includes('call.data = _nav_target') && ryze.includes('return handle_callbacks(call)'), 'back replays previous screen');
// Actions never enter the stack (Back cannot re-execute claim/buy/toggle)
const screens = ryze.match(/_NAV_SCREENS = frozenset\(\{([\s\S]*?)\}\)/)[1];
for (const action of ['claim_daily_coins', 'exec_buy_', 'admin_ref_plus', 'admin_utoggle_', 'logout_confirmed']) {
  assert(!screens.includes(action), action + ' must not be a nav screen');
}
for (const screen of ['coins_menu', 'refer_menu', 'autoclaim_menu', 'admin_ref_show', 'admin_fj_list', 'my_balance']) {
  assert(screens.includes(screen), screen + ' is a nav screen');
}
assert(ryze.includes('_NAV_RESULT_ACTIONS'), 'result actions return to starting screen');
// Roots get no Back row; explicit backs are not duplicated
assert((ryze.match(/_ryze_no_nav = True/g) || []).length >= 2, 'main menu + force-join are roots');
assert(ryze.includes('_ryze_has_back'), 'explicit back not duplicated');
console.log('check-ryze-nav-back ok');
