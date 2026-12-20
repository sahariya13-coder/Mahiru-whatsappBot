const fetch = require('node-fetch');
const { startLoading } = require('../lib/loadingCard');

const BASE = 'https://api.shizo.top/pies';
const VALID_COUNTRIES = ['india','malaysia', 'thailand', 'china', 'indonesia', 'japan', 'korea', 'vietnam'];

async function fetchPiesImageBuffer(country) {
	const url = `${BASE}/${country}?apikey=shizo`;
	const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	const contentType = res.headers.get('content-type') || '';
	if (!contentType.includes('image')) throw new Error('API did not return an image');
	return res.buffer();
}

async function piesCommand(sock, chatId, message, args) {
	const sub = (args && args[0] ? args[0] : '').toLowerCase();
	if (!sub) {
		await sock.sendMessage(chatId, { text: `ব্যবহার: .pies <দেশ>\nদেশসমূহ: ${VALID_COUNTRIES.join(', ')}` }, { quoted: message });
		return;
	}
	if (!VALID_COUNTRIES.includes(sub)) {
		await sock.sendMessage(chatId, { text: `❌ এই দেশটি সমর্থিত নয়: ${sub}। তালিকা থেকে একটি বেছে নিন: ${VALID_COUNTRIES.join(', ')}` }, { quoted: message });
		return;
	}
	let loading = null;
	try {
		loading = await startLoading(sock, chatId, { kind: 'Image', icon: '🖼️', quoted: message });
        await loading.set(20);
		const imageBuffer = await fetchPiesImageBuffer(sub);
		await loading.complete();
		await sock.sendMessage(
			chatId,
			{ image: imageBuffer, caption: `পাই: ${sub}` },
			{ quoted: message }
		);
		await loading.remove();
	} catch (err) {
		console.error('Error in pies command:', err);
		if (loading && await loading.fail('ছবি আনা যায়নি। আবার চেষ্টা করুন।')) return;
		await sock.sendMessage(chatId, { text: '❌ ছবি আনা যায়নি। আবার চেষ্টা করুন।' }, { quoted: message });
	}
}

async function piesAlias(sock, chatId, message, country) {
	let loading = null;
	try {
		loading = await startLoading(sock, chatId, { kind: 'Image', icon: '🖼️', quoted: message });
        await loading.set(20);
		const imageBuffer = await fetchPiesImageBuffer(country);
		await loading.complete();
		await sock.sendMessage(
			chatId,
			{ image: imageBuffer, caption: `pies: ${country}` },
			{ quoted: message }
		);
		await loading.remove();
	} catch (err) {
		console.error(`Error in pies alias (${country}) command:`, err);
		if (loading && await loading.fail('ছবি আনা যায়নি। আবার চেষ্টা করুন।')) return;
		await sock.sendMessage(chatId, { text: '❌ ছবি আনা যায়নি। আবার চেষ্টা করুন।' }, { quoted: message });
	}
}

module.exports = { piesCommand, piesAlias, VALID_COUNTRIES };
