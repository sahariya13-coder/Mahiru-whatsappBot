const assert = require('assert');
const fs = require('fs');
const { handleSubPairCommand, isSubPairCommand } = require('../lib/subPairCommand');
(async () => {
  assert.ok(isSubPairCommand('.subbot add 01x'));
  assert.ok(!isSubPairCommand('.subpair 01x'), 'no duplicate new command name');
  assert.ok(!isSubPairCommand('.subbots'));
  const sent = [];
  const sock = { sendMessage: async (c, m) => { sent.push(m); return { key: { id: 'k' } }; } };
  let bots = [{ slot: 1, status: 'connected', connected: true, connectedNumber: '8801000000001', number: '8801000000001' }];
  const calls = [];
  const subBots = {
    ramInfo: () => ({ usedMb: 200, limitMb: 2048, maxSubBots: 5, canAdd: 3 }),
    listSubBots: () => bots,
    addSubBot: async (n) => { calls.push(['add', n]); bots = [...bots, { slot: 2, status: 'pairing', connected: false, number: '880' + n.slice(1), pairingCode: 'ABCD1234' }]; return { slot: 2, code: 'ABCD1234' }; },
    resendSubBotCode: async (s) => { calls.push(['resend', s]); return { slot: Number(s), code: 'WXYZ9876' }; },
    cancelSubBotPairing: async (s) => { calls.push(['cancel', s]); return { slot: Number(s) }; },
    removeSubBot: async (s) => calls.push(['delete', s]),
    setSubBotEnabled: async (s, e) => { calls.push(['enabled', s, e]); return { slot: Number(s) }; },
  };
  const run = (rawText, o = {}) => handleSubPairCommand({ sock, chatId: 'x@s.whatsapp.net', message: {}, rawText, isGroup: false, isOwner: true, subBots, ...o });
  await run('.subbot add 01000000002');
  assert.ok(sent.some(m => String(m.text || '').includes('ABCD1234') && String(m.text || '').includes('+8801000000002')), 'code + number');
  // Full fork: Copy Code native cta_copy interactiveButtons-e,
  // alada plain code/fallback reply na.
  assert.ok(sent.some(m => (m.interactiveButtons || []).some(b =>
    b.name === 'cta_copy' && JSON.parse(b.buttonParamsJson).copy_code === 'ABCD1234')),
    'copy code native cta_copy nai');
  await run('.subbot resend');
  assert.ok(sent.some(m => (m.interactiveButtons || []).some(b =>
    b.name === 'cta_copy' && JSON.parse(b.buttonParamsJson).copy_code === 'WXYZ9876')),
    'resend copy code native cta_copy nai');
  await run('.subbot list');
  assert.ok(String(sent.at(-1).text || '').includes('+8801000000001') && String(sent.at(-1).text || '').includes('Connected'), 'list connected number');
  await run('.subbot cancel');
  assert.ok(calls.some(c => c[0] === 'cancel' && Number(c[1]) === 2));
  await run('.subbot off 1'); await run('.subbot on 1'); await run('.subbot delete 1');
  assert.ok(calls.some(c => c[0] === 'enabled' && c[2] === false));
  assert.ok(calls.some(c => c[0] === 'delete'));
  const before = calls.length;
  await run('.subbot add 01000000003', { isGroup: true });
  await run('.subbot add 01000000003', { isOwner: false });
  assert.strictEqual(calls.length, before, 'group/non-owner blocked');
  assert.ok(!String(sent.at(-1).text || '').includes('ABCD'), 'no code leak');
  const main = fs.readFileSync('main.js', 'utf8');
  assert.ok(main.includes("require('./lib/subPairCommand').handleSubPairCommand"), 'wired');
  assert.ok(main.indexOf('subPairCommand') < main.indexOf('isRulesViewTrigger'), 'before gates');
  assert.ok(fs.readFileSync('lib/subBots.js', 'utf8').includes('cancelSubBotPairing'));
  console.log('check-subbot-wa: all assertions passed');
})().catch(e => { console.error(e); process.exit(1); });
