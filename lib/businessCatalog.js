'use strict';
/** Official WhatsApp Business Catalog sync (Msk 2026-12-16).
 * Al-Jin reference: sock.getCatalog({jid, limit}) diye official
 * product list (price x1000). Mahiru item add/update-er jonno
 * Full fork-er sock.productCreate/productUpdate/productDelete.
 * Fork-er productCreate/productUpdate return-e parseProductNode
 * import na thakay ReferenceError dite pare — query success-er
 * poreo. Tai oi specific error hoile re-list koira product
 * khuje confirm, duplicate create na. Business account na
 * hoile WhatsApp reject
 * korbe, error Bangla-te clear koira dekhano hoy. */
const fs = require('fs');
const path = require('path');

const retailerIdOf = (item) => 'mahiru-' + String(item?.id || '').trim();
const priceToOfficial = (price) => Math.max(0, Math.round((Number(price) || 0) * 1000));
const priceFromOfficial = (price) => (Number(price) || 0) / 1000;

function productPayload(item, imageBuffer) {
  const desc = [item?.desc, item?.duration ? '⏰ Time: ' + item.duration : '']
    .filter(Boolean).join('\n');
  return {
    name: String(item?.name || '').trim().slice(0, 200),
    description: desc.slice(0, 1000),
    price: priceToOfficial(item?.price),
    currency: 'BDT',
    isHidden: item?.on === false,
    originCountryCode: 'BD',
    retailerId: retailerIdOf(item),
    images: imageBuffer?.length ? [imageBuffer] : [],
  };
}

function defaultImageBuffer() {
  try {
    const p = path.join(__dirname, '..', 'assets', 'bot_image.jpg');
    const b = fs.readFileSync(p);
    return b.length ? b : null;
  } catch { return null; }
}

function friendlyError(e) {
  const raw = String(e?.message || e || 'unknown error');
  const low = raw.toLowerCase();
  if (/not.*business|business.*account|biz|401|403|not-authorized|forbidden/.test(low))
    return 'এই number-টা WhatsApp Business account না, অথবা Business catalog permission নাই — তাই official catalog-এ add হয় নাই। (' + raw.slice(0, 120) + ')';
  if (/image|media|photo/.test(low))
    return 'Official catalog-এ item-এর ছবি লাগবেই — ছবি set কইরা আবার sync করো। (' + raw.slice(0, 120) + ')';
  if (/timeout|timed out/.test(low))
    return 'WhatsApp server timeout — একটু পরে আবার sync করো।';
  return raw.slice(0, 200);
}

async function listOfficial(sock, limit = 50) {
  if (typeof sock?.getCatalog !== 'function')
    throw new Error('এই Baileys build-এ catalog support নাই।');
  const r = await sock.getCatalog({ limit });
  return Array.isArray(r?.products) ? r.products : [];
}

function findOfficial(products, item) {
  const rid = retailerIdOf(item);
  return (products || []).find(p => p && (p.retailerId === rid ||
    (item?.biz?.productId && String(p.id) === String(item.biz.productId)) ||
    String(p.name || '').trim().toLowerCase() === String(item?.name || '').trim().toLowerCase())) || null;
}

/** Ekta Mahiru item official catalog-e add/update. Ager product
 *  thakle duplicate na banaiya update-i hobe (retailerId/name match). */
async function syncItem(sock, item, imageBuffer) {
  if (!item?.name) throw new Error('Item নাই।');
  if (typeof sock?.productCreate !== 'function')
    throw new Error('এই Baileys build-এ productCreate support নাই।');
  const img = imageBuffer?.length ? imageBuffer : defaultImageBuffer();
  const payload = productPayload(item, img);
  let existing = null;
  try { existing = findOfficial(await listOfficial(sock, 100), item); } catch {}
  const knownId = existing?.id || item?.biz?.productId || '';
  const recover = async () => {
    try { return findOfficial(await listOfficial(sock, 100), item); }
    catch { return null; }
  };
  const isForkParseBug = (e) => /parseProductNode is not defined/.test(String(e?.message || e));
  if (knownId && typeof sock.productUpdate === 'function') {
    try {
      const { originCountryCode, ...update } = payload;
      const product = await sock.productUpdate(String(knownId), update);
      return { product, created: false };
    } catch (e) {
      if (isForkParseBug(e)) {
        const product = await recover();
        if (product) return { product, created: false, recovered: true };
      }
      if (!/not.?found|404|invalid.*id/i.test(String(e?.message || e))) throw e;
    }
  }
  try {
    const product = await sock.productCreate(payload);
    return { product, created: true };
  } catch (e) {
    if (isForkParseBug(e)) {
      const product = await recover();
      if (product) return { product, created: true, recovered: true };
    }
    throw e;
  }
}

async function deleteOfficial(sock, productId) {
  if (!productId) throw new Error('Official product ID নাই — আগে sync করো।');
  if (typeof sock?.productDelete !== 'function')
    throw new Error('এই Baileys build-এ productDelete support নাই।');
  return sock.productDelete([String(productId)]);
}

function officialLine(p, n) {
  const price = priceFromOfficial(p?.price);
  const review = p?.reviewStatus?.whatsapp || '';
  return `${n + 1}. *${p?.name || 'Unnamed'}* — ${price ? price + ' ' + (p.currency || 'BDT') : 'দাম নাই'}` +
    `${p?.isHidden ? ' • 🔴 Hidden' : ' • 🟢 Visible'}${review ? ' • Review: ' + review : ''}`;
}

module.exports = { retailerIdOf, priceToOfficial, priceFromOfficial, productPayload,
  defaultImageBuffer, friendlyError, listOfficial, findOfficial, syncItem,
  deleteOfficial, officialLine };
