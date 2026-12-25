// 端到端自测：Word → PDF（真实打印）→ Word（回读校验） + 查看器「转为 PDF / 转为 Word」按钮
// 运行（在 computer 目录）：env -u ELECTRON_RUN_AS_NODE node_modules/.bin/electron build/test-convert-pdf.js
const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { pathToFileURL } = require('url');

const RENDERER_DIR = path.join(__dirname, '..', 'src', 'renderer');
const FIX = path.join(__dirname, 'fixtures');
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moji-convert-e2e-'));

const { docxToPrintHtml, pdfToDocx } = require('../src/main/core/convert.js');
const { makeHtmlFile } = require('../src/main/core/exporters.js');
const { describeFile } = require('../src/main/core/parsers.js');
const { kindOf, labelOf, isEditable } = require('../src/main/core/filetypes.js');
const mammoth = require('mammoth');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra != null ? String(extra).slice(0, 300) : ''); }
}

app.commandLine.appendSwitch('disable-gpu');
app.on('window-all-closed', () => {}); // 防止打印窗口销毁后自动退出
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } }]);

async function printHtml(html, tmpName) {
  const tmp = path.join(outDir, tmpName);
  fs.writeFileSync(tmp, html, 'utf8');
  const win = new BrowserWindow({ show: false, width: 900, height: 1200, webPreferences: { sandbox: true } });
  await win.loadFile(tmp);
  await win.webContents.executeJavaScript(`new Promise(r => setTimeout(r, 400))`);
  const pdf = await win.webContents.printToPDF({ printBackground: true, pageSize: 'A4', margins: { marginType: 'default' }, preferCSSPageSize: false });
  win.destroy();
  return pdf;
}

app.whenReady().then(async () => {
  /* ============ A. Word → PDF → Word 闭环 ============ */
  try {
    const t = await docxToPrintHtml(path.join(FIX, 'summary.docx'));
    const pdf = await printHtml(t.html, 'summary-print.html');
    fs.writeFileSync(path.join(outDir, 'summary.pdf'), pdf);
    ok('docx→PDF 生成有效 PDF', pdf.length > 5000 && pdf.slice(0, 5).toString() === '%PDF-', pdf.length);
    const r = await pdfToDocx(pdf, { title: 'summary' });
    ok('PDF→docx 生成非空 docx', Buffer.isBuffer(r.buffer) && r.buffer.length > 2000, r.buffer && r.buffer.length);
    const need = ['季度总结', '工作回顾', '本季度完成了', '项目 A', '项目 B', '项目 C', '指标', 'Q1', 'Q2', '收入', '120万', '150万', '下一季度重点', 'print("hello")'];
    const missing = need.filter(s => !r.text.includes(s));
    ok('docx→PDF→docx 文字完整', missing.length === 0, 'missing=' + missing.join(',') + ' | text=' + r.text);
    ok('docx→PDF→docx 保留标题与表格', r.headings >= 2 && r.tables === 1, JSON.stringify({ headings: r.headings, tables: r.tables, paragraphs: r.paragraphs }));
    const back = await mammoth.convertToHtml({ buffer: r.buffer });
    ok('回读 docx 可被 mammoth 解析', back.value.includes('季度总结') && back.value.includes('<table>'));
  } catch (e) { ok('A 闭环转换', false, e.stack || e); }

  /* ============ B. 多页 PDF → Word ============ */
  try {
    const md = ['# 多页测试文档', ''].concat(Array.from({ length: 60 }, (_, i) => `## 第 ${i + 1} 节\n\n这是第 ${i + 1} 节的正文内容，用来撑开足够多的页面以便验证多页 PDF 转 Word 时的分段与分页处理。（结束标记 ${i + 1}）\n`)).join('\n');
    const html = makeHtmlFile(md, '多页测试文档');
    const pdf = await printHtml(html, 'multi-print.html');
    fs.writeFileSync(path.join(outDir, 'multi.pdf'), pdf);
    const r = await pdfToDocx(pdf, { title: '多页测试文档' });
    ok('多页 PDF 解析页数 ≥ 2', r.pages >= 2, r.pages);
    ok('多页 PDF 转 Word 首尾内容都在', r.text.includes('多页测试文档') && r.text.includes('结束标记 1') && r.text.includes('结束标记 60'));
    ok('多页 PDF 识别出章节标题', r.headings >= 10, r.headings);
    ok('多页 PDF 段落数合理', r.paragraphs >= 30, r.paragraphs);
    const back = await mammoth.convertToHtml({ buffer: r.buffer });
    ok('多页 docx 回读正常', back.value.includes('结束标记 60') && /<h[123]>/.test(back.value));
  } catch (e) { ok('B 多页转换', false, e.stack || e); }

  /* ============ C. 空白/扫描型 PDF 提示 ============ */
  try {
    const pdf = await printHtml('<!DOCTYPE html><html><body><p style="height:700px"></p></body></html>', 'blank-print.html');
    let msg = '';
    try { await pdfToDocx(pdf); msg = ''; } catch (e) { msg = e.message; }
    ok('无文字 PDF 给出明确提示', /未能从 PDF 中提取到文字/.test(msg), msg);
  } catch (e) { ok('C 空白 PDF', false, e.stack || e); }

  /* ============ D. 查看器按钮与 IPC 调用 ============ */
  try {
    protocol.handle('app', (req) => {
      const u = new URL(req.url);
      const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html';
      const full = path.normalize(path.join(RENDERER_DIR, rel));
      return fs.existsSync(full) ? net.fetch(pathToFileURL(full).toString()) : new Response('NF', { status: 404 });
    });
    let notes = []; const settings = {};
    const calls = { docxToPdf: [], pdfToDocx: [] };
    ipcMain.handle('app:info', () => ({ version: '1.2.1', platform: process.platform, sep: path.sep }));
    ipcMain.handle('store:all', () => ({ notes, notebooks: [], settings }));
    ipcMain.handle('store:add-note', (e, n) => { notes.unshift(n); return n; });
    ipcMain.handle('store:update-note', (e, id, p) => ({ id, ...p }));
    ipcMain.handle('store:set-settings', (e, s) => { Object.assign(settings, s); return true; });
    ipcMain.handle('store:recent', () => []);
    ipcMain.handle('file:read', async (e, p) => {
      const st = fs.statSync(p); const ext = path.extname(p).slice(1).toLowerCase(); const kind = kindOf(p);
      const meta = { path: p, name: path.basename(p), dir: path.dirname(p), ext, kind, label: labelOf(p), size: st.size, sizeText: (st.size / 1024).toFixed(1) + ' KB', mtime: st.mtimeMs, editable: isEditable(p), url: pathToFileURL(p).toString() };
      const data = await describeFile(p);
      return { meta, data };
    });
    ipcMain.handle('md:render', () => ({ html: '' }));
    for (const ch of ['file:open-external', 'file:show-in-folder', 'file:open-dialog', 'file:list-dir', 'clipboard:write', 'clipboard:read', 'dialog:message', 'dialog:pick-folder', 'file:write', 'file:save-as', 'assets:gc', 'assets:count', 'store:recent']) { try { ipcMain.handle(ch, () => ''); } catch (e) {} }
    // 模拟主进程转换 IPC（真实转换路径已在 A/B/C 段用同一函数验证）
    ipcMain.handle('file:docx-to-pdf', async (e, opts) => { calls.docxToPdf.push(opts); return { ok: true, filePath: path.join(outDir, 'converted.pdf'), size: 12345 }; });
    ipcMain.handle('file:pdf-to-docx', async (e, opts) => { calls.pdfToDocx.push(opts); return { ok: true, filePath: path.join(outDir, 'converted.docx'), size: 6789, pages: 1 }; });
    fs.writeFileSync(path.join(outDir, 'converted.pdf'), '%PDF-1.4\n');
    fs.writeFileSync(path.join(outDir, 'converted.docx'), 'x');

    const win = new BrowserWindow({ show: false, width: 1420, height: 900, backgroundColor: '#f6f5f2', webPreferences: { preload: path.join(__dirname, '..', 'src', 'main', 'preload.js'), contextIsolation: true, sandbox: false } });
    const logs = [];
    win.webContents.on('console-message', (e) => { if (e.level >= 2 && !/Electron Security Warning/.test(e.message)) logs.push('CONSOLE[' + e.level + '] ' + e.message.slice(0, 200)); });
    await win.loadURL('app://local/index.html');
    await new Promise(r => setTimeout(r, 1500));

    // 打开 Word，检查「转为 PDF」并点击
    await win.webContents.executeJavaScript(`window.__mojiOpen(${JSON.stringify(path.join(FIX, 'summary.docx'))})`);
    await new Promise(r => setTimeout(r, 3200));
    let r = await win.webContents.executeJavaScript(`(async () => {
      const tb = document.querySelector('#viewer-toolbar');
      const btn = document.querySelector('#docx-to-pdf');
      if (!btn) return { hasBtn: false, tb: tb ? tb.innerText.replace(/\\n+/g, ' | ') : '' };
      btn.click();
      await new Promise(x => setTimeout(x, 500));
      return { hasBtn: true, text: btn.textContent, toasts: Array.from(document.querySelectorAll('#toast-wrap .toast')).map(t => t.innerText.replace(/\\n+/g, ' ')) };
    })()`);
    ok('docx 查看器显示「转为 PDF」按钮', r.hasBtn, r.tb);
    ok('点击「转为 PDF」调用主进程并传入文件路径', calls.docxToPdf.length === 1 && calls.docxToPdf[0].filePath === path.join(FIX, 'summary.docx'), JSON.stringify(calls.docxToPdf));
    ok('「转为 PDF」成功提示含文件与打开链接', r.toasts.some(t => t.includes('已转为 PDF：converted.pdf') && t.includes('打开')), JSON.stringify(r.toasts));

    // 打开 PDF，检查「转为 Word」并点击
    await win.webContents.executeJavaScript(`window.__mojiOpen(${JSON.stringify(path.join(FIX, 'report.pdf'))})`);
    await new Promise(r => setTimeout(r, 2600));
    r = await win.webContents.executeJavaScript(`(async () => {
      const tb = document.querySelector('#viewer-toolbar');
      const btn = document.querySelector('#pdf-to-word');
      if (!btn) return { hasBtn: false, tb: tb ? tb.innerText.replace(/\\n+/g, ' | ') : '' };
      btn.click();
      await new Promise(x => setTimeout(x, 500));
      return { hasBtn: true, text: btn.textContent, toasts: Array.from(document.querySelectorAll('#toast-wrap .toast')).map(t => t.innerText.replace(/\\n+/g, ' ')) };
    })()`);
    ok('PDF 查看器显示「转为 Word」按钮', r.hasBtn, r.tb);
    ok('点击「转为 Word」调用主进程并传入文件路径', calls.pdfToDocx.length === 1 && calls.pdfToDocx[0].filePath === path.join(FIX, 'report.pdf'), JSON.stringify(calls.pdfToDocx));
    ok('「转为 Word」成功提示含文件与打开链接', r.toasts.some(t => t.includes('已转为 Word：converted.docx') && t.includes('打开')), JSON.stringify(r.toasts));
    ok('渲染层无脚本错误', logs.length === 0, logs.join(' || '));
    win.destroy();
  } catch (e) { ok('D 渲染层按钮', false, e.stack || e); }

  console.log(`\n${pass + fail} 项测试：PASS ${pass} / FAIL ${fail}`);
  console.log('临时输出目录: ' + outDir);
  app.exit(fail ? 1 : 0);
});
