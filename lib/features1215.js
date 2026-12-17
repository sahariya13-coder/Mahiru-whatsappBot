'use strict';
/** Msk 2026-12-15 — 1+2+15+Inbox Toggle:
 * 1 Payment Screenshot Verify (amount/TrxID format+duplicate, Approve Msk)
 * 2 Customer Note & Tag (private note, Telegram card)
 * 15 Shadow Admin (notun admin-er kick/delete age approval)
 * Inbox Chatbot alada toggle (Inbox OFF, Group ON thakbe)
 * 16 Secret Plan Room NA. Main/sub alada scoped data, tag not number. */
const crypto = require('crypto');
const { readScopedJson, writeScopedJson, runWithScope, slotOfScope, currentScope } = require('./botScope');
const { formatDhaka } = require('./timeFormat');
const FILE = 'features1215.json';
const DEFAULTS = () => ({ payments: [], notes: {}, shadow: [], shadowPending: [], inboxChatbot: true });
function load() {
  const d = readScopedJson(FILE, DEFAULTS());
  const out = { ...DEFAULTS(), ...(d && typeof d === 'object' ? d : {}) };
  if (!Array.isArray(out.payments)) out.payments = [];
  if (!out.notes || typeof out.notes !== 'object') out.notes = {};
  if (!Array.isArray(out.shadow)) out.shadow = [];
  if (!Array.isArray(out.shadowPending)) out.shadowPending = [];
  if (typeof out.inboxChatbot !== 'boolean') out.inboxChatbot = true;
  return out;
}
function save(d) { writeScopedJson(FILE, d); return d; }
const id = p => p + crypto.randomBytes(4).toString('hex');
const cleanText = (s, n = 500) => String(s || '').replace(/@\d{8,}/g, '@user').slice(0, n);
const cleanJid = v => { const [u, dom] = String(v || '').trim().toLowerCase().split('@'); const dig = (u || '').split(':')[0].replace(/\D/g, ''); return dig && dom ? dig + '@' + dom : ''; };

/* ---------- 1. Payment Verify ---------- */
function parsePaymentText(text) {
  const t = String(text || '');
  const provider = /bkash|বিকাশ/i.test(t) ? 'bKash' : /nagad|নগদ/i.test(t) ? 'Nagad' : /rocket|রকেট/i.test(t) ? 'Rocket' : /upay|উপায়/i.test(t) ? 'Upay' : '';
  let trxId = '';
  const labelled = t.match(/(?:trx\s*id|transaction\s*id|txn\s*id|ট্রানজেকশন\s*(?:আইডি|id)?)\s*[:#-]?\s*([A-Za-z0-9]{6,24})/i);
  if (labelled) trxId = labelled[1].toUpperCase();
  if (!trxId) { const m = t.match(/\b(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{8,16}\b/); if (m) trxId = m[0].toUpperCase(); }
  let amount = 0;
  const am = t.match(/(?:amount|টাকা|tk\.?|৳|bdt)\s*[:=]?\s*([\d,]+(?:\.\d{1,2})?)/i) || t.match(/([\d,]+(?:\.\d{1,2})?)\s*(?:টাকা|tk\.?|৳|bdt)/i);
  if (am) amount = Number(am[1].replace(/,/g, '')) || 0;
  return { provider, trxId, amount };
}
function validatePayment({ provider, trxId, amount }) {
  const issues = [];
  if (!trxId) issues.push('TrxID পাওয়া যায় নাই');
  else if (!/^[A-Z0-9]{8,20}$/.test(trxId)) issues.push('TrxID format ঠিক মনে হইতাছে না');
  else if (provider === 'bKash' && !/^[A-Z0-9]{10}$/.test(trxId)) issues.push('bKash TrxID সাধারণত 10 character হয়');
  if (!amount || amount <= 0) issues.push('Amount পাওয়া যায় নাই');
  return issues;
}
function createPayment({ senderLabel, senderJid, chatId, provider, trxId, amount, imageHash, slot, raw }) {
  const d = load();
  const norm = String(trxId || '').toUpperCase();
  const dup = d.payments.find(p => (norm && p.trxId === norm) || (imageHash && p.imageHash && p.imageHash === imageHash));
  const issues = validatePayment({ provider, trxId: norm, amount });
  if (dup) issues.push('⚠️ Duplicate: এই TrxID/screenshot আগে আসছিল (' + formatDhaka(dup.at) + ', অবস্থা: ' + dup.status + ')');
  const rec = { id: id('p'), senderLabel: cleanText(senderLabel, 80), senderJid: cleanJid(senderJid), chatId,
    provider: provider || 'জানা যায় নাই', trxId: norm, amount: Number(amount) || 0,
    imageHash: imageHash || '', duplicateOf: dup ? dup.id : null, issues,
    slot: slot || null, status: 'pending', at: Date.now(), raw: cleanText(raw, 300) };
  d.payments = [rec, ...d.payments].slice(0, 200); save(d); return rec;
}
const listPayments = st => load().payments.filter(p => !st || p.status === st);
const getPayment = pid => load().payments.find(p => p.id === pid) || null;
function setPaymentStatus(pid, status) { const d = load(); const r = d.payments.find(x => x.id === pid); if (!r) return null; r.status = status; r.actedAt = Date.now(); save(d); return r; }
function paymentCardText(r) {
  return ['💳 Payment Screenshot Verify', '',
    `👤 পাঠাইছে: ${r.senderLabel}`, `🏦 Provider: ${r.provider}`,
    `💰 Amount: ${r.amount ? r.amount + ' টাকা' : 'পাওয়া যায় নাই'}`,
    `🧾 TrxID: ${r.trxId || 'পাওয়া যায় নাই'}`, `🕒 ${formatDhaka(r.at)}`, '',
    r.issues.length ? '⚠️ Check:\n' + r.issues.map(i => '• ' + i).join('\n') : '✅ Format ঠিক আছে, duplicate পাওয়া যায় নাই।',
    '', r.status === 'pending' ? 'Approve/Reject তুমিই চাপবা — bot নিজে confirm করবে না।' : `✅ অবস্থা: ${r.status}`].join('\n');
}
const paymentKeyboard = r => ({ inline_keyboard: [
  [{ text: '✅ Approve', callback_data: 'pay:approve:' + r.id, style: 'success' }, { text: '❌ Reject', callback_data: 'pay:reject:' + r.id, style: 'danger' }],
  [{ text: '💳 Payment List', callback_data: 'payments', style: 'primary' }, { text: '🏠 Main Menu', callback_data: r.slot ? 'subctx:' + r.slot + ':menu' : 'menu' }]] });
async function extractPayment(buffer, mimeType, caption) {
  let parsed = parsePaymentText(caption || '');
  if (buffer?.length) {
    try {
      const { chatWithMahiruAI } = require('./mahiruAI');
      const reply = await chatWithMahiruAI({ uid: 'payverify',
        text: 'এই payment screenshot থাইকা শুধু JSON দাও: {"provider":"bKash/Nagad/Rocket/Upay/","amount":number,"trxId":""}. Amount/TrxID না থাকলে 0/খালি। Number/PIN লিখবা না।',
        image: { data: buffer.toString('base64'), mimeType: mimeType || 'image/jpeg' } });
      const m = String(reply || '').match(/\{[\s\S]*\}/);
      if (m) { const j = JSON.parse(m[0]); parsed = { provider: j.provider || parsed.provider, amount: Number(j.amount) || parsed.amount, trxId: String(j.trxId || parsed.trxId || '').toUpperCase() }; }
    } catch {}
  }
  return parsed;
}

/* ---------- 2. Customer Note & Tag ---------- */
function setNote(jid, label, note, tag) {
  const clean = cleanJid(jid); if (!clean || !String(note || '').trim()) return null;
  const d = load();
  d.notes[clean] = { jid: clean, label: cleanText(label, 80), note: cleanText(note, 500), tag: cleanText(tag, 40), at: Date.now(), lastNotified: 0 };
  save(d); return d.notes[clean];
}
const getNote = jid => load().notes[cleanJid(jid)] || null;
const listNotes = () => Object.values(load().notes).sort((a, b) => b.at - a.at);
function deleteNote(jid) { const d = load(); const c = cleanJid(jid); if (!d.notes[c]) return false; delete d.notes[c]; save(d); return true; }
function noteCardText(n, msgText) {
  return ['📝 Customer Note', '', `👤 ${n.label}`, n.tag ? `🏷️ Tag: ${n.tag}` : null,
    `📌 Note: ${n.note}`, msgText ? `\n💬 এখন লিখছে: ${cleanText(msgText, 300)}` : null,
    `🕒 ${formatDhaka()}`].filter(Boolean).join('\n');
}
function shouldNotifyNote(jid, now = Date.now()) {
  const d = load(); const n = d.notes[cleanJid(jid)]; if (!n) return null;
  if (now - (n.lastNotified || 0) < 3600e3) return null;
  n.lastNotified = now; save(d); return n;
}

/* ---------- 15. Shadow Admin ---------- */
const listShadow = () => load().shadow;
const isShadow = (...ids) => { const s = new Set(load().shadow.map(x => x.jid)); return ids.flat(Infinity).some(x => s.has(cleanJid(x))); };
function addShadow(jid, label) { const c = cleanJid(jid); if (!c) return null; const d = load();
  d.shadow = d.shadow.filter(x => x.jid !== c); const e = { jid: c, label: cleanText(label, 80), at: Date.now() };
  d.shadow.push(e); save(d); return e; }
function removeShadow(jid) { const d = load(); const c = cleanJid(jid); const b = d.shadow.length;
  d.shadow = d.shadow.filter(x => x.jid !== c); if (d.shadow.length === b) return false; save(d); return true; }
function createShadowPending({ actorJid, actorLabel, groupJid, groupName, action, targets, targetLabels, msgId, participant, slot }) {
  const d = load();
  const rec = { id: id('s'), actorJid: cleanJid(actorJid), actorLabel: cleanText(actorLabel, 80),
    groupJid, groupName: groupName || 'Group', action, targets: (targets || []).map(cleanJid).filter(Boolean),
    targetLabels: (targetLabels || []).map(x => cleanText(x, 80)), msgId: msgId || '', participant: cleanJid(participant),
    slot: slot || null, status: 'pending', at: Date.now() };
  d.shadowPending = [rec, ...d.shadowPending].slice(0, 100); save(d); return rec;
}
const listShadowPending = st => load().shadowPending.filter(r => !st || r.status === st);
const getShadowPending = sid => load().shadowPending.find(r => r.id === sid) || null;
function setShadowStatus(sid, status) { const d = load(); const r = d.shadowPending.find(x => x.id === sid); if (!r) return null; r.status = status; r.actedAt = Date.now(); save(d); return r; }
function shadowCardText(r) {
  return ['👤 Shadow Admin — Approval দরকার', '', `👥 Group: ${r.groupName}`,
    `🛡️ নতুন Admin: ${r.actorLabel}`, `⚡ কাজ: ${r.action === 'kick' ? '🚫 Kick' : '🗑️ Delete'}`,
    r.targetLabels.length ? `🎯 যার উপর: ${r.targetLabels.join(', ')}` : null,
    `🕒 ${formatDhaka(r.at)}`, '',
    r.status === 'pending' ? 'Approve করলেই কাজটা হবে, Reject করলে হবে না।' : `✅ অবস্থা: ${r.status}`].filter(Boolean).join('\n');
}
const shadowKeyboard = r => ({ inline_keyboard: [
  [{ text: '✅ Approve', callback_data: 'shadow:approve:' + r.id, style: 'success' }, { text: '❌ Reject', callback_data: 'shadow:reject:' + r.id, style: 'danger' }],
  [{ text: '👤 Shadow Admin', callback_data: 'shadowadmin', style: 'primary' }, { text: '🏠 Main Menu', callback_data: r.slot ? 'subctx:' + r.slot + ':menu' : 'menu' }]] });
async function actOnShadow(sock, sid, verb) {
  const r = getShadowPending(sid);
  if (!r) return { ok: false, text: '❌ এই approval আর নাই।' };
  if (r.status !== 'pending') return { ok: false, text: 'ℹ️ আগেই action নেওয়া হইছে: ' + r.status, rec: r };
  if (verb === 'reject') { setShadowStatus(sid, 'rejected'); return { ok: true, text: '❌ Reject করা হইছে — কাজটা হয় নাই।', rec: r }; }
  if (!sock) return { ok: false, text: '❌ WhatsApp connected না।', rec: r };
  // Owner/sudo bad (Msk 2026-12-17): approve dileo owner-er upor
  // kick/delete hobe na.
  const exempt = require('./ownerExempt');
  for (const t of [...(r.targets || []), r.participant].filter(Boolean)) {
    if (await exempt.isExemptTarget(sock, t, r.groupJid)) {
      setShadowStatus(sid, 'rejected');
      return { ok: false, text: '👑 Owner/Sudo-র উপর এই কাজ করা যাবে না — reject করা হইছে।', rec: r };
    }
  }
  try {
    if (r.action === 'kick') {
      if (!r.targets.length) return { ok: false, text: '❌ Kick-এর target নাই।', rec: r };
      await sock.groupParticipantsUpdate(r.groupJid, r.targets, 'remove');
    } else {
      if (!r.msgId) return { ok: false, text: '❌ Delete-এর message নাই (reply ছাড়া .del approve করা যায় না)।', rec: r };
      await sock.sendMessage(r.groupJid, { delete: { remoteJid: r.groupJid, id: r.msgId, fromMe: false, participant: r.participant || r.targets[0] } });
    }
    setShadowStatus(sid, 'approved');
    return { ok: true, text: '✅ Approve হইছে, কাজটা করা হইছে।', rec: r };
  } catch (e) { return { ok: false, text: '❌ হয় নাই: ' + cleanText(e.message, 200), rec: r }; }
}

/* ---------- Inbox Chatbot toggle ---------- */
const inboxChatbotOn = () => load().inboxChatbot !== false;
function setInboxChatbot(on) { const d = load(); d.inboxChatbot = !!on; save(d); return d.inboxChatbot; }

module.exports = { load, save, cleanText, cleanJid, currentScope,
  parsePaymentText, validatePayment, createPayment, listPayments, getPayment, setPaymentStatus, paymentCardText, paymentKeyboard, extractPayment,
  setNote, getNote, listNotes, deleteNote, noteCardText, shouldNotifyNote,
  listShadow, isShadow, addShadow, removeShadow, createShadowPending, listShadowPending, getShadowPending, setShadowStatus, shadowCardText, shadowKeyboard, actOnShadow,
  inboxChatbotOn, setInboxChatbot, runWithScope, slotOfScope };
