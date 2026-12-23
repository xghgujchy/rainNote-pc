const fs = require('fs'); const path = require('path');
const outDir = path.join(require('os').tmpdir(), 'moji-smoke-out');
const pdfPath = path.join(outDir, 'smoke.pdf');
const buf = fs.readFileSync(pdfPath);
const pdfjs = require('pdfjs-dist/legacy/build/pdf.js');
(async () => {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: true }).promise;
  console.log('pages:', doc.numPages);
  let total = 0;
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i); const tc = await page.getTextContent();
    const text = tc.items.map(x => x.str).join(' '); total += text.length;
    console.log('page', i, 'chars', text.length, '|', text.slice(0, 100).replace(/\s+/g, ' '));
  }
  console.log('total chars', total);
})().catch(e => console.log('ERR', e.message));
