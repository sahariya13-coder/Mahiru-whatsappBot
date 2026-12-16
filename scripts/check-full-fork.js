// Official Baileys check: fork bad, @whiskeysockets/baileys latest.
const fs = require('fs');
const assert = require('assert');
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
assert.strictEqual(pkg.dependencies['@whiskeysockets/baileys'], '7.2.3',
  'official Baileys 7.2.3 nai');
assert.ok(!pkg.dependencies['@zansxart/baileysx'] &&
  !pkg.dependencies['@itsukichan/baileys'], 'fork dependency roye geche');
const gh = fs.readFileSync('lib/groupHistory.js', 'utf8');
assert.ok(gh.includes('sock.sendGroupHistory(groupJid, receivers, messages)'),
  'official sendGroupHistory nai');
const wa = fs.readFileSync('lib/waPairSystem.js', 'utf8');
assert.ok(wa.includes("require('@whiskeysockets/baileys')") &&
  wa.includes("name: 'cta_copy'"), 'official cta_copy relay nai');
for (const f of ['index.js', 'main.js', 'lib/subBots.js', 'commands/shop.js']) {
  const src = fs.readFileSync(f, 'utf8');
  assert.ok(!src.includes('@zansxart/baileysx') &&
    !src.includes('@itsukichan/baileys'), f + '-e fork import roye geche');
}
console.log('check-official-baileys ok');
