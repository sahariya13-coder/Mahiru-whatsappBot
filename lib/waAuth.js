'use strict';
/**
 * Authenticated WhatsApp connection check (2026-12-13 screenshot bug):
 * Baileys sock.user can be present from stale creds.me / an unauthenticated
 * pairing socket even when the session is dead/logged out, so sock.user
 * alone must NEVER mean "connected". Connected requires ALL of:
 * creds.registered, creds.me id, sock.user id, socket open (ws readyState 1
 * when a ws exists), AND tracked connection state exactly 'open'.
 * Pair success sets creds.registered=true BEFORE connection open (515
 * restart in between) — registered+user+ws-open alone showed login/
 * connected while pairing had not finished / later 401'd (Msk
 * 2026-12-14 19:11). Untracked/connecting/close is NOT connected.
 */
function credsOf(sock){return sock?.authState?.creds||sock?.creds||null;}
function isWaAuthenticated(sock){
  if(!sock||!sock.user?.id) return false;
  const creds=credsOf(sock);
  if(!creds||creds.registered!==true||!creds.me?.id) return false;
  if(sock.__mahiruConnectionState!=='open') return false;
  const rs=sock.ws?.readyState;
  if(rs!==undefined && rs!==1) return false;
  return true;
}
// Connected bot's own WhatsApp number (masked display only,
// Msk 2026-12-13 17:27): only from an AUTHENTICATED socket, so a stale
// creds.me on a dead/pairing socket never shows a number as connected.
// LID ids are not phone numbers -> null.
function numberFromJid(jid){
  const raw=String(jid||'');
  if(raw.includes('@lid')) return null;
  const d=raw.split('@')[0].split(':')[0].replace(/\D/g,'');
  return d.length>=7&&d.length<=15?d:null;
}
function connectedBotNumber(sock){
  if(!isWaAuthenticated(sock)) return null;
  return numberFromJid(credsOf(sock)?.me?.id)||numberFromJid(sock.user?.id);
}
// Owner rule (2026-12-26): full WhatsApp number NEVER shown anywhere —
// masked, last 2 digits only, on every surface (status/pair/notice).
const formatBotNumber=(n)=>{const d=String(n||'').replace(/\D/g,'');return d.length>=7?'•••'+d.slice(-2):null;};
// One labeled line per bot: connected -> number, else no number shown.
function botNumberLine(label,sock){
  const n=connectedBotNumber(sock);
  return n?`📱 ${label}: Connected ✅ — ${formatBotNumber(n)}`:`📱 ${label}: Not connected ❌`;
}
module.exports={isWaAuthenticated,credsOf,connectedBotNumber,formatBotNumber,botNumberLine,numberFromJid};
