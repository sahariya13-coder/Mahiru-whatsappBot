
/**
 * Mahiru - A WhatsApp Bot
 * Autotyping Command - Shows typing status
 */

const fs = require('fs');
const path = require('path');
const isOwnerOrSudo = require('../lib/isOwner');

// Path to store the configuration
const configPath = path.join(__dirname, '..', 'data', 'autotyping.json');

// Initialize configuration file if it doesn't exist
function initConfig() {
    const dir = path.dirname(configPath);

    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }

    if (!fs.existsSync(configPath)) {
        fs.writeFileSync(
            configPath,
            JSON.stringify({ enabled: false }, null, 2)
        );
    }

    return JSON.parse(fs.readFileSync(configPath, 'utf8'));
}

// Toggle autotyping feature
async function autotypingCommand(sock, chatId, message) {
    try {
        const senderId = message.key.participant || message.key.remoteJid;
        const isOwner = await isOwnerOrSudo(senderId, sock, chatId);

        if (!message.key.fromMe && !isOwner) {
            await sock.sendMessage(chatId, {
                text: '❌ এই কমান্ডটি শুধু বটের মালিক ব্যবহার করতে পারবেন।'
            });
            return;
        }

        // Get command arguments
        const args =
            message.message?.conversation?.trim().split(' ').slice(1) ||
            message.message?.extendedTextMessage?.text?.trim().split(' ').slice(1) ||
            [];

        // Initialize or read config
        const config = initConfig();

        // Toggle based on argument or toggle current state if no argument
        if (args.length > 0) {
            const action = args[0].toLowerCase();

            if (action === 'on' || action === 'enable') {
                config.enabled = true;
            } else if (action === 'off' || action === 'disable') {
                config.enabled = false;
            } else {
                await sock.sendMessage(chatId, {
                    text: '❌ ভুল অপশন! .autotyping on/off ব্যবহার করুন।'
                });
                return;
            }
        } else {
            // Toggle current state
            config.enabled = !config.enabled;
        }

        // Save updated configuration
        fs.writeFileSync(
            configPath,
            JSON.stringify(config, null, 2)
        );

        // Send confirmation message
        await sock.sendMessage(chatId, {
            text: `✅ টাইপিং ইন্ডিকেটর ${config.enabled ? 'চালু' : 'বন্ধ'} করা হয়েছে!`
        });

    } catch (error) {
        console.error('Error in autotyping command:', error);

        await sock.sendMessage(chatId, {
            text: '❌ কমান্ডটি চালাতে সমস্যা হয়েছে!'
        });
    }
}

// Function to check if autotyping is enabled
function isAutotypingEnabled() {
    try {
        const config = initConfig();
        return config.enabled === true;
    } catch (error) {
        console.error('Error checking autotyping status:', error);
        return false;
    }
}

// Function to handle autotyping for regular messages
async function handleAutotypingForMessage(sock, chatId, userMessage, forceEnabled) {
    if (forceEnabled || isAutotypingEnabled()) {
        try {
            // Subscribe to presence updates
            await sock.presenceSubscribe(chatId);

            // Send available status first
            await sock.sendPresenceUpdate('available', chatId);
            await new Promise(resolve => setTimeout(resolve, 500));

            // Send composing status
            await sock.sendPresenceUpdate('composing', chatId);

            // Simulate typing time based on message length
            const messageLength = String(userMessage || '').length;
            const typingDelay = Math.max(
                3000,
                Math.min(8000, messageLength * 150)
            );

            await new Promise(resolve => setTimeout(resolve, typingDelay));

            // Keep typing indicator active
            await sock.sendPresenceUpdate('composing', chatId);
            await new Promise(resolve => setTimeout(resolve, 1500));

            // Finally send paused status
            await sock.sendPresenceUpdate('paused', chatId);

            return true;

        } catch (error) {
            console.error('❌ Error sending typing indicator:', error);
            return false;
        }
    }

    return false;
}

// Function to handle autotyping for commands - BEFORE command execution
async function handleAutotypingForCommand(sock, chatId) {
    if (isAutotypingEnabled()) {
        try {
            await sock.presenceSubscribe(chatId);

            await sock.sendPresenceUpdate('available', chatId);
            await new Promise(resolve => setTimeout(resolve, 500));

            await sock.sendPresenceUpdate('composing', chatId);

            // Keep typing indicator active for commands
            const commandTypingDelay = 3000;
            await new Promise(resolve => setTimeout(resolve, commandTypingDelay));

            await sock.sendPresenceUpdate('composing', chatId);
            await new Promise(resolve => setTimeout(resolve, 1500));

            await sock.sendPresenceUpdate('paused', chatId);

            return true;

        } catch (error) {
            console.error('❌ Error sending command typing indicator:', error);
            return false;
        }
    }

    return false;
}

// Function to show typing status AFTER command execution
async function showTypingAfterCommand(sock, chatId) {
    if (isAutotypingEnabled()) {
        try {
            await sock.presenceSubscribe(chatId);

            await sock.sendPresenceUpdate('composing', chatId);
            await new Promise(resolve => setTimeout(resolve, 1000));

            await sock.sendPresenceUpdate('paused', chatId);

            return true;

        } catch (error) {
            console.error('❌ Error sending post-command typing indicator:', error);
            return false;
        }
    }

    return false;
}

module.exports = {
    autotypingCommand,
    isAutotypingEnabled,
    handleAutotypingForMessage,
    handleAutotypingForCommand,
    showTypingAfterCommand
};
