const { isJidGroup } = require('@whiskeysockets/baileys');
const { getAntilink, incrementWarningCount, resetWarningCount, isSudo } = require('../lib/index');
const isAdmin = require('../lib/isAdmin');
const config = require('../config');
const { sendToBotInboxAndOwner } = require('./ownerNotify');
const { formatUserLabel } = require('./displayName');
const { formatDhaka, formatDhakaTime } = require('./timeFormat');

const WARN_COUNT = config.WARN_COUNT || 3;

/**
 * Checks if a string contains a URL.
 *
 * @param {string} str - The string to check.
 * @returns {boolean} - True if the string contains a URL, otherwise false.
 */
function containsURL(str) {
	const urlRegex = /(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(\/[^\s]*)?/i;
	return urlRegex.test(str);
}

/**
 * Handles the Antilink functionality for group chats.
 *
 * @param {object} msg - The message object to process.
 * @param {object} sock - The socket object to use for sending messages.
 */
async function Antilink(msg, sock) {
	const jid = msg.key.remoteJid;
	if (!isJidGroup(jid)) return;

	let content = msg.message || {};
	for (let depth = 0; depth < 5; depth++) {
		const nested = content?.ephemeralMessage?.message ||
			content?.viewOnceMessage?.message ||
			content?.viewOnceMessageV2?.message ||
			content?.viewOnceMessageV2Extension?.message;
		if (!nested) break;
		content = nested;
	}
	const SenderMessage = content?.conversation ||
		content?.extendedTextMessage?.text ||
		content?.imageMessage?.caption ||
		content?.videoMessage?.caption ||
		content?.documentMessage?.caption ||
		'';
	if (!SenderMessage || typeof SenderMessage !== 'string') return;

	const sender = msg.key.participant;
	if (!sender) return;
	
	// Skip if sender is group admin or sudo
	try {
		const { isSenderAdmin } = await isAdmin(sock, jid, sender);
		if (isSenderAdmin) return;
	} catch (_) {}
	// Owner/sudo bad (Msk 2026-12-17): age shudhu sudo bad chilo,
	// owner link dile delete/warn/kick hoito. Ekhon owner-o bad.
	if (await require('./ownerExempt').isAutoModExempt(sock, sender, jid, msg)) return;

	if (!containsURL(SenderMessage.trim())) return;
	
	const antilinkConfig = await getAntilink(jid, 'on');
	if (!antilinkConfig?.enabled) return; // OFF writes {enabled:false} — must not enforce

	const action = antilinkConfig.action;
	
	try {
		// Report detected links even if WhatsApp rejects the delete operation.
		try {
			await sock.sendMessage(jid, { delete: msg.key });
		} catch (deleteError) {
			console.error('[ANTILINK] Could not delete detected link:', deleteError?.message || deleteError);
		}

		// Send an Anti-Link report to the bot owner's private inbox,
		// using the same report style/destination as Anti-Delete.
		let senderInfo = null;
		try {
			const botInbox = sock.user?.id ? String(sock.user.id).split(':')[0] : '';
			if (botInbox) {
				let groupName = jid;
				try {
					const metadata = await sock.groupMetadata(jid);
					groupName = metadata?.subject || jid;
				} catch (_) {}

				senderInfo = await formatUserLabel(sock, sender, { chatId: jid, message: msg });
				const time = formatDhaka();
				const report = '*🔰 ANTILINK REPORT 🔰*\n\n' +
					'*👤 লিংক পাঠিয়েছেন:* ' + senderInfo.label + '\n' +
					'*👥 গ্রুপ:* ' + groupName + '\n' +
					'*⚙️ Action:* ' + action + '\n' +
					'*🕒 সময়:* ' + time + '\n\n' +
					'*🔗 Deleted Link Message:*\n' + SenderMessage;

				await sendToBotInboxAndOwner(sock, {
					text: report,
					mentions: senderInfo.mentions
				});
			}
		} catch (reportError) {
			console.error('[ANTILINK] Owner report failed:', reportError.message);
		}

		if (!senderInfo) senderInfo = await formatUserLabel(sock, sender, { chatId: jid, message: msg });

		switch (action) {
			case 'delete':
				await sock.sendMessage(jid, { 
					text: `\`\`\`${senderInfo.label} link are not allowed here\`\`\``,
					mentions: senderInfo.mentions.length ? senderInfo.mentions : [sender] 
				});
				break;

			case 'kick':
				await sock.groupParticipantsUpdate(jid, [sender], 'remove');
				await sock.sendMessage(jid, {
					text: `\`\`\`${senderInfo.label} has been kicked for sending links\`\`\``,
					mentions: senderInfo.mentions.length ? senderInfo.mentions : [sender]
				});
				break;

			case 'warn':
				const warningCount = await incrementWarningCount(jid, sender);
				if (warningCount >= WARN_COUNT) {
					await sock.groupParticipantsUpdate(jid, [sender], 'remove');
					await resetWarningCount(jid, sender);
					await sock.sendMessage(jid, {
						text: `\`\`\`${senderInfo.label} has been kicked after ${WARN_COUNT} warnings\`\`\``,
						mentions: senderInfo.mentions.length ? senderInfo.mentions : [sender]
					});
				} else {
					await sock.sendMessage(jid, {
						text: `\`\`\`${senderInfo.label} warning ${warningCount}/${WARN_COUNT} for sending links\`\`\``,
						mentions: senderInfo.mentions.length ? senderInfo.mentions : [sender]
					});
				}
				break;
		}
	} catch (error) {
		console.error('Error in Antilink:', error);
	}
}

module.exports = { Antilink };