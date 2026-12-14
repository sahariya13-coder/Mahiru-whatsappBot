'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const { runWithScope } = require('../lib/botScope');
runWithScope('sub:99', () => {
    const F = require('../lib/groupFeatures5');
    const G = '123@g.us';
    // Duplicate
    F.setCfg(G, c => { c.dup.on = true; c.dup.action = 'delete'; });
    assert.strictEqual(F.checkDuplicate(G, 'text|hello world post', 'a@lid'), false);
    assert.strictEqual(F.checkDuplicate(G, 'text|hello world post', 'b@lid'), true);
    assert.strictEqual(F.channelDuplicate(G, 'channel post caption here', 'fid1'), false);
    assert.strictEqual(F.channelDuplicate(G, 'channel post caption here', 'fid1'), true);
    // Anti-spam: 5 allowed in 10s, 6th warn, next burst mute
    const c = F.setCfg(G, c => { c.spam.on = true; c.spam.limit = 5; c.spam.windowSec = 10; });
    let now = 1000000, acts = [];
    for (let i = 0; i < 6; i++) acts.push(F.spamCheck(G, 'u@lid', c, now + i * 100).action);
    assert.deepStrictEqual(acts, ['ok','ok','ok','ok','ok','warn']);
    now += 20000; acts = [];
    for (let i = 0; i < 6; i++) acts.push(F.spamCheck(G, 'u@lid', c, now + i * 100).action);
    assert.strictEqual(acts[5], 'mute');
    assert.strictEqual(F.spamCheck(G, 'u@lid', c, now + 1000).action, 'muted');
    // Slowmode
    const c2 = F.setCfg('9@g.us', c => { c.spam.on = true; c.spam.slowSec = 10; });
    assert.strictEqual(F.spamCheck('9@g.us', 'v@lid', c2, 5000000).action, 'ok');
    assert.strictEqual(F.spamCheck('9@g.us', 'v@lid', c2, 5001000).action, 'slow');
    // Poll
    F.setCfg(G, c => F.pollCreate(c, 'Best?', ['A', 'B'], 'admin'));
    let r; F.setCfg(G, c => r = F.pollVote(c, 'u1', 0)); assert.strictEqual(r, 'ok');
    F.setCfg(G, c => r = F.pollVote(c, 'u2', 0));
    F.setCfg(G, c => r = F.pollVote(c, 'u3', 5)); assert.strictEqual(r, 'bad');
    assert.deepStrictEqual(F.pollResults(F.getCfg(G)), [2, 0]);
    // Giveaway
    F.setCfg(G, c => F.giveawayStart(c, '100MB', 'admin', 0));
    F.setCfg(G, c => r = F.giveawayJoin(c, 'u1', 'One')); assert.strictEqual(r, 'ok');
    F.setCfg(G, c => r = F.giveawayJoin(c, 'u1', 'One')); assert.strictEqual(r, 'already');
    F.setCfg(G, c => F.giveawayJoin(c, 'u2', 'Two'));
    let out; F.setCfg(G, c => out = F.giveawayEnd(c, () => 0.9));
    assert.strictEqual(out.winner, 'u2'); assert.strictEqual(out.total, 2);
    // Watermark config + isolation file
    const wc = F.setCfg(G, c => { c.wm.on = true; c.wm.text = 'MSK'; c.wm.chan = true; });
    assert.strictEqual(wc.wm.text, 'MSK');
    // Watermark customize: default top-right, custom color/pos/size/opacity
    assert.strictEqual(F.DEF().wm.position, 'top-right', 'default top-right');
    assert.strictEqual(F.parseWmColor('red'), '#ff2d2d');
    assert.strictEqual(F.parseWmColor('#FF4081'), '#ff4081');
    assert.strictEqual(F.parseWmColor('nope'), null);
    const svgDef = F.wmSvg(1000, 800, F.DEF().wm);
    assert(svgDef.includes('x="986"') && svgDef.includes('text-anchor="end"'), 'top-right svg: ' + svgDef);
    assert(svgDef.includes('fill="#ffffff"') && svgDef.includes('fill-opacity="0.85"'), 'default color/opacity');
    const svgCustom = F.wmSvg(1000, 800, { text: 'MSK', color: 'red', position: 'bottom-left', size: 10, opacity: 50 });
    assert(svgCustom.includes('fill="#ff2d2d"'), 'custom color');
    assert(svgCustom.includes('x="14"') && svgCustom.includes('y="786"') && svgCustom.includes('text-anchor="start"'), 'bottom-left');
    assert(svgCustom.includes('font-size="100"') && svgCustom.includes('fill-opacity="0.5"'), 'custom size/opacity');
    F.setCfg(G, c => { c.wm.color = '#ff4081'; c.wm.position = 'center'; c.wm.size = 8; c.wm.opacity = 70; });
    assert.strictEqual(F.getCfg(G).wm.color, '#ff4081', 'custom color persistent');
    assert.strictEqual(F.getCfg(G).wm.position, 'center');
    assert.strictEqual(F.normWm({ position: 'bad', color: 'bad', size: 99, opacity: 1 }).position, 'top-right');
    assert(tcWmCustom(), 'telegram wm customize buttons');
    function tcWmCustom() { const s = require('fs').readFileSync(require('path').join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');
        return s.includes('chanwa:setwmcolor:') && s.includes('chanwa:setwmpos:') && s.includes('chanwa:setwmchan:'); }
    const file = path.join(__dirname, '..', 'data', 'sub-99', 'groupFeatures5.json');
    assert.ok(fs.existsSync(file), 'scoped file');
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
    // Telegram toggle + Group Toggles + kick optional (follow-up)
const fs2 = require('fs'); const path2 = require('path');
const tc = fs2.readFileSync(path2.join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');
assert(tc.includes('chanwa:setdup:') && tc.includes('chanwa:setwm:'), 'telegram duplicate/watermark toggle');
assert(tc.includes("'antispam', '🛡️ Anti-Spam'"), 'group toggles antispam');
const gfc = require('../lib/groupFeatureControl');
assert(gfc.FEATURES.antispam === 'antispam', 'antispam feature map');
assert(F.DEF().spam.kick === false, 'kick default OFF');
console.log('check-group-features5 OK');
});
// Giveaway Telegram control + Join quick_reply (no link) + winner count
{
    const fs3 = require('fs'); const path3 = require('path');
    const tc3 = fs3.readFileSync(path3.join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');
    for (const k of ["'🎁 Giveaway','giveaway'", 'giveaway:group:', 'giveaway:start:', 'giveaway:list:',
        'giveaway:endyes:', 'giveaway:cancelyes:', 'giveaway:winners:', "'giveaway-prize','giveaway-time','giveaway-winners'",
        "a === 'giveaway' || a.startsWith('giveaway:')", "giveaway: 'giveaway'"])
        assert(tc3.includes(k), 'telegram giveaway: ' + k);
    const cmd3 = fs3.readFileSync(path3.join(__dirname, '..', 'commands', 'groupFeatures5.js'), 'utf8');
    assert(cmd3.includes("type: 'quick_reply'") && cmd3.includes("id: '.giveaway join'"), 'join quick_reply');
    assert(!/giveaway[\s\S]{0,200}cta_url/.test(cmd3), 'join button-e link/cta_url na');
    const be = require('../lib/buttonEngine');
    const btns = be.buildNativeFlowButtons([{ text: '🎁 Join', id: '.giveaway join', type: 'quick_reply' }]);
    assert.strictEqual(btns[0].name, 'quick_reply');
    assert(!btns[0].buttonParamsJson.includes('url'), 'join button params-e url nai');
    assert.strictEqual(be.extractInteractiveCommand({ message: { interactiveResponseMessage: {
        nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id: '.giveaway join' }) } } } }), '.giveaway join');
    // Winner count: 3 winners from 4, more than entries = everyone
    const F = require('../lib/groupFeatures5');
    runWithScope('sub:98', () => {
        const G2 = '456@g.us'; let r2;
        F.setCfg(G2, c => F.giveawayStart(c, 'Prize', 'admin', 0, 3));
        for (const u of ['a','b','c2','d']) F.setCfg(G2, c => F.giveawayJoin(c, u, u.toUpperCase()));
        let o2; F.setCfg(G2, c => o2 = F.giveawayEnd(c, () => 0));
        assert.strictEqual(o2.winners.length, 3); assert.strictEqual(new Set(o2.winners).size, 3);
        F.setCfg(G2, c => F.giveawayStart(c, 'P2', 'admin', 0, 1));
        F.setCfg(G2, c => r2 = F.giveawaySetWinners(c, 10)); assert.strictEqual(r2, 10);
        F.setCfg(G2, c => F.giveawayJoin(c, 'x', 'X'));
        F.setCfg(G2, c => F.giveawayJoin(c, 'y', 'Y'));
        F.setCfg(G2, c => o2 = F.giveawayEnd(c, () => 0.5));
        assert.strictEqual(o2.winners.length, 2, 'join-er chaite beshi winner hole sobai');
        F.setCfg(G2, c => F.giveawayStart(c, 'P3', 'admin', 0, 2));
        F.setCfg(G2, c => F.giveawayCancel(c));
        assert.strictEqual(F.getCfg(G2).giveaway.open, false);
        fs3.rmSync(path3.join(__dirname, '..', 'data', 'sub-98'), { recursive: true, force: true });
    });
    const help3 = fs3.readFileSync(path3.join(__dirname, '..', 'lib', 'telegramHelp.js'), 'utf8');
    assert(help3.includes('15. 🎁 Giveaway') && help3.includes('giveaway:'), 'help giveaway');
    console.log('check-giveaway-telegram OK');
}
