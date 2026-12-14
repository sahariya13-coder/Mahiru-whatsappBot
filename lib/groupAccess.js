const fs = require('fs');
const path = require('path');
const { formatDhaka, formatDhakaTime } = require('./timeFormat');

const DATA_DIR = path.join(__dirname, '../data');
const { resolveLocalDataFile } = require('./localData');
const dataFile = () => resolveLocalDataFile(path.join(DATA_DIR, 'userGroupData.json'));
const LEGACY_FILE = path.join(DATA_DIR, 'groupAccess.json');

function readData() {
    fs.mkdirSync(DATA_DIR, { recursive: true });

    if (!fs.existsSync(dataFile())) {
        fs.writeFileSync(dataFile(), JSON.stringify({
            users: [],
            groups: [],
            groupActivation: { active: [] }
        }, null, 2));
    }

    const data = JSON.parse(fs.readFileSync(dataFile(), 'utf8'));

    // One-time migration from the old groupAccess.json file.
    if (!data.groupActivation || !Array.isArray(data.groupActivation.active)) {
        let oldActive = [];

        try {
            if (fs.existsSync(LEGACY_FILE)) {
                const legacy = JSON.parse(fs.readFileSync(LEGACY_FILE, 'utf8'));
                if (Array.isArray(legacy.active)) oldActive = legacy.active;
            }
        } catch (error) {
            console.error('[GroupAccess] Legacy migration read error:', error);
        }

        data.groupActivation = {
            active: [...new Set(oldActive.filter(id =>
                typeof id === 'string' && id.endsWith('@g.us')
            ))]
        };

        writeData(data);
        console.log('[GroupAccess] Migrated legacy activation data.');
    }

    let activationChanged = false;
    for (const key of ['groupNotifiedGroups', 'notifiedGroups', 'triggerNotifiedGroups', 'decidedGroups']) {
        if (!Array.isArray(data.groupActivation[key])) {
            data.groupActivation[key] = [];
            activationChanged = true;
        }
    }
    if (activationChanged) writeData(data);

    return data;
}

function writeData(data) {
    fs.mkdirSync(DATA_DIR, { recursive: true });

    const tempFile = dataFile() + '.tmp';
    fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tempFile, dataFile());
}

module.exports = {
    hasGroupNoticeSent(groupId) {
        if (!groupId) return false;
        try {
            const data = readData();
            return Array.isArray(data.groupActivation.groupNotifiedGroups) &&
                data.groupActivation.groupNotifiedGroups.includes(groupId);
        } catch (error) {
            console.error('[GroupAccess] Group notice status lookup error:', error);
            return false;
        }
    },

    markGroupNoticeSent(groupId) {
        if (typeof groupId !== 'string' || !groupId.endsWith('@g.us')) return false;
        const data = readData();
        if (!Array.isArray(data.groupActivation.groupNotifiedGroups)) {
            data.groupActivation.groupNotifiedGroups = [];
        }
        if (!data.groupActivation.groupNotifiedGroups.includes(groupId)) {
            data.groupActivation.groupNotifiedGroups.push(groupId);
            writeData(data);
        }
        return true;
    },

    hasNoticeSent(groupId) {
        if (!groupId) return false;
        try {
            const data = readData();
            return Array.isArray(data.groupActivation.notifiedGroups) &&
                data.groupActivation.notifiedGroups.includes(groupId);
        } catch (error) {
            console.error('[GroupAccess] Notice status lookup error:', error);
            return false;
        }
    },

    markNoticeSent(groupId) {
        if (typeof groupId !== 'string' || !groupId.endsWith('@g.us')) return false;
        const data = readData();
        if (!Array.isArray(data.groupActivation.notifiedGroups)) {
            data.groupActivation.notifiedGroups = [];
        }
        if (!data.groupActivation.notifiedGroups.includes(groupId)) {
            data.groupActivation.notifiedGroups.push(groupId);
            writeData(data);
        }
        return true;
    },

    hasTriggerNoticeSent(groupId) {
        if (!groupId) return false;
        try {
            return readData().groupActivation.triggerNotifiedGroups.includes(groupId);
        } catch (error) {
            console.error('[GroupAccess] Trigger notice status lookup error:', error);
            return false;
        }
    },

    markTriggerNoticeSent(groupId) {
        if (typeof groupId !== 'string' || !groupId.endsWith('@g.us')) return false;
        const data = readData();
        if (!data.groupActivation.triggerNotifiedGroups.includes(groupId)) {
            data.groupActivation.triggerNotifiedGroups.push(groupId);
            writeData(data);
        }
        return true;
    },

    resetGroupNotices(groupId) {
        if (typeof groupId !== 'string' || !groupId.endsWith('@g.us')) return false;
        const data = readData();
        let changed = false;
        for (const key of ['groupNotifiedGroups', 'notifiedGroups', 'triggerNotifiedGroups', 'decidedGroups']) {
            if (Array.isArray(data.groupActivation[key])) {
                const next = data.groupActivation[key].filter(id => id !== groupId);
                if (next.length !== data.groupActivation[key].length) {
                    data.groupActivation[key] = next;
                    changed = true;
                }
            }
        }
        if (changed) writeData(data);
        return true;
    },

    setPendingReply(messageId, groupId) {
        if (!messageId || typeof groupId !== 'string' || !groupId.endsWith('@g.us')) return false;
        const data = readData();
        if (!data.groupActivation.pendingReplies || typeof data.groupActivation.pendingReplies !== 'object') {
            data.groupActivation.pendingReplies = {};
        }
        data.groupActivation.pendingReplies[messageId] = groupId;
        writeData(data);
        return true;
    },

    getPendingReply(messageId) {
        if (!messageId) return '';
        try {
            const data = readData();
            return data.groupActivation.pendingReplies?.[messageId] || '';
        } catch (error) {
            console.error('[GroupAccess] Pending reply lookup error:', error);
            return '';
        }
    },

    clearPendingReply(messageId) {
        if (!messageId) return false;
        const data = readData();
        if (!data.groupActivation.pendingReplies || !data.groupActivation.pendingReplies[messageId]) return false;
        delete data.groupActivation.pendingReplies[messageId];
        writeData(data);
        return true;
    },

    // True once the owner explicitly activated/deactivated this group.
    // A pending group with no decision still needs its Telegram approval
    // notice; a deliberately deactivated group must not nag on restart.
    hasDecision(id) {
        if (typeof id !== 'string' || !id.endsWith('@g.us')) return false;
        try {
            const data = readData();
            return Array.isArray(data.groupActivation.decidedGroups) &&
                data.groupActivation.decidedGroups.includes(id);
        } catch (error) {
            console.error('[GroupAccess] Decision lookup error:', error);
            return false;
        }
    },

    isActive(id) {
        if (typeof id !== 'string' || !id.endsWith('@g.us')) return false;

        try {
            const data = readData();
            return data.groupActivation.active.includes(id);
        } catch (error) {
            console.error('[GroupAccess] Activation check error:', error);
            return false;
        }
    },

    setActive(id, active) {
        if (typeof id !== 'string' || !id.endsWith('@g.us')) {
            throw new Error('Invalid WhatsApp group ID');
        }

        const data = readData();
        const groups = new Set(data.groupActivation.active);

        if (active === true) {
            groups.add(id);
        } else {
            groups.delete(id);
        }

        data.groupActivation.active = [...groups];
        if (!Array.isArray(data.groupActivation.decidedGroups)) data.groupActivation.decidedGroups = [];
        if (!data.groupActivation.decidedGroups.includes(id)) data.groupActivation.decidedGroups.push(id);

        // Once an explicit activation state is set, invalidate all older reply controls for this group.
        if (data.groupActivation.pendingReplies && typeof data.groupActivation.pendingReplies === 'object') {
            for (const [noticeId, pendingId] of Object.entries(data.groupActivation.pendingReplies)) {
                if (pendingId === id) delete data.groupActivation.pendingReplies[noticeId];
            }
        }

        writeData(data);

        const saved = data.groupActivation.active.includes(id) === (active === true);
        try {
            let scopeSlot = null;
            try { scopeSlot = require('./botScope').slotOfScope(); } catch {}
            require('./telegramControl').notifyGroupActivity(
                (active ? '🟢 Group Active হইছে' : '⏸️ Group Inactive/Deactivate হইছে') + '\n⏰ ' +
                formatDhaka(), id, scopeSlot);
        } catch {}
        console.log(
            '[GroupAccess] ' + id + ': ' + (active ? 'ACTIVE' : 'INACTIVE')
        );

        return saved;
    }
};
