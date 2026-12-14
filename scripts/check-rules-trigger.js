// Rules trigger checks: button tap label, plain text, .rules,
// private chat view, and no false trigger on normal sentences.
const assert = require('assert');
const {
    isRulesTriggerText,
    extractTapDisplayText,
    isButtonTapMessage,
    rulesCommand
} = require('../commands/rules');

// Exact / near-exact triggers
for (const text of ['rules', 'RULES', 'RULES 📜', 'Rules 📜', '.rules', '📜 RULES', ' rules ', 'RULES.']) {
    assert.strictEqual(isRulesTriggerText(text), true, 'should trigger: ' + JSON.stringify(text));
}
// No false triggers
for (const text of ['group er rules ki?', 'rules gula poro', 'please rules dao', '.rules set notun', 'rule', '']) {
    assert.strictEqual(isRulesTriggerText(text), false, 'should NOT trigger: ' + JSON.stringify(text));
}

// Button tap as WhatsApp actually sends it: interactiveResponse
// with display label, no conversation text (screenshot case).
const tap = {
    key: { remoteJid: '123@g.us', participant: '456@lid', id: 'TAP1' },
    message: {
        interactiveResponseMessage: {
            body: { text: 'RULES 📜' },
            nativeFlowResponseMessage: { name: 'quick_reply', paramsJson: '{"id":".rules"}' },
            contextInfo: { stanzaId: 'WELCOME1', quotedMessage: { conversation: 'welcome' } }
        }
    }
};
assert.strictEqual(extractTapDisplayText(tap), 'RULES 📜');
assert.strictEqual(isRulesTriggerText(extractTapDisplayText(tap)), true);
assert.strictEqual(isButtonTapMessage(tap), true);
assert.strictEqual(isButtonTapMessage({ message: { conversation: 'RULES 📜' } }), false);

// Mock sock: card send may fail without buttonEngine deps in test
// env; rulesCommand falls back to plain text. Either way a rules
// message must be sent, in group AND private.
function mockSock() {
    const sent = [];
    return {
        sent,
        groupMetadata: async () => ({ subject: 'Test Group', participants: [] }),
        sendMessage: async (chatId, content, opts) => {
            sent.push({ chatId, content, opts });
            return { key: { id: 'SENT' + sent.length, remoteJid: chatId } };
        }
    };
}

(async () => {
    for (const chatId of ['123@g.us', '456@s.whatsapp.net']) {
        const sock = mockSock();
        const message = { key: { remoteJid: chatId, participant: '456@lid', id: 'M1' } };
        await rulesCommand(sock, chatId, message, '.rules', { quoted: false });
        assert.ok(sock.sent.length >= 1, 'rules sent in ' + chatId);
        const body = JSON.stringify(sock.sent[0].content);
        assert.ok(body.includes('Group Rules') || body.includes('গ্রুপের'), 'rules body in ' + chatId);
    }
    // Private edit attempt is refused, not silently applied.
    const sock = mockSock();
    await rulesCommand(sock, '456@s.whatsapp.net',
        { key: { remoteJid: '456@s.whatsapp.net', id: 'M2' } }, '.rules set hacked');
    assert.ok(JSON.stringify(sock.sent[0].content).includes('শুধু গ্রুপে'), 'private set refused');
    // Regression (Msk 2026-12-14): private mode-e normal user-er
    // RULES tap rules handler porjonto pouchato na (privateBlocked
    // return chilo handler-er age), ar tap bubble delete hoto.
    // Rules handling private gate-er AGE thakte hobe, ar clicker-er
    // message delete-er kono path thaka jabe na.
    const mainSrc = require('fs').readFileSync(require('path').join(__dirname, '../main.js'), 'utf8');
    const rulesIdx = mainSrc.indexOf('if (isRulesViewTrigger) {');
    const gateIdx = mainSrc.indexOf('if (privateBlocked) return;');
    assert.ok(rulesIdx !== -1 && gateIdx !== -1 && rulesIdx < gateIdx,
        'rules handling must run before private-mode gate');
    assert.ok(!mainSrc.includes('shouldDeleteTapBubble(message.key'),
        'tap bubble must never be deleted');
    assert.ok(!/rules_view[\s\S]{0,300}delete: message\.key/.test(mainSrc),
        'legacy rules_view tap must not delete clicker message');
    console.log('check-rules-trigger: all pass');
})().catch(error => { console.error(error); process.exit(1); });
