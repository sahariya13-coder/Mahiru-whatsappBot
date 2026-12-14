'use strict';
/* 📱 APK Downloader assert (Msk 2026-12-15):
 * fallback chain, caption-e source naam/link nai, boro file-e link,
 * Telegram control + Help + main/sub wiring. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const apk = require('../lib/apkDownloader');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const jsonRes = (obj) => ({ ok: true, status: 200, json: async () => obj,
    text: async () => JSON.stringify(obj), arrayBuffer: async () => Buffer.from('PK') });

(async () => {
    // 1) Prothom source-e paile oitai, naam/version/size thik
    let r = await apk.searchApk('WhatsApp', async (url) => {
        assert.match(url, /aptoide/);
        return jsonRes({ datalist: { list: [
            { name: 'WhatsApp Spy', size: 10, file: { vername: '1', filesize: 10, path: 'https://x/spy.apk', malware: { rank: 'UNKNOWN' } }, stats: { downloads: 5 } },
            { name: 'WhatsApp Messenger', size: 50 * 1024 * 1024, file: { vername: '2.26.1', filesize: 50 * 1024 * 1024, path: 'https://x/wa.apk', malware: { rank: 'TRUSTED' } }, stats: { downloads: 999999 } },
        ] } });
    });
    assert.strictEqual(r.name, 'WhatsApp Messenger');
    assert.strictEqual(r.version, '2.26.1');
    assert.strictEqual(r.sizeText, '50.0 MB');
    assert.strictEqual(r.warning, false);

    // 2) Ek source fail -> porer source (F-Droid)
    r = await apk.searchApk('VLC', async (url) => {
        if (url.includes('aptoide')) throw new Error('down');
        if (url.includes('search.f-droid')) return jsonRes({ apps: [
            { name: 'VLC', url: 'https://f-droid.org/en/packages/org.videolan.vlc' }] });
        if (url.includes('f-droid.org/api')) return jsonRes({ packages: [
            { versionName: '3.7.2', versionCode: 13070208 }] });
        throw new Error('unexpected ' + url);
    });
    assert.strictEqual(r.name, 'VLC');
    assert.strictEqual(r.version, '3.7.2');
    assert.match(r.downloadUrl, /org\.videolan\.vlc_13070208\.apk$/);

    // 3) F-Droid-o na paile GitHub Releases
    r = await apk.searchApk('NewPipe', async (url) => {
        if (url.includes('aptoide')) return jsonRes({ datalist: { list: [] } });
        if (url.includes('search.f-droid')) return jsonRes({ apps: [] });
        if (url.includes('search/repositories')) return jsonRes({ items: [
            { name: 'NewPipe', full_name: 'TeamNewPipe/NewPipe', stargazers_count: 1 }] });
        if (url.includes('/releases/latest')) return jsonRes({ tag_name: 'v0.28.0', assets: [
            { name: 'NewPipe.apk', size: 20 * 1024 * 1024, browser_download_url: 'https://x/NewPipe.apk' }] });
        throw new Error('unexpected ' + url);
    });
    assert.strictEqual(r.name, 'NewPipe');
    assert.strictEqual(r.version, '0.28.0');

    // 4) Kothao na paile null (fake result na)
    r = await apk.searchApk('zzzznope', async () => { throw new Error('down'); });
    assert.strictEqual(r, null);

    // 5) Caption-e source naam/link nai, shudhu naam/version/size
    const cap = apk.apkCaption({ name: 'VLC', version: '3.7.2', sizeText: '40 MB', warning: false });
    assert.match(cap, /VLC/); assert.match(cap, /3\.7\.2/); assert.match(cap, /40 MB/);
    assert.doesNotMatch(cap, /aptoide|apkpure|uptodown|f-droid|github|https?:/i);
    // Mod warning, virus scan claim nai
    const capMod = apk.apkCaption({ name: 'X Mod', version: '1', sizeText: '1 MB', warning: true });
    assert.match(capMod, /⚠️/);
    assert.doesNotMatch(capMod, /virus|scan|safe|নিরাপদ/i);
    assert.strictEqual(apk.isModName('Spotify Premium Mod', 'Spotify'), true);
    assert.strictEqual(apk.isModName('Spotify', 'Spotify'), false);

    // 6) Chhoto file -> document file, caption source-free
    const sent = [];
    const sock = { sendMessage: async (jid, content) => { sent.push({ jid, content }); } };
    let how = await apk.sendApk(sock, 'g@g.us',
        { name: 'VLC', version: '3.7.2', sizeBytes: 10, sizeText: '10 B',
          downloadUrl: 'https://x/vlc.apk', fileName: 'VLC-3.7.2.apk', warning: false },
        { fetchImpl: async () => jsonRes({}) });
    assert.strictEqual(how, 'file');
    assert.ok(Buffer.isBuffer(sent[0].content.document));
    assert.strictEqual(sent[0].content.mimetype, 'application/vnd.android.package-archive');
    assert.doesNotMatch(sent[0].content.caption, /https?:|aptoide|apkpure/i);

    // 7) Boro file (>100MB) -> download link, source naam nai
    sent.length = 0;
    how = await apk.sendApk(sock, 'g@g.us',
        { name: 'Big Game', version: '1', sizeBytes: 200 * 1024 * 1024, sizeText: '200.0 MB',
          downloadUrl: 'https://x/big.apk', fileName: 'Big.apk', warning: false },
        { fetchImpl: async () => { throw new Error('download howar kotha na'); } });
    assert.strictEqual(how, 'link');
    assert.match(sent[0].content.text, /download link/);
    assert.doesNotMatch(sent[0].content.text, /aptoide|apkpure|uptodown|f-droid/i);

    // 8) Wiring: main .apk, Telegram control, Help, sub system na
    assert.match(read('main.js'), /apkCommand/);
    assert.match(read('main.js'), /\/\^\\\.apk/);
    const tg = read('lib/telegramControl.js');
    assert.match(tg, /APK Downloader/);
    assert.match(tg, /apkdl:send:/);
    assert.match(tg, /kind: 'apk-name'/);
    assert.match(tg, /16\. 📱 APK Downloader/);
    assert.match(read('lib/telegramHelp.js'), /apkdl:/);
    assert.match(read('lib/telegramHelp.js'), /16\. 📱 APK Downloader/);
    assert.match(read('commands/help.js'), /apk <নাম>/);
    const sys = require('../lib/systemCommands');
    assert.strictEqual(sys.isSystemCommand('.apk whatsapp'), false); // sub-eo cholbe

    console.log('check-apk-downloader: PASS');
})().catch((e) => { console.error(e); process.exit(1); });
