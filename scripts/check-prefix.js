// Prefix command (Msk 2026-12-20): main/sub/prottek sub-bot-er
// prefix alada data file-e, notun prefix-e command routing chole,
// purono '.' typed command bondho, bhul chinho nebe na.
const assert = require('assert');
const fs = require('fs');
const botScope = require('../lib/botScope');
const prefixLib = require('../lib/prefix');
const settings = require('../settings');

// Asol data chhobe na: thakle soriye rekhe sheshe ferot.
const scopes = ['main', 'sub:991', 'sub:992'];
const saved = scopes.map((scope) => {
    const file = prefixLib.fileFor(scope);
    const bak = file + '.check-bak';
    const had = fs.existsSync(file);
    if (had) fs.renameSync(file, bak);
    prefixLib.reloadPrefix(scope);
    return { scope, file, bak, had };
});

(async () => {
    try {
        // Default '.' sob jaygay
        for (const scope of scopes) assert.strictEqual(prefixLib.getPrefix(scope), '.', scope + ' default .');

        // Main bodlale sub bodlay na, ek sub bodlale onno sub na
        prefixLib.setPrefix('!', 'main');
        assert.strictEqual(prefixLib.getPrefix('main'), '!');
        assert.strictEqual(prefixLib.getPrefix('sub:991'), '.', 'sub main-er prefix pay na');
        prefixLib.setPrefix('#', 'sub:991');
        assert.strictEqual(prefixLib.getPrefix('sub:991'), '#');
        assert.strictEqual(prefixLib.getPrefix('sub:992'), '.', 'onno sub bodlay na');
        assert.strictEqual(prefixLib.getPrefix('main'), '!', 'main oporibortito');
        // Alada file-ei save
        assert.ok(prefixLib.fileFor('main').endsWith('data/prefix.json'), 'main file');
        assert.ok(prefixLib.fileFor('sub:991').includes('sub-991'), 'sub file alada');
        assert.strictEqual(JSON.parse(fs.readFileSync(prefixLib.fileFor('sub:991'), 'utf8')).prefix, '#');

        // Routing: notun prefix bhitore '.' hoy, purono typed bondho
        botScope.runWithScope('main', () => {
            assert.strictEqual(prefixLib.toInternal('!ping'), '.ping', '!ping routing');
            assert.strictEqual(prefixLib.toInternal('!menu all'), '.menu all');
            assert.strictEqual(prefixLib.toInternal('! prefix .'), '.prefix .', 'ferot ashar poth');
            assert.strictEqual(prefixLib.toInternal('!hello kemon acho'), '.hello kemon acho');
            assert.strictEqual(prefixLib.toInternal('!'), '!', 'shudhu chinho command na');
            assert.strictEqual(prefixLib.isOldPrefixCommand('.ping'), true, 'purono . bondho');
            assert.strictEqual(prefixLib.isOldPrefixCommand('!ping'), false);
            assert.strictEqual(settings.prefix, '!', 'settings.prefix main-er ta');
        });
        botScope.runWithScope('sub:991', () => {
            assert.strictEqual(prefixLib.toInternal('#ping'), '.ping', 'sub #ping routing');
            assert.strictEqual(prefixLib.toInternal('!ping'), '!ping', 'main-er ! sub-e cholbe na');
            assert.strictEqual(prefixLib.isOldPrefixCommand('.ping'), true, 'sub-eo purono . bondho');
            assert.strictEqual(settings.prefix, '#', 'settings.prefix sub-er ta');
        });
        botScope.runWithScope('sub:992', () => {
            assert.strictEqual(prefixLib.toInternal('.ping'), '.ping', 'default sub-e . chole');
            assert.strictEqual(prefixLib.isOldPrefixCommand('.ping'), false);
        });

        // Validation: ek okkhorer chinhoi, okkhor/sonkhya na
        for (const bad of ['a', '5', '!!', '', ' ', '/', 'অ']) {
            assert.strictEqual(prefixLib.isValidPrefix(bad), false, 'bhul: ' + JSON.stringify(bad));
            assert.strictEqual(prefixLib.setPrefix(bad, 'main'), null, 'bhul save hobe na');
        }
        assert.strictEqual(prefixLib.getPrefix('main'), '!', 'bhul diye bodlay ni');
        for (const good of ['!', '#', '.', '$', '?', '~']) {
            assert.strictEqual(prefixLib.isValidPrefix(good), true, 'thik: ' + good);
        }

        // Handler: card ashe, notun prefix button id-te, onumoti chhara bodlay na
        const prefixCommand = require('../commands/prefix');
        const sent = [];
        const sock = {
            __mahiruBotKind: 'main',
            user: { id: '123@s.whatsapp.net' },
            sendMessage: async (chatId, content) => { sent.push(content); return { key: { id: 'x' } }; },
            relayMessage: async (chatId, content) => { sent.push(content); return {}; }
        };
        const message = { key: { remoteJid: '123@s.whatsapp.net', fromMe: true }, pushName: 'MSK' };
        await botScope.runWithScope('main', async () => {
            await prefixCommand(sock, '123@s.whatsapp.net', message, '$', false);
            assert.strictEqual(prefixLib.getPrefix('main'), '!', 'onumoti chhara bodlay na');
            await prefixCommand(sock, '123@s.whatsapp.net', message, '$', true);
            assert.strictEqual(prefixLib.getPrefix('main'), '$', 'owner bodlate pare');
            await prefixCommand(sock, '123@s.whatsapp.net', message, '', false);
        });
        const blob = JSON.stringify(sent);
        assert.ok(blob.includes('$menu'), 'card button-e notun prefix');
        assert.ok(blob.includes('Prefix বদলে গেছে'), 'sofol card lekha');

        // main.js wiring: entry normalize + purono gate + plain prefix + case
        const mainSrc = fs.readFileSync(require('path').join(__dirname, '..', 'main.js'), 'utf8');
        assert.ok(mainSrc.includes('prefixLib.toInternal(rawText)'), 'entry normalize');
        assert.ok(mainSrc.includes('prefixLib.isOldPrefixCommand(rawText)'), 'purono prefix gate');
        assert.ok(mainSrc.includes("userMessage === 'prefix'"), 'plain prefix poth');
        assert.ok(mainSrc.includes('/^\\.prefix(?:\\s|$)/i'), '.prefix case');
        assert.ok(mainSrc.includes('isSubBotOwnerSender'), 'sub-e shudhu sub-owner');
    } finally {
        for (const { scope, file, bak, had } of saved) {
            try { fs.rmSync(file, { force: true }); } catch {}
            if (had) { try { fs.renameSync(bak, file); } catch {} }
            prefixLib.reloadPrefix(scope);
        }
    }
    console.log('check-prefix OK');
})().catch((e) => { console.error(e); process.exit(1); });
