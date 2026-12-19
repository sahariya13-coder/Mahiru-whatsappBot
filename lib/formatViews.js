'use strict';
// Views sohoj format-e (Msk 2026-12-20): 803,965,031 na, 803.9M —
// ek nojore bojha jay. .play/.video sob jaygay ek-i format.
function formatViews(x) {
    if (x && typeof x === 'object') x = x.text || x.simpleText || x.display || x.value || x.count;
    let n = null;
    if (typeof x === 'number' && Number.isFinite(x)) n = x;
    else if (typeof x === 'string' && x.trim()) {
        const t = x.trim().replace(/\bviews?\b/gi, '').trim();
        const m = t.match(/^([\d,.]+)\s*([KMB])?$/i);
        if (m) {
            n = Number(m[1].replace(/,/g, ''));
            if (m[2]) n *= { K: 1e3, M: 1e6, B: 1e9 }[m[2].toUpperCase()];
        }
    }
    if (n == null || !Number.isFinite(n) || n < 0) return 'Unavailable';
    if (n < 1000) return String(Math.round(n));
    const units = [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
    for (const [div, suffix] of units) {
        if (n >= div) {
            const v = Math.floor(n / div * 10) / 10; // 803.965M -> 803.9M
            return (v >= 100 ? v.toFixed(1) : v.toFixed(1).replace(/\.0$/, '')) + suffix;
        }
    }
    return String(Math.round(n));
}
module.exports = { formatViews };
