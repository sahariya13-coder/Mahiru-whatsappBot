'use strict';
// Real-join detection for groups.upsert snapshots (Msk 2026-12-15:
// History send kore na, welcome-o dey na).
//
// Baileys v7 does not always deliver a member join as
// group-participants.update — it can arrive only as a groups.upsert
// full-member snapshot. The join handler excluded groups.upsert
// entirely (restart snapshot must not welcome everyone), so those
// joins got NEITHER welcome NOR the official history bundle.
//
// Fix: remember each group's known participants per bot scope.
// First snapshot for a group only seeds the baseline (restart /
// bot newly added: no welcome spam). A later snapshot diffs against
// the baseline — only genuinely new participants are real joiners.
// A huge diff means the baseline was incomplete, not a mass join:
// seed only, never spam. Identity matches on ANY JID form
// (lid/pn/id/phoneNumber/alt), same shapes welcome/history resolve.

const MAX_DIFF_JOINERS = 20;
const MAX_GROUPS = 500;
const known = new Map(); // scope|groupJid -> Set<jid>

function normalizeJid(jid) {
    let raw = String(jid || '').trim().toLowerCase().replace(/:\d+(?=@)/, '');
    if (raw && !raw.includes('@')) {
        const digits = raw.replace(/\D/g, '');
        if (digits.length >= 8) raw = digits + '@s.whatsapp.net';
    }
    return raw.includes('@') ? raw : '';
}

function participantJids(p) {
    const raw = typeof p === 'string' || typeof p === 'number' ? [p]
        : [p?.id, p?.jid, p?.lid, p?.participantLid, p?.pn, p?.phoneNumber,
           p?.phone_number, p?.participantPn, p?.participantAlt, p?.alt,
           p?.jidAlt, p?.lidAlt, p?.pnAlt];
    return [...new Set(raw.map(normalizeJid).filter(Boolean))];
}

function scopeOf(sock) {
    const slot = sock?.__mahiruSlot;
    return slot !== undefined && slot !== null && slot !== '' ? 'sub' + slot : 'main';
}

function keyOf(sock, groupJid) {
    return scopeOf(sock) + '|' + groupJid;
}

function setFor(key) {
    let set = known.get(key);
    if (!set) {
        if (known.size >= MAX_GROUPS) known.delete(known.keys().next().value);
        set = new Set();
        known.set(key, set);
    }
    return set;
}

// Note participants seen in a real participant event, so the next
// groups.upsert snapshot does not re-detect them as new joiners.
function noteParticipants(sock, groupJid, participants) {
    if (!groupJid) return;
    const set = setFor(keyOf(sock, groupJid));
    for (const p of participants || []) {
        for (const j of participantJids(p)) set.add(j);
    }
}

function forgetParticipants(sock, groupJid, participants) {
    const set = known.get(keyOf(sock, groupJid));
    if (!set) return;
    for (const p of participants || []) {
        for (const j of participantJids(p)) set.delete(j);
    }
}

// Diff a groups.upsert snapshot. Returns real new joiners ([] on
// first seed / incomplete-baseline reseed). Baseline always updates
// to the full snapshot afterwards.
function diffSnapshot(sock, groupJid, participants) {
    if (!groupJid || !Array.isArray(participants) || !participants.length) return [];
    const key = keyOf(sock, groupJid);
    const firstSeed = !known.has(key);
    const set = setFor(key);
    const joiners = [];
    for (const p of participants) {
        const jids = participantJids(p);
        if (!jids.length) continue;
        if (!firstSeed && !jids.some(j => set.has(j))) joiners.push(p);
        for (const j of jids) set.add(j);
    }
    if (firstSeed || joiners.length > MAX_DIFF_JOINERS) return [];
    return joiners;
}

module.exports = {
    diffSnapshot, noteParticipants, forgetParticipants,
    participantJids, _known: known, MAX_DIFF_JOINERS,
};
