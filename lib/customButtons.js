'use strict';
/**
 * Customize Button (Msk 2026-12-17 raat): Telegram control theke
 * WhatsApp group/inbox/broadcast-e message pathanor age nijer moto
 * link button + copy button jog kora. Proti bar notun kore banano
 * jay, chaile set save kore pore abar beche use kora jay.
 * Save kora set per-bot alada file-e: main data/customButtons.json,
 * prottek sub data/sub-<slot>/customButtons.json.
 * WhatsApp-e pathano existing engine diyei (lib/waPairSystem
 * sendButtons: cta_url tap-e link, cta_copy tap-e native copy;
 * private mixed hole copy card alada — proven path, duplicate nai).
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const MAX_BUTTONS = 6;      // WhatsApp nativeFlow limit (sendButtons slice)
const MAX_SETS = 20;

const fileFor = (slot, root = ROOT) => slot
    ? path.join(root, 'data', 'sub-' + slot, 'customButtons.json')
    : path.join(root, 'data', 'customButtons.json');

// Ekta button: { text, url } (link) ba { text, copyCode } (copy).
function normalizeButton(b) {
    const text = String(b?.text || '').trim().slice(0, 40);
    if (!text) return null;
    const url = String(b?.url || '').trim();
    const copyCode = String(b?.copyCode ?? b?.copy ?? '').trim().slice(0, 500);
    if (url) {
        if (!/^https?:\/\/[^\s]+$/i.test(url)) return null;
        return { text, url: url.slice(0, 500) };
    }
    if (copyCode) return { text, copyCode };
    return null;
}
const normalizeButtons = (list) =>
    (Array.isArray(list) ? list : []).map(normalizeButton).filter(Boolean).slice(0, MAX_BUTTONS);

function loadSets(slot, root = ROOT) {
    try {
        const raw = JSON.parse(fs.readFileSync(fileFor(slot, root), 'utf8'));
        const sets = Array.isArray(raw) ? raw : (Array.isArray(raw?.sets) ? raw.sets : []);
        return sets.map(s => ({
            name: String(s?.name || '').trim().slice(0, 40),
            buttons: normalizeButtons(s?.buttons)
        })).filter(s => s.name && s.buttons.length).slice(0, MAX_SETS);
    } catch { return []; }
}
function writeSets(slot, sets, root = ROOT) {
    const file = fileFor(slot, root);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify({ sets }, null, 2));
    fs.renameSync(tmp, file);
    return sets;
}
function saveSet(slot, name, buttons, root = ROOT) {
    const cleanName = String(name || '').trim().slice(0, 40);
    const clean = normalizeButtons(buttons);
    if (!cleanName) return { ok: false, error: 'Set-er naam khali hobe na.' };
    if (!clean.length) return { ok: false, error: 'Age button jog koro, tarpor save.' };
    const sets = loadSets(slot, root).filter(s => s.name !== cleanName);
    if (sets.length >= MAX_SETS) return { ok: false, error: `Save kora set limit ${MAX_SETS}ta full. Age ekta delete koro.` };
    sets.push({ name: cleanName, buttons: clean });
    writeSets(slot, sets, root);
    return { ok: true, sets };
}
function deleteSet(slot, index, root = ROOT) {
    const sets = loadSets(slot, root);
    const removed = sets[Number(index)];
    if (!removed) return { ok: false, sets };
    const next = sets.filter((_, i) => i !== Number(index));
    writeSets(slot, next, root);
    return { ok: true, removed, sets: next };
}

const buttonLabel = (b) => b.url ? `🔗 ${b.text}` : `📋 ${b.text}`;

// Message + customize button pathao. Button na thakle plain text-i.
// Button card fail hoile message hariye jabe na: plain text-er sathe
// link/copy text niche diye pathay (honest fallback).
async function sendWithButtons(sock, chatId, body, buttons, quoted) {
    const clean = normalizeButtons(buttons);
    const text = String(body || '');
    if (!clean.length) {
        const sent = await sock.sendMessage(chatId, { text }, quoted ? { quoted } : {});
        return { mode: 'plain', key: sent?.key };
    }
    const r = await require('./waPairSystem').sendButtons(
        sock, chatId, text || '👇', clean, quoted || null, { noSeparateFallback: true });
    if (r?.mode === 'button-failed' || !r?.key) {
        const hints = clean.map(b => b.url
            ? `🔗 ${b.text}: ${b.url}` : `📋 ${b.text}: ${b.copyCode}`).join('\n');
        const sent = await sock.sendMessage(chatId,
            { text: [text, hints].filter(Boolean).join('\n\n') }, quoted ? { quoted } : {});
        return { mode: 'text-fallback', key: sent?.key };
    }
    return r;
}

module.exports = {
    MAX_BUTTONS, MAX_SETS, fileFor, normalizeButton, normalizeButtons,
    loadSets, saveSet, deleteSet, buttonLabel, sendWithButtons
};
