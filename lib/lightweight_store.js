const fs = require('fs');
const path = require('path');

const STORE_FILE = path.join(__dirname, '..', 'baileys_store.json');

let MAX_MESSAGES = 20;
try {
    const settings = require('../settings');
    if (Number.isInteger(settings.maxStoreMessages) && settings.maxStoreMessages > 0) {
        MAX_MESSAGES = settings.maxStoreMessages;
    }
} catch (error) {
    // Keep the default when settings are unavailable.
}

const MAX_CHATS = 300;      // 256MB host: cap chat/contact maps (LRU trim)
const MAX_CONTACTS = 500;
const SAVE_INTERVAL_MS = 15000; // throttle writes; was full stringify ~1s after every msg

function trimMap(map, max) {
    const keys = Object.keys(map);
    for (let i = 0; i < keys.length - max; i++) delete map[keys[i]];
}
function slimChat(chat, prev = {}) {
    // pnJid/lidJid preserve (Msk live 2026-12-16 via none):
    // age fele dito, chat-e LID<->PN pair asleo store-e thakto
    // na, Copy resolver PN paito na.
    const pnJid = chat.pnJid || prev.pnJid || '';
    const lidJid = chat.lidJid || prev.lidJid || '';
    return { id: chat.id, subject: chat.subject || prev.subject || '',
        ...(chat.name || prev.name ? { name: chat.name || prev.name } : {}),
        ...(pnJid ? { pnJid } : {}), ...(lidJid ? { lidJid } : {}) };
}
function registerChatPair(chat) {
    try {
        const core = require('./mahiruCore');
        core.registerLidPair?.(chat?.lidJid || chat?.id, chat?.pnJid);
        core.registerLidPair?.(chat?.id, chat?.lidJid);
    } catch {}
}
function slimContact(c, prev = {}) {
    // phoneNumber/lid preserve (Msk live log 2026-12-16 via none):
    // age fele dito, contacts.upsert-e LID<->PN pair asleo store-e
    // thakto na, Copy resolver PN paito na.
    const phoneNumber = c.phoneNumber || c.pn || prev.phoneNumber || '';
    const lid = c.lid || prev.lid || '';
    return { id: c.id, name: c.notify || c.name || prev.name || '',
        ...(c.verifiedName || prev.verifiedName ? { verifiedName: c.verifiedName || prev.verifiedName } : {}),
        ...(phoneNumber ? { phoneNumber } : {}), ...(lid ? { lid } : {}) };
}
function registerContactPair(contact) {
    try {
        const core = require('./mahiruCore');
        core.registerLidPair?.(contact?.lid || contact?.id, contact?.phoneNumber || contact?.pn);
        core.registerLidPair?.(contact?.id, contact?.lid);
    } catch {}
}

let saveTimer = null;
let isWriting = false;

const store = {
    messages: {},
    contacts: {},
    chats: {},

    readFromFile(filePath = STORE_FILE) {
        try {
            if (!fs.existsSync(filePath)) return;

            const raw = fs.readFileSync(filePath, 'utf8');
            if (!raw.trim()) return;

            const data = JSON.parse(raw);
            this.contacts = data.contacts && typeof data.contacts === 'object' ? data.contacts : {};
            this.chats = data.chats && typeof data.chats === 'object' ? data.chats : {};
            this.messages = data.messages && typeof data.messages === 'object' ? data.messages : {};
            this.cleanupData();

            console.log('[STORE] Loaded saved WhatsApp data.');
        } catch (error) {
            console.error('[STORE] Could not load saved data:', error.message);
        }
    },

    writeToFile(filePath = STORE_FILE) {
        if (isWriting) return false;
        isWriting = true;

        const tempFile = filePath + '.tmp-' + process.pid;
        try {
            fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });

            const data = JSON.stringify({
                contacts: this.contacts,
                chats: this.chats,
                messages: this.messages
            });

            // Write to a temporary file first so an interrupted write cannot
            // leave the main JSON file half-written.
            fs.writeFileSync(tempFile, data, 'utf8');
            fs.renameSync(tempFile, filePath);
            return true;
        } catch (error) {
            console.error('[STORE] Could not save data:', error.message);
            try {
                if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile);
            } catch (_) {}
            return false;
        } finally {
            isWriting = false;
        }
    },

    scheduleSave() {
        if (saveTimer) return; // throttle, don't reset: at most one write / 15s
        saveTimer = setTimeout(() => {
            saveTimer = null;
            this.writeToFile();
        }, SAVE_INTERVAL_MS);

        if (typeof saveTimer.unref === 'function') saveTimer.unref();
    },

    cleanupData() {
        if (!this.messages || typeof this.messages !== 'object') {
            this.messages = {};
            return;
        }

        trimMap(this.chats || {}, MAX_CHATS);
        trimMap(this.contacts || {}, MAX_CONTACTS);
        for (const jid of Object.keys(this.messages)) {
            const chatMessages = this.messages[jid];

            if (Array.isArray(chatMessages)) {
                this.messages[jid] = chatMessages.slice(-MAX_MESSAGES);
            } else if (chatMessages && typeof chatMessages === 'object') {
                this.messages[jid] = Object.values(chatMessages).slice(-MAX_MESSAGES);
            } else {
                delete this.messages[jid];
            }
        }
        trimMap(this.messages, MAX_CHATS);
    },

    bind(ev) {
        try { require('./mahiruCore').bindLidMapping?.(ev); } catch {}
        ev.on('messages.upsert', ({ messages = [] }) => {
            for (const msg of messages) {
                const jid = msg?.key?.remoteJid;
                if (!jid) continue;

                if (!Array.isArray(this.messages[jid])) this.messages[jid] = [];
                else { const cur = this.messages[jid]; delete this.messages[jid]; this.messages[jid] = cur; } // LRU touch
                this.messages[jid].push(msg);

                if (this.messages[jid].length > MAX_MESSAGES) {
                    this.messages[jid] = this.messages[jid].slice(-MAX_MESSAGES);
                }
            }
            trimMap(this.messages, MAX_CHATS);
            if (messages.length) this.scheduleSave();
        });

        ev.on('contacts.update', contacts => {
            for (const contact of contacts || []) {
                if (!contact?.id) continue;
                const previous = this.contacts[contact.id] || {};
                delete this.contacts[contact.id];
                this.contacts[contact.id] = slimContact(contact, previous);
                registerContactPair(contact);
            }
            trimMap(this.contacts, MAX_CONTACTS);
            if (contacts?.length) this.scheduleSave();
        });

        ev.on('contacts.upsert', contacts => {
            for (const contact of contacts || []) {
                if (!contact?.id) continue;
                const prev = this.contacts[contact.id] || {};
                delete this.contacts[contact.id];
                this.contacts[contact.id] = slimContact(contact, prev);
                registerContactPair(contact);
            }
            trimMap(this.contacts, MAX_CONTACTS);
            if (contacts?.length) this.scheduleSave();
        });

        ev.on('messaging-history.set', ({ chats = [], contacts = [] } = {}) => {
            for (const chat of chats || []) registerChatPair(chat);
            for (const contact of contacts || []) registerContactPair(contact);
        });

        ev.on('chats.set', ({ chats = [] } = {}) => {
            this.chats = {};
            for (const chat of chats) {
                if (!chat?.id) continue;
                this.chats[chat.id] = slimChat(chat);
                registerChatPair(chat);
            }
            trimMap(this.chats, MAX_CHATS);
            this.scheduleSave();
        });

        ev.on('chats.upsert', chats => {
            for (const chat of chats || []) {
                if (!chat?.id) continue;
                const prev = this.chats[chat.id] || {};
                delete this.chats[chat.id];
                this.chats[chat.id] = slimChat(chat, prev);
                registerChatPair(chat);
            }
            trimMap(this.chats, MAX_CHATS);
            if (chats?.length) this.scheduleSave();
        });

        ev.on('chats.update', chats => {
            for (const chat of chats || []) {
                if (!chat?.id) continue;
                const prev = this.chats[chat.id] || {};
                delete this.chats[chat.id];
                this.chats[chat.id] = slimChat(chat, prev);
                registerChatPair(chat);
            }
            trimMap(this.chats, MAX_CHATS);
            if (chats?.length) this.scheduleSave();
        });
    },

    async loadMessage(jid, id) {
        return this.messages[jid]?.find(message => message?.key?.id === id) || null;
    },

    getStats() {
        let totalMessages = 0;
        for (const chatMessages of Object.values(this.messages)) {
            if (Array.isArray(chatMessages)) totalMessages += chatMessages.length;
        }

        return {
            messages: totalMessages,
            contacts: Object.keys(this.contacts).length,
            chats: Object.keys(this.chats).length,
            maxMessagesPerChat: MAX_MESSAGES, maxChats: MAX_CHATS, maxContacts: MAX_CONTACTS
        };
    }
};

// Flush pending data when Node.js is shutting down.
process.once('exit', () => {
    if (saveTimer) clearTimeout(saveTimer);
    store.writeToFile();
});

module.exports = store;
