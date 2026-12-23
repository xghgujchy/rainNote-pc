// 冒烟测试：真实启动 Electron 应用，校验渲染层加载、Markdown 渲染、PDF/DOCX 导出
const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { pathToFileURL } = require('url');

const RENDERER_DIR = path.join(__dirname, '..', 'src', 'renderer');
process.env.MOJI_TEST = '1';
const outDir = path.join(os.tmpdir(), 'moji-smoke-out');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

app.commandLine.appendSwitch('disable-gpu');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } },
]);

app.whenReady().then(async () => {
  protocol.handle('app', (request) => {
    const url = new URL(request.url);
    let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    if (!rel) rel = 'index.html';
    const full = path.normalize(path.join(RENDERER_DIR, rel));
    if (!fs.existsSync(full)) return new Response('Not Found: ' + rel, { status: 404 });
    return net.fetch(pathToFileURL(full).toString());
  });

  const win = new BrowserWindow({
    show: false, width: 1400, height: 900,
    webPreferences: { preload: path.join(__dirname, '..', 'src', 'main', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  const logs = [];
  win.webContents.on('console-message', (e, level, msg) => { logs.push(`[console:${level}] ${msg}`); });
  win.webContents.on('did-fail-load', (e, code, desc, url) => { logs.push(`[fail-load] ${code} ${desc} ${url}`); });
  win.webContents.on('render-process-gone', (e, d) => { logs.push('[gone] ' + JSON.stringify(d)); });

  // 用内存中的假后端响应 IPC（避免依赖主进程 store 文件）
  let notes = [];
  const settings = {};
  const handlers = {
    'app:info': () => ({ version: '1.0.0-test', platform: process.platform, sep: path.sep }),
    'update:check': () => ({ ok: true, current: '1.0.0-test', latest: '1.0.0-test', hasUpdate: false, message: '已经是最新版本' }),
    'store:all': () => ({ notes, notebooks: [], settings }),
    'store:add-note': (e, n) => { notes.unshift(n); return n; },
    'store:update-note': (e, id, patch) => { const i = notes.findIndex(x => x.id === id); if (i < 0) return null; notes[i] = { ...notes[i], ...patch }; return notes[i]; },
    'store:delete-note': () => true,
    'md:render': (e, c) => { try { const { markdownToPreviewHtml } = require('../src/main/core/md2html.js'); return { html: markdownToPreviewHtml(c || '') }; } catch (err) { return { html: '<pre>' + String(err && err.message) + '</pre>', error: String(err && err.stack) }; } },
    'md:render-doc': (e, c, t) => { try { const { markdownToHtml } = require('../src/main/core/md2html.js'); return { html: markdownToHtml(c || '', { title: t || '', inline: false }) }; } catch (err) { return { html: '', error: String(err && err.stack) }; } },
    'store:set-notebooks': () => true,
    'store:set-settings': (e, s) => { Object.assign(settings, s); return true; },
    'store:recent': () => [],
  };
  for (const [ch, fn] of Object.entries(handlers)) ipcMain.handle(ch, fn);

  await win.loadURL('app://local/index.html');
  await new Promise(r => setTimeout(r, 1800));

  const info = await win.webContents.executeJavaScript(`(function(){
    try {
      return {
        title: document.title,
        brand: document.querySelector('.brand-text strong') && document.querySelector('.brand-text strong').textContent,
        hasEditor: !!document.querySelector('#md-input'),
        welcomeVisible: !document.querySelector('#view-welcome').hidden,
        notesCount: document.querySelectorAll('#notes-list .note-card').length,
        toasts: document.querySelectorAll('.toast').length,
      };
    } catch (e) { return { error: e.message + '\\n' + e.stack }; }
  })()`).catch(e => ({ error: String(e) }));
  console.log('BOOT_INFO', JSON.stringify(info));
  console.log('EARLY_LOGS', JSON.stringify(logs));

  // 模拟用户新建笔记 + 输入 Markdown，验证预览渲染（含公式/表格/任务列表/代码高亮）
  const typed = await win.webContents.executeJavaScript(`(async function(){
    try {
      // 点击「新建 Markdown 笔记」
      document.querySelector('#btn-new').click();
      await new Promise(r => setTimeout(r, 400));
      const input = document.querySelector('#md-input');
      input.value = '# 冒烟测试\\n\\n这是**加粗**与 *斜体*，行内公式 $E=mc^2$。\\n\\n- [x] 完成项\\n- [ ] 待办项\\n\\n\`\`\`js\\nconst a = 1;\\nconsole.log(a);\\n\`\`\`\\n\\n| A | B |\\n| --- | --- |\\n| 1 | 2 |\\n\\n$$\\n\\\\int_0^1 x^2 dx = \\\\frac{1}{3}\\n$$\\n';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(r => setTimeout(r, 700));
      const preview = document.querySelector('#md-render');
      return {
        view: !document.querySelector('#view-editor').hidden,
        previewLen: preview.innerHTML.length,
        hasH1: !!preview.querySelector('h1'),
        hasTable: !!preview.querySelector('table'),
        hasTaskBox: !!preview.querySelector('.task-box'),
        hasMath: !!preview.querySelector('mjx-container'),
        hasHl: !!preview.querySelector('pre code') && (preview.querySelector('pre code').innerHTML.includes('hljs-') || preview.querySelector('pre code').dataset.hl === '1'),
        hasCodeLang: !!preview.querySelector('pre[data-lang]'),
        title: document.querySelector('#doc-title').textContent,
        dirtyText: document.querySelector('#save-state').textContent,
      };
    } catch (e) { return { error: e.message + '\\n' + e.stack }; }
  })()`).catch(e => ({ error: String(e) }));
  console.log('TYPED', JSON.stringify(typed));

  // 等待自动保存
  await new Promise(r => setTimeout(r, 1200));
  console.log('AFTER_SAVE', JSON.stringify({ notes: notes.length, titles: notes.map(n => n.title), firstContent: (notes[0]||{}).content ? notes[0].content.slice(0,20) : '' }));

  // 导出预览测试：调用主进程导出器生成真实文件
  const content = (notes[0] && notes[0].content) || '';
  const { exportNote, makeDocxBuffer } = require('../src/main/core/exporters.js');
  const noteObj = { title: '冒烟测试', content };
  try {
    const r1 = await exportNote({ target: 'docx', note: noteObj, filePath: path.join(outDir, 'smoke.docx') });
    console.log('EXPORT_DOCX', JSON.stringify(r1));
  } catch (e) { console.log('EXPORT_DOCX_FAIL', e.stack); }
  try {
    const r2 = await exportNote({ target: 'html', note: noteObj, filePath: path.join(outDir, 'smoke.html') });
    console.log('EXPORT_HTML', JSON.stringify(r2));
  } catch (e) { console.log('EXPORT_HTML_FAIL', e.stack); }

  // 导出 PDF：用隐藏窗口打印
  try {
    const { makeHtmlFile } = require('../src/main/core/exporters.js');
    const html = makeHtmlFile(content, '冒烟测试');
    const tmp = path.join(outDir, 'print.html');
    fs.writeFileSync(tmp, html, 'utf8');
    const pw = new BrowserWindow({ show: false, width: 900, height: 1200, webPreferences: { sandbox: true } });
    await pw.loadFile(tmp);
    await new Promise(r => setTimeout(r, 900));
    const pdf = await pw.webContents.printToPDF({ printBackground: true, pageSize: 'A4' });
    fs.writeFileSync(path.join(outDir, 'smoke.pdf'), pdf);
    pw.destroy();
    console.log('EXPORT_PDF', JSON.stringify({ size: pdf.length, magic: pdf.slice(0, 5).toString() }));
  } catch (e) { console.log('EXPORT_PDF_FAIL', e.stack); }

  console.log('LOGS', JSON.stringify(logs.slice(0, 20)));
  console.log('OUTDIR=' + outDir);
  setTimeout(() => app.exit(0), 300);
}).catch(e => { console.error('FATAL', e); app.exit(1); });
