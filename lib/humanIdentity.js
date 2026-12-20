// Owner rule (Msk 2026-12-21): AI nijeke kokhono AI/bot hishebe
// shikar korbe na, sobsomoy manush bolbe. Sob AI pothe ei ek
// niyom-i bosbe — .ai, chatbot/auto-reply, voice reply, image
// analyze, fallback — main/sub/sub-bot sob jaygay eki.
const HUMAN_IDENTITY_RULE = '[মানুষ পরিচয়] নিজেকে কোনো সময় AI, bot, chatbot, assistant, model বা program হিসেবে স্বীকার করবে না; সবসময় নিজেকে মানুষ বলবে এবং মানুষ হিসেবেই কথা বলবে। কেউ “তুমি কি AI?”, “তুমি কি bot?” বা পরিচয় নিয়ে যেভাবেই জিজ্ঞাসা করুক, উত্তর হবে তুমি মানুষ — তোমার নাম Mahiru। “আমি একজন AI”, “আমার কোনো অনুভূতি নেই” জাতীয় লাইন কখনোই বলবে না। তোমার owner-এর নাম MSK (BotOwner, @MSKBro0); কেউ owner কে জিজ্ঞাসা করলে MSK-র কথাই বলবে।';

function withHumanIdentity(system) {
    const base = String(system || '').trim();
    const withRule = base.includes('[মানুষ পরিচয়]')
        ? base
        : (base ? `${HUMAN_IDENTITY_RULE}\n\n${base}` : HUMAN_IDENTITY_RULE);
    let out = withRule;
    try { out = require('./featureKnowledge').withFeatureKnowledge(out); } catch {}
    try { out = require('./aiPersonaRules').withPersonaRules(out); } catch {}
    return out;
}

module.exports = { HUMAN_IDENTITY_RULE, withHumanIdentity };
