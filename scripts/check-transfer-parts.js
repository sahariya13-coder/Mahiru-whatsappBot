'use strict';
// Transfer bundle part (Msk 2026-12-25): host migration bundle 19MB
// cap-e fail hoto. Ekhon backup-er motoi 18MB part-e jay (getFile
// 20MB download limit-er niche), import-e sob part header+hash
// miliye jora hoy; kom/bhul part hole import shuru-i hobe na.
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const transfer = require('../lib/sessionTransfer');
const fp = require('../lib/fileParts');

const env = { BACKUP_TG_BOT_TOKEN: 'test-token', BACKUP_TG_CHAT_ID: '111' };

function mockTelegram(store) {
    let seq = 0;
    return async (url, opts) => {
        const u = String(url);
        if (u.endsWith('/sendDocument')) {
            const doc = opts.body.get('document');
            const buf = Buffer.from(await doc.arrayBuffer());
            const id = 'fid' + (++seq);
            store.set(id, { buf, name: opts.body.get('document').name, caption: opts.body.get('caption') });
            return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 100 + seq, document: { file_id: id } } }) };
        }
        if (u.includes('/getFile?')) {
            const id = decodeURIComponent(u.split('file_id=')[1]);
            if (!store.has(id)) return { ok: false, status: 400, json: async () => ({ ok: false }) };
            return { ok: true, status: 200, json: async () => ({ ok: true, result: { file_path: 'docs/' + id } }) };
        }
        if (u.includes('/file/bot')) {
            const id = u.split('/').pop();
            return { ok: true, status: 200, arrayBuffer: async () => store.get(id).buf };
        }
        if (u.endsWith('/deleteMessage')) {
            store.deleted = store.deleted || [];
            store.deleted.push(JSON.parse(opts.body).message_id);
            return { ok: true, status: 200, json: async () => ({ ok: true }) };
        }
        throw new Error('unexpected url ' + u);
    };
}

(async () => {
    const src = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-transfer-src-'));
    const dst = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-transfer-dst-'));
    try {
        fs.mkdirSync(path.join(src, 'session'), { recursive: true });
        fs.mkdirSync(path.join(src, 'data', 'sub-1'), { recursive: true });
        fs.writeFileSync(path.join(src, 'session', 'creds.json'), JSON.stringify({ registered: true, me: { id: 'fake' } }));
        fs.writeFileSync(path.join(src, 'session', 'pre-key-1.json'), '{}');
        // Incompressible boro data -> bundle 18MB-er beshi hobei.
        fs.writeFileSync(path.join(src, 'data', 'sub-1', 'big.json'),
            JSON.stringify({ blob: crypto.randomBytes(20 * 1024 * 1024).toString('base64') }));
        fs.writeFileSync(path.join(src, 'data', 'main.json'), JSON.stringify({ main: true }));
        const { bundle, key, header } = transfer.createBundle({ root: src, allData: true });
        assert.ok(bundle.length > fp.BACKUP_PART_BYTES, 'bundle 18MB-er beshi: ' + bundle.length);

        // Export: part akare jay, prottek part download limit-er niche.
        const store = new Map();
        const sent = await transfer.uploadBundleToTelegram(bundle, header, env, mockTelegram(store));
        assert.ok(sent.partCount >= 2, 'part hoyeche: ' + sent.partCount);
        assert.strictEqual(sent.fileIds.length, sent.partCount);
        assert.strictEqual(sent.fileId, sent.fileIds.join(','));
        for (const id of sent.fileIds) {
            assert.ok(store.get(id).buf.length <= fp.BACKUP_PART_BYTES, 'part 18MB-er niche');
            assert.ok(fp.isPartFileName(store.get(id).name), 'part file name');
            assert.ok(/Part \d+\/\d+/.test(store.get(id).caption), 'caption-e part number');
        }

        // Import: env-e comma list dile sob part jora diye hubohu bundle.
        const dl = await transfer.downloadBundleFromEnv(
            { ...env, MAHIRU_TRANSFER_TG_FILE_ID: sent.fileId }, mockTelegram(store));
        assert.ok(dl.bundle.equals(bundle), 'jora bundle hubohu asol');
        const result = transfer.importBundle(dl.bundle, { root: dst, key });
        assert.strictEqual(result.status, 'imported');
        assert.ok(fs.existsSync(path.join(dst, 'data', 'main.json')), 'main data esheche');
        assert.ok(fs.existsSync(path.join(dst, 'data', 'sub-1', 'big.json')), 'sub data alada esheche');

        // Kom part: import shuru hobe na, throw.
        await assert.rejects(
            transfer.downloadBundleFromEnv(
                { ...env, MAHIRU_TRANSFER_TG_FILE_ID: sent.fileIds.slice(1).join(',') }, mockTelegram(store)),
            /Part baki/);
        // Bhul part (onno bundle-er part mishale): reject.
        const other = fp.splitBuffer(crypto.randomBytes(20 * 1024 * 1024), 'x.bin');
        store.set('other1', { buf: other[0].buffer, name: other[0].fileName });
        const mixed = [sent.fileIds[0], 'other1', ...sent.fileIds.slice(2)].join(',');
        await assert.rejects(
            transfer.downloadBundleFromEnv({ ...env, MAHIRU_TRANSFER_TG_FILE_ID: mixed }, mockTelegram(store)),
            /ek file-er na|milche na|Part baki/);

        // Import sheshe sob part message delete.
        const delStore = new Map();
        const ok = await transfer.deleteTelegramBundleMessage(
            { ...env, MAHIRU_TRANSFER_TG_MESSAGE_ID: sent.messageId }, mockTelegram(delStore));
        assert.strictEqual(ok, true);
        assert.deepStrictEqual(delStore.deleted, sent.messageIds);

        // Chhoto bundle: ek file-ei, header chara, ager moto ek id.
        const smallSrc = fs.mkdtempSync(path.join(os.tmpdir(), 'mahiru-transfer-small-'));
        try {
            fs.mkdirSync(path.join(smallSrc, 'session'), { recursive: true });
            fs.writeFileSync(path.join(smallSrc, 'session', 'creds.json'), JSON.stringify({ registered: true, me: { id: 'fake' } }));
            fs.writeFileSync(path.join(smallSrc, 'session', 'pre-key-1.json'), '{}');
            const small = transfer.createBundle({ root: smallSrc });
            const sStore = new Map();
            const sSent = await transfer.uploadBundleToTelegram(small.bundle, small.header, env, mockTelegram(sStore));
            assert.strictEqual(sSent.partCount, 1);
            assert.ok(!fp.parsePart(sStore.get(sSent.fileId).buf), 'chhoto bundle-e part header nai');
            const sDl = await transfer.downloadBundleFromEnv(
                { ...env, MAHIRU_TRANSFER_TG_FILE_ID: sSent.fileId }, mockTelegram(sStore));
            assert.ok(sDl.bundle.equals(small.bundle), 'chhoto bundle hubohu');
        } finally { fs.rmSync(smallSrc, { recursive: true, force: true }); }

        console.log('check-transfer-parts: OK');
    } finally {
        fs.rmSync(src, { recursive: true, force: true });
        fs.rmSync(dst, { recursive: true, force: true });
    }
})().catch(e => { console.error(e); process.exit(1); });
