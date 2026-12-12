'use strict';

const fs = require('fs');
const path = require('path');
const settings = require('../settings');

const FILE = path.join(__dirname, '..', 'data', 'dynamicOwners.json');
const BOT_OWNER_NUMBER = String(settings.botOwnerNumber || settings.ownerNumber || '').replace(/\D/g, '');
const DEFAULT_STATE = { lockdown: false, ownerAlerts: true, owners: {} };

function normalizePhone(value) {
    const raw = String(value || '').trim();
    if (!raw || raw.toLowerCase().includes('@lid')) return '';
    const digits = raw.split('@')[0].split(':')[0].replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15) return '';
    return digits;
}

function normalizeLid(value) {
    const raw = String(value || '').trim().toLowerCase();
    if (!raw.includes('@lid')) return '';
    const digits = raw.split('@')[0].split(':')[0].replace(/\D/g, '');
    return digits.length >= 8 ? digits + '@lid' : '';
}

function loadState() {
    try {
        const parsed = JSON.parse(fs.readFileSync(FILE, 'utf8'));
        const owners = {};
        for (const [key, value] of Object.entries(parsed?.owners || {})) {
            const phone = normalizePhone(value?.phone || key);
            const lid = normalizeLid(value?.lid || key);
            if ((phone || lid) && phone !== BOT_OWNER_NUMBER) {
                owners[phone || lid] = {
                    phone: phone || '',
                    lid: lid || '',
                    name: String(value?.name || '').slice(0, 60),
                    addedAt: Number(value?.addedAt) || Date.now()
                };
            }
        }
        return {
            lockdown: parsed?.lockdown === true,
            ownerAlerts: parsed?.ownerAlerts !== false,
            owners
        };
    } catch {
        return { ...DEFAULT_STATE, owners: {} };
    }
}

let state = loadState();

function saveState() {
    try {
        fs.mkdirSync(path.dirname(FILE), { recursive: true });
        const temp = FILE + '.tmp';
        fs.writeFileSync(temp, JSON.stringify(state, null, 2), 'utf8');
        fs.renameSync(temp, FILE);
        return true;
    } catch (error) {
        console.error('[DYNAMIC OWNERS] Save failed:', error.message);
        return false;
    }
}

function getOwnerCandidates(...values) {
    return values.flat(Infinity).filter(value => typeof value === 'string' && value.trim());
}

function isDynamicOwner(...values) {
    if (state.lockdown) return false;
    const candidates = getOwnerCandidates(...values);
    return candidates.some(value => {
        const lid = normalizeLid(value);
        if (lid) return Object.values(state.owners).some(o => o.lid === lid);
        const phone = normalizePhone(value);
        return Boolean(phone && state.owners[phone]);
    });
}

function grantDynamicOwner({ phone, lid, name = '' } = {}) {
    const normalized = normalizePhone(phone);
    const normalizedLid = normalizeLid(lid || phone);
    if (!normalized && !normalizedLid) return { ok: false, error: 'সঠিক WhatsApp নম্বর অথবা LID (…@lid) দিন।' };
    if (normalized && normalized === BOT_OWNER_NUMBER) return { ok: false, error: 'মূল Bot Owner-কে Dynamic Owner হিসেবে যোগ করার প্রয়োজন নেই।' };
    // Merge with an existing entry for the same person (phone- or LID-keyed).
    const existingKey = Object.keys(state.owners).find(k =>
        (normalized && state.owners[k].phone === normalized) ||
        (normalizedLid && state.owners[k].lid === normalizedLid));
    const prev = existingKey ? state.owners[existingKey] : {};
    if (existingKey) delete state.owners[existingKey];
    const key = normalized || prev.phone || normalizedLid;
    state.owners[key] = {
        phone: normalized || prev.phone || '',
        lid: normalizedLid || prev.lid || '',
        name: String(name || prev.name || '').trim().slice(0, 60),
        addedAt: prev.addedAt || Date.now()
    };
    if (!saveState()) return { ok: false, error: 'Owner data সংরক্ষণ করা যায়নি।' };
    return { ok: true, owner: state.owners[key] };
}

function revokeDynamicOwner(phone) {
    const normalized = normalizePhone(phone);
    const lid = normalizeLid(phone);
    const key = Object.keys(state.owners).find(k =>
        (normalized && state.owners[k].phone === normalized) ||
        (lid && state.owners[k].lid === lid));
    if (!key) return { ok: false, error: 'এই user Dynamic Owner তালিকায় নেই।' };
    delete state.owners[key];
    if (!saveState()) return { ok: false, error: 'Owner data সংরক্ষণ করা যায়নি।' };
    return { ok: true, phone: normalized };
}

function setLockdown(enabled) {
    state.lockdown = Boolean(enabled);
    return saveState();
}

function setOwnerAlerts(enabled) {
    state.ownerAlerts = Boolean(enabled);
    return saveState();
}

function isOwnerAlertEnabled() {
    return state.ownerAlerts;
}

function formatDynamicOwnersList() {
    const owners = Object.values(state.owners);
    const rows = owners.map((owner, index) =>
        `${index + 1}. ${owner.name || 'Dynamic Owner'}`
    );
    return [
        `👑 *MAHIRU DYNAMIC OWNERS (${owners.length})*`,
        `🔐 Lockdown: ${state.lockdown ? 'ON' : 'OFF'}`,
        '',
        ...(rows.length ? rows : ['কোনো Dynamic Owner যোগ করা হয়নি।'])
    ].join('\n');
}

function getState() {
    return { lockdown: state.lockdown, ownerAlerts: state.ownerAlerts, owners: Object.values(state.owners) };
}

module.exports = {
    normalizePhone,
    normalizeLid,
    isDynamicOwner,
    grantDynamicOwner,
    revokeDynamicOwner,
    setLockdown,
    setOwnerAlerts,
    isOwnerAlertEnabled,
    formatDynamicOwnersList,
    getState
};
