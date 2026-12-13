'use strict';
/**
 * Authenticated WhatsApp connection check (2026-12-13 screenshot bug):
 * Baileys sock.user can be present from stale creds.me / an unauthenticated
 * pairing socket even when the session is dead/logged out, so sock.user
 * alone must NEVER mean "connected". Connected requires ALL of:
 * creds.registered, creds.me id, sock.user id, socket open (ws readyState 1
 * when a ws exists), and connection state 'open' when index.js tracks it.
 */
function credsOf(sock){return sock?.authState?.creds||sock?.creds||null;}
function isWaAuthenticated(sock){
  if(!sock||!sock.user?.id) return false;
  const creds=credsOf(sock);
  if(!creds||creds.registered!==true||!creds.me?.id) return false;
  if(sock.__mahiruConnectionState && sock.__mahiruConnectionState!=='open') return false;
  const rs=sock.ws?.readyState;
  if(rs!==undefined && rs!==1) return false;
  return true;
}
module.exports={isWaAuthenticated,credsOf};
