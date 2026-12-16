// Full fork check (Msk 2026-12-16: Itsuki bad — History nai;
// History+Copy dui-tai ache emon fork, push deploy na).
// Verify: innovatorssoft Copy ache, history send nai;
// BaileysX @zansxart/baileysx shareGroupHistory + cta_copy dui-tai.
const assert = require('assert');
const fs = require('fs');
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
assert.strictEqual(pkg.dependencies['@zansxart/baileysx'], '1.0.30',
    'fork dependency 1.0.30 nai');
assert.ok(!pkg.dependencies['@whiskeysockets/baileys'],
    'official baileys dependency roye geche');
assert.strictEqual(pkg.allowScripts['@zansxart/baileysx'], true,
    'fork allowScripts nai');
assert.ok(String(pkg.engines.node).includes('20'),
    'fork Node >=20 engines nai');
// Kono code file-e official import thakbe na (lockfile bad:
// stale lock host npm install-e refresh hobe).
const roots = ['index.js', 'main.js', 'lib', 'commands', 'scripts'];
const walk = (p) => fs.statSync(p).isDirectory()
    ? fs.readdirSync(p).flatMap(n => walk(p + '/' + n)) : [p];
for (const f of roots.flatMap(walk).filter(f => f.endsWith('.js') && !f.endsWith('check-full-fork.js'))) {
    const src = fs.readFileSync(f, 'utf8');
    assert.ok(!src.includes('@whiskeysockets/baileys'),
        f + '-e official baileys import roye geche');
    assert.ok(!/require\([^)]*generics/.test(src) || f.endsWith('check-full-fork.js'),
        f + '-e fork-e nai PHONENUMBER_MCC import ache');
}
// Browsers.android na thakle exact tuple fallback.
const pairing = require('../lib/pairingMode');
assert.deepStrictEqual(
    pairing.browserForMode({ macOS: (n) => ['Mac OS', n, ''] }, 'android'),
    ['Chrome', 'Android', ''], 'Android browser tuple fallback nai');
assert.deepStrictEqual(
    pairing.browserForMode({ macOS: (n) => ['Mac OS', n, ''] }, 'web'),
    ['Mac OS', 'Chrome', ''], 'Web browser tuple bodle geche');
// ZIP update-eo npm install (Altare-te .git nai): fork package
// install na hoile restart-e crash. Legacy peer deps shoho.
const upd = fs.readFileSync('commands/update.js', 'utf8');
assert.ok((upd.match(/npm install --legacy-peer-deps/g) || []).length >= 2,
    'git+ZIP duita update path-ei legacy-peer-deps install nai');
// Business catalog fork parseProductNode bug recovery.
const biz = fs.readFileSync('lib/businessCatalog.js', 'utf8');
assert.ok(biz.includes('parseProductNode is not defined') &&
    biz.includes('recovered: true'),
    'Business Catalog fork parse recovery nai');
// History: BaileysX shareGroupHistory adapter + official
// sendGroupHistory fallback, na thakle honest guard/notice.
const gh = fs.readFileSync('lib/groupHistory.js', 'utf8');
assert.ok(gh.includes('sock.shareGroupHistory(groupJid, { toJids: receivers, messages })') &&
    gh.includes('sock.sendGroupHistory(groupJid, receivers, messages)') &&
    gh.includes('shareGroupHistory/sendGroupHistory নাই'),
    'Group History BaileysX adapter/guard nai');
// Kono code file-e Itsuki fork roye jabe na.
for (const f of roots.flatMap(walk).filter(f => f.endsWith('.js') && !f.endsWith('check-full-fork.js'))) {
    assert.ok(!fs.readFileSync(f, 'utf8').includes('@itsukichan/baileys'),
        f + '-e Itsuki fork roye geche');
}
// Copy native pipeline.
const wa = fs.readFileSync('lib/waPairSystem.js', 'utf8');
assert.ok(wa.includes('interactiveButtons: flowButtons') &&
    wa.includes("name: 'cta_copy'") && wa.includes('copy_code:'),
    'fork interactiveButtons cta_copy nai');
console.log('check-full-fork ok');
