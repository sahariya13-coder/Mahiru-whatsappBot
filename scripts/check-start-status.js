// Audit (Msk 2026-12-13): EVERY Mahiru Telegram + Ryze command/screen/
// reply/notice is flow-card + rich style, edit-in-place where possible.
// Mahiru surfaces: /start /help /menu (main status card), sub-bot /start
// (own sub status card), guest menu, status/details, all send() screens
// (rich default + Bot chip), sendTelegramNotice (connect/disconnect/
// error/incoming text/media caption), pairing/admin/sub-owner notices,
// new-group notice. Ryze: safe_telegram_call/ui_send/ui_edit/render_view
// rich always + Main Menu button when no markup.
const fs = require('fs'); const path = require('path');
const tc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');
const ryze = fs.readFileSync(path.join(__dirname, '..', 'ryze', 'ryze_bot.py'), 'utf8');
const must = (hay, needle, label) => { if (!hay.includes(needle)) throw new Error('missing: ' + label); };
must(tc, 'buildStartStatusText(deps.getSock, deps.subBots, isOwner)', 'main /start short status');
must(tc, "action === 'statusfull'", 'expand full status');
must(tc, 'buildStartSubStatusText(b', 'sub-bot /start short status');
must(tc, '🔌 Connection', 'status connection section'); must(tc, '🔐 Mode', 'status mode section');
must(tc, '🖥️ System', 'status system section'); must(tc, '💾 Backup & Data', 'status backup section');
must(tc, 'richFromText(text, { open: !!opts.richOpen', 'send() rich default every screen');
must(tc, '<details', 'details/summary long screens'); must(tc, 'stripFiller', 'no filler'); if (tc.includes("Screen: 'Start / Main Menu'")) throw new Error('bot/screen chip filler');
must(tc, 'sendRichNotice(fetch, token, chatId, rcptBody, keyboard)', 'notices rich card');
must(tc, 'editRichNotice(fetch, token, ex.chatId', 'notice edit-in-place');
must(tc, 'richCaptionHtml(caption)', 'media/file rich caption card');
must(tc, 'sendRichMessage', 'rich message API');
if (tc.includes('await send(HELP_TEXT, mainKeyboard())')) throw new Error('/start still HELP_TEXT');
must(ryze, '_t = rich_card(args_list[text_idx])', 'ryze rich always');
must(ryze, 'kwargs["text"] = apply_premium_emojis(rich_card(kwargs["text"]))', 'ryze kwargs rich');
if (ryze.includes('rich_card(text) if kwargs.get("reply_markup")')) throw new Error('ryze rich only with markup');
console.log('check-start-status OK');
