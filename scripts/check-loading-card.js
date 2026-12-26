// Loading card (Msk 2026-12-17): thumbnail + caption edit-e
// 1-100 loading, 100 hole media, tarpor thumbnail-soho delete.
const assert = require('assert');
const { startLoading, loadingBar, loadingText, loadingStatsLine } = require('../lib/loadingCard');
// Central format (Msk 2026-12-23): [▰▰▰▰▰▰▰▱▱▱] 10 box + %,
// kajer naam age, hisab thakle Size/Speed/ETA.
assert.strictEqual(loadingBar(70), '[▰▰▰▰▰▰▰▱▱▱]', '70% box bar owner format moto na');
assert.strictEqual(loadingBar(40), '[▰▰▰▰▱▱▱▱▱▱]', '40% box bar na');
assert.strictEqual(loadingBar(0), '[' + '▱'.repeat(10) + ']', '0% faka box na');
assert.strictEqual(loadingBar(100), '[' + '▰'.repeat(10) + ']', '100% bhora box na');
const lt = loadingText('Video', 70, '🎬', 'download হচ্ছে...',
    { bytes: 7 * 1048576, totalBytes: 10 * 1048576, speedBps: 1048576, etaSec: 3 });
assert.ok(lt.includes('*Video* download হচ্ছে...'), 'kajer naam nai: ' + lt);
assert.ok(lt.includes('[▰▰▰▰▰▰▰▱▱▱] *70.00%*'), 'bar+% nai: ' + lt);
assert.ok(lt.includes('Size: 7 MB / 10 MB • Speed: 1 MB/s • ETA: 3s'), 'Size/Speed/ETA nai: ' + lt);
assert.strictEqual(loadingStatsLine({ done: 3, total: 10, etaSec: 14 }), 'Done: 3/10 • ETA: 14s');
assert.strictEqual(loadingStatsLine(null), '', 'hisab na thakle banano line');

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
    // Image path: caption protocol edit
    const sent = [], edits = [], deletes = [];
    const sock = {
        sendMessage: async (chatId, content) => {
            sent.push(content);
            if (content.delete) { deletes.push(content.delete); return {}; }
            return {
                key: { remoteJid: chatId, id: 'LOAD1', fromMe: true },
                message: { imageMessage: { caption: content.caption, mimetype: 'image/jpeg' } },
            };
        },
        relayMessage: async (chatId, msg) => { edits.push(msg); },
    };
    const loading = await startLoading(sock, '123@g.us', {
        imageUrl: 'https://i.ytimg.com/vi/x/hqdefault.jpg',
        info: '🎬 *Test*', kind: 'Video', intervalMs: 10,
    });
    assert.ok(sent[0].image, 'thumbnail image jayni');
    assert.ok(!sent[0].caption.includes('অপেক্ষা করুন'), 'info caption-e double lekha roye geche');
    assert.ok(/\[▱{10}\] \*0\.00%\*/.test(sent[0].caption), 'box bar 1% nai: ' + sent[0].caption);
    assert.ok((sent[0].caption.match(/Mahiru Shiina/g) || []).length <= 1, 'Mahiru Shiina double lekha');
    await sleep(60);
    await loading.setBytes(5 * 1048576, 10 * 1048576, 10, 90);
    await loading.set(80);
    const pcts = edits.map(e =>
        Number(e.protocolMessage.editedMessage.imageMessage.caption.match(/\[[▰▱]{10}\] \*([\d.]+)%\*/)[1]));
    assert.ok(pcts.length >= 2, 'caption edit kom: ' + pcts.length);
    assert.ok(pcts[0] >= 49 && pcts[0] <= 51, 'byte shotangsho bhul: ' + pcts);
    assert.ok(pcts.every((p, i) => i === 0 || p > pcts[i - 1]), 'shothangsho bare ni: ' + pcts);
    assert.ok(pcts[pcts.length - 1] <= 97, 'download sesh na holei 100: ' + pcts);
    assert.ok(edits.every(e => e.protocolMessage.type === 14 &&
        e.protocolMessage.key.id === 'LOAD1'), 'protocol edit key/type bhul');
    await loading.complete();
    const last = edits[edits.length - 1]
        .protocolMessage.editedMessage.imageMessage.caption;
    assert.ok(last.includes('*100.00%*'), '100% edit hoyni');
    assert.ok(last.includes('[' + '▰'.repeat(10) + ']'), 'box bar purno na');
    await loading.remove();
    assert.strictEqual(deletes.length, 1, 'thumbnail delete hoyni');
    assert.strictEqual(deletes[0].id, 'LOAD1', 'bhul message delete');

    // Error path: loading message-ei error, duplicate na
    const edits2 = [];
    const sock2 = {
        sendMessage: async (chatId, content) => ({
            key: { remoteJid: chatId, id: 'LOAD2', fromMe: true },
            message: { imageMessage: { caption: content.caption } },
        }),
        relayMessage: async (chatId, msg) => { edits2.push(msg); },
    };
    const l2 = await startLoading(sock2, '123@g.us', {
        imageUrl: 'https://i.ytimg.com/vi/y/hqdefault.jpg',
        info: '🎵 *Song*', kind: 'Audio', intervalMs: 10,
    });
    const shown = await l2.fail('সব Audio API ব্যর্থ');
    assert.strictEqual(shown, true, 'error caption edit hoyni');
    assert.ok(edits2[edits2.length - 1]
        .protocolMessage.editedMessage.imageMessage.caption.includes('❌'),
        'error frame nai');

    // Text fallback: image na gele text edit + delete
    const sent3 = [], deletes3 = [];
    const sock3 = {
        sendMessage: async (chatId, content) => {
            sent3.push(content);
            if (content.delete) { deletes3.push(content.delete); return {}; }
            if (content.image) throw new Error('image fail');
            return { key: { remoteJid: chatId, id: 'LOAD3', fromMe: true }, message: {} };
        },
    };
    const l3 = await startLoading(sock3, '123@g.us', {
        imageUrl: 'https://bad/x.jpg', info: '🎬 *T*', kind: 'Video', intervalMs: 10,
    });
    await sleep(50);
    await l3.complete();
    await l3.remove();
    assert.ok(sent3.some(c => c.edit && /\[[▰▱]{10}\]/.test(c.text)),
        'text loading edit hoyni');
    assert.strictEqual(deletes3.length, 1, 'text loading delete hoyni');

    // Default thumbnail: imageUrl na dileo logo image jabe
    const sent4 = [];
    const sock4 = { sendMessage: async (chatId, content) => { sent4.push(content);
        return { key: { remoteJid: chatId, id: 'LOAD4', fromMe: true },
            message: { imageMessage: { caption: content.caption } } }; },
        relayMessage: async () => {} };
    const l4 = await startLoading(sock4, '123@g.us', { kind: 'AI Image', intervalMs: 10 });
    assert.ok(sent4[0].image && Buffer.isBuffer(sent4[0].image), 'default logo thumbnail jayni');
    assert.ok(sent4[0].caption.includes('▱'), 'box bar nai');
    await l4.remove();

    // Error edit na hole loading delete hobe, roye jabe na
    // (.play pal pal download http 403, Msk 2026-12-19)
    const deletes5 = [];
    const sock5 = {
        sendMessage: async (chatId, content) => {
            if (content.delete) { deletes5.push(content.delete); return {}; }
            return { key: { remoteJid: chatId, id: 'LOAD5', fromMe: true },
                message: { imageMessage: { caption: content.caption } } };
        },
        // relayMessage nai: image caption edit hobe na
    };
    const l5 = await startLoading(sock5, '123@g.us', {
        imageUrl: 'https://i.ytimg.com/vi/z/hqdefault.jpg',
        info: '🎵 *Pal Pal*', kind: 'Audio', intervalMs: 10,
    });
    const shown5 = await l5.fail('download http 403');
    assert.strictEqual(shown5, false, 'edit na hole fail false na');
    assert.strictEqual(deletes5.length, 1, 'error-e loading delete hoyni, roye geche');
    assert.strictEqual(deletes5[0].id, 'LOAD5', 'bhul loading delete');

    // setBytes theke Size/Speed/ETA (central hisab line)
    const edits6 = [];
    const sock6 = {
        sendMessage: async (chatId, content) => ({
            key: { remoteJid: chatId, id: 'LOAD6', fromMe: true },
            message: { imageMessage: { caption: content.caption } },
        }),
        relayMessage: async (chatId, msg) => { edits6.push(msg); },
    };
    const l6 = await startLoading(sock6, '123@g.us', {
        imageUrl: 'https://i.ytimg.com/vi/q/hqdefault.jpg',
        info: '🎬 *Stats*', kind: 'Video', intervalMs: 10, manual: true,
    });
    await l6.setBytes(1 * 1048576, 10 * 1048576, 10, 90);
    await sleep(420);
    await l6.setBytes(3 * 1048576, 10 * 1048576, 10, 90);
    const cap6 = edits6[edits6.length - 1]
        .protocolMessage.editedMessage.imageMessage.caption;
    assert.ok(/Size: 3 MB \/ 10 MB/.test(cap6), 'Size nai: ' + cap6);
    assert.ok(/Speed: [\d.]+ MB\/s/.test(cap6), 'Speed nai: ' + cap6);
    assert.ok(/ETA: \d+s/.test(cap6), 'ETA nai: ' + cap6);
    await l6.remove();

    // .play provider URL 403 hoile porer provider try (source check)
    const songSrc = require('fs').readFileSync(
        require('path').join(__dirname, '..', 'commands', 'song.js'), 'utf8');
    assert.ok(songSrc.includes('tryAudioProviders'), 'song provider download retry nai');
    assert.ok(songSrc.includes('await attempt({'), 'provider URL diye asol download attempt nai');
    console.log('check-loading-card OK');
})().catch(e => { console.error(e); process.exit(1); });

// Audit (Msk 2026-12-23): repo-r prottek command file hisabe —
// loading bosano slow command file, baki tatkonik reply/admin/
// group/game/setting/auto-moderation/background bole loading na
// (fast-e loading bosano hobe na). Notun command ele ei hisab
// milte hobe, ektao bad jabe na.
{
    const fs = require('fs');
    const path = require('path');
    const all = fs.readdirSync(path.join(__dirname, '..', 'commands'))
        .filter(f => f.endsWith('.js')).sort();
    const LOADING = ['ai.js','anime.js','apitest.js','apk.js','attp.js','backup.js','broadcast.js','clearsession.js','emojimix.js','facebook.js','gif.js','github.js','igs.js','imagine.js','img-blur.js','instagram.js','lyrics.js','meme.js','misc.js','news.js','ocr.js','pair.js','pies.js','remini.js','removebg.js','roseday.js','savestatus.js','setpp.js','simage.js','simp.js','song.js','sora.js','spotify.js','ss.js','sticker-alt.js','sticker.js','stickercrop.js','stickertelegram.js','stupid.js','take.js','textmaker.js','tiktok.js','transfer.js','translate.js','tts.js','twitter.js','update.js','url.js','video.js','viewonce.js','vv2.js','wasted.js','weather.js'];
    for (const f of LOADING) {
        const src = fs.readFileSync(path.join(__dirname, '..', 'commands', f), 'utf8');
        assert.ok(src.includes("require('../lib/loadingCard')"), f + ' loadingCard nai');
        if (f === 'update.js' || f === 'pair.js' || f === 'clearsession.js') {
            // Update/pair: nijer edit message-ei stage loading frame
            assert.ok(src.includes('loadingText('), f + ' stage loading nai');
            continue;
        }
        assert.ok(src.includes('startLoading('), f + ' startLoading nai');
        assert.ok(src.includes('.complete()'), f + ' loading complete nai');
        assert.ok(src.includes('.remove()'), f + ' loading remove nai');
    }
    // Update dhap: backup 5 -> download byte -> install 90 -> 100
    const upd = fs.readFileSync(path.join(__dirname, '..', 'commands', 'update.js'), 'utf8');
    for (const mark of ['dlProgress', 'onProgress', ', 90,', ', 100,'])
        assert.ok(upd.includes(mark), 'update loading dhap nai: ' + mark);
    // Pair dhap: WhatsApp + Telegram generate message-e loading,
    // code asle edit hoye sposto
    for (const f of ['lib/waPairSystem.js', 'lib/subPairCommand.js']) {
        const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
        assert.ok(src.includes('pairLoadingText('), f + ' pair loading nai');
        // Connect loading (Msk 2026-12-17 23:04): code-er por connect
        // howa porjonto 70 -> 85 -> 100 eki message-e
        assert.ok(src.includes('pairConnectText(') || src.includes('startPairConnectWatcher('), f + ' pair connect loading nai');
    }
    const rest = all.filter(f => !LOADING.includes(f));
    assert.strictEqual(LOADING.length + rest.length, all.length, 'audit hisab mile na');
    console.log('check-loading-card audit OK: loading ' + LOADING.length +
        ' + baki ' + rest.length + ' = mot ' + all.length + ' command file');
}

// Views sohoj format + double lekha na (Msk 2026-12-20)
const { formatViews } = require('../lib/formatViews');
assert.strictEqual(formatViews(803965031), '803.9M', 'views 803.9M format na');
assert.strictEqual(formatViews(1000000), '1M', 'views 1M format na');
assert.strictEqual(formatViews('803,965,031 views'), '803.9M', 'views string format na');
assert.strictEqual(formatViews(12345), '12.3K', 'views K format na');
const { loadingCaption } = require('../lib/loadingCard');
const cap = loadingCaption('🎵 Downloading: *Saiyaara*\n👀 Views: 803.9M\n✨ *Mahiru Shiina*', 'Audio', 1);
assert.strictEqual((cap.match(/Mahiru Shiina/g) || []).length, 1, 'loading caption-e double Mahiru Shiina');
assert.ok(!cap.includes('অপেক্ষা করুন'), 'loading caption-e double opekha lekha');
assert.ok(cap.includes('[' + '▱'.repeat(10) + '] *1.00%*'), 'loading bar nai: ' + cap);
const { errorCaption } = require('../lib/loadingCard');
const ec = errorCaption('', 'Meme', 'test error');
assert.ok(typeof ec === 'string' && ec.includes('❌ *Meme*') && ec.includes('test error'),
    'info chara errorCaption undefined/faka (ASI bug)');
assert.strictEqual(formatViews(100000), '100K', 'views 100.0K roye geche');
// Ek-i renderer: WhatsApp main/sub + Telegram control-e purano
// bar ba alada renderer thakbe na (compressor bot alada, bad).
{
    const fs2 = require('fs'); const path2 = require('path');
    const scan = [];
    const walk = (d) => { for (const e of fs2.readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) { if (!['node_modules','video-compressor','data','session'].includes(e.name)) walk(path2.join(d, e.name)); }
        else if (e.name.endsWith('.js')) scan.push(path2.join(d, e.name)); } };
    walk(path2.join(__dirname, '..', 'commands'));
    walk(path2.join(__dirname, '..', 'lib'));
    scan.push(path2.join(__dirname, '..', 'main.js'), path2.join(__dirname, '..', 'index.js'));
    for (const f of scan) {
        const src = fs2.readFileSync(f, 'utf8');
        assert.ok(!src.includes('\u25a0') && !src.includes('\u25a1'), f + ' purano tofu bar roye geche');
    }
    const tc = fs2.readFileSync(path2.join(__dirname, '..', 'lib', 'telegramControl.js'), 'utf8');
    assert.ok(tc.includes("require('./loadingCard')"), 'telegram central loadingCard use kore na');
    assert.ok((tc.match(/centralLoadingText\(/g) || []).length >= 15, 'telegram loading cover kom');
}
console.log('check-loading-card PASS');

// 2026-12-26 WA live: bhua 1% / somoy-dhora bar noy, pending-e -- 
{
    const src2 = require('fs').readFileSync('lib/loadingCard.js', 'utf8');
    assert.ok(src2.includes('let pct = 0'), 'loading 0 theke shuru na');
    assert.ok(!src2.includes('byTime'), 'somoy-dhora bhua shotangsho roye geche');
    assert.ok(!src2.includes('মাপা হচ্ছে'), 'pending lekha roye geche');
    const line = loadingStatsLine({ bytes: 0, pending: true });
    assert.ok(line.includes('Size: 0 B') && line.includes('Speed: --') && line.includes('ETA: --'), 'pending stats thik na: ' + line);
    const line2 = loadingStatsLine({ bytes: 1048576, totalBytes: 10485760, speedBps: 1048576, etaSec: 9 });
    assert.ok(line2.includes('Size: 1 MB / 10 MB') && line2.includes('Speed: 1 MB/s') && line2.includes('ETA: 9s'), 'asol stats thik na: ' + line2);
    console.log('check-loading-card real-progress PASS');
}

// 2026-12-26: Views bhul (18) — onno video-r tothyo merge noy,
// na paile Views line-i thakbe na, compact K/M/B asol man.
{
    const ytSrc = require('fs').readFileSync('lib/mahiruYoutube.js', 'utf8');
    assert.ok(!ytSrc.includes('|| list[0]'), 'onno video-r Views merge hobe');
    assert.strictEqual(formatViews('18M views'), '18M', '18M views compact na');
    assert.strictEqual(formatViews(null), 'Unavailable', 'views na paile Unavailable na');
    const vSrc = require('fs').readFileSync('commands/video.js', 'utf8');
    assert.ok(vSrc.includes("viewsText !== 'Unavailable' ? '\\n👀 Views: '"), 'Views na paile line thakbe');
    console.log('check-loading-card views PASS');
}
