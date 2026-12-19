'use strict';
/* Ryze host python 3.11 syntax guard (Msk 2026-12-20).
   f"..."-er bhitore f'... {_plural(n, "word")} ...' Python 3.12+ (PEP 701)
   charai SyntaxError -- host-e process crash, /start nirob hoyechilo.
   Local 3.12 compile pass korleo host 3.11-te mare, tai ei guard. */
const fs = require('fs');
const path = require('path');
const dir = path.join(__dirname, '..', 'ryze');
const bad = [];
for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.py'))) {
  const lines = fs.readFileSync(path.join(dir, name), 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (line.trimStart().startsWith('#')) return;
    if (line.includes('f"') && /\{[^{}]*"[^"]*"\s*\)\}/.test(line)) {
      bad.push(`${name}:${i + 1}: ${line.trim().slice(0, 100)}`);
    }
  });
}
if (bad.length) {
  console.error('check-ryze-py311-syntax FAIL\n' + bad.join('\n'));
  process.exit(1);
}
console.log('check-ryze-py311-syntax PASS');
