'use strict';
/**
 * Pairing device mode (Msk 2026-12-13: "Android a pair korar system add koro").
 *
 * Why: WhatsApp withholds view-once media from web-class linked devices.
 * Running as an Android companion (PlatformType.ANDROID_PHONE / UA
 * platform ANDROID, see browserForMode) receives the real media.
 *
 * Safety contract:
 * - Default is 'web' (Msk 2026-12-14 20:20: "ডিফল্ট অবস্থায় ওয়েব
 *   প্যানেলেই থাকবে", supersedes the Android default) — every NEW
 *   pairing (main, sub-bot, normal-user self-pair, re-pair after
 *   logout) pairs as Web unless the user explicitly set 'android'
 *   in Telegram Pairing Mode / .pairmode. Explicit choice persists.
 * - An already-registered session keeps the identity it paired with
 *   (effectiveSocketMode: creds.platform, else the explicit config,
 *   else legacy 'web' from before this default existed) — flipping
 *   the default never breaks a connected session or forces a re-pair.
 * - Main mode data/pairing-mode.json { "mode": ... }-te, prottek
 *   sub slot-er mode tar nijer data/sub-<slot>/pairing-mode.json
 *   { "mode": ... }-te. Legacy shared file-er "subModes" keyed
 *   entry read-fallback (file move/delete hoy na).
 * - Changing mode alone does NOT touch any session. A mode only takes
 *   effect on the NEXT pairing; an already-linked session keeps working
 *   (WhatsApp remembers the device type from pairing time).
 * - Re-pair flow (Telegram confirm): safety backup to Telegram first
 *   (abort on failure), then the current session folder is ARCHIVED
 *   (renamed into .mahiru-backup/, never deleted), mode is saved, and the
 *   bot restarts into the normal pairing-code flow (code sent to Telegram).
 *
 * Rollback if Android pairing is rejected (e.g. some WhatsApp Business
 * accounts refuse Android companion pairing):
 *   1. Stop the bot.
 *   2. Delete/rename the fresh (unpaired) session/ folder.
 *   3. Move the archived folder back:
 *        mv .mahiru-backup/session-archive-<timestamp> session
 *      (sub-bot: session-sub<N>-archive-<timestamp> -> session-sub<N>)
 *   4. Set mode back to 'web' in data/pairing-mode.json (or Telegram
 *      Pairing Mode screen after it boots — but boot needs the session,
 *      so edit the JSON first if the archive was a web session).
 *   5. Start the bot; the old session reconnects, no re-pair needed.
 *   Note: if the owner already removed the old device from WhatsApp
 *   Linked Devices on the phone, the archived session is dead and a
 *   fresh pairing is the only way back.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MODES = ['web', 'android'];
const DEFAULT_MODE = 'web';
// Sessions paired before an explicit config (no explicit config, no
// creds.platform) paired as web — resume them as web, never flip identity.
const LEGACY_SESSION_MODE = 'web';

function modeFile(root = ROOT, slot) {
    const n = Number(slot);
    return Number.isInteger(n) && n >= 1
        ? path.join(root, 'data', 'sub-' + n, 'pairing-mode.json')
        : path.join(root, 'data', 'pairing-mode.json');
}
function readModeJson(file) {
    try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        return parsed && typeof parsed === 'object' ? parsed : null;
    } catch { return null; }
}

function normalizeMode(value) {
    const m = String(value || '').trim().toLowerCase();
    return MODES.includes(m) ? m : null;
}

function readPairingConfig(root = ROOT) {
    const parsed = readModeJson(modeFile(root)) || {};
    const subModes = { ...((parsed.subModes && typeof parsed.subModes === 'object') ? parsed.subModes : {}) };
    // Scoped sub file legacy subModes-ke override kore.
    try {
        for (const e of fs.readdirSync(path.join(root, 'data'), { withFileTypes: true })) {
            const m = e.isDirectory() && /^sub-(\d+)$/.exec(e.name);
            if (!m) continue;
            const scoped = readModeJson(modeFile(root, Number(m[1])));
            const mode = normalizeMode(scoped?.mode);
            if (mode) subModes[m[1]] = mode;
        }
    } catch {}
    return {
        mode: normalizeMode(parsed.mode), // null = never set -> DEFAULT_MODE
        subModes,
        updatedAt: parsed.updatedAt || null
    };
}

function writeModeFile(file, data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify({ ...data, updatedAt: new Date().toISOString() }, null, 2));
    fs.renameSync(tmp, file);
}
function writePairingConfig(config, root = ROOT) {
    // Main file ager format-ei; subModes entry gula nijer scoped
    // file-eo jay jate porer read scoped thekei pay.
    writeModeFile(modeFile(root), config);
    for (const [slot, mode] of Object.entries(config.subModes || {})) {
        const normalized = normalizeMode(mode);
        if (normalized && Number(slot) >= 1) writeModeFile(modeFile(root, Number(slot)), { mode: normalized });
    }
    return readPairingConfig(root);
}

/** Explicitly saved mode, or null when never set (slot omitted = main). */
function explicitPairingMode(slot, root = ROOT) {
    if (slot === undefined || slot === null) return readPairingConfig(root).mode;
    const scoped = normalizeMode(readModeJson(modeFile(root, slot))?.mode);
    if (scoped) return scoped;
    const legacy = readModeJson(modeFile(root)) || {};
    return normalizeMode(legacy.subModes?.[String(slot)]);
}

/** Desired mode for the NEXT pairing: explicit choice, else Web (default). */
function getPairingMode(slot, root = ROOT) {
    return explicitPairingMode(slot, root) || DEFAULT_MODE;
}

/**
 * Identity a socket must present. Registered session: the identity it
 * paired with (creds.platform wins; then explicit config; then legacy
 * web) so a connected session never breaks when the default changes.
 * Unregistered (about to pair): the desired mode — Web by default.
 */
function effectiveSocketMode(creds, slot, root = ROOT) {
    if (creds && creds.registered) {
        const platform = String(creds.platform || '').toLowerCase();
        if (platform) return platform.includes('android') ? 'android' : 'web';
        return explicitPairingMode(slot, root) || LEGACY_SESSION_MODE;
    }
    return getPairingMode(slot, root);
}

/** Persist a mode. Does NOT touch any session (takes effect next pairing). */
function setPairingMode(mode, slot, root = ROOT) {
    const normalized = normalizeMode(mode);
    if (!normalized) throw new Error('Pairing mode শুধু "web" ba "android" হতে পারে.');
    if (slot === undefined || slot === null) {
        // Main write-e legacy subModes entry muche na.
        const legacy = readModeJson(modeFile(root)) || {};
        writeModeFile(modeFile(root), { ...legacy, mode: normalized });
    } else {
        writeModeFile(modeFile(root, slot), { mode: normalized });
    }
    return normalized;
}

/**
 * Baileys browser descriptor for a mode — SAME tuple for pairing and
 * resume (2026-12-13 restore-loop root cause).
 *
 * Baileys 7.2.1 derives everything from browser=[os, name, version]:
 * - registration DeviceProps: os=browser[0],
 *   platformType=getPlatformType(browser[1]) ('Android' -> ANDROID_PHONE)
 * - login UserAgent: platform ANDROID iff browser[1] contains 'android',
 *   and webInfo is omitted only then
 * - companion_hello: display `${browser[1]} (${browser[0]})`,
 *   platform_id from browser[1] (Chrome=1, Android=9/other-web)
 * No single tuple satisfies all three for a true Android companion:
 * ['Android','Chrome',''] pairs with display "Chrome (Android)" but
 * registers platformType CHROME + UA WEB; switching to
 * Browsers.android('Chrome')=['Chrome','Android',''] on resume then
 * presents a DIFFERENT identity (ANDROID_PHONE/UA ANDROID) for a device
 * WhatsApp registered as Chrome/web — live result 2026-12-13: pair
 * succeeded, every resume was rejected (401 loop), prekeys never
 * uploaded. Identity must never change between pairing and resume.
 *
 * Android mode therefore uses Browsers.android('Chrome') for BOTH
 * phases (ANDROID_PHONE + UA ANDROID, like whatsmeow DeviceProps), and
 * installAndroidPairingCode() below replaces sock.requestPairingCode
 * with a companion_hello that sends the fields Baileys conflates
 * separately.
 *
 * companion_hello identity (2026-12-14 live "Couldn't link device"):
 * platform_id 'e' (PairClientAndroid) + display "Chrome (Android)"
 * was ACCEPTED at hello (code shown) but the phone rejected the code
 * at link time. Link-code is a web-companion flow: whatsmeow docs say
 * the client type "doesn't matter", bridges pair Android-identity
 * devices with PairClientChrome, and Baileys issue #2560 validated
 * the canonical pair platform_id '1' + display "Chrome (Mac OS)"
 * completing the full flow. Registration identity stays Android
 * (tuple above); only the hello fields are canonical Chrome.
 */
function browserForMode(Browsers, mode, registered) {
    if ((normalizeMode(mode) || DEFAULT_MODE) !== 'android') return Browsers.macOS('Chrome');
    return Browsers.android('Chrome');
}

const CROCKFORD = '123456789ABCDEFGHJKLMNPQRSTVWXYZ';
function bytesToCrockford(buffer) {
    let value = 0, bitCount = 0, out = '';
    for (const byte of buffer) {
        value = (value << 8) | (byte & 0xff); bitCount += 8;
        while (bitCount >= 5) { out += CROCKFORD.charAt((value >>> (bitCount - 5)) & 31); bitCount -= 5; }
    }
    if (bitCount > 0) out += CROCKFORD.charAt((value << (5 - bitCount)) & 31);
    return out;
}
function keyBytes(key) {
    const pub = key?.public ?? key;
    if (Buffer.isBuffer(pub)) return pub;
    if (pub instanceof Uint8Array) return Buffer.from(pub);
    if (Array.isArray(pub)) return Buffer.from(pub);
    if (pub?.type === 'Buffer' && Array.isArray(pub.data)) return Buffer.from(pub.data);
    if (typeof pub === 'string') return Buffer.from(pub, 'base64');
    return null;
}
/** Pure companion_hello node builder (unit-tested). */
function buildCompanionHelloNode({ jid, tagId, wrappedEphemeralPub, noiseKeyPub }) {
    return {
        tag: 'iq',
        attrs: { to: 's.whatsapp.net', type: 'set', id: tagId, xmlns: 'md' },
        content: [{
            tag: 'link_code_companion_reg',
            attrs: { jid, stage: 'companion_hello', should_show_push_notification: 'true' },
            content: [
                { tag: 'link_code_pairing_wrapped_companion_ephemeral_pub', attrs: {}, content: wrappedEphemeralPub },
                { tag: 'companion_server_auth_key_pub', attrs: {}, content: noiseKeyPub },
                // Canonical web-companion hello identity (see header):
                // 'e'/Android was rejected by the phone at link time.
                { tag: 'companion_platform_id', attrs: {}, content: '1' },
                { tag: 'companion_platform_display', attrs: {}, content: 'Chrome (Mac OS)' },
                { tag: 'link_code_pairing_nonce', attrs: {}, content: '0' }
            ]
        }]
    };
}
/**
 * Replace sock.requestPairingCode with the Android-identity version.
 * Mirrors Baileys 7.2.1 requestPairingCode (creds.me/pairingCode set,
 * creds.update emitted, reverted on companion_hello failure) except the
 * hello fields above. No-op unless mode is android.
 */
function installAndroidPairingCode(sock, mode) {
    if (!sock || normalizeMode(mode) !== 'android' || sock.__mahiruAndroidPairing) return sock;
    sock.__mahiruAndroidPairing = true;
    sock.requestPairingCode = async (phoneNumber, customPairingCode) => {
        // Hard hold gate: this replacement bypasses the factory wrapper,
        // so it must refuse under MAHIRU_PAIRING_HOLD itself. Number-first
        // authorization is re-applied by guardPairingCodeMethod at the
        // call sites right after install.
        require('./pairingGate').assertSocketAllowed('main');
        const creds = sock.authState?.creds;
        if (!creds || typeof sock.query !== 'function') {
            throw new Error('WhatsApp socket ready না (auth state নাই).');
        }
        const pairingCode = customPairingCode ?? bytesToCrockford(crypto.randomBytes(5));
        if (customPairingCode && customPairingCode.length !== 8) {
            throw new Error('Custom pairing code must be exactly 8 chars');
        }
        const ephemeralPub = keyBytes(creds.pairingEphemeralKeyPair);
        const noisePub = keyBytes(creds.noiseKey);
        if (!ephemeralPub || !noisePub) throw new Error('Pairing key material নাই, bot restart দাও.');
        const salt = crypto.randomBytes(32);
        const iv = crypto.randomBytes(16);
        const key = crypto.pbkdf2Sync(pairingCode, salt, 2 << 16, 32, 'sha256');
        const cipher = crypto.createCipheriv('aes-256-ctr', key, iv);
        const wrapped = Buffer.concat([salt, iv, cipher.update(ephemeralPub), cipher.final()]);
        const previous = { me: creds.me, pairingCode: creds.pairingCode };
        const me = { id: String(phoneNumber).replace(/\D/g, '') + '@s.whatsapp.net', name: '~' };
        creds.pairingCode = pairingCode;
        creds.me = me;
        try { sock.ev?.emit?.('creds.update', creds); } catch {}
        try {
            await sock.query(buildCompanionHelloNode({
                jid: me.id,
                tagId: typeof sock.generateMessageTag === 'function' ? sock.generateMessageTag() : String(Date.now()),
                wrappedEphemeralPub: wrapped,
                noiseKeyPub: noisePub
            }));
        } catch (error) {
            if (creds.pairingCode === pairingCode && creds.me === me) {
                creds.pairingCode = previous.pairingCode;
                creds.me = previous.me;
                try { sock.ev?.emit?.('creds.update', creds); } catch {}
            }
            throw error;
        }
        return pairingCode;
    };
    return sock;
}

function modeLabel(mode) {
    return normalizeMode(mode) === 'android' ? '🤖 Android' : '🌐 Web';
}

/**
 * Pure confirm-flow planner (unit-tested): given current + requested mode
 * and whether the owner tapped Re-pair, decide what the UI must do.
 * - Same mode, no re-pair  -> nothing to do (already on that mode).
 * - Different mode         -> confirm screen, then backup+archive+restart.
 * - Re-pair (any mode)     -> confirm screen, then backup+archive+restart
 *                             keeping the requested/current mode.
 */
function planPairingChange(currentMode, requestedMode, repair) {
    const current = normalizeMode(currentMode) || DEFAULT_MODE;
    const target = normalizeMode(requestedMode) || current;
    if (!repair && target === current) {
        return { action: 'already', current, target, needsConfirm: false, destructive: false };
    }
    return {
        action: repair && target === current ? 'repair' : 'switch-and-repair',
        current, target, needsConfirm: true, destructive: true
    };
}

/**
 * Archive (rename, never delete) a session folder into .mahiru-backup/
 * so a failed/rejected re-pair can roll back. Returns archive path, or
 * null when there was no session folder. Only the given folder is moved;
 * data/, .env and settings.js are never touched here.
 */
function archiveSessionDir(sessionDir, root = ROOT, label = 'session') {
    if (!fs.existsSync(sessionDir)) return null;
    const archiveRoot = path.join(root, '.mahiru-backup');
    fs.mkdirSync(archiveRoot, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    let dest = path.join(archiveRoot, `${label}-archive-${stamp}`);
    let n = 1;
    while (fs.existsSync(dest)) dest = path.join(archiveRoot, `${label}-archive-${stamp}-${n++}`);
    fs.renameSync(sessionDir, dest);
    return dest;
}

module.exports = {
    MODES, DEFAULT_MODE, LEGACY_SESSION_MODE, normalizeMode, readPairingConfig, writePairingConfig,
    getPairingMode, explicitPairingMode, effectiveSocketMode, setPairingMode, browserForMode, modeLabel,
    buildCompanionHelloNode, installAndroidPairingCode, bytesToCrockford,
    planPairingChange, archiveSessionDir, modeFile
};
