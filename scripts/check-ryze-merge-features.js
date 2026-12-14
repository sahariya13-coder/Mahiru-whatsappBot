const fs = require('fs'), assert = require('assert');
const bot = fs.readFileSync('ryze/ryze_bot.py', 'utf8');
// Merged features present exactly once (no duplicate definitions)
for (const fn of ['get_ryze_admin_settings', 'save_ryze_admin_settings', 'bot_paused_for',
                  'show_my_sims_view', 'show_streak_view', 'build_help_text',
                  'build_bot_control_admin', 'cmd_sims', 'cmd_streak', 'cmd_help',
                  'cmd_pause', 'cmd_whitelist', 'cmd_alerts']) {
  assert.strictEqual((bot.match(new RegExp('def ' + fn + '\\(', 'g')) || []).length, 1, fn);
}
// Pause gate wired in message + callback paths; auto-claim note kept
assert(bot.includes('bot_paused_for(message.from_user.id)'));
assert(bot.includes('bot_paused_for(call.from_user.id)'));
assert(bot.includes('Daily auto-claim keeps running'));
// Nav screens + callbacks + main-menu/admin buttons
for (const s of ['my_sims', 'my_streak', 'show_help', 'admin_bot_control']) {
  assert(bot.includes('"' + s + '"'), s);
}
assert(bot.includes('callback_data="admin_bot_control"'));
assert(bot.includes('admin_bot_pause_toggle') && bot.includes('admin_bot_alerts_toggle'));
// Toggle state list on Bot Control screen
assert(bot.includes('Bot Pause —') && bot.includes('Admin Alerts —'));
// Help role-filtered: admin commands only inside admin branch
const help = bot.slice(bot.indexOf('def build_help_text'), bot.indexOf('def show_help_view'));
assert(help.includes('/sims') && help.includes('/streak'));
assert(help.indexOf('/pause') > help.indexOf('== ADMIN_ID'), 'admin help gated');
// MSK branding/channels only; no Terix branding, links, gist or OTP proxy code
assert(bot.includes('https://t.me/MSKnet0') && bot.includes('https://t.me/M_S_K_Internet'));
assert(!/terix|internetfor_al|api\.github\.com\/gists|OTP_PROX/i.test(bot), 'no foreign branding/gist/proxy');
// Premium emoji system preserved
assert(bot.includes('PREMIUM_EMOJI_MAP') && bot.includes('apply_premium_emojis'));
console.log('check-ryze-merge-features ok');
