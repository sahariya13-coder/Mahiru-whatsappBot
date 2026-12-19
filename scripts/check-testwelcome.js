'use strict';
// .testwelcome / .twelc (Msk 2026-12-20): group-e asol welcome-er
// preview — sender-er tag/mention, chhobi, welcome lekha. Rules-er
// puro lekha card-e khola na (Msk 2026-12-20), shudhu 📜 Group
// Rules button; chaplei rules asbe. Main/sub ek-i handler; data
// getWelcome diye botScope/localData-r alada file theke.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

const { testWelcomeCommand } = require('../commands/welcome');
const G = '120363000000000000@g.us';

function mockSock() {
    const sent = [];
    return {
        sent,
        user: { id: '8801000000000:1@s.whatsapp.net', lid: '111111111111111:1@lid' },
        store: { chats: { [G]: { name: 'Bot test' } } },
        groupMetadata: async () => ({
            subject: 'Bot test', desc: 'test group',
            participants: [
                { id: '111111111111111@lid', phoneNumber: '8801000000000@s.whatsapp.net' },
                { id: '222222222222222@lid', phoneNumber: '8801999999999@s.whatsapp.net', notify: 'Murad', admin: 'admin' }
            ]
        }),
        profilePictureUrl: async () => { throw new Error('no pic'); },
        sendMessage: async (chatId, content) => {
            sent.push({ chatId, content });
            return { key: { id: 'tw' + sent.length } };
        }
    };
}

(async () => {
    // 1. Group-e preview: tag, chhobi, welcome lekha; rules khola na.
    let sock = mockSock();
    const msg = {
        key: { remoteJid: G, participant: '222222222222222@lid', participantPn: '8801999999999@s.whatsapp.net', id: 'M1' },
        pushName: 'Murad',
        message: { conversation: '.testwelcome' }
    };
    await testWelcomeCommand(sock, G, msg);
    assert.strictEqual(sock.sent.length, 1, 'preview sent once');
    const c = sock.sent[0].content;
    const body = c.caption || c.text || '';
    assert.ok(body.includes('Welcome Preview'), body);
    assert.ok(body.includes('Welcome to the Bot test'), body);
    assert.ok(body.includes('স্বাগতম @222222222222222'), 'sender tag: ' + body);
    assert.ok((c.mentions || []).includes('222222222222222@lid'), 'real mention');
    assert.ok(!body.includes('Group Rules'), 'rules heading khola na: ' + body);
    assert.ok(!body.includes('গ্রুপের সকল সদস্যদের'), 'rules puro lekha khola na: ' + body);
    assert.ok(!body.includes('8801999999999'), 'no phone number: ' + body);
    assert.ok(c.image, 'preview-e chhobi (group pic na thakle bot logo)');

    // 2. Inbox-e group-only error, preview na.
    sock = mockSock();
    await testWelcomeCommand(sock, '8801999999999@s.whatsapp.net', msg);
    assert.strictEqual(sock.sent.length, 1);
    assert.ok((sock.sent[0].content.text || '').includes('শুধু গ্রুপে'), sock.sent[0].content.text);
    assert.ok(!sock.sent[0].content.image, 'inbox-e preview image na');

    // 3. Routing/help/suggest wiring: .testwelcome + .twelc alias.
    const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
    assert.ok(main.includes("userMessage === '.testwelcome' || userMessage === '.twelc'"), 'main routes both');
    assert.ok(main.includes('testWelcomeCommand(sock, chatId, message)'), 'main calls handler');
    const help = fs.readFileSync(path.join(ROOT, 'commands', 'help.js'), 'utf8');
    assert.ok(help.includes('testwelcome / twelc'), 'help-e ache');
    const suggest = fs.readFileSync(path.join(ROOT, 'lib', 'commandSuggest.js'), 'utf8');
    assert.ok(suggest.includes('"testwelcome"') && suggest.includes('"twelc"'), 'suggest-e ache');
    const welcomeSrc = fs.readFileSync(path.join(ROOT, 'commands', 'welcome.js'), 'utf8');
    assert.ok(welcomeSrc.includes('renderWelcomeMessage'), 'join o preview ek-i render');
    assert.ok((welcomeSrc.match(/renderWelcomeMessage\(/g) || []).length >= 3, 'render used by join + preview');
    assert.strictEqual((welcomeSrc.match(/text: '📜 Group Rules', id: '\.rules'/g) || []).length, 2,
        'join + preview duitotei 📜 Group Rules button');
    assert.ok(!welcomeSrc.includes('getGroupRules'), 'welcome card-e rules lekha tana hoy na');

    console.log('check-testwelcome: ALL PASS');
})().catch(e => { console.error(e); process.exit(1); });
