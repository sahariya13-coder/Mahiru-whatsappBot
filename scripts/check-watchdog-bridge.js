'use strict';
/** Watchdog bridge assert (Msk 2026-12-18): backup/order/payment/
 * broadcast/update queue, callback, main/sub scope. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

process.env.WATCHDOG_WEBHOOK_URL = 'https://example.invalid/watchdog-secret';
process.env.WATCHDOG_PUBLIC_BASE = 'http://example.invalid:30420';
delete process.env.BACKUP_TG_BOT_TOKEN;
delete process.env.TELEGRAM_BOT_TOKEN;

// CI-te npm install thake na: baileys stub (commands/backup require kore).
const Module = require('module');
const realLoad = Module._load;
Module._load = function (request, ...args) {
  if (request === '@whiskeysockets/baileys') return { downloadContentFromMessage: async () => [] };
  return realLoad.call(this, request, ...args);
};

const posted = [];
const realFetch = global.fetch;
global.fetch = async (url, opts = {}) => {
  posted.push({ url: String(url), body: opts.body ? JSON.parse(opts.body) : null });
  return { ok: true, status: 200, text: async () => '{}', json: async () => ({}) };
};

(async () => {
  const bridge = require('../lib/watchdogBridge');
  const shopFile = path.join(root, 'data', 'shop.json');
  const shopExisted = fs.existsSync(shopFile);
  const shopBefore = shopExisted ? fs.readFileSync(shopFile) : null;
  const stateFile = path.join(root, 'data', 'watchdog-bridge.json');
  const stateExisted = fs.existsSync(stateFile);
  try {
    // Callback URL-e secret, public base theke.
    const cb = bridge.callbackUrl();
    assert(cb && cb.startsWith('http://example.invalid:30420/watchdog-callback/'), 'callback_url nai');
    assert(!cb.includes('watchdog-secret'), 'webhook secret callback-e leak');

    // Queue shape normalize: watchdog-er sob rokom payload.
    const items = bridge.normalizeItems({
      backups: ['backup_request', 'restore_last', 'restore_file|FILEID'],
      update_request: true,
      delivery_queue: [{ order_id: 'MSK-1', text: 'hi' }],
      broadcast_queue: [{ text: 'hello', target: 'all' }],
      orders: [{ order_id: 'MSK-2', decision: 'accept' }],
    });
    assert.strictEqual(items.length, 7, 'normalize count vul: ' + items.length);
    assert(bridge.hasQueues({ backups: ['backup_request'] }), 'hasQueues backup nai');
    assert(!bridge.hasQueues({ ok: true }), 'hasQueues false positive');
    // Nested/boolean queue shape-eo backup request hariye jabe na.
    assert.strictEqual(bridge.normalizeItems({ data: { backups: ['backup_request'] } }).length, 1,
      'nested backup queue nai');
    assert.strictEqual(bridge.normalizeItems({ backup_queue: true })[0].type, 'backup_request',
      'boolean backup queue nai');
    assert(bridge.hasQueues({ result: { backups: ['backup_request'] } }), 'nested hasQueues nai');

    // Fake main sock: buyer message + broadcast group.
    const sent = [];
    const fakeSock = {
      user: { id: 'bot@s.whatsapp.net' },
      __mahiruConnectionState: 'open',
      sendMessage: async (jid, content) => { sent.push({ jid, content }); return { key: { id: 'x' } }; },
      groupFetchAllParticipating: async () => ({ '111@g.us': { subject: 'G1' }, '222@g.us': { subject: 'G2' } }),
    };
    bridge.setMainSocketGetter(() => fakeSock);

    // Order accept + delivery time buyer message.
    const shop = require('../lib/shop');
    const item = shop.addItem('Watchdog Test Item | 100');
    const order = shop.createOrder({ item, buyerJid: '8801000000000@s.whatsapp.net', buyerLabel: 'Test Buyer', chatId: '8801000000000@s.whatsapp.net', slot: null });
    shop.attachProof(order.id, { kind: 'photo', caption: '' });
    let results = await bridge.processQueues({ orders: [{ bot: 'Main Bot', order_id: order.id, decision: 'accept', delivery_time: 'আগামীকাল' }] });
    assert(results[0].ok && results[0].status === 'paid', 'order accept fail: ' + JSON.stringify(results));
    assert(sent.some(s => String(s.content.text || '').includes('আগামীকাল')), 'delivery time buyer message nai');

    // Order cancel + preset reason.
    const order2 = shop.createOrder({ item, buyerJid: '8801000000000@s.whatsapp.net', buyerLabel: 'Test Buyer', chatId: '8801000000000@s.whatsapp.net', slot: null });
    shop.attachProof(order2.id, { kind: 'photo', caption: '' });
    results = await bridge.processQueues({ orders: [{ bot: 'Main Bot', order_id: order2.id, decision: 'cancel', reason: 'Payment received হয়নি' }] });
    assert(results[0].ok && results[0].status === 'cancelled', 'order cancel fail');
    assert(sent.some(s => String(s.content.text || '').includes('Payment received হয়নি')), 'cancel reason buyer message nai');

    // Delivery text buyer-ke + delivered status.
    results = await bridge.processQueues({ delivery_queue: [{ bot: 'Main Bot', order_id: order.id, text: 'delivery-content-xyz' }] });
    assert(results[0].ok, 'delivery fail: ' + JSON.stringify(results));
    assert(sent.some(s => String(s.content.text || '').includes('delivery-content-xyz')), 'delivery text nai');
    assert.strictEqual(shop.getOrder(order.id).status, 'delivered', 'delivered status nai');

    // Broadcast main group-e.
    sent.length = 0;
    results = await bridge.processQueues({ broadcast_queue: [{ text: 'broadcast-xyz', target: 'main' }] });
    assert(results[0].ok && sent.filter(s => s.jid.endsWith('@g.us')).length === 2, 'broadcast fail');

    // Backup request: event=backup, sohoj tarikh, file URL.
    posted.length = 0;
    results = await bridge.processQueues({ backups: ['backup_request'] });
    assert(results[0].ok, 'backup fail: ' + JSON.stringify(results));
    const backupEvent = posted.map(p => p.body).find(b => b && b.event === 'backup');
    assert(backupEvent && backupEvent.backup_file && backupEvent.backup_url, 'backup event/file url nai');
    assert(backupEvent.backup_base64 && backupEvent.file_base64, 'backup base64 field nai');
    assert(/^\d{1,2} [A-Z][a-z]{2} \d{4}, /.test(backupEvent.backup_time), 'backup tarikh sohoj na: ' + backupEvent.backup_time);
    assert(fs.existsSync(path.join(root, 'data', 'watchdog-last-backup.json.gz')), 'last backup save nai');

    // Khali order/buyer_message entry: nirobe bad, error noy
    // (live 2026-12-18 rate proti minute error spam hochhilo).
    results = await bridge.processQueues({ orders: [{}], decisions: [{ type: 'order' }], buyer_messages: [{}] });
    assert(results.every(r => r.ok), 'khali entry-te error: ' + JSON.stringify(results));
    results = await bridge.processQueues({ buyer_messages: [{ type: 'buyer_message', text: 'hi' }] });
    assert(results[0].ok && results[0].skipped === 'empty-buyer-message', 'target chara buyer_message bad jayni');

    // Nosto restore file: restore hobe na, error asbe.
    results = await bridge.processQueues({ backups: [{ type: 'restore_file', content_base64: Buffer.from('not a backup').toString('base64') }] });
    assert(!results[0].ok, 'nosto restore file accept hoise');

    // Heartbeat extras: callback, sub nam list, session, ryze.
    const extras = await bridge.heartbeatExtras();
    assert(extras.callback_url && Array.isArray(extras.sub_bots) && 'session_ok' in extras && 'ryze_status' in extras,
      'heartbeat extras nai');

    // Order proof notice: buyer number jabe na.
    posted.length = 0;
    await bridge.notifyOrderProof(shop.getOrder(order.id), { sock: fakeSock, buffer: Buffer.from('img'), media: { kind: 'photo', mime: 'image/jpeg', fileName: 'proof.jpg' } });
    const orderEvent = posted.map(p => p.body).find(b => b && b.event === 'order');
    const payEvent = posted.map(p => p.body).find(b => b && b.event === 'payment_screenshot');
    assert(orderEvent && payEvent && payEvent.screenshot_url, 'order/payment event nai');
    assert(!JSON.stringify(posted).includes('8801000000000'), 'buyer number watchdog-e geche');

    // HTTP callback: vul secret 401, thik secret queue process.
    const mockRes = () => ({ code: null, body: '', writeHead(c) { this.code = c; }, end(b) { this.body = b || ''; } });
    const mockReq = (body) => ({
      method: 'POST',
      async *[Symbol.asyncIterator]() { yield Buffer.from(body); },
    });
    let res = mockRes();
    await bridge.handleHttp(mockReq('{}'), res, '/watchdog-callback/deadbeef');
    assert.strictEqual(res.code, 401, 'vul secret-e 401 nai');
    res = mockRes();
    const secret = cb.split('/').pop();
    await bridge.handleHttp(mockReq(JSON.stringify({ broadcast_queue: [{ text: 'cb-xyz', target: 'main' }] })), res, '/watchdog-callback/' + secret);
    assert.strictEqual(res.code, 200, 'callback 200 nai: ' + res.body);

    // Wire check: heartbeat/shop/backup/server/index.
    assert(read('lib/watchdogHeartbeat.js').includes('heartbeatExtras'), 'heartbeat extras wire nai');
    assert(read('commands/shop.js').includes('notifyOrderProof'), 'shop proof wire nai');
    assert(read('commands/backup.js').includes('notifyBackup'), 'backup wire nai');
    assert(read('lib/videoStickerServer.js').includes('watchdog-callback'), 'callback server wire nai');
    assert(read('index.js').includes('setMainSocketGetter'), 'index wire nai');
    assert(read('lib/watchdogHeartbeat.js').includes('pollQueues'), 'queue poll wire nai');

    // Live fix (2026-12-18): Altare-te SERVER_IP/env na thakleo
    // callback_url automatic, nam/ping sob field-e, poll event.
    const savedBase = process.env.WATCHDOG_PUBLIC_BASE;
    delete process.env.WATCHDOG_PUBLIC_BASE;
    // Panel-er private SERVER_IP thakleo callback Altare host-ei
    // jabe, private address-e na (live backup queue hariye geche).
    process.env.SERVER_IP = '172.18.0.5';
    process.env.HOST_PROVIDER = 'Altare';
    process.env.SERVER_PORT = '30420';
    const autoCb = bridge.callbackUrl();
    assert(autoCb && autoCb.startsWith('http://sg-sgp06.altare.global:30420/watchdog-callback/'),
      'Altare automatic callback_url nai: ' + autoCb);
    // HOST_PROVIDER export na thakleo (startup bodle gele) panel
    // port thaklei callback_url Altare host-e hobe, faka na —
    // live-e sondhyay backup queue asheni ei karonei hote pare.
    delete process.env.HOST_PROVIDER;
    const autoCb2 = bridge.callbackUrl();
    assert(autoCb2 && autoCb2.startsWith('http://sg-sgp06.altare.global:30420/watchdog-callback/'),
      'HOST_PROVIDER chara callback_url nai: ' + autoCb2);
    process.env.WATCHDOG_PUBLIC_BASE = savedBase;
    delete process.env.SERVER_IP;
    // Status-e nam dubar na: bots lekhay nam thakbe na.
    assert(!read('lib/watchdogHeartbeat.js').includes("names.join(', ')"),
      'bots lekhay nam dubar jabe');
    assert(Array.isArray(extras.sub_bot_names) && Array.isArray(extras.bot_names) && 'ryze_ping' in extras,
      'nam/ping alias nai');
    posted.length = 0;
    await bridge.pollQueues();
    assert(posted.some(x => x.body && x.body.event === 'queue_poll' && x.body.callback_url),
      'queue poll event nai');

    console.log('check-watchdog-bridge PASS');
  } finally {
    global.fetch = realFetch;
    if (shopExisted) fs.writeFileSync(shopFile, shopBefore);
    else try { fs.rmSync(shopFile, { force: true }); } catch {}
    if (!stateExisted) try { fs.rmSync(stateFile, { force: true }); } catch {}
  }
})().catch(e => { console.error(e); process.exit(1); });
