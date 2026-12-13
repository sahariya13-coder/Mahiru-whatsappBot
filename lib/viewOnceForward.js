'use strict';
// View-once (একবার দেখা) WhatsApp media -> Telegram control.
//
// Reality check: on a web-type linked device WhatsApp may deliver a
// view-once message as an empty shell (no content keys at all) or with a
// wrapper but no media keys. The old hook only recognised the wrapper
// form, so flag-style view-once (imageMessage.viewOnce) and empty shells
// were silently dropped, and when the wrapper WAS seen it always sent a
// "cannot bring to Telegram" notice even if the media was downloadable.
//
// Rules here:
//  - media keys present  -> download + forward like normal media.
//  - content/keys absent -> Bangla notice (sender, chat, type, time),
//    never silent, never fake success.
//  - empty shell         -> wait a grace period for the real content
//    (same message id); only then send the "content did not arrive"
//    notice, so a late decryption does not double-notify.

const WRAPPERS = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension', 'documentWithCaptionMessage'];
const MEDIA_FIELDS = [
    ['imageMessage', 'image', '📷 ছবি'],
    ['videoMessage', 'video', '🎥 ভিডিও'],
    ['audioMessage', 'audio', '🎵 অডিও']
];

function inspectViewOnce(message) {
    let content = message?.message || {};
    let viewOnce = false;
    for (let depth = 0; depth < 6; depth++) {
        let nested = null;
        for (const key of WRAPPERS) {
            if (content?.[key]?.message) {
                if (key.startsWith('viewOnce')) viewOnce = true;
                nested = content[key].message;
                break;
            }
        }
        if (!nested) break;
        content = nested;
    }
    let mediaType = '';
    let mediaLabel = '';
    let mediaMessage = null;
    for (const [field, type, label] of MEDIA_FIELDS) {
        if (content?.[field]) {
            mediaType = type === 'audio' && content[field].ptt ? 'voice' : type;
            mediaLabel = type === 'audio' && content[field].ptt ? '🎙️ ভয়েস' : label;
            mediaMessage = content[field];
            if (content[field].viewOnce) viewOnce = true;
            break;
        }
    }
    const hasMediaKeys = Boolean(mediaMessage &&
        (mediaMessage.url || mediaMessage.directPath || mediaMessage.mediaKey));
    const emptyShell = !content || Object.keys(content).length === 0;
    return { content, viewOnce, mediaType, mediaLabel, mediaMessage, hasMediaKeys, emptyShell };
}

function fmtTime(time) {
    const d = time ? new Date(time) : new Date();
    return d.toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka', hour12: true });
}

function buildUnavailableNotice({ senderName, isGroup, groupName, mediaLabel, time, emptyShell }) {
    return [
        '👁️ View-Once (একবার দেখা) মেসেজ আসছে',
        `👤 ${senderName || 'WhatsApp User'}`,
        isGroup ? `👥 ${groupName || 'Group'}` : '📥 Inbox',
        `📎 ধরন: ${mediaLabel || 'অজানা (content আসে নাই)'}`,
        `🕒 ${fmtTime(time)}`,
        '',
        emptyShell
            ? '⚠️ এই মেসেজের content bot-এর কাছে আসে নাই। WhatsApp web linked-device-এ view-once media অনেক সময় পাঠায় না, তাই Telegram-এ forward করা গেল না।'
            : '⚠️ View-once media-র download key bot-এর কাছে আসে নাই (WhatsApp web linked-device limit), তাই Telegram-এ forward করা গেল না।',
        'দরকার হইলে sender-রে normal photo/video হিসেবে আবার পাঠাইতে কও, তখন Telegram-এ আসবো।'
    ].join('\n');
}

function buildForwardCaption({ senderName, isGroup, groupName, mediaLabel, caption, time }) {
    return [
        `👁️ View-Once ${mediaLabel || 'মিডিয়া'} — ${senderName || 'WhatsApp User'}`,
        isGroup ? `👥 ${groupName || 'Group'}` : '📥 Inbox',
        caption ? `💬 ${String(caption).slice(0, 500)}` : '',
        `🕒 ${fmtTime(time)}`
    ].filter(Boolean).join('\n');
}

// deps: { download(message)->Buffer, sendMedia(payload), sendNotice(text),
//         noticeEnabled, forwardEnabled, senderName, isGroup, groupName,
//         chatId, msgId, participant, caption, time }
async function handleViewOnce(message, deps = {}) {
    const info = inspectViewOnce(message);
    if (!info.viewOnce) return { handled: false, info };

    if (info.mediaType && info.hasMediaKeys && deps.forwardEnabled !== false && deps.download && deps.sendMedia) {
        try {
            const buffer = await deps.download(message, info);
            if (buffer?.length) {
                const ok = await deps.sendMedia({
                    buffer,
                    type: info.mediaType,
                    caption: buildForwardCaption({ ...deps, mediaLabel: info.mediaLabel }),
                    chatId: deps.chatId,
                    msgId: deps.msgId,
                    participant: deps.participant || '',
                    fromMe: false,
                    fileName: '',
                    mimetype: info.mediaMessage?.mimetype || ''
                });
                if (ok) return { handled: true, forwarded: true, info };
            }
        } catch (e) {
            console.warn('[VIEW-ONCE] download/forward failed:', e.message);
        }
    }

    if (deps.noticeEnabled !== false && deps.sendNotice) {
        await deps.sendNotice(buildUnavailableNotice({ ...deps, mediaLabel: info.mediaLabel, emptyShell: false }));
        return { handled: true, forwarded: false, noticed: true, info };
    }
    return { handled: true, forwarded: false, noticed: false, info };
}

// Empty-shell grace tracker: note() on shell, resolve() when the real
// content for the same chat+id arrives; onExpire(meta) after delayMs.
function createEmptyShellTracker({ delayMs = 20000, onExpire } = {}) {
    const pending = new Map();
    return {
        note(key, meta) {
            if (!key || pending.has(key)) return false;
            const timer = setTimeout(() => {
                pending.delete(key);
                try { onExpire && onExpire(meta); } catch {}
            }, delayMs);
            if (timer.unref) timer.unref();
            pending.set(key, timer);
            return true;
        },
        resolve(key) {
            const timer = pending.get(key);
            if (!timer) return false;
            clearTimeout(timer);
            pending.delete(key);
            return true;
        },
        has(key) { return pending.has(key); },
        size() { return pending.size; }
    };
}

module.exports = { inspectViewOnce, buildUnavailableNotice, buildForwardCaption, handleViewOnce, createEmptyShellTracker };
