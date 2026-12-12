'use strict';
/** Normalize a WhatsApp number: BD local (01xxxxxxxxx / 1xxxxxxxxx) -> 880...,
 *  +880/880/00880 keep as 880..., other country codes unchanged. '' if invalid shape. */
function normalizeWhatsAppNumber(raw='') {
    const str=String(raw||'').trim();
    if(!str||/@lid/i.test(str)) return '';
    let d=str.split('@')[0].split(':')[0].replace(/\D/g,'');
    if(!d) return '';
    if(d.startsWith('00880')) d=d.slice(2);
    else if(/^01[3-9]\d{8}$/.test(d)) d='88'+d;
    else if(/^1[3-9]\d{8}$/.test(d)) d='880'+d;
    return (d.length>=10&&d.length<=15)?d:'';
}
function isValidWhatsAppNumber(raw='') {
    const d=normalizeWhatsAppNumber(raw);
    if(!d) return false;
    try { return require('awesome-phonenumber')('+'+d).isValid(); } catch { return /^\d{10,15}$/.test(d); }
}
module.exports={normalizeWhatsAppNumber,isValidWhatsAppNumber};
