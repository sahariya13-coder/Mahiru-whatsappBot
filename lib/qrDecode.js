'use strict';
/* QR decode (Msk 2026-12-20): QR chobi dile bhitore message/link
   ber kore dewa. Local decode (jimp + qrcode-reader), baire
   kothao chobi jay na. */
async function decodeQr(buffer) {
  if (!buffer?.length) return null;
  let Jimp;
  try {
    const j = require('jimp');
    Jimp = j.Jimp || j.default || j;
  } catch { return null; }
  let Reader;
  try { Reader = require('qrcode-reader'); } catch { return null; }
  let img;
  try { img = await Jimp.read(buffer); } catch { return null; }

  const tryBitmap = (bitmap) => new Promise((resolve) => {
    try {
      const r = new Reader();
      r.callback = (err, value) => resolve(!err && value?.result ? String(value.result) : null);
      r.decode(bitmap);
    } catch { resolve(null); }
  });

  const variants = [img];
  try { variants.push(img.clone().greyscale().contrast(0.5)); } catch {}
  try {
    const w = img.bitmap.width;
    if (w > 1200) variants.push(img.clone().resize({ w: 1200 }));
    else if (w < 400) variants.push(img.clone().resize({ w: 800 }));
  } catch {}
  for (const v of variants) {
    const out = await tryBitmap(v.bitmap);
    if (out) return out;
  }
  return null;
}
module.exports = { decodeQr };
