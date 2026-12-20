// Audit (Msk 2026-12-13): sob time Asia/Dhaka + 12-hour AM/PM display.
// Internal hour math (daily-report due check, greeting period) may use
// hour12:false to get a 0-23 number; user-facing display must be AM/PM.
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const must = (hay, needle, label) => { if (!hay.includes(needle)) throw new Error('missing: ' + label); };
const mustNot = (hay, needle, label) => { if (hay.includes(needle)) throw new Error('still present: ' + label); };

must(read('index.js'), "process.env.TZ = 'Asia/Dhaka'", 'Mahiru process TZ Dhaka');
must(read('lib/ryzeSidecar.js'), "TZ: 'Asia/Dhaka'", 'Ryze child TZ Dhaka');
must(read('ryze/ryze_bot.py'), 'BST = timezone(timedelta(hours=6))', 'Ryze BST = Dhaka');
mustNot(read('ryze/ryze_bot.py'), '%H:%M', 'Ryze 24-hour display');
mustNot(read('ryze/backup_restore.py'), 'time.strftime', 'Ryze backup server-local time');
// Goodbye ekhon lib/timeFormat-er formatDhakaTime diye 12-hour
// (niche noon/midnight diye asol output-o jachai hoy).
must(read('commands/goodbye.js'), 'formatDhakaTime', 'goodbye 12-hour via timeFormat');
mustNot(read('commands/goodbye.js'), 'hour12: false', 'goodbye 24-hour');
mustNot(read('lib/myfunc.js'), 'Asia/Jakarta', 'myfunc Jakarta timezone');
must(read('lib/myfunc.js'), '"hh:mm A"', 'myfunc 12-hour default');

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(path.join(dir, e.name)) : (e.name.endsWith('.js') ? [path.join(dir, e.name)] : []));
for (const file of [...walk(path.join(root, 'commands')), ...walk(path.join(root, 'lib')), path.join(root, 'main.js'), path.join(root, 'index.js')]) {
  const src = fs.readFileSync(file, 'utf8');
  if (/new Date\([^)]*\)\.toLocale(String|TimeString)\(\)/.test(src)) throw new Error('bare server-local date display: ' + path.relative(root, file));
  if (src.includes("{ timeZone: 'Asia/Dhaka' }")) throw new Error('Dhaka display without explicit hour12: ' + path.relative(root, file));
  if (/rep\.hour \+ ':00'|cfg\.hour \+ ':00'/.test(src)) throw new Error('24-hour hour display: ' + path.relative(root, file));
}
mustNot(read('ryze/ryze_bot.py'), '24-hour format', 'Ryze 24-hour prompt');
mustNot(read('ryze/ryze_bot.py'), '২৪-ঘণ্টার ফরম্যাটে', 'Ryze Bangla 24-hour prompt');
mustNot(read('ryze/ryze_bot.py'), '(15:00)', 'Ryze preset 24-hour suffix');
must(read('ryze/ryze_bot.py'), '12-hour format with AM/PM', 'Ryze 12-hour input prompt');
mustNot(read('lib/telegramControl.js'), 'sokal ${pw.hour}:00', 'prayer raw 24-hour display');
// Dupur 12 / raat 12 = 12, 0 na (0:13 PM bug, Msk 2026-12-15)
const { formatDhaka, formatDhakaTime } = require('../lib/timeFormat');
if (formatDhaka(new Date('2026-12-15T06:13:00Z')) !== '15 Dec 2026, 12:13 PM') throw new Error('noon not 12 PM: ' + formatDhaka(new Date('2026-12-15T06:13:00Z')));
if (formatDhakaTime(new Date('2026-12-15T18:13:00Z')) !== '12:13 AM') throw new Error('midnight not 12 AM: ' + formatDhakaTime(new Date('2026-12-15T18:13:00Z')));
must(read('lib/timeFormat.js'), "hourCycle: 'h12'", 'timeFormat h12 cycle');
console.log('check-timezone-12h OK');
