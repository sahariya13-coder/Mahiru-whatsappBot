'use strict';
/**
 * Command prefix per bot (Msk 2026-12-20): main, sub mode ar
 * prottek sub-bot-er prefix alada data file-e (data/prefix.json,
 * data/sub-<slot>/prefix.json). Default '.'; .prefix <chinho>
 * diye bodlano jay. Bhitore routing ager motoi '.' dhore chole —
 * notun prefix diye asha command entry-te '.'-e normalize hoy,
 * tai sob command/button id ekbarei notun prefix-e chole.
 */
const fs = require('fs');
const path = require('path');
const botScope = require('./botScope');

const cache = new Map();

// Ek okkhorer chinhoi cholbe — okkhor/sonkhya/space noy.
function isValidPrefix(value) {
    const s = String(value ?? '');
    if ([...s].length !== 1) return false;
    if (/[\p{L}\p{N}\s]/u.test(s)) return false;
    if (s === '/' || s === '\\' || s === '"' || s === "'" || s === '`') return false;
    return true;
}

function envDefault() {
    const raw = String(process.env.BOT_PREFIX || '').trim();
    return isValidPrefix(raw) ? raw : '.';
}

function fileFor(scope) {
    return botScope.scopedPathForScope('prefix.json', scope);
}

function getPrefix(scope = botScope.currentScope()) {
    if (cache.has(scope)) return cache.get(scope);
    let prefix = envDefault();
    try {
        const parsed = JSON.parse(fs.readFileSync(fileFor(scope), 'utf8'));
        if (isValidPrefix(parsed?.prefix)) prefix = parsed.prefix;
    } catch {}
    cache.set(scope, prefix);
    return prefix;
}

function setPrefix(value, scope = botScope.currentScope()) {
    if (!isValidPrefix(value)) return null;
    const file = fileFor(scope);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify({ prefix: value }, null, 2), 'utf8');
    fs.renameSync(tmp, file);
    cache.set(scope, value);
    return value;
}

// Test/reload: cache fele file theke abar pora.
function reloadPrefix(scope = botScope.currentScope()) {
    cache.delete(scope);
    return getPrefix(scope);
}

/**
 * Notun prefix diye asha command bhitore '.' roope ana:
 * '!ping' -> '.ping', '! ping' -> '.ping'. Command na hole
 * (chinho diye shuru kintu pore okkhor nai) lekha oporibortito.
 */
function toInternal(text, scope = botScope.currentScope()) {
    const raw = String(text ?? '');
    const prefix = getPrefix(scope);
    if (prefix === '.') return raw;
    const trimmed = raw.trimStart();
    if (!trimmed.startsWith(prefix)) return raw;
    const rest = trimmed.slice(prefix.length).replace(/^\s+/, '');
    if (!/^[a-z]/i.test(rest)) return raw;
    return '.' + rest;
}

// Prefix bodlanor por purono '.' diye typed command ar cholbe na.
function isOldPrefixCommand(text, scope = botScope.currentScope()) {
    if (getPrefix(scope) === '.') return false;
    return /^\.[a-z]/i.test(String(text ?? '').trim());
}

module.exports = {
    isValidPrefix, getPrefix, setPrefix, reloadPrefix,
    toInternal, isOldPrefixCommand, fileFor,
};
