// Every Mahiru+Ryze send path in two styles (Msk 2026-12-13): rich card
// heading/bullets/footer + flow edit-in-place; media inside rich card.
const assert = require('assert'); const fs = require('fs');
const tc = require('../lib/telegramControl');
// RAM warning single paragraph -> heading + bullets + one footer
const ram = tc.richFromText('⚠️ Sub-Bot RAM warning: 235MB/256MB (92%), sub-bot 0, RAM onujayi limit 0. Notun sub-bot add bondho; existing gula cholche, OOM risk thakle ekta remove koro ba RAM boost nao.');
assert(ram.includes('<h2>') && ram.includes('<ul>') && ram.includes('<li>'), 'ram rich: ' + ram);
assert.strictEqual((ram.match(/Back =/g) || []).length, 0, 'no filler footer');
// duplicate footer input deduped
const dup = tc.richFromText('Title\n• a\n⬅️ Back = আগের screen · 🏠 Main Menu\n⬅️ Back = আগের screen · 🏠 Main Menu');
assert.strictEqual((dup.match(/Back =/g) || []).length, 0, 'footer filler stripped');
// media inside rich card wiring + classic fallback kept
const src = fs.readFileSync('lib/telegramControl.js', 'utf8');
for (const must of ['sendRichMessage', 'tg://${scheme}?id=file', "media: [{ id: 'file'", 'attach://file',
  'rich media rejected, classic fallback', 'rich document rejected', 'rich photo rejected',
  'rich backup rejected', 'rich scheduled backup rejected']) assert(src.includes(must), must);
assert(fs.readFileSync('lib/selfHealer.js', 'utf8').includes('sendRichMedia'), 'auto-backup rich');
// Transfer bundle classic sendDocument: plain caption (rich HTML
// classic parse-e reject hote pare, backup-er motoi) — parse_mode na.
const stSrc = fs.readFileSync('lib/sessionTransfer.js', 'utf8');
assert(stSrc.includes("form.append('caption',"), 'transfer plain caption');
assert(!stSrc.includes('richCaptionHtml'), 'transfer caption-e rich HTML na');
// Ryze: rich_card idempotent incl premium-emoji footer, no duplicate
const { execFileSync } = require('child_process');
execFileSync('python3', ['-c', `
import sys; sys.path.insert(0, "ryze")
from flow_card import rich_card
t = "📊 <b>Admin Dashboard & Control</b>\\n\\n• Total Users: 1"
a = rich_card(t)
b = rich_card(a.replace("⬅️", "<tg-emoji emoji-id=\\"1\\">⬅️</tg-emoji>"))
c = rich_card(b)
assert a.count("Back =") == b.count("Back =") == c.count("Back =") == 0, (a, b, c)
assert "<b>📊 Admin Dashboard" in a
print("ryze rich idempotent ok")`], { stdio: 'inherit' });
const ryze = fs.readFileSync('ryze/ryze_bot.py', 'utf8');
assert(!ryze.includes('"🤖 RYZE bot cholche. Menu pete'), 'start fallback rich');
assert(ryze.includes('rich_card(broadcast_caption_override)'), 'broadcast caption rich');
console.log('check-style-audit ok');
