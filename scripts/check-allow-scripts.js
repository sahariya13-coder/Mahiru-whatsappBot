// npm warn install-scripts guard: every lockfile package with an install
// script must be approved in package.json allowScripts by NAME (unpinned),
// so a version bump (e.g. baileys rc14 -> 7.2.1) does not re-trigger the
// warning or block native postinstall (sharp) on npm 11.19+/12.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const allow = pkg.allowScripts || {};
let fail = 0;
for (const [key, val] of Object.entries(allow)) {
  if (val !== true) { console.error('allowScripts not true:', key); fail++; }
  // pinned key = name@version (scoped names start with @)
  const at = key.lastIndexOf('@');
  if (at > 0) { console.error('allowScripts pinned (will warn on upgrade):', key); fail++; }
}
try {
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  for (const [p, v] of Object.entries(lock.packages || {})) {
    if (!v.hasInstallScript || !p.includes('node_modules/')) continue;
    const name = p.split('node_modules/').pop();
    if (allow[name] !== true) { console.error('install-script package not approved:', name); fail++; }
  }
} catch (e) { /* no lockfile: name checks above still apply */ }
if (fail) process.exit(1);
console.log('check-allow-scripts ok');
