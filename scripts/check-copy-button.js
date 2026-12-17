// Copy button sob jaygay (Msk screenshot 2026-12-15): jekhane copy
// system, sekhane 📋 Copy <jinish> button, click-ei copy.
const assert = require('assert');
const fs = require('fs');
const tg = fs.readFileSync('lib/telegramControl.js', 'utf8');
const tc = require('../lib/telegramControl');
assert.deepStrictEqual(tc.copyButton('Key', 'abc'),
    { text: '📋 Copy Key', copy_text: { text: 'abc' } });
assert.deepStrictEqual(tc.copyCodeButton('1234'),
    { text: '📋 Copy Code', copy_text: { text: '1234' } });
// Backup key (Telegram + WhatsApp), short link, invite link, TG ID
assert.ok(tg.includes("copyButton('Key', r.key)"), 'TG backup Copy Key nai');
assert.ok(tg.includes("copyCode: String(r.key)"), 'WA backup Copy Key nai');
assert.ok(tg.includes("copyCode: String(key)"), 'Full backup Copy Key nai');
assert.ok(tg.includes("copyButton('Link', short)"), 'Short link Copy nai');
assert.ok(tg.includes("copyButton('Link', 'https://chat.whatsapp.com/' + code)"), 'Invite Copy Link nai');
assert.ok(tg.includes("copyButton('TG ID', auth.senderId)"), 'Copy TG ID nai');
assert.ok(!tg.includes('TG ID Copy'), 'puran TG ID Copy label roye geche');
// WhatsApp: resetlink + transfer env
assert.ok(fs.readFileSync('commands/resetlink.js', 'utf8').includes("'📋 Copy Link'"));
assert.ok(fs.readFileSync('commands/transfer.js', 'utf8').includes("'📋 Copy Env'"));
// Pairing code age thekei duijaygay
assert.ok(fs.readFileSync('lib/waPairSystem.js', 'utf8').includes("'📋 Copy Code'"));
assert.ok(fs.readFileSync('lib/subPairCommand.js', 'utf8').includes("'📋 Copy Code'"));
// cta_copy params shudhu display_text+copy_code, id extra na
// (Msk live 2026-12-16: Copy button tap-e kaj kore na)
for (const f of ['lib/waPairSystem.js', 'lib/buttonEngine.js', 'lib/channelToWhatsApp.js']) {
    const src = fs.readFileSync(f, 'utf8');
    assert.ok(!/cta_copy[\s\S]{0,200}?id:\s*String\(b\.(copyCode|id)/.test(src), f + ' cta_copy-te id extra ache');
    assert.ok(src.includes('copy_code:'), f + ' cta_copy copy_code nai');
}
const shopCmdSrc = fs.readFileSync('commands/shop.js', 'utf8');
// Tin nombor (Msk 2026-12-16 7:31-7:36 PM): native cta_copy
// DM-e official/owner/itsuki sob shape live fail, tai sob ek
// card-e — Payment Information number alada line-e long press
// copy, niche customize Order Button (link/reply), alada
// Copy card/button nai, Catalog DM-e cta_copy nai.
assert.ok(shopCmdSrc.includes('shop.activeOrderButtons()') &&
    shopCmdSrc.includes('Payment Information ek card-e, alada Copy card nai') &&
    shopCmdSrc.includes('alada line-e long press copy') &&
    !shopCmdSrc.includes("type: 'cta_copy'"),
    'shop ek card + Order Button nai / cta_copy roye geche');
assert.ok(!shopCmdSrc.includes('plain number alada message-e fallback'),
    'shop-e alada plain number fallback roye geche');
// bKash/Nagad Copy reply button (Msk 2026-12-17): card-e button,
// tap-e number alada message-e, proof na.
assert.ok(shopCmdSrc.includes('shop.payCopyButtons()') &&
    shopCmdSrc.includes('copy\\s+(bkash|nagad|rocket|upay|number)\\s+number'),
    'bKash/Nagad copy button nai');
assert.ok(fs.readFileSync('lib/shop.js', 'utf8').includes('payCopyButtons'),
    'lib payCopyButtons nai');
// Sob path compare (Msk 2026-12-16 1:53 PM): group shape DM-e
// live fail, tai private all-cta_copy research combo — biz
// v9/mixed + bot biz_bot=1 + messageVersion 1 + CTA cap 3.
// Group path (channelToWhatsApp) unchanged, bot node nai.
const waPairSrc = fs.readFileSync('lib/waPairSystem.js', 'utf8');
// Itsukichann/Baileys fork diff (Msk 2026-12-16 5:42 PM
// "Ok kor"): pura library na, shudhu missing node ongsho —
// private interactive-e body + nativeFlow buttons, biz
// actual_actors/host_storage/privacy_mode_ts + v9/mixed +
// quality_control, bot/viewOnce/messageParamsJson na.
// 1 copy/message split + PN target ager motoi, group unchanged.
assert.ok(!waPairSrc.includes('private copy split 1-per-message') &&
    !waPairSrc.includes('private via-none visible fallback') &&
    waPairSrc.includes('buttons.every(b => b.copyCode)') &&
    waPairSrc.includes('Itsukichann/Baileys fork diff') &&
    waPairSrc.includes("actual_actors: '2', host_storage: '2'") &&
    waPairSrc.includes('privacy_mode_ts') &&
    waPairSrc.includes("tag: 'quality_control', attrs: { source_type: 'third_party' }") &&
    waPairSrc.includes('nativeFlowMessage: { buttons: flowButtons }') &&
    waPairSrc.includes('target = preResolved.target') &&
    !waPairSrc.includes("tag: 'bot'"),
    'Catalog DM Copy itsuki-node same-message nai');
const storeSrc = fs.readFileSync('lib/lightweight_store.js', 'utf8');
assert.ok(storeSrc.includes('pnJid') && storeSrc.includes('lidJid') &&
    storeSrc.includes('registerChatPair') &&
    storeSrc.includes('messaging-history.set'),
    'slimChat pnJid/lidJid + history pair register nai');
// Pair Copy live fail (Msk 2026-12-16 1:55 PM): pairing card
// mixed (cta_copy + quick_reply) chilo boila Catalog all-copy
// private combo path-e jaito na, card invisible. Private mixed
// copy ekhon split — Copy alada all-cta_copy card (quote chara,
// LID hoile PN), Resend/Cancel alada quick_reply card.
assert.ok(waPairSrc.includes('private mixed split') &&
    waPairSrc.includes('buttons.filter(b => b.copyCode)') &&
    waPairSrc.includes('getPNForLID') &&
    waPairSrc.includes('[COPY] private native cta_copy itsuki-node relay'),
    'pair mixed Copy split + PN target nai');
const chanSrc = fs.readFileSync('lib/channelToWhatsApp.js', 'utf8');
assert.ok(chanSrc.includes("content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }]") &&
    !chanSrc.includes('biz_bot'),
    'group button shape bodle geche');
console.log('check-copy-button ok');
// LID target same regression (Msk live log 2026-12-16 2:20 PM:
// order plain sent, COPY relay 2/2, chat lid target same, client
// render kore nai). Karon getPNForLID mapping store khali hoile
// null, ar buyer alt/buyerKeys dekha hoito na. Resolver ekhon
// alt -> signal -> lid_map -> session, via log-e, number na.
(async () => {
    const { resolveCopyTarget } = require('../lib/waPairSystem');
    const stored = [];
    const sockNull = { signalRepository: { lidMapping: {
        getPNForLID: async () => null,
        storeLIDPNMappings: async (m) => { stored.push(m); } } } };
    const lid = '123456789012345@lid';
    let r = await resolveCopyTarget(sockNull, lid, null,
        { altJids: [lid, '8801000000000@s.whatsapp.net'] });
    assert.strictEqual(r.via, 'alt', 'buyerKeys PN alt diye resolve hoilo na');
    assert.ok(r.target.endsWith('@s.whatsapp.net'), 'target PN na');
    assert.strictEqual(stored.length, 1, 'mapping store-e save hoilo na');
    r = await resolveCopyTarget(sockNull, lid,
        { key: { remoteJid: lid, remoteJidAlt: '8801000000000@s.whatsapp.net', fromMe: false } });
    assert.strictEqual(r.via, 'alt', 'message remoteJidAlt diye resolve hoilo na');
    r = await resolveCopyTarget(sockNull, lid,
        { key: { remoteJid: lid, remoteJidAlt: '8801000000000@s.whatsapp.net', fromMe: true } });
    assert.strictEqual(r.via, 'none', 'fromMe alt bhul recipient-e gelo');
    assert.strictEqual(r.target, lid, 'fromMe target bodle gelo');
    const sockSignal = { signalRepository: { lidMapping: {
        getPNForLID: async () => '8801000000000' } } };
    r = await resolveCopyTarget(sockSignal, lid, null);
    assert.strictEqual(r.via, 'signal', 'signal mapping fallback nai');
    // Catalog DM cta_copy bad (tin nombor), via log ekhon
    // waPairSystem relay/diag-ei thake.
    assert.ok(waPairSrc.includes("'via', via") &&
        waPairSrc.includes("'via', r?.via"),
        'copy via log nai');
    assert.ok(fs.readFileSync('main.js', 'utf8')
        .includes('registerLidMapping(message)'),
        'main incoming LID alt save kore na');
    // via none regression (Msk live log 2026-12-16 2:27 PM:
    // chat lid target same via none — alt/signal/lid_map/session
    // kono source-ei PN chilo na). PN capture gap fix:
    // senderPn candidates, contact pair preserve, lid-mapping
    // event bind, negative cache TTL, group participant scan.
    r = await resolveCopyTarget(sockNull, lid,
        { key: { remoteJid: lid, senderPn: '8801000000000@s.whatsapp.net', fromMe: false } });
    assert.strictEqual(r.via, 'alt', 'senderPn diye resolve hoilo na');
    const sockContact = { signalRepository: { lidMapping: {
        getPNForLID: async () => null, storeLIDPNMappings: async () => {} } },
        store: { contacts: { x: { id: lid, lid, phoneNumber: '8801000000000@s.whatsapp.net' } } } };
    r = await resolveCopyTarget(sockContact, '123456789012346@lid', null);
    assert.strictEqual(r.via, 'none', 'onno LID contact-e bhul PN gelo');
    sockContact.store.contacts.x = { id: '123456789012346@lid', lid: '123456789012346@lid',
        phoneNumber: '8801000000000@s.whatsapp.net' };
    r = await resolveCopyTarget(sockContact, '123456789012346@lid', null);
    assert.strictEqual(r.via, 'contact', 'contact pair diye resolve hoilo na');
    const sockGroup = { signalRepository: { lidMapping: {
        getPNForLID: async () => null, storeLIDPNMappings: async () => {} } },
        groupFetchAllParticipating: async () => ({ g: { participants: [
            { id: '123456789012347@lid', lid: '123456789012347@lid',
              phoneNumber: '8801000000000@s.whatsapp.net' }] } }) };
    r = await resolveCopyTarget(sockGroup, '123456789012347@lid', null);
    assert.strictEqual(r.via, 'group', 'group participant phoneNumber diye resolve hoilo na');
    const core = require('../lib/mahiruCore');
    let lidHandler = null;
    core.bindLidMapping({ on: (ev, fn) => { if (ev === 'lid-mapping.update') lidHandler = fn; } });
    assert.ok(lidHandler, 'lid-mapping.update bind nai');
    lidHandler({ lid: '123456789012348@lid', pn: '8801000000000@s.whatsapp.net' });
    assert.strictEqual(core.resolvePhone('123456789012348@lid'), '8801000000000',
        'lid-mapping event pair lid_map-e save hoilo na');
    core.registerLidMapping({ key: { remoteJid: '123456789012349@lid',
        senderPn: '8801000000000@s.whatsapp.net', fromMe: false } });
    assert.strictEqual(core.resolvePhone('123456789012349@lid'), '8801000000000',
        'senderPn pair save hoilo na');
    const mainSrc = fs.readFileSync('main.js', 'utf8');
    assert.ok(mainSrc.includes('message.key?.senderPn') &&
        mainSrc.includes('message.key?.participantPn'),
        'main sender candidates-e senderPn/participantPn nai');
    const storeSrc = fs.readFileSync('lib/lightweight_store.js', 'utf8');
    assert.ok(storeSrc.includes('phoneNumber') && storeSrc.includes('registerContactPair'),
        'slimContact phoneNumber/lid preserve kore na');
    assert.ok(fs.readFileSync('lib/jidHelper.js', 'utf8').includes('NEGATIVE_CACHE_TTL_MS'),
        'jidHelper negative cache TTL nai');
    assert.ok(fs.readFileSync('index.js', 'utf8').includes('bindLidMapping') &&
        fs.readFileSync('lib/subBots.js', 'utf8').includes('bindLidMapping'),
        'main/sub lid-mapping bind nai');
    console.log('check-copy-button lid-pn ok');
})().catch(e => { console.error(e); process.exit(1); });

// Ryze: same Copy button design + 2 style
const ryze = fs.readFileSync('ryze/ryze_bot.py', 'utf8');
assert.ok(ryze.includes('def copy_btn') && ryze.includes('"📋 Copy " + label'));
assert.ok((ryze.match(/copy_btn\("Link", ref_link\)/g) || []).length >= 2, 'Ryze referral Copy Link nai');
assert.ok(ryze.includes('"copy_text"'), 'Ryze markup-e copy_text nai');
assert.ok(ryze.includes('rich_card(text)') && ryze.includes('_gridify') && ryze.includes('nav_back'), 'Ryze 2 style nai');
console.log('check-copy-button ryze ok');
// Dropdown step-click expand (Msk screenshot): heading + ⌄ row
assert.ok(tg.includes("'📋 Full Details'") && tg.includes('<details'));
assert.ok(ryze.includes('"📋 Full Details"') && ryze.includes('<details><summary>'));
console.log('check-copy-button dropdown ok');
// Help TelebotCreator style (Msk video 2026-12-16): heading +
// category heading + ⌄ dropdown (ekta khulle baki bondho) +
// Rich card, Copy Help BAD, Help-e KONO button nai (Msk
// 2026-12-16): category button-o na, Next/Prev-o na, shudhu
// ⌄ dropdown row scroll, sheshe Back/Main Menu.
const help = require('../lib/telegramHelp');
const rp = help.helpRichPages('owner', [{ title: '🏠 Main', items: [['📊 Status', 'status'], ['💾 Backup', 'backup']] }]);
assert.ok(rp[0].html.includes('<h2>❓ Help'), 'Help heading nai');
assert.ok(rp[0].html.includes('<h3>🏠 Main</h3>'), 'category heading nai');
assert.ok(rp[0].html.includes('<details name="mahiru-help"><summary>📊 Status</summary>'),
    'dropdown row nai');
assert.ok((rp[0].html.match(/name="mahiru-help"/g) || []).length >= 2,
    'accordion group nai (ekta khulle baki bondho)');
assert.ok(rp[0].copyText.includes('Status'), 'Copy pill text nai');
assert.ok(!tg.includes("copyButton('Help'") && tg.includes('helpChunks'), 'Help-e Copy Help button thakbe na');
assert.ok(!tg.includes("const rows = [[copyButton"), 'Help-e boro Copy row thakbe na');
assert.ok(!tg.includes("callback_data: 'help:page:'"), 'Help-e Next/Prev page button thakbe na');
assert.ok(!tg.includes("text: 'Next ➡️', callback_data: 'help:"), 'Help-e Next button thakbe na');
assert.ok(!tg.includes("callback_data: 'help:cat:'"), 'Help-e category button thakbe na');
assert.ok(rp[0].html.includes('<table bordered striped compact>'), 'Help table ghor nai');
for (const lb of ['Work — কী কাজ করে', 'Path — কিভাবে যাবা', 'Who — কে পারবে'])
    assert.ok(rp[0].html.includes(`<td>${lb}</td>`), 'Help EN/BN label ghor nai: ' + lb);
assert.ok(fs.readFileSync('STYLE.md', 'utf8').includes('একটা খুললে বাকি বন্ধ'), 'STYLE note nai');
assert.ok(fs.readFileSync('STYLE.md', 'utf8').includes('ঘর/table'), 'STYLE table note nai');
// Help paging (Msk 2026-12-17 full-screen nirdesh): prothom
// screen-e full screen row, tarpor nijer Show more button;
// page edit-in-place, Back ager page-e.
assert.ok(tg.includes('richHtml: chunk.html'), 'Help page send nai');
assert.ok(tg.includes("'help:p:' + (page - 1)"), 'Help Back ager page-e jay na');
assert.ok(tg.includes('helpChunks'), 'Help paging chunk nai');
assert.ok(tg.includes('opts.noNavFooter ? keyboard : withNavFooter(keyboard)'), 'send noNavFooter mane na');
console.log('check-copy-button help-style ok');

// Help paging, full screen age tarpor Show more (Msk
// 2026-12-17 screenshot: ek lomba message Telegram nije
// collapse kore ~3 row dekhaito, full screen vore na — tai
// ager "ek message" assert bodle nijer paging): sob role-e
// prothom page-e full-screen poriman row, page html budget-e,
// sob item sob page miliye ache, Show more button ache,
// summary-te barati ⌄ nai, ghor/table-e puro text.
{
    const tc2 = require('../lib/telegramControl');
    for (const role of ['owner', 'admin', 'sub', 'guest', 'subadmin']) {
        const chunks = help.helpChunks(role, tc2.helpTgCats());
        assert.ok(chunks.length > 1, role + ' help paging nai');
        const first = chunks[0];
        assert.ok(first.rows >= 9 && first.rows <= 12,
            role + ' help prothom page full-screen row na: ' + first.rows);
        assert.deepStrictEqual(first.buttons,
            [{ text: 'Show more', callback_data: 'help:p:1', style: 'primary' }],
            role + ' help Show more button nai');
        assert.deepStrictEqual(chunks[chunks.length - 1].buttons, [],
            role + ' help shesh page-e Show more thakbe na');
        const allHtml = chunks.map(c => c.html).join('');
        for (const [i, ch] of chunks.entries()) {
            assert.ok(ch.html.length <= help.HELP_PAGE_BUDGET + 200,
                role + ' help page ' + i + ' html budget-er baire: ' + ch.html.length);
            assert.ok(ch.rows <= help.HELP_PAGE_ROWS, role + ' help page row beshi');
            assert.ok(ch.text.length < 4096, role + ' help text boro');
            assert.ok(ch.html.includes('<details name="mahiru-help"><summary>'),
                role + ' help dropdown nai');
            assert.ok(!/<summary>[^<]*⌄/.test(ch.html), role + ' help summary-te barati ⌄');
            for (const b of ch.buttons)
                assert.ok(Buffer.byteLength(b.callback_data) <= 64, 'callback 64 byte-er boro');
        }
        assert.ok(first.html.indexOf('<summary>') < 300, role + ' help dropdown prothome nai');
        assert.ok(!/\.twitter|\.savestatus|PRO SHORTCUTS/.test(allHtml), role + ' help-e WhatsApp command');
        const tree = help.helpTree(role, tc2.helpTgCats());
        const names = [];
        const walk = (ns) => ns.forEach(n => n.items.forEach(it => { names.push(it.name); walk(it.children || []); }));
        walk(tree);
        assert.strictEqual(names.length, help.helpCounts(role, tc2.helpTgCats()).items);
        assert.strictEqual(chunks.reduce((n, c) => n + c.rows, 0), names.length,
            role + ' help sob page miliye row kom/beshi');
        const escH = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        for (const n of names)
            assert.ok(allHtml.includes(escH(n)), role + ' help-e item nai: ' + n);
        assert.ok(allHtml.includes('<table'), role + ' help-e ghor/table nai');
        assert.ok(!allHtml.includes('…'), role + ' help-e truncate … ache');
        for (const sec of help.helpCategories(role, tc2.helpTgCats()))
            for (const it of sec.items)
                assert.ok(allHtml.includes(escH(it.work)), role + ' help-e puro work nai: ' + it.name);
    }
    // Version sob jaygay ek (Msk 2026-12-16: 3.0.10 -> porerta)
    const settings = require('../settings');
    assert.strictEqual(settings.version, '3.0.11', 'version bump hoy nai');
    for (const f of ['settings.js', 'commands/help.js', 'commands/owner.js',
        'commands/rules.js', 'commands/settings.js', 'commands/anime.js',
        'lib/buttonEngine.js', 'lib/aiOrchestrator.js'])
        assert.ok(!fs.readFileSync(f, 'utf8').includes('3.0.10'), f + '-e purano version');
    console.log('check-copy-button help-paging + version ok');
}

// Order Button customize (Msk 2026-12-16 7:36 PM): manual
// Copy system upgrade — Telegram Catalog Order Button add
// type link/reply step text value, list edit ON/OFF delete,
// purano shop:copybtn callback alias-e ekhanei ashe.
assert.ok(shopCmdSrc.includes('shop.activeOrderButtons()') &&
    shopCmdSrc.includes(".catalog orderbtn add link"), 'order card Order Button path nai');
// Copy Button ekhon alada menu (Msk 2026-12-17: Telegram-e nijer moto
// copy button customize), purano copybtn->orderbtn alias nai.
assert.ok(tg.includes('shop:orderbtn') && tg.includes('shop-orderbtn-add-text') &&
    tg.includes('shop:copybtn') && tg.includes('shop-copybtn-add-text'),
    'Telegram Catalog Order Button / Copy Button edit system nai');
assert.ok(tg.includes("'🔘 Order Button add করো'") &&
    tg.includes('🔘 Button-এর text লিখো (button-এ যেই লেখা দেখবে):') &&
    tg.includes('shop:orderbtn:addlink') && tg.includes('shop:orderbtn:addreply') &&
    tg.includes('shop:orderbtn:edittext:') && tg.includes('shop:orderbtn:editvalue:') &&
    tg.includes('shop:orderbtn:delyes:'),
    'Catalog Order Button add flow nai');
assert.ok(!tg.includes('Copy Button Add — ধাপ 1/2') &&
    !tg.includes('Copy Button Edit — ধাপ 1/2'),
    'Catalog Copy purano dhap-retype flow roye geche');
console.log('check-copy-button catalog orderbtn ok');

// Native cta_copy, fallback reply bad (Msk live 2026-12-16
// 5:51 PM): via none hoileo quick_reply fallback na, native
// cta_copy ek-i message-e; purano fallback tap handler roilo.
// Owner diag eki card PN+LID duita target-e forceNative.
assert.ok(!waPairSrc.includes('private via-none visible fallback') &&
    !waPairSrc.includes("'.copyfallback:' + token") &&
    waPairSrc.includes('handleCopyFallback') &&
    waPairSrc.includes('[COPYDIAG]') &&
    waPairSrc.includes('forceNative'),
    'Copy via-none fallback/diag nai');
assert.ok(fs.readFileSync('main.js', 'utf8').includes('isCopyFallback(rawText)'),
    'main fallback tap handle kore na');
assert.ok(shopCmdSrc.includes("act === 'diag'") &&
    shopCmdSrc.includes('sendCopyDiagnostic'),
    'catalog copybtn diag nai');
// Fork node logic private sob card-e (mixed url+quick shoho),
// group proven shape (header + viewOnce + messageVersion)
// unchanged — group branch-e messageParamsJson/messageVersion
// ekhono ache, private-e nai.
assert.ok(waPairSrc.includes('quality_control') &&
    waPairSrc.includes('{ interactiveMessage: interactive }') &&
    waPairSrc.includes("messageParamsJson: '', messageVersion: 1") &&
    !waPairSrc.includes('contextInfo: quoteCtx'),
    'Copy fallback itsuki-node shape nai');
console.log('check-copy-button itsuki-node ok');
// CI syntax job npm install charai npm test chalaye, tai
// baileys require stub — shape check-er jonno proto/generate
// stub-i jothesto, asol library lagbe na.
{
    const Module = require('module');
    const origLoad = Module._load;
    const create = (o) => o;
    const baileysStub = {
        proto: { Message: { InteractiveMessage: {
            create, Header: { create }, Body: { create },
            NativeFlowMessage: { create } } } },
        generateWAMessageFromContent: (target, content) =>
            ({ key: { id: 'TESTKEY', remoteJid: target }, message: content })
    };
    Module._load = function (request, ...args) {
        if (request === '@whiskeysockets/baileys') return baileysStub;
        return origLoad.call(this, request, ...args);
    };
}
(async () => {
    const wa = require('../lib/waPairSystem');
    assert.ok(wa.isCopyFallback('.copyfallback:' + 'a'.repeat(24)));
    assert.ok(!wa.isCopyFallback('.copyfallback:xyz'));
    const sent = [];
    const sock = { sendMessage: async (c, m) => { sent.push([c, m.text]); return { key: { id: 'x' } }; } };
    assert.strictEqual(await wa.handleCopyFallback(
        { sock, chatId: '123@lid', rawText: '.copyfallback:' + 'b'.repeat(24) }), true);
    assert.ok(sent[0][1].includes('সময় শেষ'), 'bhul token-e code gelo');
    // Functional: LID via none hoileo 2ta native cta_copy EK-I
    // message-e (fallback quick_reply/reply na) + PN cta_copy
    // itsuki-node relay-e — biz attrs + quality_control,
    // bot/viewOnce na.
    const calls = [];
    const sock2 = { user: { id: '8801000000000@s.whatsapp.net' },
        sendMessage: async () => { throw new Error('private sendMessage hoilo'); },
        relayMessage: async (c, m, o) => { calls.push([c, m, o]); } };
    let r2 = await wa.sendButtons(sock2, '123456789012360@lid', 'order body',
        [{ text: '📋 Copy bKash', copyCode: '01000000000' },
         { text: '📋 Copy Nagad', copyCode: '02000000000' }], null,
        { noSeparateFallback: true });
    assert.strictEqual(r2.mode, 'button', 'itsuki native cta_copy fail');
    assert.strictEqual(calls.length, 1, 'copy button alada message-e gelo');
    assert.strictEqual(calls[0][0], '123456789012360@lid');
    assert.ok(!calls[0][1].viewOnceMessage, 'private viewOnce roye geche');
    const im0 = calls[0][1].interactiveMessage;
    assert.strictEqual(im0.body.text, 'order body', 'order text same message-e nai');
    assert.deepStrictEqual(im0.nativeFlowMessage.buttons.map(b => b.name),
        ['cta_copy', 'cta_copy'], 'native cta_copy 2ta ek message-e nai');
    assert.deepStrictEqual(im0.nativeFlowMessage.buttons.map(b =>
        JSON.parse(b.buttonParamsJson).copy_code),
        ['01000000000', '02000000000'], 'cta_copy copy_code bhul');
    const biz0 = calls[0][2].additionalNodes[0];
    assert.strictEqual(biz0.tag, 'biz');
    assert.strictEqual(biz0.attrs.actual_actors, '2', 'biz actual_actors nai');
    assert.strictEqual(biz0.attrs.host_storage, '2', 'biz host_storage nai');
    assert.ok(biz0.attrs.privacy_mode_ts, 'biz privacy_mode_ts nai');
    assert.ok(biz0.content.some(n => n.tag === 'quality_control' &&
        n.attrs.source_type === 'third_party'), 'quality_control nai');
    assert.ok(!calls[0][2].additionalNodes.some(n => n.tag === 'bot'), 'bot node roye geche');
    r2 = await wa.sendButtons(sock2, '123456789012361@lid', 'body',
        [{ text: '📋 Copy bKash', copyCode: '01000000000' }], null,
        { _split: true, noSeparateFallback: true,
          altJids: ['8801000000000@s.whatsapp.net'] });
    assert.strictEqual(r2.mode, 'button', 'itsuki cta_copy fail');
    assert.strictEqual(calls[1][0], '8801000000000@s.whatsapp.net', 'cta_copy PN target-e gelo na');
    const im1 = calls[1][1].interactiveMessage;
    assert.strictEqual(im1.nativeFlowMessage.buttons[0].name, 'cta_copy');
    assert.deepStrictEqual(JSON.parse(im1.nativeFlowMessage.buttons[0].buttonParamsJson),
        { display_text: '📋 Copy bKash', copy_code: '01000000000' },
        'itsuki cta_copy params bhul');
    console.log('check-copy-button native-same-message + itsuki-node functional ok');
})().catch(e => { console.error(e); process.exit(1); });
