// 构建脚本：把渲染层用到的第三方库打包成浏览器可直接 import 的 ESM 文件
import { build } from 'esbuild';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outdir = path.join(root, 'src/renderer/vendor/bundle');
fs.mkdirSync(outdir, { recursive: true });
const entries = {
  highlight: `import hljs from 'highlight.js/lib/common'; export default hljs;`,
  dompurify: `import DOMPurify from 'dompurify'; export default DOMPurify;`,
  xlsx: `import * as XLSX from 'xlsx'; export default XLSX; export { XLSX };`,
  mammoth: `import mammoth from 'mammoth/mammoth.browser.js'; export default mammoth;`,
  docxpreview: `export * from 'docx-preview';`,
  papaparse: `import Papa from 'papaparse'; export default Papa;`,
  pdfjs: `import * as pdfjsLib from 'pdfjs-dist/build/pdf.js'; export default pdfjsLib; export { pdfjsLib };`,
  jszip: `import JSZip from 'jszip'; export default JSZip;`,
};
for (const [name, contents] of Object.entries(entries)) {
  await build({
    stdin: { contents, resolveDir: root, loader: 'js' },
    bundle: true, format: 'esm', minify: true, outfile: path.join(outdir, name + '.js'),
    define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'warning',
    loader: { '.js': 'js' },
  });
  console.log('built', name);
}
