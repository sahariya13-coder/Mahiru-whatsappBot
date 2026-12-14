const fs = require('fs');
const path = require('path');

const { resolveLocalDataFile } = require('./localData');
const dataFile = () => resolveLocalDataFile(path.join(__dirname, '../data/userGroupData.json'));

const FEATURES = {
    chatbot: 'chatbot',
    gai: 'chatbot',
    iai: 'chatbot',
    antilink: 'antilink',
    antitag: 'antitag',
    antibadword: 'antibadword',
    welcome: 'welcome',
    goodbye: 'goodbye',
    antispam: 'antispam'
};

function readData() {
    const dir = path.dirname(dataFile());
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    let data = {};
    if (fs.existsSync(dataFile())) {
        try {
            data = JSON.parse(fs.readFileSync(dataFile(), 'utf8')) || {};
        } catch (error) {
            throw new Error('userGroupData.json পড়া যায়নি: ' + error.message);
        }
    }

    for (const key of ['chatbot', 'antilink', 'antitag', 'antibadword', 'welcome', 'goodbye', 'antispam']) {
        if (!data[key] || typeof data[key] !== 'object' || Array.isArray(data[key])) {
            data[key] = {};
        }
    }
    return data;
}

function saveData(data) {
    const tempFile = dataFile() + '.tmp';
    fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tempFile, dataFile());
}

function setGroupFeature(groupId, featureName, enabled) {
    if (typeof groupId !== 'string' || !groupId.endsWith('@g.us')) {
        throw new Error('সঠিক WhatsApp Group ID দিন।');
    }
    const feature = FEATURES[String(featureName || '').toLowerCase()];
    if (!feature) {
        return { ok: false, supported: Object.keys(FEATURES).filter(key => !['gai', 'iai'].includes(key)) };
    }

    if (feature === 'antispam') {
        const c = require('./groupFeatures5').setCfg(groupId, c => c.spam.on = enabled === true);
        return { ok: true, feature, enabled: c.spam.on };
    }
    const data = readData();
    const old = data[feature][groupId];

    if (feature === 'chatbot') {
        // chatbot.js reads a boolean per group.
        data.chatbot[groupId] = enabled === true;
    } else if (feature === 'welcome') {
        data.welcome[groupId] = {
            ...(old && typeof old === 'object' ? old : {}),
            enabled: enabled === true
        };
    } else if (feature === 'goodbye') {
        data.goodbye[groupId] = {
            ...(old && typeof old === 'object' ? old : {}),
            enabled: enabled === true
        };
    } else {
        data[feature][groupId] = {
            ...(old && typeof old === 'object' ? old : {}),
            enabled: enabled === true,
            action: old?.action || 'delete'
        };
    }

    saveData(data);
    return { ok: true, feature, enabled: enabled === true };
}

function getGroupFeatureState(groupId, featureName) {
    const feature = FEATURES[String(featureName || '').toLowerCase()];
    if (!feature) return false;
    if (feature === 'antispam') return !!require('./groupFeatures5').getCfg(groupId).spam.on;
    const data = readData();
    const value = data[feature][groupId];
    // Welcome/goodbye/chatbot are ON by default until explicitly turned off.
    if (value === undefined) return feature === 'welcome' || feature === 'goodbye' || feature === 'chatbot'; // chatbot default ON (commands/chatbot.js)
    if (typeof value === 'boolean') return value;
    return value?.enabled === true;
}

module.exports = { setGroupFeature, getGroupFeatureState, FEATURES };
