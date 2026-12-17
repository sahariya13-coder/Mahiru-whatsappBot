'use strict';
/** Federation Ban (Msk 2026-12-15): .fban dile Mahiru ache emon sob
 * group theke kick, abar join korle auto kick. Sadharan .kick/.ban
 * ager motoi ek group / bot-ban. Main/sub alada scoped data. */
const { readScopedJson, writeScopedJson } = require('./botScope');
const { formatDhaka } = require('./timeFormat');
const FILE = 'federation.json';
const DEFAULTS = () => ({ bans: [] });
function load() {
  const d = readScopedJson(FILE, DEFAULTS());
  const out = { ...DEFAULTS(), ...(d && typeof d === 'object' ? d : {}) };
  if (!Array.isArray(out.bans)) out.bans = [];
  return out;
}
function save(d) { writeScopedJson(FILE, d); return d; }
const cleanJid = v => {
  const [u, dom] = String(v || '').trim().toLowerCase().split('@');
  const dig = (u || '').split(':')[0].replace(/\D/g, '');
  return dig && dom ? dig + '@' + dom : '';
};
const userPart = v => cleanJid(v).split('@')[0];
const cleanText = (s, n = 200) => String(s || '').replace(/@\d{8,}/g, '@user').slice(0, n);
const listBans = () => load().bans.slice();
function isFbanned(...ids) {
  const set = new Set(load().bans.map(b => userPart(b.jid)).filter(Boolean));
  return ids.flat(Infinity).some(x => set.has(userPart(x)));
}
function addBan(jid, label, reason) {
  const c = cleanJid(jid); if (!c) return null;
  const d = load();
  const old = d.bans.find(b => userPart(b.jid) === userPart(c));
  if (old) return { ...old, already: true };
  const rec = { jid: c, label: cleanText(label, 80) || 'WhatsApp User',
    reason: cleanText(reason, 200), at: Date.now() };
  d.bans.push(rec); save(d); return rec;
}
function removeBan(jid) {
  const c = userPart(jid); if (!c) return false;
  const d = load(); const before = d.bans.length;
  d.bans = d.bans.filter(b => userPart(b.jid) !== c);
  if (d.bans.length === before) return false;
  save(d); return true;
}
const participantIds = p => typeof p === 'string' ? [p]
  : [p?.id, p?.jid, p?.lid, p?.phoneNumber].filter(Boolean);
const botIds = sock => [sock?.user?.id, sock?.user?.lid,
  sock?.authState?.creds?.me?.id, sock?.authState?.creds?.me?.lid]
  .map(userPart).filter(Boolean);
// Sob group-e khuje kick. Bot admin na hole / member na thakle skip,
// count-e shudhu jekhane WhatsApp confirm dilo.
async function kickFromAllGroups(sock, jid) {
  // Owner/sudo bad (Msk 2026-12-17): list-e thakleo kick na.
  if (await require('./ownerExempt').isExemptTarget(sock, jid)) return { kicked: 0, present: 0, groups: 0 };
  const target = userPart(jid);
  let kicked = 0, present = 0, groups = 0;
  if (!sock?.groupFetchAllParticipating || !target) return { kicked, present, groups };
  const all = await sock.groupFetchAllParticipating().catch(() => ({}));
  const me = new Set(botIds(sock));
  for (const g of Object.values(all || {})) {
    if (!g?.id?.endsWith('@g.us')) continue;
    groups++;
    const parts = Array.isArray(g.participants) ? g.participants : [];
    const hit = parts.find(p => participantIds(p).some(x => userPart(x) === target));
    if (!hit) continue;
    present++;
    const botPart = parts.find(p => participantIds(p).some(x => me.has(userPart(x))));
    if (!botPart?.admin) continue; // bot admin na, kick hobe na
    const kickJid = participantIds(hit)[0] || jid;
    try { await sock.groupParticipantsUpdate(g.id, [kickJid], 'remove'); kicked++; } catch {}
  }
  return { kicked, present, groups };
}
// Join event-e fbanned hole sathe sathe kick (bot admin holei).
async function enforceOnJoin(sock, groupId, participants) {
  const kicked = [];
  for (const p of participants || []) {
    const ids = participantIds(p);
    if (!ids.length || !isFbanned(ids)) continue;
    // Owner/sudo bad (Msk 2026-12-17): join-e auto kick na.
    if (await require('./ownerExempt').isExemptTarget(sock, ids[0], groupId, ids)) continue;
    try {
      await sock.groupParticipantsUpdate(groupId, [ids[0]], 'remove');
      kicked.push(ids[0]);
    } catch {}
  }
  return kicked;
}
function listText() {
  const bans = listBans();
  if (!bans.length) return '🛡️ Federation Ban\n\nএখন কেউ Federation Ban-এ নাই।\n\n• WhatsApp: কারো message-এ reply দিয়া `.fban <কারণ>`\n• সরাইতে: `.unfban` (reply/@mention)\n• List: `.fbanlist`';
  return ['🛡️ Federation Ban (' + bans.length + ' জন)', '',
    ...bans.map((b, i) => `${i + 1}. 🚫 ${b.label}${b.reason ? ' — ' + b.reason : ''}\n   🕒 ${formatDhaka(b.at)}`),
    '', 'আবার join করলে auto kick হইবো।'].join('\n');
}
module.exports = { load, cleanJid, userPart, listBans, isFbanned, addBan,
  removeBan, kickFromAllGroups, enforceOnJoin, listText, participantIds };
