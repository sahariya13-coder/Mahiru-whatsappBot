'use strict';
/**
 * Control bot MTProto boro-file poth (Msk 2026-12-25): compressor
 * bot-er moto Pyrogram diye boro backup/file ek file-ei jabe, ek-i
 * control bot token diye — file control bot thekei asbe. Client
 * upload-only (no_updates, in-memory session), tai Bot API polling-er
 * sathe update conflict nai. API ID/Hash env theke: age
 * CONTROL_TG_API_ID/HASH, na thakle compressor-er VC_API_ID/HASH
 * (host-e already ache). Env na thakle ba MTProto fail hole caller
 * part bhag fallback-e jabe. Credential value kokhono log/report na.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'telegram-mtproto', 'send_file.py');

function apiCreds(env = process.env) {
    const id = String(env.CONTROL_TG_API_ID || env.VC_API_ID || '').trim();
    const hash = String(env.CONTROL_TG_API_HASH || env.VC_API_HASH || '').trim();
    return /^\d+$/.test(id) && hash ? { id, hash } : null;
}
function mtprotoAvailable(env = process.env) {
    return Boolean(apiCreds(env)) && fs.existsSync(SCRIPT);
}
function redact(text, env, token) {
    let out = String(text || '');
    const creds = apiCreds(env);
    for (const v of [token, creds && creds.hash, creds && creds.id]) {
        if (v && String(v).length >= 6) out = out.split(String(v)).join('[redacted]');
    }
    return out;
}
function runHelper(args, { token, env = process.env, spawnImpl = spawn, timeoutMs = 600000 } = {}) {
    return new Promise((resolve) => {
        const creds = apiCreds(env);
        if (!creds || !token) return resolve({ ok: false, error: 'mtproto env nai' });
        const childEnv = {
            ...env,
            MT_API_ID: creds.id,
            MT_API_HASH: creds.hash,
            MT_BOT_TOKEN: token,
            PYTHONUNBUFFERED: '1',
            PYTHONPATH: [path.join(ROOT, 'data', 'vc-pylibs'), env.PYTHONPATH || '']
                .filter(Boolean).join(path.delimiter),
        };
        let child;
        try { child = spawnImpl(env.CONTROL_TG_PYTHON || env.VC_PYTHON || 'python3', [SCRIPT, ...args], { env: childEnv, cwd: ROOT }); }
        catch (e) { return resolve({ ok: false, error: redact(e.message, env, token) }); }
        let out = '';
        const killer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, timeoutMs);
        child.stdout.on('data', (d) => { out += d; });
        child.stderr.on('data', () => {});
        child.on('error', (e) => { clearTimeout(killer); resolve({ ok: false, error: redact(e.message, env, token) }); });
        child.on('exit', () => {
            clearTimeout(killer);
            const line = out.trim().split(/\r?\n/).filter(Boolean).pop() || '';
            try {
                const parsed = JSON.parse(line);
                if (parsed && parsed.ok) return resolve({ ok: true, messageId: parsed.message_id || null, fileId: parsed.file_id || null, bytes: parsed.bytes || 0 });
                return resolve({ ok: false, error: redact(parsed?.error || 'mtproto fail', env, token) });
            } catch { return resolve({ ok: false, error: 'mtproto helper response bujha jay nai' }); }
        });
    });
}
// Boro file ek file-e MTProto diye. Fail hole {ok:false} — caller part-e jabe.
async function sendDocumentMtproto({ token, chatId, buffer, fileName, caption = '', env = process.env, spawnImpl, timeoutMs } = {}) {
    if (!Buffer.isBuffer(buffer) || !buffer.length || !chatId) return { ok: false, error: 'file/chat nai' };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-mt-'));
    try {
        const safeName = path.basename(String(fileName || 'file.bin')).replace(/[^\w.\- ]+/g, '_') || 'file.bin';
        const filePath = path.join(dir, safeName);
        const capPath = path.join(dir, 'caption.txt');
        fs.writeFileSync(filePath, buffer);
        fs.writeFileSync(capPath, String(caption || ''), 'utf8');
        return await runHelper(['send', String(chatId), filePath, capPath, safeName],
            { token, env, spawnImpl, timeoutMs });
    } catch (e) {
        return { ok: false, error: redact(e.message, env, token) };
    } finally {
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
}
// Restore-e boro backup bot-ke ferot dile Bot API getFile 20 MB-e atke
// jay; MTProto diye file_id theke namano hoy, jate ek file-er backup
// restore-o hoy. Fail hole null — caller ager error-i dekhabe.
async function downloadFileMtproto({ token, fileId, env = process.env, spawnImpl, timeoutMs } = {}) {
    if (!fileId) return null;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-mt-dl-'));
    try {
        const outPath = path.join(dir, 'download.bin');
        const res = await runHelper(['download', String(fileId), outPath],
            { token, env, spawnImpl, timeoutMs });
        if (!res.ok || !fs.existsSync(outPath)) return null;
        const buffer = fs.readFileSync(outPath);
        return buffer.length ? buffer : null;
    } catch { return null; }
    finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
}
module.exports = { mtprotoAvailable, sendDocumentMtproto, downloadFileMtproto, apiCreds, SCRIPT };
