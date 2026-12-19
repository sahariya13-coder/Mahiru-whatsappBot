'use strict';
/* Ryze host python 3.11 syntax guard (Msk 2026-12-20).
   Python 3.12+ (PEP 701) chara ja SyntaxError, host-e process
   crash-loop kore /start nirob hoye jay, local 3.12 compile-e dhora
   pore na -- tai ei guard. Dui class dhora hoy:
   1) f"..."-er expression-e same quote: f'... {_plural(n, "word")} ...'
   2) f-string expression-er bhitore backslash: f"{f'a\\nb'}" ba
      f"{'a\\nb'}" (Altare log 2026-12-20, ryze_bot.py line 5070).
   Scanner f-string-er literal ongsho ar {expression} ongsho alada
   kore dekhe; literal-e \\n thik ache, expression-e thaklei bad. */
const fs = require('fs');
const path = require('path');

function scanSource(src, name) {
  const bad = [];
  const lineAt = (i) => src.slice(0, i).split('\n').length;
  let i = 0;
  const n = src.length;
  const isIdent = (c) => /[A-Za-z0-9_]/.test(c || '');

  // Skip a plain (non-f) string starting at quote index q. Returns end index.
  function skipString(q) {
    const quote = src[q];
    const triple = src.startsWith(quote.repeat(3), q);
    let j = q + (triple ? 3 : 1);
    while (j < n) {
      if (src[j] === '\\') { j += 2; continue; }
      if (triple ? src.startsWith(quote.repeat(3), j) : src[j] === quote) {
        return j + (triple ? 3 : 1);
      }
      if (!triple && src[j] === '\n') return j;
      j++;
    }
    return n;
  }

  // Scan an f-string whose quote is at q; outerQuote = quote of the
  // enclosing f-string when nested inside its expression (or null).
  function scanFString(q, outerQuote, inExpression) {
    const quote = src[q];
    const triple = src.startsWith(quote.repeat(3), q);
    if (outerQuote && quote === outerQuote) {
      bad.push(`${name}:${lineAt(q)}: nested f-string same quote (${quote}) python3.11 SyntaxError`);
    }
    let j = q + (triple ? 3 : 1);
    while (j < n) {
      const c = src[j];
      if (c === '\\') {
        // Nested f-string literal escape-o outer expression-er bhitore:
        // python3.11-te setao SyntaxError.
        if (inExpression) bad.push(`${name}:${lineAt(j)}: backslash in nested f-string inside expression python3.11 SyntaxError`);
        j += 2; continue;
      }
      if (triple ? src.startsWith(quote.repeat(3), j) : c === quote) {
        return j + (triple ? 3 : 1);
      }
      if (!triple && c === '\n') return j;
      if (c === '{') {
        if (src[j + 1] === '{') { j += 2; continue; }
        j = scanExpression(j + 1, quote);
        continue;
      }
      if (c === '}' && src[j + 1] === '}') { j += 2; continue; }
      j++;
    }
    return n;
  }

  // Scan { ... } expression content (start after '{'). Any backslash
  // here -- including inside a nested string literal -- is a
  // SyntaxError before python 3.12.
  function scanExpression(j, outerQuote) {
    let depth = 1;
    while (j < n && depth > 0) {
      const c = src[j];
      if (c === '\\') {
        bad.push(`${name}:${lineAt(j)}: backslash in f-string expression python3.11 SyntaxError`);
        j += 2;
        continue;
      }
      if (c === '{') { depth++; j++; continue; }
      if (c === '}') { depth--; j++; continue; }
      if (c === '"' || c === "'") {
        if (outerQuote && c === outerQuote) {
          bad.push(`${name}:${lineAt(j)}: same quote (${c}) in f-string expression python3.11 SyntaxError`);
        }
        // String inside expression: backslash inside it still counts.
        const end = skipString(j);
        const inner = src.slice(j, end);
        if (inner.includes('\\')) {
          bad.push(`${name}:${lineAt(j)}: backslash in string inside f-string expression python3.11 SyntaxError`);
        }
        j = end;
        continue;
      }
      if ((c === 'f' || c === 'F') && !isIdent(src[j - 1]) &&
          (src[j + 1] === '"' || src[j + 1] === "'")) {
        j = scanFString(j + 1, outerQuote, true);
        continue;
      }
      j++;
    }
    return j;
  }

  while (i < n) {
    const c = src[i];
    if (c === '#') { while (i < n && src[i] !== '\n') i++; continue; }
    if ((c === 'f' || c === 'F') && !isIdent(src[i - 1]) &&
        (src[i + 1] === '"' || src[i + 1] === "'")) {
      i = scanFString(i + 1, null);
      continue;
    }
    if (c === '"' || c === "'") { i = skipString(i); continue; }
    i++;
  }
  return bad;
}

// Self-test: guard jeno asol class-gulo dhore, bhalo code na dhore.
const mustCatch = [
  'x = f"{f\'a\\nb\'}"',
  'x = f"{\'a\\nb\'}"',
  'x = f"{L(lang, f\'hi\\nthere {n}\', \'bn\')}"',
  'x = f"{_plural(n, "word")}"',
];
const mustPass = [
  'x = f"a\\n{b} c\\n"',
  'x = f"{L(lang, f\'hi {n}\', \'bn\')}\\n"',
  'x = f"Friend\\nand join {n}"',
  "x = 'plain \\n string'",
];
for (const s of mustCatch) {
  if (!scanSource(s, 'selftest').length) {
    console.error('check-ryze-py311-syntax SELFTEST FAIL (dhora poreni): ' + s);
    process.exit(1);
  }
}
for (const s of mustPass) {
  const hits = scanSource(s, 'selftest');
  if (hits.length) {
    console.error('check-ryze-py311-syntax SELFTEST FAIL (bhul dhora): ' + s + ' -> ' + hits.join('; '));
    process.exit(1);
  }
}

const dir = path.join(__dirname, '..', 'ryze');
const bad = [];
for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.py'))) {
  bad.push(...scanSource(fs.readFileSync(path.join(dir, name), 'utf8'), name));
}
if (bad.length) {
  console.error('check-ryze-py311-syntax FAIL\n' + [...new Set(bad)].join('\n'));
  process.exit(1);
}
console.log('check-ryze-py311-syntax PASS');
