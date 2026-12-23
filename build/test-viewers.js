// 综合测试：依次打开各类文件，导出每个查看器的实际渲染结果（DOM 摘要 + 截图）供检查
const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const path = require('path'); const fs = require('fs'); const os = require('os'); const { pathToFileURL } = require('url');
const RENDERER_DIR = path.join(__dirname, '..', 'src', 'renderer');
const FIX = path.join(__dirname, 'fixtures');
const outDir = path.join(os.tmpdir(), 'moji-viewers'); fs.rmSync(outDir, { recursive: true, force: true }); fs.mkdirSync(outDir, { recursive: true });

app.commandLine.appendSwitch('disable-gpu');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } }]);

app.whenReady().then(async () => {
  protocol.handle('app', (req) => { const u = new URL(req.url); let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html'; const full = path.normalize(path.join(RENDERER_DIR, rel)); return fs.existsSync(full) ? net.fetch(pathToFileURL(full).toString()) : new Response('NF', { status: 404 }); });
  const { describeFile } = require('../src/main/core/parsers.js');
  const { kindOf, labelOf, KIND_META, isEditable } = require('../src/main/core/filetypes.js');
  let notes = []; const settings = {};
  ipcMain.handle('app:info', () => ({ version: '1.0.0', platform: process.platform, sep: path.sep }));
  ipcMain.handle('store:all', () => ({ notes, notebooks: [], settings }));
  ipcMain.handle('store:add-note', (e, n) => { notes.unshift(n); return n; });
  ipcMain.handle('store:update-note', (e, id, p) => { const i = notes.findIndex(n => n.id === id); if (i >= 0) notes[i] = { ...notes[i], ...p }; return notes[i] || { id, ...p }; });
  ipcMain.handle('store:set-settings', (e, s) => { Object.assign(settings, s); return true; });
  ipcMain.handle('store:recent', () => []);
  ipcMain.handle('file:read', async (e, p) => { const st = fs.statSync(p); const ext = path.extname(p).slice(1).toLowerCase(); const kind = kindOf(p); const meta = { path: p, name: path.basename(p), dir: path.dirname(p), ext, kind, label: labelOf(p), size: st.size, sizeText: (st.size / 1024).toFixed(1) + ' KB', mtime: st.mtimeMs, editable: isEditable(p), url: pathToFileURL(p).toString() }; const data = await describeFile(p); return { meta, data }; });
  ipcMain.handle('md:render', () => ({ html: '' }));
  for (const ch of ['file:open-external', 'file:show-in-folder', 'file:open-dialog', 'file:list-dir', 'clipboard:write', 'clipboard:read', 'dialog:message', 'dialog:pick-folder', 'file:write', 'file:save-as']) { try { ipcMain.handle(ch, () => ''); } catch (e) {} }

  const win = new BrowserWindow({ show: false, width: 1420, height: 900, backgroundColor: '#f6f5f2', webPreferences: { preload: path.join(__dirname, '..', 'src', 'main', 'preload.js'), contextIsolation: true, sandbox: false } });
  const logs = [];
  win.webContents.on('console-message', (e) => { if (e.level >= 2) logs.push('CONSOLE[' + e.level + '] ' + e.message.slice(0, 250)); });
  await win.loadURL('app://local/index.html');
  await new Promise(r => setTimeout(r, 1500));

  const cases = [
    { file: 'report.pdf', expectKind: 'pdf', wait: 2600, check: `(() => { const c = document.querySelector('#pdf-pages canvas'); return { canvas: !!c, cw: c ? c.width : 0, ch: c ? c.height : 0, tb: document.querySelector('#viewer-toolbar').innerText.replace(/\\n+/g,' | ') }; })()` },
    { file: 'summary.docx', expectKind: 'docx', wait: 3200, check: `(() => { const s = document.querySelector('.docx-scroll'); return { rendered: !!s && s.querySelectorAll('section').length > 0, sections: s ? s.querySelectorAll('section').length : 0, text: s ? s.innerText.replace(/\\s+/g,' ').slice(0, 120) : '', tb: document.querySelector('#viewer-toolbar').innerText.replace(/\\n+/g,' | ') }; })()` },
    { file: 'sales.xlsx', expectKind: 'xlsx', wait: 2200, check: `(() => { const t = document.querySelector('.sheet-table'); return { rows: t ? t.querySelectorAll('tbody tr').length : 0, cols: t ? t.querySelectorAll('thead th').length : 0, tabs: Array.from(document.querySelectorAll('.sheet-tab')).map(x => x.textContent), first: t ? t.querySelector('tbody tr td:nth-child(2)')?.textContent : '', tb: document.querySelector('#viewer-toolbar').innerText.replace(/\\n+/g,' | ') }; })()` },
    { file: 'contacts.csv', expectKind: 'csv', wait: 2000, check: `(() => { const t = document.querySelector('.sheet-table'); return { rows: t ? t.querySelectorAll('tbody tr').length : 0, first: t ? t.querySelector('tbody tr td:nth-child(2)')?.textContent : '', tb: document.querySelector('#viewer-toolbar').innerText.replace(/\\n+/g,' | ') }; })()` },
    { file: 'deck.pptx', expectKind: 'pptx', wait: 2200, check: `(() => ({ slides: document.querySelectorAll('.slide-card').length, firstTitle: document.querySelector('.slide-title')?.textContent, tb: document.querySelector('#viewer-toolbar').innerText.replace(/\\n+/g,' | ') }))()` },
    { file: 'ocean.epub', expectKind: 'epub', wait: 2400, check: `(() => ({ toc: document.querySelectorAll('.epub-toc-item').length, chapterTitle: document.querySelector('#epub-chapter h1')?.textContent, text: (document.querySelector('#epub-chapter')?.innerText || '').replace(/\\s+/g,' ').slice(0, 80), tb: document.querySelector('#viewer-toolbar').innerText.replace(/\\n+/g,' | ') }))()` },
    { file: 'demo.js', expectKind: 'code', wait: 2200, check: `(() => ({ view: !document.querySelector('#view-editor').hidden, isEditor: !!document.querySelector('#md-input'), text: (document.querySelector('#md-input')?.value || '').slice(0, 50), tb: '' }))()` },
    { file: 'data.json', expectKind: 'json', wait: 2000, check: `(() => ({ view: !document.querySelector('#view-editor').hidden, text: (document.querySelector('#md-input')?.value || '').slice(0, 40) }))()` },
    { file: 'page.html', expectKind: 'html', wait: 2000, check: `(() => ({ view: !document.querySelector('#view-editor').hidden, text: (document.querySelector('#md-input')?.value || '').slice(0, 30) }))()` },
    { file: 'logo.svg', expectKind: 'svg', wait: 2400, check: `(() => ({ view: !document.querySelector('#view-viewer').hidden, svg: !!document.querySelector('#viewer-body svg'), tb: document.querySelector('#viewer-toolbar').innerText.replace(/\\n+/g,' | ') }))()` },
    { file: 'minutes.txt', expectKind: 'txt', wait: 2000, check: `(() => ({ view: !document.querySelector('#view-editor').hidden, text: (document.querySelector('#md-input')?.value || '').slice(0, 30) }))()` },
  ];

  for (const c of cases) {
    const p = path.join(FIX, c.file);
    try {
      await win.webContents.executeJavaScript(`window.__mojiOpen(${JSON.stringify(p)})`);
    } catch (e) { console.log('CASE', c.file, 'OPEN_ERR', e.message); continue; }
    await new Promise(r => setTimeout(r, c.wait));
    let res;
    try { res = await win.webContents.executeJavaScript(c.check); } catch (e) { res = { err: e.message.slice(0, 200) }; }
    console.log('CASE', c.file, JSON.stringify(res));
    // 截图（JS 侧截图更可靠）
    try {
      const dataUrl = await win.webContents.executeJavaScript(`(async () => { try { const ib = window.__capture ? await window.__capture() : null; return ib || ''; } catch (e) { return ''; } })()`);
    } catch (e) {}
    try { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(outDir, c.file.replace(/\./g, '_') + '.png'), img.toPNG()); } catch (e) {}
  }
  console.log('LOGS', JSON.stringify(logs.slice(0, 15)));
  console.log('OUTDIR=' + outDir);
  app.exit(0);
});
