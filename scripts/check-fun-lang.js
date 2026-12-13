'use strict';
// All fun commands reply Bangla (default) / Banglish (arg), never English/Devanagari.
const assert = require('assert');
const { COLLECTIONS, normalizeFunMode } = require('../lib/funLang');
const BANGLA = /[\u0980-\u09FF]/;
const DEVANAGARI = /[\u0900-\u0963\u0965-\u097F]/;

(async () => {
    assert.strictEqual(normalizeFunMode('banglish'), 'banglish');
    assert.strictEqual(normalizeFunMode(''), 'bangla');
    for (const [kind, modes] of Object.entries(COLLECTIONS)) {
        for (const item of modes.bangla) {
            const t = typeof item === 'string' ? item : item.q + item.options.join(' ');
            assert.ok(BANGLA.test(t) || kind === 'trivia', kind + ' bangla: ' + t);
            assert.ok(!DEVANAGARI.test(t), kind + ' no Devanagari');
        }
        for (const item of modes.banglish) {
            const t = typeof item === 'string' ? item : item.q + item.options.join(' ');
            assert.ok(!DEVANAGARI.test(t), kind + ' banglish no Devanagari');
            assert.ok(!BANGLA.test(t), kind + ' banglish Roman only: ' + t);
        }
    }
    const sent = [];
    const sock = { user: { id: '999@s.whatsapp.net' },
        groupMetadata: async () => ({ participants: [{ id: '111@lid' }, { id: '222@lid' }] }),
        sendMessage: async (c, p) => { sent.push(p); return { key: { id: 'wa' } }; } };
    const cmds = [
        ['quote', require('../commands/quote')],
        ['truth', require('../commands/truth').truthCommand],
        ['dare', require('../commands/dare').dareCommand],
        ['goodnight', require('../commands/goodnight').goodnightCommand],
        ['flirt', require('../commands/flirt').flirtCommand]
    ];
    for (const [name, fn] of cmds) {
        sent.length = 0;
        await fn(sock, 'g@g.us', null, { args: [] });
        assert.ok(BANGLA.test(sent[0].text), name + ' default Bangla: ' + sent[0].text);
        assert.ok(!DEVANAGARI.test(sent[0].text), name + ' no Devanagari');
        sent.length = 0;
        await fn(sock, 'g@g.us', null, { args: ['banglish'] });
        assert.ok(!BANGLA.test(sent[0].text), name + ' banglish Roman: ' + sent[0].text);
    }
    // 8ball / trivia / insult / character / ship
    const { eightBallCommand } = require('../commands/eightball');
    sent.length = 0; await eightBallCommand(sock, 'g@g.us', 'aaj ki bhalo din jabe?');
    assert.ok(BANGLA.test(sent[0].text), '8ball bangla');
    const trivia = require('../commands/trivia');
    sent.length = 0; await trivia.startTrivia(sock, 'g@g.us', { args: [] });
    assert.ok(sent[0].text.includes('কুইজ'), 'trivia bangla');
    trivia._clearForTest();
    sent.length = 0; await trivia.startTrivia(sock, 'g@g.us', { args: ['banglish'] });
    assert.ok(sent[0].text.includes('Quiz'), 'trivia banglish');
    trivia._clearForTest();
    const { insultCommand } = require('../commands/insult');
    sent.length = 0;
    await insultCommand(sock, 'g@g.us', null, { args: [], targetJid: '111@lid', targetTag: '@111' });
    assert.ok(BANGLA.test(sent[0].text) && sent[0].mentions.includes('111@lid'), 'insult bangla + mention');
    const characterCommand = require('../commands/character');
    sent.length = 0;
    await characterCommand(sock, 'g@g.us', null, { args: ['banglish'], targetJid: '111@lid', targetTag: '@111' });
    assert.ok(sent[0].text.includes('Choritro'), 'character banglish');
    const shipCommand = require('../commands/ship');
    sent.length = 0;
    await shipCommand(sock, 'g@g.us', null, { args: [] });
    assert.ok(BANGLA.test(sent[0].text), 'ship bangla');
    console.log('check-fun-lang: OK (all fun replies Bangla/Banglish, no English/Devanagari)');
})().catch((e) => { console.error(e); process.exit(1); });
