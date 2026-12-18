'use strict';
// Main Bot ON/OFF + sub-bot WhatsApp notices (Msk 2026-12-14):
// - Telegram ⏻ Main Bot ON/OFF, owner/Bot-Admin only, persisted OFF,
//   OFF preserves session, ON reconnects without re-pair.
// - Sub-bot connect/reconnect card -> that sub-bot's own WhatsApp inbox,
//   same MAHIRU SYSTEM card as main.
// - Error report NEVER to sub-bot user's WhatsApp (not even via their
//   socket); Msk Telegram + Msk WhatsApp (main socket) only.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-power-'));
process.env.MAHIRU_MAIN_POWER_FILE = path.join(tmp, 'main-bot-power.local.json');

const power = require('../lib/mainBotPower');
const ownerNotify = require('../lib/ownerNotify');
const tc = require('../lib/telegramControl');
const sg = require('../lib/sessionGate');

(async () => {
    // --- Persisted power state: default ON, OFF survives re-read ---
    assert.strictEqual(power.isEnabled(), true, 'default ON');
    power.setEnabled(false);
    assert.strictEqual(power.isEnabled(), false, 'OFF persisted');
    assert.strictEqual(JSON.parse(fs.readFileSync(process.env.MAHIRU_MAIN_POWER_FILE, 'utf8')).enabled, false);
    power.setEnabled(true);
    assert.strictEqual(power.isEnabled(), true, 'ON persisted');

    // --- Session gate: power actions work without WhatsApp session ---
    for (const a of ['mainpower', 'mainpower:on', 'mainpower:off']) {
        assert.strictEqual(sg.isWhatsAppDependent(a), false, a + ' must be safe while OFF/no session');
    }
    // Guest/sub allowlists never include mainpower (no Main/Sub leak).
    assert.strictEqual(tc.isGuestActionAllowed('mainpower'), false);
    assert.strictEqual(tc.isSubAdminActionAllowed('mainpower', [1]), false);
    assert.strictEqual(tc.isSubAdminActionAllowed('mainpower:off', [1]), false);

    // --- Error report exclusion on sub-bot socket ---
    const subSent = [];
    const subSock = {
        __mahiruBotKind: 'sub',
        user: { id: '8801700000001@s.whatsapp.net' },
        sendMessage: async (jid, content) => { subSent.push({ jid, content }); }
    };
    const blocked = await ownerNotify.sendToBotInboxAndOwner(subSock, { text: '🚨 *MAHIRU ERROR REPORT*\nsecret detail' });
    assert.strictEqual(blocked.blocked, true, 'error report blocked on sub socket');
    assert.strictEqual(subSent.length, 0, 'error report must not touch sub-bot WhatsApp at all');

    // Normal notice on sub socket -> own inbox (+ owner copy if set).
    const card = ownerNotify.connectionCardText({ connectionLabel: 'CONNECTED / LOGIN', loginNumber: '8801700000001' });
    assert.ok(card.includes('MAHIRU SYSTEM') && card.includes('BOT CONNECTED / LOGIN'), 'same card style as main');
    const delivered = await ownerNotify.sendToBotInboxAndOwner(subSock, { text: card });
    assert.ok(delivered.sent.includes('8801700000001@s.whatsapp.net'), 'connect card to sub-bot own inbox');
    assert.ok(subSent.some(x => String(x.content.text).includes('MAHIRU SYSTEM')), 'card delivered via sub socket');

    // Error report on MAIN socket still goes to Msk WhatsApp inboxes.
    const mainSent = [];
    const mainSock = {
        __mahiruBotKind: 'main',
        user: { id: '8801700000002@s.whatsapp.net' },
        sendMessage: async (jid, content) => { mainSent.push({ jid, content }); }
    };
    const mainDelivered = await ownerNotify.sendToBotInboxAndOwner(mainSock, { text: '🚨 *MAHIRU ERROR REPORT*\ndetail' });
    assert.ok(mainDelivered.sent.length >= 1, 'error report still delivered via main socket to Msk');
    assert.ok(mainSent.every(x => x.jid !== '8801700000001@s.whatsapp.net'), 'error report never to sub-bot number');

    // --- Telegram power screen + toggle (mock hook = reconnect) ---
    const sent = [];
    const fetchImpl = async (url, opts) => {
        const method = String(url).split('/').pop();
        let body = {};
        try { body = JSON.parse(opts.body || '{}'); } catch { body = { form: true }; }
        sent.push({ method, body });
        return { ok: true, json: async () => ({ ok: true, result: { message_id: 99 } }) };
    };
    let hookCalls = [];
    let sockUser = { id: '8801700000002@s.whatsapp.net' };
    const deps = {
        config: { token: 'test-token', chatId: '111', adminIds: ['111'] },
        fetchImpl,
        getSock: () => (sockUser ? { user: sockUser, sendMessage: async () => {} } : null),
        mainAdmins: ['222'],
        subAdmins: { 1: '444' },
        setMainBotEnabled: async (enabled) => {
            hookCalls.push(enabled);
            power.setEnabled(enabled);
            sockUser = enabled ? { id: '8801700000002@s.whatsapp.net' } : null;
            return { enabled, connected: enabled, seconds: 1.2 };
        }
    };
    const cb = (data, from = 111) => ({ callback_query: { id: 'cb' + Math.random(), from: { id: from }, data, message: { message_id: 5, chat: { id: from, type: 'private' } } } });
    const buttonsOf = () => sent.flatMap(x => [...(x.body.reply_markup?.inline_keyboard || []).flat(),
        ...[...String(x.body.rich_message?.html || '').matchAll(/<tg-button\s([^>]*)>([^<]*)</g)].map(m => ({ callback_data: (m[1].match(/data="([^"]+)"/) || [])[1], style: (m[1].match(/style="([^"]+)"/) || [])[1], text: m[2] }))]);
    const textsOf = () => sent.map(x => (x.body.text || '') + ' ' + (x.body.rich_message?.html || '')).join('\n').replace(/<[^>]+>/g, ' ');

    // Bots & Backup category carries the button.
    let r = await tc.handleTelegramUpdate(cb('mcat:bots'), deps);
    assert.ok(buttonsOf().some(b => b.callback_data === 'mainpower'), 'Main Bot ON/OFF button in Bots & Backup');

    sent.length = 0;
    r = await tc.handleTelegramUpdate(cb('mainpower'), deps);
    assert.strictEqual(r.action, 'main-power-menu');
    assert.ok(/Main Bot[^\n]*ON/.test(textsOf()), 'toggle screen lists ON state above buttons');
    const offBtn = buttonsOf().find(b => b.callback_data === 'mainpower:off');
    assert.ok(offBtn, 'OFF button while ON');
    assert.strictEqual(offBtn.style, 'danger', 'OFF button red');
    assert.ok(buttonsOf().some(b => /Back/.test(b.text)), 'Back present');
    assert.ok(buttonsOf().some(b => b.callback_data === 'menu'), 'Main Menu present');

    sent.length = 0;
    r = await tc.handleTelegramUpdate(cb('mainpower:off'), deps);
    assert.strictEqual(r.action, 'main-bot-off');
    assert.deepStrictEqual(hookCalls, [false]);
    assert.strictEqual(power.isEnabled(), false, 'OFF persisted after tap');
    assert.ok(/Main Bot[^\n]*OFF/.test(textsOf()), 'screen edits to OFF state');

    sent.length = 0;
    r = await tc.handleTelegramUpdate(cb('mainpower'), deps);
    const onBtn = buttonsOf().find(b => b.callback_data === 'mainpower:on');
    assert.ok(onBtn, 'ON button while OFF');
    assert.strictEqual(onBtn.style, 'success', 'ON button green');

    sent.length = 0;
    r = await tc.handleTelegramUpdate(cb('mainpower:on'), deps);
    assert.strictEqual(r.action, 'main-bot-on', 'ON confirms only after connected');
    assert.strictEqual(power.isEnabled(), true);

    // ON but WhatsApp not open yet -> honest pending + retry, not fake ON.
    deps.setMainBotEnabled = async (enabled) => { power.setEnabled(enabled); return { enabled, connected: false, seconds: 45 }; };
    sent.length = 0;
    r = await tc.handleTelegramUpdate(cb('mainpower:on'), deps);
    assert.strictEqual(r.action, 'main-bot-on-pending');
    assert.ok(buttonsOf().some(b => b.callback_data === 'mainpower:on'), 'retry button on pending');

    // Owner/Admin alada (2026-12-14): Bot Admin (222) may NOT; guest/sub neither.
    deps.setMainBotEnabled = async (enabled) => { power.setEnabled(enabled); sockUser = enabled ? { id: 'x@s.whatsapp.net' } : null; return { enabled, connected: enabled }; };
    r = await tc.handleTelegramUpdate(cb('mainpower', 222), deps);
    assert.strictEqual(r.action, 'owner-only-denied', 'Bot Admin denied (owner-only)');
    sent.length = 0;
    r = await tc.handleTelegramUpdate(cb('mainpower', 333), deps);
    assert.strictEqual(r.action, 'guest-denied');
    assert.ok(!textsOf().includes('Main Bot Power'), 'guest sees no Main Bot label');
    r = await tc.handleTelegramUpdate(cb('mainpower:off', 444), deps);
    assert.strictEqual(r.action, 'sub-admin-denied', 'sub owner cannot power main bot');

    // --- Static wiring: OFF gates + sub notice paths ---
    const idx = fs.readFileSync('index.js', 'utf8');
    assert.ok(idx.includes('__mahiruSetMainBotEnabled'), 'power hook in index');
    assert.ok(idx.includes("Main Bot OFF — WhatsApp socket create হবে না"), 'boot OFF gate');
    assert.ok(idx.includes("Main Bot OFF — reconnect হবে না"), 'reconnect OFF gate');
    assert.ok(idx.includes("__mahiruBotKind = 'main'"), 'main socket tagged');
    const sub = fs.readFileSync('lib/subBots.js', 'utf8');
    assert.ok(sub.includes("__mahiruBotKind = 'sub'"), 'sub socket tagged');
    assert.ok(sub.includes('connectionCardText'), 'sub connect card uses shared builder');
    assert.ok(sub.includes('pendingWaNotice'), 'disconnect notice queued for reconnect card');
    assert.ok(sub.includes('MAHIRU BOT OFF'), 'sub OFF notice to own inbox');
    assert.ok(sub.includes('MAHIRU BOT LOGGED OUT'), 'sub logout/remove notice to own inbox');
    const on = fs.readFileSync('lib/ownerNotify.js', 'utf8');
    assert.ok(on.includes('error-report-owner-only'), 'error exclusion guard present');

    fs.rmSync(tmp, { recursive: true, force: true });
    console.log('check-main-power-sub-notice OK');
})().catch((e) => { console.error(e); process.exit(1); });
