const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { groupCardImage } = require('../lib/ownThumbnail');

(async () => {
    // No group picture -> own local thumbnail buffer (JPEG), never Imgur.
    const noPic = { profilePictureUrl: async () => { throw new Error('no pic'); } };
    const img = await groupCardImage(noPic, '123@g.us');
    assert(Buffer.isBuffer(img) && img.length > 1000, 'fallback must be local image buffer');
    assert.strictEqual(img[0], 0xff); assert.strictEqual(img[1], 0xd8); // JPEG magic

    // Group picture present -> that URL.
    const withPic = { profilePictureUrl: async () => 'https://example.com/g.jpg' };
    assert.deepStrictEqual(await groupCardImage(withPic, '123@g.us'), { url: 'https://example.com/g.jpg' });

    // Both commands (main/sub share this handler) use the helper, no Imgur.
    for (const f of ['commands/groupinfo.js', 'commands/staff.js']) {
        const s = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
        assert(!/imgur/i.test(s), f + ' must not use Imgur');
        assert(s.includes('groupCardImage'), f + ' must use own thumbnail helper');
    }
    console.log('check-group-card-image PASS');
})().catch(e => { console.error(e); process.exit(1); });
