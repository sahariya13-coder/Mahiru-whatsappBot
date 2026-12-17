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

const fs = require('fs');
const path = require('path');
const MAX_DIFF_JOINERS = 20;
const MAX_GROUPS = 500;
const known = new Map(); // scope|groupJid -> Set<jid>
// Baseline MUST survive restart/.update (Msk 2026-12-16 00:09:
// update agei disilo, tao join-e welcome/History ase nai, shudhu
// manual "Send message history" prompt). In-memory baseline died
// on restart, so the join itself arrived as the FIRST snapshot,
// got seeded as baseline, and the joiner was swallowed. Persist
// it; seedAllGroups() on connect fills any group still missing
// BEFORE a join can be its first snapshot.
const FILE = process.env.MAHIRU_JOIN_TRACKER_FILE
    || path.join(__dirname, '..', 'data', 'join-tracker.json');
let loaded = false;
let saveTimer = null;
function loadBaseline() {
    if (loaded) return;
    loaded = true;
    try {
        const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
        for (const [key, jids] of Object.entries(raw || {})) {
            if (Array.isArray(jids)) known.set(key, new Set(jids.filter(j => typeof j === 'string')));
        }
    } catch {}
}
function flushBaseline() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    try {
        fs.mkdirSync(path.dirname(FILE), { recursive: true });
        const out = {};
        for (const [key, set] of known) out[key] = [...set];
        fs.writeFileSync(FILE, JSON.stringify(out), 'utf8');
    } catch {}
}
function scheduleSave() {
    if (saveTimer) return;
    saveTimer = setTimeout(flushBaseline, 1000);
    if (saveTimer.unref) saveTimer.unref();
}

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
    loadBaseline();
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
    scheduleSave();
}

function forgetParticipants(sock, groupJid, participants) {
    loadBaseline();
    const set = known.get(keyOf(sock, groupJid));
    if (!set) return;
    for (const p of participants || []) {
        for (const j of participantJids(p)) set.delete(j);
    }
    scheduleSave();
}

// Diff a groups.upsert snapshot. Returns real new joiners ([] on
// first seed / incomplete-baseline reseed). Baseline always updates
// to the full snapshot afterwards.
function diffSnapshot(sock, groupJid, participants) {
    if (!groupJid || !Array.isArray(participants) || !participants.length) return [];
    loadBaseline();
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
    scheduleSave();
    if (firstSeed || joiners.length > MAX_DIFF_JOINERS) return [];
    return joiners;
}

// Seed ONLY groups with no baseline yet (connect-time fill, no
// welcome). A group WITH a persisted baseline is left alone so a
// join that happened while offline still diffs as a real join.
function seedSnapshot(sock, groupJid, participants) {
    if (!groupJid || !Array.isArray(participants) || !participants.length) return false;
    loadBaseline();
    const key = keyOf(sock, groupJid);
    if (known.has(key)) return false;
    const set = setFor(key);
    for (const p of participants) for (const j of participantJids(p)) set.add(j);
    scheduleSave();
    return true;
}
async function seedAllGroups(sock) {
    try {
        if (typeof sock?.groupFetchAllParticipating !== 'function') return 0;
        const groups = await sock.groupFetchAllParticipating();
        let seeded = 0;
        for (const g of Object.values(groups || {})) {
            if (g?.id && seedSnapshot(sock, g.id, g.participants)) seeded++;
        }
        if (seeded) { flushBaseline(); console.log('[JOIN TRACKER] baseline seeded for', seeded, 'group(s)'); }
        return seeded;
    } catch (e) {
        console.warn('[JOIN TRACKER] seedAllGroups failed:', e?.message || e);
        return 0;
    }
}

// Community join ("joined from the community", Msk screenshot
// 2026-12-16) can arrive ONLY as a stub message — no
// group-participants.update, and the snapshot diff above may
// seed-swallow it after a restart. Parse the join stub directly:
// GROUP_PARTICIPANT_ADD=27, INVITE=31, ADD_REQUEST_JOIN=71.
// Params are JID strings or JSON participant objects. Only fresh
// notify stubs count (history-sync append stubs must never
// re-welcome old members); welcome/history dedupe handles the
// case where the participant event ALSO fires.
const JOIN_STUB_TYPES = new Set([27, 31, 71,
    'GROUP_PARTICIPANT_ADD', 'GROUP_PARTICIPANT_INVITE',
    'GROUP_PARTICIPANT_ADD_REQUEST_JOIN']);
function stubJoinUpdate(mek, opts = {}) {
    try {
        // Baileys shape varies: stub type number, numeric string, or
        // enum name. Invite-link join = GROUP_PARTICIPANT_INVITE (31).
        const stubType = typeof mek?.messageStubType === 'string' && /^\d+$/.test(mek.messageStubType)
            ? Number(mek.messageStubType) : mek?.messageStubType;
        if (!mek || !JOIN_STUB_TYPES.has(stubType)) return null;
        const groupJid = mek.key?.remoteJid || '';
        if (!String(groupJid).endsWith('@g.us')) return null;
        // Fresh stub delivered as 'append' (reconnect/history sync
        // batch) is still a real join — the age check below is the
        // guard against re-welcoming old members, not the batch type.
        // (Msk 2026-12-16 invite-link join: manual prompt only.)
        const ts = Number(mek.messageTimestamp?.low ?? mek.messageTimestamp ?? 0);
        const now = opts.now ?? Date.now();
        if (ts && now - ts * 1000 > (opts.maxAgeMs ?? 10 * 60 * 1000)) return null;
        const participants = [];
        for (const raw of mek.messageStubParameters || []) {
            if (raw && typeof raw === 'object') { participants.push(raw); continue; }
            const str = String(raw || '').trim();
            if (!str) continue;
            if (str.startsWith('{')) {
                try { participants.push(JSON.parse(str)); continue; } catch {}
            }
            if (participantJids(str).length) participants.push(str);
        }
        // Invite-link stub-e majhe majhe stubParameters khali thake,
        // joiner sudhu key.participant (author) hishebe ase — author
        // fallback na thakle join-tai hariye jay, welcome/history
        // kichui jay na, sudhu native prompt dekha jay (Msk
        // 2026-12-17 invite-link join screenshot).
        if (!participants.length) {
            const author = mek.key?.participant || mek.participant;
            if (author && participantJids(author).length) participants.push(author);
        }
        if (!participants.length) return null;
        return {
            id: groupJid, participants,
            action: (stubType === 31 || stubType === 'GROUP_PARTICIPANT_INVITE') ? 'invite' : 'add',
            author: mek.key?.participant || mek.participant || undefined,
            source: 'stub',
        };
    } catch { return null; }
}

module.exports = {
    diffSnapshot, noteParticipants, forgetParticipants,
    seedSnapshot, seedAllGroups, stubJoinUpdate,
    participantJids, flushBaseline, _known: known, MAX_DIFF_JOINERS,
};
