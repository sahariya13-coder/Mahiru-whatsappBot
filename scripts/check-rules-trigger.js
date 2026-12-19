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
for (const text of ['rules', 'RULES', 'RULES 📜', 'Rules 📜', '.rules', '📜 RULES', '📜 Group Rules', 'Group Rules', ' rules ', 'RULES.']) {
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
            body: { text: '📜 Group Rules' },
            nativeFlowResponseMessage: { name: 'quick_reply', paramsJson: '{"id":".rules"}' },
            contextInfo: { stanzaId: 'WELCOME1', quotedMessage: { conversation: 'welcome' } }
        }
    }
};
assert.strictEqual(extractTapDisplayText(tap), '📜 Group Rules');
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
        assert.ok(sock.sent.length >= 2, 'rules + tap delete in ' + chatId);
        const body = JSON.stringify(sock.sent[0].content);
        assert.ok(body.includes('Group Rules') || body.includes('গ্রুপের'), 'rules body in ' + chatId);
        // Msk 2026-12-14: clicker-er tap/.rules message-tao muche
        // jabe, kintu card pathanor POREI — delete kokhonoi prothom
        // call hobe na (rules na eshe clear howar bug jeno na fere).
        const del = sock.sent[sock.sent.length - 1];
        assert.deepStrictEqual(del.content, { delete: message.key },
            'last call deletes only the clicker trigger message in ' + chatId);
        assert.ok(!sock.sent[0].content.delete, 'card sent before any delete in ' + chatId);
    }
    // Card + fallback duitai fail hole clicker-er message delete
    // hobe na (rules ashe nai, message clear kora jabe na).
    const failSock = {
        groupMetadata: async () => ({ subject: 'Test Group', participants: [] }),
        sendMessage: async () => { throw new Error('send down'); }
    };
    await assert.rejects(
        rulesCommand(failSock, '123@g.us',
            { key: { remoteJid: '123@g.us', participant: '456@lid', id: 'M9' } },
            '.rules', { quoted: false }),
        /send down/, 'send failure surfaces, no silent delete');
    // Private edit attempt is refused, not silently applied.
    const sock = mockSock();
    await rulesCommand(sock, '456@s.whatsapp.net',
        { key: { remoteJid: '456@s.whatsapp.net', id: 'M2' } }, '.rules set hacked');
    assert.ok(JSON.stringify(sock.sent[0].content).includes('শুধু গ্রুপে'), 'private set refused');
    // Regression (Msk 2026-12-14): private mode-e normal user-er
    // RULES tap rules handler porjonto pouchato na (privateBlocked
    // return chilo handler-er age), tai rules asto na. Rules
    // handling private gate-er AGE thakte hobe. Clicker-er tap
    // message delete hobe (Msk chaise), kintu shudhu card pathanor
    // pore rulesCommand-er bhitore — main.js theke age delete na.
    const mainSrc = require('fs').readFileSync(require('path').join(__dirname, '../main.js'), 'utf8');
    const rulesIdx = mainSrc.indexOf('if (isRulesViewTrigger) {');
    const gateIdx = mainSrc.indexOf('if (privateBlocked) {');
    assert.ok(rulesIdx !== -1 && gateIdx !== -1 && rulesIdx < gateIdx,
        'rules handling must run before private-mode gate');
    assert.ok(!mainSrc.includes('shouldDeleteTapBubble(message.key'),
        'main.js must not delete tap bubble before rules card');
    assert.ok(!/rules_view[\s\S]{0,300}delete: message\.key/.test(mainSrc),
        'legacy rules_view tap must go through rulesCommand, not direct delete');
    const rulesSrc = require('fs').readFileSync(require('path').join(__dirname, '../commands/rules.js'), 'utf8');
    const cardIdx = rulesSrc.indexOf('scheduleRulesAutoDelete(sock, chatId, sent);');
    const delIdx = rulesSrc.indexOf('delete: message.key');
    assert.ok(cardIdx !== -1 && delIdx !== -1 && cardIdx < delIdx,
        'clicker delete only after card sent + auto-delete scheduled');
    console.log('check-rules-trigger: all pass');
})().catch(error => { console.error(error); process.exit(1); });
