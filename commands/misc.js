const axios = require('axios');
const { startLoading } = require('../lib/loadingCard');
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const { uploadImage } = require('../lib/uploadImage');

async function getQuotedOrOwnImageUrl(sock, message) {
    // 1) Quoted image (highest priority)
    const quoted = message.message?.extendedTextMessage?.contextInfo?.quotedMessage;
    if (quoted?.imageMessage) {
        const stream = await downloadContentFromMessage(quoted.imageMessage, 'image');
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        const buffer = Buffer.concat(chunks);
        return await uploadImage(buffer);
    }

    // 2) Image in the current message
    if (message.message?.imageMessage) {
        const stream = await downloadContentFromMessage(message.message.imageMessage, 'image');
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        const buffer = Buffer.concat(chunks);
        return await uploadImage(buffer);
    }

    // 3) Mentioned or replied participant avatar
    let targetJid;
    const ctx = message.message?.extendedTextMessage?.contextInfo;
    if (ctx?.mentionedJid?.length > 0) {
        targetJid = ctx.mentionedJid[0];
    } else if (ctx?.participant) {
        targetJid = ctx.participant;
    } else {
        targetJid = message.key.participant || message.key.remoteJid;
    }

    try {
        const url = await sock.profilePictureUrl(targetJid, 'image');
        return url;
    } catch {
        return 'https://i.imgur.com/2wzGhpF.png';
    }
}

async function handleHeart(sock, chatId, message) {
    let loading = null;
    try {
        loading = await startLoading(sock, chatId, { kind: 'Heart Image', icon: '🎨', quoted: message });
        await loading.set(20);
        const avatarUrl = await getQuotedOrOwnImageUrl(sock, message);
        const url = `https://api.some-random-api.com/canvas/misc/heart?avatar=${encodeURIComponent(avatarUrl)}`;
        const response = await axios.get(url, { responseType: 'arraybuffer', timeout: 20000 });
        await loading.complete();
        await sock.sendMessage(chatId, { image: Buffer.from(response.data) }, { quoted: message });
        await loading.remove();
    } catch (error) {
        console.error('Error in misc heart:', error);
        if (loading && await loading.fail('হার্টের ছবি তৈরি করা যায়নি। পরে আবার চেষ্টা করুন।')) return;
        await sock.sendMessage(chatId, { text: '❌ হার্টের ছবি তৈরি করা যায়নি। পরে আবার চেষ্টা করুন।' }, { quoted: message });
    }
}

async function miscCommand(sock, chatId, message, args) {
    let loading = null;
    const sub = (args[0] || '').toLowerCase();
    const rest = args.slice(1);

    async function simpleAvatarOnly(endpoint) {
        const avatarUrl = await getQuotedOrOwnImageUrl(sock, message);
        const url = `https://api.some-random-api.com/canvas/misc/${endpoint}?avatar=${encodeURIComponent(avatarUrl)}`;
        const response = await axios.get(url, { responseType: 'arraybuffer', timeout: 20000 });
        await loading.complete();
        await sock.sendMessage(chatId, { image: Buffer.from(response.data) }, { quoted: message });
        await loading.remove();
    }

    try {
        loading = await startLoading(sock, chatId, { kind: 'Canvas Image', icon: '🎨', quoted: message });
        await loading.set(20);
        switch (sub) {
            case 'heart':
                await simpleAvatarOnly('heart');
                break;
            
            case 'horny':
                await simpleAvatarOnly('horny');
                break;
            case 'circle':
                await simpleAvatarOnly('circle');
                break;
            case 'lgbt':
                await simpleAvatarOnly('lgbt');
                break;
            case 'lied':
                await simpleAvatarOnly('lied');
                break;
            case 'lolice':
                await simpleAvatarOnly('lolice');
                break;
            case 'simpcard':
                await simpleAvatarOnly('simpcard');
                break;
            case 'tonikawa':
                await simpleAvatarOnly('tonikawa');
                break;

            case 'its-so-stupid': {
                const dog = rest.join(' ').trim();
                if (!dog) {
                    await loading.remove();
                    await sock.sendMessage(chatId, { text: 'ব্যবহার: .misc its-so-stupid <লেখা>' }, { quoted: message });
                    return;
                }
                const avatarUrl = await getQuotedOrOwnImageUrl(sock, message);
                const url = `https://api.some-random-api.com/canvas/misc/its-so-stupid?dog=${encodeURIComponent(dog)}&avatar=${encodeURIComponent(avatarUrl)}`;
                const response = await axios.get(url, { responseType: 'arraybuffer', timeout: 20000 });
                await loading.complete();
        await sock.sendMessage(chatId, { image: Buffer.from(response.data) }, { quoted: message });
        await loading.remove();
                break;
            }

            case 'namecard': {
                // .misc namecard username|birthday|description(optional)
                const joined = rest.join(' ');
                const [username, birthday, description] = joined.split('|').map(s => (s || '').trim());
                if (!username || !birthday) {
                    await loading.remove();
                    await sock.sendMessage(chatId, { text: 'ব্যবহার: .misc namecard <নাম>|<জন্মদিন>|<বিবরণ (ঐচ্ছিক)>' }, { quoted: message });
                    return;
                }
                const avatarUrl = await getQuotedOrOwnImageUrl(sock, message);
                const params = new URLSearchParams({ username, birthday, avatar: avatarUrl });
                if (description) params.append('description', description);
                const url = `https://api.some-random-api.com/canvas/misc/namecard?${params.toString()}`;
                const response = await axios.get(url, { responseType: 'arraybuffer', timeout: 20000 });
                await loading.complete();
        await sock.sendMessage(chatId, { image: Buffer.from(response.data) }, { quoted: message });
        await loading.remove();
                break;
            }

           
            case 'oogway':
            case 'oogway2': {
                const quote = rest.join(' ').trim();
                if (!quote) {
                    await sock.sendMessage(chatId, { text: `ব্যবহার: .misc ${sub} <উক্তি>` }, { quoted: message });
                    return;
                }
                const avatarUrl = await getQuotedOrOwnImageUrl(sock, message);
                const url = `https://api.some-random-api.com/canvas/misc/${sub}?quote=${encodeURIComponent(quote)}&avatar=${encodeURIComponent(avatarUrl)}`;
                const response = await axios.get(url, { responseType: 'arraybuffer', timeout: 20000 });
                await loading.complete();
        await sock.sendMessage(chatId, { image: Buffer.from(response.data) }, { quoted: message });
        await loading.remove();
                break;
            }

            case 'tweet': {
                // .misc tweet displayname|username|comment|theme(optional: light/dark)
                const joined = rest.join(' ');
                const [displayname, username, comment, theme] = joined.split('|').map(s => (s || '').trim());
                if (!displayname || !username || !comment) {
                    await loading.remove();
                    await sock.sendMessage(chatId, { text: 'ব্যবহার: .misc tweet <নাম>|<ইউজারনেম>|<মন্তব্য>|<থিম (light/dark)>' }, { quoted: message });
                    return;
                }
                const avatarUrl = await getQuotedOrOwnImageUrl(sock, message);
                const params = new URLSearchParams({ displayname, username, comment, avatar: avatarUrl });
                if (theme) params.append('theme', theme);
                const url = `https://api.some-random-api.com/canvas/misc/tweet?${params.toString()}`;
                const response = await axios.get(url, { responseType: 'arraybuffer', timeout: 20000 });
                await loading.complete();
        await sock.sendMessage(chatId, { image: Buffer.from(response.data) }, { quoted: message });
        await loading.remove();
                break;
            }

            case 'youtube-comment': {
                // .misc youtube-comment username|comment
                const joined = rest.join(' ');
                const [username, comment] = joined.split('|').map(s => (s || '').trim());
                if (!username || !comment) {
                    await loading.remove();
                    await sock.sendMessage(chatId, { text: 'ব্যবহার: .misc youtube-comment <ইউজারনেম>|<মন্তব্য>' }, { quoted: message });
                    return;
                }
                const avatarUrl = await getQuotedOrOwnImageUrl(sock, message);
                const params = new URLSearchParams({ username, comment, avatar: avatarUrl });
                const url = `https://api.some-random-api.com/canvas/misc/youtube-comment?${params.toString()}`;
                const response = await axios.get(url, { responseType: 'arraybuffer', timeout: 20000 });
                await loading.complete();
        await sock.sendMessage(chatId, { image: Buffer.from(response.data) }, { quoted: message });
        await loading.remove();
                break;
            }
            // Overlay endpoints
            case 'comrade':
            case 'gay':
            case 'glass':
            case 'jail':
            case 'passed':
            case 'triggered': {
                const avatarUrl = await getQuotedOrOwnImageUrl(sock, message);
                const overlay = sub; // same name for path
                const url = `https://api.some-random-api.com/canvas/overlay/${overlay}?avatar=${encodeURIComponent(avatarUrl)}`;
                const response = await axios.get(url, { responseType: 'arraybuffer', timeout: 20000 });
                await loading.complete();
        await sock.sendMessage(chatId, { image: Buffer.from(response.data) }, { quoted: message });
        await loading.remove();
                break;
            }

            default:
                await loading.remove();
                await sock.sendMessage(chatId, { text: 'Usage: .misc <heart|horny|circle|lgbt|lesbian|nonbinary|pansexual|transgender|lied|lolice|simpcard|tonikawa|its-so-stupid <text>|namecard u|b|d?|nobitches <text>|oogway <q>|oogway2 <q>|tweet dn|un|c|theme?|youtube-comment un|c>' }, { quoted: message });
                break;
        }
    } catch (error) {
        console.error('Error in misc command:', error);
        if (loading && await loading.fail('ছবি তৈরি করা যায়নি। দেওয়া তথ্যগুলো পরীক্ষা করে আবার চেষ্টা করুন।')) return;
        await sock.sendMessage(chatId, { text: '❌ ছবি তৈরি করা যায়নি। দেওয়া তথ্যগুলো পরীক্ষা করে আবার চেষ্টা করুন।' }, { quoted: message });
    }
}

module.exports = { miscCommand, handleHeart };


