const assert = require('assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const g = require('../lib/sessionGate');
// False-connected: sock.user present but creds unregistered -> NOT auth
assert.strictEqual(g.isAuthenticated({ user: { id: '1@s.whatsapp.net' }, authState: { creds: { registered: false } } }), false);
assert.strictEqual(g.isAuthenticated({ user: { id: '1@s.whatsapp.net' }, authState: { creds: { registered: true } } }), false, 'registered but not open != login');
assert.strictEqual(g.isAuthenticated({ user: { id: '1@s.whatsapp.net' }, __mahiruConnectionState: 'open', ws: { readyState: 1 }, authState: { creds: { registered: true } } }), true);
assert.strictEqual(g.isAuthenticated(null), false);
assert.strictEqual(g.isAuthenticated({}), false);
// Session dir check
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sess-'));
assert.strictEqual(g.isAuthenticated({ user: { id: 'x' } }, dir), false);
fs.writeFileSync(path.join(dir, 'creds.json'), JSON.stringify({ registered: true }));
assert.strictEqual(g.isAuthenticated({ user: { id: 'x' }, __mahiruConnectionState: 'open', ws: { readyState: 1 } }, dir), true);
// Safe screens stay open, WA actions gated
for (const a of ['menu','status','logs20','backup','pair','pair_resend','subbots','substatus:1','x:backupmenu','nav:back']) assert.ok(g.isSafeAction(a), a);
// Owner control that must work WITHOUT a WhatsApp session (Msk 2026-12-13
// 18:40: Update dile session-gate notice asto — confirm callback update_yes
// safe list-e chilo na). Update/Restart/Status/Logs/Backup-Restore/Pair/
// Pairing Mode/Sub-Bots/toggles/settings sob session charai cholbe.
for (const a of ['update','update_yes','update_private_yes','bots','restart','restart_yes','status','details','logs','errorlogs',
    'backup','restore','restore_yes','restore_cancel','x:restorefile:0:yes','backuplist',
    'pair','pair_edit','pair_resend','pair_cancel','pairmode','subbots','subadd','subpower:1:off',
    'subremove:1','subpairmode:1','toggles','togcat:main','tg:chatbot:main','mode','mode_group',
    'reconnect','reconnect_yes','maintenance','maintenance_yes','health','storage','sessioninfo',
    'envcheck','localdata','cmdstats','versioncheck','cleantmp_yes','lockdown_yes','clearsession_yes',
    'ownerlist','sudolist','tgadmins','banlist','topcmd']) assert.ok(g.isSafeAction(a), a);
// WhatsApp-dependent stays gated
for (const a of ['wa','groups:0','wagroups:0','broadcast','broadcast_yes','fwd:reply:1',
    'ngleave:1','subctx:1:groups','subctx:1:wa','subctx:1:inbox','subctx:1:broadcast','subctx:1:profile',
    'wa:sendpick:0','waact:1:send','inboxreply:1','shop:paid:1','shop:deliver:1','giveaway:start:1',
    'x:pick:media:0','x:groupcreate','block','custbtn:send']) assert.ok(g.isWhatsAppDependent(a), a);
// Owner rule 2026-12-21: pairing charai admin-er sob kaj cholbe —
// local/settings/catalog/order/channel/giveaway-vault/notes/shadow/
// fedban/anticall/inbox-view/sub-bot manage gate-e atkabe na.
for (const a of ['inbox','inboxchat:0','inboxview:0','anticall','anticall_on','shop','shop:items','shop:orders',
    'shop:item:add','shop:payinfo','chanwa','chanwa:add','giveaway','giveaway:vault:0','custnotes','learn',
    'shadowadmin','fedban','payments','reports','errdoctor','logdoctor','srvstatus','postsajano','apkdl',
    'subctx:1:shop','subctx:1:chanwa','subctx:1:giveaway','subctx:1:toggles','subctx:1:mode','subctx:1:sudo',
    'x:menu','x:autoreply','x:daily','x:fun','x:calls','x:contacts:0','maintransfer','sublimitmenu'])
    assert.ok(g.isSafeAction(a), a);
// Pending: WA-send flow gated, admin input safe
for (const k of ['broadcast','inbox-reply','wa-send','x-media-status']) assert.ok(g.isWhatsAppDependentPending(k), k);
for (const k of ['pair-number','shop-item-add-name','chanwa-channel','custnote-add','restore-file','x-media-transcribe','tg-broadcast'])
    assert.ok(!g.isWhatsAppDependentPending(k), k);
assert.ok(g.isSafeAction('subctx:1:menu'));
// Sub-bot category screens render buttons only: disconnected main/sub must
// still reach Status & Info -> Status & Manage -> ON/Silent/OFF. The real
// WhatsApp actions inside those categories remain gated above.
for (const a of ['subctx:1:cat-status','subctx:1:cat-whatsapp','subctx:1:cat-control','subctx:1:cat-bots',
    'substatus:1','subpower:1','subpower:1:on','subpower:1:silent','subpower:1:off'])
    assert.ok(g.isSafeAction(a), a);
// (subctx live-WA target upore gated, local target safe — 2026-12-21)
// Hold prompt: restriction, no code promise
process.env.MAHIRU_PAIRING_HOLD = '1';
assert.ok(/restriction/.test(g.pairingPromptText()));
delete process.env.MAHIRU_PAIRING_HOLD;
assert.ok(/Pair button/.test(g.pairingPromptText()));
// Disconnected wording: registered session thakle "session nai" bola jabe na
assert.ok(/session আছে, কিন্তু connected নয়/.test(g.pairingPromptText({ registered: true })));
assert.ok(!/session নাই/.test(g.pairingPromptText({ registered: true })));
assert.ok(!/session নাই/.test(g.pairingPromptText()));
// Wiring present
const root = path.join(__dirname, '..');
const tg = fs.readFileSync(path.join(root, 'lib/telegramControl.js'), 'utf8');
assert.ok(tg.includes("require('./sessionGate')"), 'telegram gate wired');
assert.ok(tg.includes("'session-gate'"), 'gate return wired');
assert.ok(!tg.includes("if (sock.user) { setPairingInfo({ requesting: false })"), 'false-connected pair check removed');
const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
assert.ok(main.includes("require('./lib/sessionGate')"), 'whatsapp command gate wired');
console.log('check-session-gate: all assertions passed');
