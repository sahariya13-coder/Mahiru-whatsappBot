const assert = require('assert');
const fs = require('fs');
const wa = require('../lib/waPairSystem');
(async () => {
  // TG ID button = URL button, deep link start=tgid (text link na)
  const tb = wa.tgButtons();
  assert.ok(tb[0].url.includes('t.me/') && tb[0].url.includes('?start=tgid'), 'url button deep link');
  assert.strictEqual(tb[1].id, '.pairskip');
  assert.deepStrictEqual(wa.codeButtons().map(b => b.id),
    ['.pairresend', '.pairnumchange', '.paircancel']);
  // Copy Code button shobar age, copyCode = exact code (cta_copy)
  const cb = wa.codeButtons('ABCD1234');
  assert.strictEqual(cb[0].text, '📋 Copy Code');
  assert.strictEqual(cb[0].copyCode, 'ABCD1234');
  assert.deepStrictEqual(cb.slice(1).map(b => b.id),
    ['.pairresend', '.pairnumchange', '.paircancel']);
  // Code boro/sposto alada line-e
  assert.ok(wa.codeText({ number: '8801888888888' }, 'ABCD1234')
    .includes('*Pairing Code*\n\n*ABCD1234*'), 'code alada boro line-e');
  // Relay payload-e cta_copy name + copy_code jay
  const src = require('fs').readFileSync('lib/waPairSystem.js', 'utf8');
  assert.ok(src.includes("name: 'cta_copy'") && src.includes('copy_code: String(b.copyCode)'),
    'cta_copy payload');

  const sent = [];
  const sock = { user: { id: '8801000000000@s.whatsapp.net' },
    sendMessage: async (c, m) => { sent.push(m.text || ''); return { key: { id: 'm' + sent.length } }; } };
  let bots = [];
  const calls = [];
  const subBots = {
    ramInfo: () => ({ current: bots.length, maxSubBots: 5, canAdd: 5 - bots.length }),
    listSubBots: () => bots,
    addSubBot: async (n, opts) => { calls.push(['add', n, opts?.meta]);
      bots = [{ slot: 1, status: 'pairing', connected: false, number: n }];
      return { slot: 1, code: 'ABCD1234' }; },
    resendSubBotCode: async (s) => { calls.push(['resend', s]); return { slot: 1, code: 'WXYZ9876' }; },
    cancelSubBotPairing: async (s) => { calls.push(['cancel', s]); bots = []; return { slot: 1 }; },
    findSlotByWaOwner: () => 1,
  };
  const admins = {};
  const telegramControl = {
    getSubAdmins: () => admins,
    setSubAdmin: (slot, id) => { admins[slot] = String(id); },
    slotsForSubAdmin: (id) => Object.entries(admins).filter(([, v]) => String(v) === String(id)).map(([k]) => Number(k)),
    getSubBotUserLimitSettings: () => ({ default: 1, overrides: {} }),
    getTgUsernameId: (u) => u === 'rahim' ? '555000111' : null,
    tgConfig: () => ({ token: '' }),
  };
  const ctx = (rawText) => ({ sock, chatId: 'g1@g.us', message: {}, rawText, isGroup: true,
    senderCands: ['8801999999999@s.whatsapp.net'], subBots, telegramControl });

  // Group-e .pair -> number step
  assert.strictEqual(await wa.handleWaPair(ctx('.pair')), true);
  // Plain prompt age nischit, tarpor Cancel button card/fallback
  assert.ok(sent.at(-2).includes('Bot Pair') && sent.at(-2).includes('number লিখো') && sent.at(-2).includes('Cancel'),
    'pair card-e number chawa, Cancel lekhar upay shoho');
  assert.ok(sent.at(-1).includes('.pairmy') && sent.at(-1).includes('.paircancel'),
    'tarpor nijer number + Cancel button');
  assert.deepStrictEqual(wa.pairCardButtons({ owner: true }).map(b => b.id),
    ['.pairmy', '.pairadd', '.pairlist', '.paircancel'], 'owner card button');
  assert.deepStrictEqual(wa.pairCardButtons({}).map(b => b.id),
    ['.pairmy', '.paircancel'], 'user card button');
  // Number -> code group-ei + button hints
  assert.strictEqual(await wa.handleWaPair(ctx('8801888888888')), true);
  assert.ok(sent.some(t => t.includes('ABCD1234')), 'code in group');
  // Relay nai mock-e: button fail -> code alada message-e fallback
  // (shudhu exact code, long-press copy), tar age card-e button hints
  assert.strictEqual(sent.at(-1), 'ABCD1234', 'copy fallback alada code message');
  assert.ok(sent.at(-2).includes('.pairresend') && sent.at(-2).includes('Copy Code'),
    'raw button ids + copy hint');
  assert.strictEqual(calls[0][2].waOwner, '8801999999999', 'waOwner meta');
  // Resend 30s lock
  await wa.handleWaPair(ctx('.pairresend'));
  assert.ok(sent.at(-1).includes('second পর'), 'resend lock');
  assert.ok(!calls.some(c => c[0] === 'resend'));
  // Connect -> TG ID ask (watcher 3s)
  bots = [{ slot: 1, status: 'connected', connected: true, number: '8801888888888' }];
  await new Promise(r => setTimeout(r, 3400));
  assert.ok(sent.some(t => t.includes('TG ID') && t.includes('?start=tgid')), 'tg ask + deep link');
  // Username -> bind
  assert.strictEqual(await wa.handleWaPair(ctx('@rahim')), true);
  assert.strictEqual(admins[1], '555000111', 'username bind');
  assert.ok(sent.at(-1).includes('Bind হইছে'));

  // Skip path: notun flow inbox-e
  const ctx2 = (rawText) => ({ sock, chatId: '8801777777777@s.whatsapp.net', message: {}, rawText,
    isGroup: false, senderCands: ['8801777777777@s.whatsapp.net'], subBots, telegramControl });
  bots = [];
  await wa.handleWaPair(ctx2('.pair 8801666666666'));
  bots = [{ slot: 1, status: 'connected', connected: true }];
  await new Promise(r => setTimeout(r, 3400));
  await wa.handleWaPair(ctx2('.pairskip'));
  assert.ok(sent.at(-1).includes('Skip'), 'skip ok');
  // Pore bind command
  await wa.handleWaPair(ctx2('.pair bind 777000222'));
  assert.strictEqual(admins[1], '555000111', 'already bound onno id-te bodlay na');

  // Cancel/trigger escape (Msk live 2026-12-16 1:58 PM): number
  // stage-e Cancel likhle batil, catalog trigger likhle flow
  // batil hoiya normal path (false), bhul digit-e warning.
  const ctx3 = (rawText) => ({ sock, chatId: '8801555555555@s.whatsapp.net', message: {}, rawText,
    isGroup: false, senderCands: ['8801555555555@s.whatsapp.net'], subBots, telegramControl });
  await wa.handleWaPair(ctx3('.pair'));
  assert.strictEqual(await wa.handleWaPair(ctx3('123')), true, 'bhul digit warning, flow thake');
  assert.ok(sent.at(-1).includes('Cancel'), 'warning-e Cancel lekhar upay');
  assert.strictEqual(await wa.handleWaPair(ctx3('Cancel')), true, 'Cancel likhle batil');
  assert.ok(sent.at(-1).includes('বাতিল'), 'cancel confirm');
  await wa.handleWaPair(ctx3('.pair'));
  assert.strictEqual(await wa.handleWaPair(ctx3('Ryze paid file lagbe')), false,
    'catalog trigger pair atkay na, normal path-e jay');
  await wa.handleWaPair(ctx3('.pair'));
  assert.strictEqual(await wa.handleWaPair(ctx3('বাতিল')), true, 'Bangla batil-o kaj kore');

  // Telegram /start tgid card + normal /start home pairing option
  const tc = fs.readFileSync('lib/telegramControl.js', 'utf8');
  assert.ok(tc.includes("=== 'tgid'"), 'deep link payload');
  assert.ok(tc.includes("copyButton('TG ID', auth.senderId)"), 'copy_text button');
  assert.ok(tc.includes('<code>${escCode(String(senderId))}</code>'), 'tap-copy code');
  assert.ok(tc.includes("callback_data: role === 'main' ? 'menu' : 'guestmenu'"), 'home button');
  assert.ok(tc.includes('addSubBotButton()'), 'home pairing option ager moto');
  const main = fs.readFileSync('main.js', 'utf8');
  assert.ok(main.includes("require('./lib/waPairSystem').handleWaPair"), 'main wired');
  assert.ok(main.includes("rawText.trim().toLowerCase() === '.pair'"), 'owner .pair card route');
  console.log('check-wa-pair OK');
})().catch(e => { console.error(e); process.exit(1); });
