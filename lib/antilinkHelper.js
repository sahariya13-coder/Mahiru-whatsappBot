const fs = require('fs');
const path = require('path');

const antilinkFile = () => require('./botScope').scopedDataPath('antilinkSettings.json');

function loadAntilinkSettings() {
    if (fs.existsSync(antilinkFile())) {
        const data = fs.readFileSync(antilinkFile());
        return JSON.parse(data);
    }
    return {};
}

function saveAntilinkSettings(settings) {
    fs.writeFileSync(antilinkFile(), JSON.stringify(settings, null, 2));
}

function setAntilinkSetting(groupId, type) {
    const settings = loadAntilinkSettings();
    settings[groupId] = type;
    saveAntilinkSettings(settings);
}

function getAntilinkSetting(groupId) {
    const settings = loadAntilinkSettings();
    return settings[groupId] || 'off';
}

module.exports = {
    setAntilinkSetting,
    getAntilinkSetting
};
