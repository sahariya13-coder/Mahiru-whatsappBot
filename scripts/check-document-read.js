// Document/file pore reply: pdf/txt/code age thekei, ekhon docx/xlsx/pptx/odt + document-chobi
const assert = require('assert');
const zlib = require('zlib');
const r = require('../lib/intentRouter');

function makeZip(name, content) {
    const comp = zlib.deflateRawSync(Buffer.from(content));
    const nameBuf = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(Buffer.byteLength(content), 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(comp.length, 20); central.writeUInt32LE(Buffer.byteLength(content), 24);
    central.writeUInt16LE(nameBuf.length, 28);
    const cdOffset = 30 + nameBuf.length + comp.length;
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(46 + nameBuf.length, 12); eocd.writeUInt32LE(cdOffset, 16);
    return Buffer.concat([local, nameBuf, comp, central, nameBuf, eocd]);
}

(async () => {
    const docx = await r.extractDocumentContent(makeZip('word/document.xml', '<w:p><w:t>Hello DOCX</w:t></w:p>'), { filename: 'a.docx' });
    assert(docx.ok && docx.text.includes('Hello DOCX'), 'docx');
    const xlsx = await r.extractDocumentContent(makeZip('xl/sharedStrings.xml', '<si><t>Apple 500</t></si>'), { filename: 'a.xlsx' });
    assert(xlsx.ok && xlsx.text.includes('Apple 500'), 'xlsx');
    const pptx = await r.extractDocumentContent(makeZip('ppt/slides/slide1.xml', '<a:p><a:t>Slide One</a:t></a:p>'), { filename: 'a.pptx' });
    assert(pptx.ok && pptx.text.includes('Slide One'), 'pptx');
    const txt = await r.extractDocumentContent(Buffer.from('hello txt'), { filename: 'a.txt' });
    assert(txt.ok && txt.text.includes('hello txt'), 'txt');
    const img = await r.extractDocumentContent(Buffer.from([0xff, 0xd8, 0xff]), { filename: 'p.jpg', mimeType: 'image/jpeg' });
    assert(img.ok && img.passAsMultimodal && img.mimeType === 'image/jpeg', 'image document');
    console.log('check-document-read PASS');
})().catch((e) => { console.error(e); process.exit(1); });
