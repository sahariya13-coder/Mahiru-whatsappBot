'use strict';
// Chunk B (2026-12-17): sub-bot-e .broadcast (nijer group),
// .sch/.schedule/.remind (nijer schedule file + nijer socket
// delivery) ar AI .lang/.voice/.role/.style (per-sub config file
// data/sub-<slot>/, main file untouched, main private config/
// memory sub-e copy na). System command (.update/.eval...) bondhoi.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
process.chdir(ROOT);

const SLOT = 987653;
const subDir = path.join(ROOT, 'data', 'sub-' + SLOT);
fs.rmSync(subDir, { recursive: true, force: true });

const botScope = require('../lib/botScope');
const sys = require('../lib/systemCommands');
const scheduler = require('../lib/scheduler');
const { handleBroadcastCommand } = require('../commands/broadcast');
const chatbot = require('../commands/chatbot');
const core = require('../lib/mahiruCore');
const langGuard = require('../lib/langGuard');
const voiceEngine = require('../lib/voiceEngine');
const aiOrchestrator = require('../lib/aiOrchestrator');
const neuralVoice = require('../lib/neuralVoice');

const MAIN_FILES = [
    'chatbot_pro_config.json', 'lang_prefs.json', 'voice_prefs.json',
    'ai_prefs.json', 'mahiru_voice_studio.json', 'chatbot_roles.json',
    'contact_profiles.json', 'mahiru_schedules.json',
];
const snapMain = () => Object.fromEntries(MAIN_FILES.map(f => {
    const file = path.join(ROOT, 'data', f);
    return [f, fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null];
}));
const mainBefore = snapMain();
const mainGlobalBefore = chatbot.getChatbotGlobalEnabled();
const mainProviderBefore = neuralVoice.getVoiceStudioStats().config.providerMode;

function fakeSock(kind, groups) {
    const sent = [];
    return {
        __mahiruBotKind: kind,
        ...(kind === 'sub' ? { __mahiruSlot: SLOT } : {}),
        user: { id: (kind === 'sub' ? '8801000000011' : '8801000000022') + '@s.whatsapp.net' },
        sent,
        sendMessage: async (jid, content) => { sent.push({ jid, content }); return { key: { id: 'm' + sent.length } }; },
        groupFetchAllParticipating: async () => groups,
    };
}
const subGroups = {
    '111@g.us': { subject: 'Sub Group One' },
    '222@g.us': { subject: 'Sub Group Two' },
};
const subSock = fakeSock('sub', subGroups);
const mainSock = fakeSock('main', { '999@g.us': { subject: 'Main Group' } });
const msg = (chatId, fromMe = true, extra = {}) => ({
    key: { remoteJid: chatId, fromMe, id: 'x1', participant: fromMe ? undefined : '8801000000099@s.whatsapp.net' },
    message: { conversation: '.cmd' },
    pushName: 'Tester',
    ...extra,
});
const INBOX = '8801000000033@s.whatsapp.net';

(async () => {
    try {
        // 1) Gate: notun feature khola, system bondhoi
        for (const cmd of ['.broadcast hi', '.sch list', '.schedule list', '.remind list',
            '.tasks', '.lang en', '.voice on', '.v test', '.role list', '.style tumi']) {
            assert(!sys.blockedOnSub(subSock, cmd), 'sub-e cholbe: ' + cmd);
        }
        for (const cmd of ['.update', '.eval 1+1', '.exec ls', '.restart', '.backup',
            '.voicestudio', '.memory', '.human on', '.watch list', '.settings', '.pair 01x']) {
            assert(sys.blockedOnSub(subSock, cmd), 'sub-e bondho: ' + cmd);
        }

        // 2) Broadcast: shudhu nijer group, unauthorized parbe na
        let r = await handleBroadcastCommand(subSock, INBOX, msg(INBOX), 'hello sub groups', { delayMs: 0 });
        assert.strictEqual(r.sent, 2, 'sub broadcast 2 group-e');
        assert.deepStrictEqual(
            subSock.sent.filter(m => m.jid.endsWith('@g.us')).map(m => m.jid).sort(),
            ['111@g.us', '222@g.us'], 'shudhu sub-er group, main-er 999 na');
        assert.strictEqual(mainSock.sent.length, 0, 'main socket-e kichu jay nai');

        const beforeUnauth = subSock.sent.length;
        r = await handleBroadcastCommand(subSock, INBOX, msg(INBOX, false), 'spam', { delayMs: 0 });
        assert.strictEqual(r.ok, false, 'unauthorized broadcast na');
        assert.strictEqual(subSock.sent.slice(beforeUnauth).filter(m => m.jid.endsWith('@g.us')).length, 0,
            'unauthorized group-e pathay nai');

        // Quoted media broadcast (download stub)
        const mediaMsg = msg(INBOX, true, {
            message: { extendedTextMessage: { text: '.broadcast caption', contextInfo: {
                stanzaId: 'q1', participant: INBOX,
                quotedMessage: { imageMessage: { caption: 'old' } },
            } } },
        });
        r = await handleBroadcastCommand(subSock, INBOX, mediaMsg, 'new caption',
            { delayMs: 0, downloadMediaMessage: async () => Buffer.from('img') });
        assert.strictEqual(r.sent, 2, 'media broadcast 2 group-e');
        assert.ok(subSock.sent.some(m => m.jid === '111@g.us' && m.content.image && m.content.caption === 'new caption'),
            'image+caption geche');

        // 3) Scheduler: nijer file, naam diye main contact na, delivery nijer socket-e
        await botScope.runWithSock(subSock, async () => {
            await scheduler.handleScheduleCommand(subSock, INBOX, msg(INBOX), 'here | 10 মিনিট পর | sub-hello');
            const list = scheduler.getPendingSchedules();
            assert.strictEqual(list.length, 1, 'sub schedule 1ta: ' + JSON.stringify(list));
            assert.strictEqual(list[0].text, 'sub-hello');
            // Naam diye resolve sub-e na (main contact leak bondho)
            await scheduler.handleScheduleCommand(subSock, INBOX, msg(INBOX), 'Karim | 10 মিনিট পর | leak');
            assert.strictEqual(scheduler.getPendingSchedules().length, 1, 'naam-e schedule hoy nai');
            // Onner group JID-eo na
            await scheduler.handleScheduleCommand(subSock, INBOX, msg(INBOX), '999@g.us | 10 মিনিট পর | leak2');
            assert.strictEqual(scheduler.getPendingSchedules().length, 1, 'onner group-e schedule hoy nai');
            // Nijer group JID-e hobe
            await scheduler.handleScheduleCommand(subSock, INBOX, msg(INBOX), '111@g.us | 10 মিনিট পর | own-group');
            assert.strictEqual(scheduler.getPendingSchedules().length, 2, 'nijer group-e schedule hoyeche');
        });
        const subSchedFile = path.join(subDir, 'mahiru_schedules.json');
        assert.ok(fs.existsSync(subSchedFile), 'sub schedule file ache');
        assert.ok(fs.readFileSync(subSchedFile, 'utf8').includes('sub-hello'), 'sub file-e job');
        assert.ok(!scheduler.getPendingSchedules().some(j => j.text === 'sub-hello'),
            'main pending-te sub job nai');

        // Due job delivery: sub socket-ei, main-e na
        await botScope.runWithSock(subSock, async () => {
            scheduler.addSchedule({ targetJid: '111@g.us', targetLabel: 'Sub Group One', targetTs: Date.now() - 1000, text: 'due-sub' });
        });
        scheduler.registerSchedulerSock(subSock);
        scheduler.registerSchedulerSock(mainSock);
        const mainSentBefore = mainSock.sent.length;
        await scheduler.tickSchedules('sub:' + SLOT);
        assert.ok(subSock.sent.some(m => m.jid === '111@g.us' && m.content.text === 'due-sub'),
            'due job sub socket diye geche');
        assert.strictEqual(mainSock.sent.length, mainSentBefore, 'main socket diye jay nai');

        // 4) AI config: lang/role/style/voice per-sub file-e
        await botScope.runWithSock(subSock, async () => {
            await chatbot.handleChatbotCommand(subSock, INBOX, msg(INBOX), 'lang en');
            await chatbot.handleRoleCommand(subSock, INBOX, msg(INBOX), '8801000000099 gf');
            await chatbot.handleStyleCommand(subSock, INBOX, msg(INBOX), 'tui');
            await chatbot.handleChatbotCommand(subSock, INBOX, msg(INBOX), 'voice off');
            await chatbot.handleChatbotCommand(subSock, INBOX, msg(INBOX), 'voice edge');
            aiOrchestrator.setPrimaryProvider('groq');
            chatbot.setChatbotGlobalEnabled(false);
            // Sub-e system chatbot subcommand bondho
            const sentBefore = subSock.sent.length;
            await chatbot.handleChatbotCommand(subSock, INBOX, msg(INBOX), 'resetapi');
            await chatbot.handleChatbotCommand(subSock, INBOX, msg(INBOX), 'voice cache clear');
            const replies = subSock.sent.slice(sentBefore).map(m => String(m.content.text || ''));
            assert.ok(replies.some(t => t.includes('চলবে না')), 'resetapi sub-e bondho: ' + replies.join(' | '));
            assert.ok(replies.some(t => t.includes('cache clear')), 'voice cache clear sub-e bondho');
            assert.strictEqual(core.getContactRole('8801000000099'), 'gf', 'sub role gf');
            assert.strictEqual(voiceEngine.getEffectiveVoiceMode(INBOX), 'off', 'sub voice off');
        });

        const readSub = (f) => JSON.parse(fs.readFileSync(path.join(subDir, f), 'utf8'));
        assert.strictEqual(readSub('lang_prefs.json').chats[INBOX].mode, 'en', 'sub lang_prefs en');
        assert.strictEqual(readSub('chatbot_roles.json')['8801000000099'].role, 'gf', 'sub roles file');
        const profiles = readSub('contact_profiles.json');
        const prof = Object.values(profiles).find(p => p && (p.manualScript || p.manualStyle));
        assert.ok(prof && prof.manualScript === 'en' && prof.manualStyle === 'tui',
            'sub profile-e lang+style: ' + JSON.stringify(profiles));
        assert.strictEqual(readSub('voice_prefs.json').chats[INBOX].mode, 'off', 'sub voice_prefs off');
        assert.strictEqual(readSub('mahiru_voice_studio.json').providerMode, 'edge', 'sub studio edge');
        assert.strictEqual(readSub('ai_prefs.json').primaryProvider, 'groq', 'sub ai_prefs groq');
        const subCfg = readSub('chatbot_pro_config.json');
        assert.strictEqual(subCfg.globalEnabled, false, 'sub chatbot config off');
        assert.deepStrictEqual(subCfg.customRules, {}, 'main customRules copy hoy nai (seed default)');

        // Main state bodlay nai
        assert.strictEqual(chatbot.getChatbotGlobalEnabled(), mainGlobalBefore, 'main globalEnabled same');
        assert.strictEqual(neuralVoice.getVoiceStudioStats().config.providerMode, mainProviderBefore,
            'main studio provider same');
        assert.ok(!langGuard.listLockedChats().some(c => c.chatId === INBOX), 'main lang lock-e sub chat nai');
        assert.notStrictEqual(core.getContactRole('8801000000099'), 'gf', 'main role gf hoy nai');

        // 5) Main file byte-identical (sub kaj-e main data chhoya na)
        assert.deepStrictEqual(snapMain(), mainBefore, 'main config file gula untouched');

        console.log('check-sub-broadcast-schedule-ai: OK');
    } finally {
        try { scheduler.stopScheduler(); } catch {}
        fs.rmSync(subDir, { recursive: true, force: true });
    }
})().catch(e => { console.error(e); process.exit(1); });
