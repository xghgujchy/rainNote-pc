const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const path = require('path'); const fs = require('fs'); const os = require('os'); const { pathToFileURL } = require('url');
const RENDERER_DIR = path.join(__dirname, '..', 'src', 'renderer');
const outDir = path.join(os.tmpdir(), 'moji-ui-shots');
app.commandLine.appendSwitch('disable-gpu');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } }]);
app.whenReady().then(async () => {
  protocol.handle('app', (req) => { const u = new URL(req.url); let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html'; const full = path.normalize(path.join(RENDERER_DIR, rel)); return fs.existsSync(full) ? net.fetch(pathToFileURL(full).toString()) : new Response('NF', { status: 404 }); });
  const { describeFile } = require('../src/main/core/parsers.js');
  const { kindOf, labelOf, KIND_META } = require('../src/main/core/filetypes.js');
  let notes = [];
  ipcMain.handle('app:info', () => ({ version: '1.0.0', platform: process.platform, sep: path.sep }));
  ipcMain.handle('store:all', () => ({ notes, notebooks: [], settings: {} }));
  ipcMain.handle('store:add-note', (e, n) => { notes.unshift(n); return n; });
  ipcMain.handle('store:update-note', (e, id, p) => ({ id, ...p }));
  ipcMain.handle('store:set-settings', () => true);
  ipcMain.handle('file:read', async (e, p) => { const st = fs.statSync(p); const ext = path.extname(p).slice(1).toLowerCase(); const meta = { path: p, name: path.basename(p), dir: path.dirname(p), ext, kind: kindOf(p), label: labelOf(p), size: st.size, sizeText: '123 KB', mtime: st.mtimeMs, editable: true, url: pathToFileURL(p).toString() }; const data = await describeFile(p); return { meta, data }; });
  for (const ch of ['file:open-external','file:show-in-folder','file:open-dialog','file:list-dir','clipboard:write','clipboard:read','dialog:message']) { try { ipcMain.handle(ch, () => ''); } catch (e) {} }

  const win = new BrowserWindow({ show: false, width: 1400, height: 900, backgroundColor: '#f6f5f2', webPreferences: { preload: path.join(__dirname, '..', 'src', 'main', 'preload.js'), contextIsolation: true, sandbox: false } });
  win.webContents.on('console-message', (e) => { if (e.level >= 2) console.log('CONSOLE', e.message.slice(0, 300)); });
  await win.loadURL('app://local/index.html');
  await new Promise(r => setTimeout(r, 1500));
  // 生成一份正常的多段 PDF
  const { makeHtmlFile } = require('../src/main/core/exporters.js');
  const md = '# 产品需求文档\n\n## 背景\n\n越来越多用户希望在同一个工具中完成**笔记记录**与**文档阅读**。\n\n## 目标\n\n- 支持 Markdown 笔记\n- 支持常见文档格式预览\n- 一键导出 Word / PDF\n\n> 预计 12 月完成第一版。\n\n| 模块 | 状态 |\n| --- | --- |\n| 编辑 | 完成 |\n| 阅读 | 完成 |\n';
  const html = makeHtmlFile(md, '产品需求文档');
  const tmp = path.join(outDir, 'pd2.html'); fs.writeFileSync(tmp, html);
  const pw = new BrowserWindow({ show: false, width: 900, height: 1200, webPreferences: { sandbox: true } });
  await pw.loadFile(tmp); await new Promise(r => setTimeout(r, 1200));
  const pdf = await pw.webContents.printToPDF({ printBackground: true, pageSize: 'A4' }); pw.destroy();
  fs.writeFileSync(path.join(outDir, 'sample2.pdf'), pdf);
  console.log('PDF created', pdf.length);

  await win.webContents.executeJavaScript(`window.__mojiOpen(${JSON.stringify(path.join(outDir, 'sample2.pdf'))})`);
  await new Promise(r => setTimeout(r, 3000));
  const r = await win.webContents.executeJavaScript(`(async () => {
    try {
      const c = document.querySelector('#pdf-pages canvas');
      if (!c) return { err: 'no canvas', body: document.querySelector('#viewer-body').innerHTML.slice(0, 300) };
      return { ok: true, w: c.width, h: c.height, url: c.toDataURL('image/png'), tb: document.querySelector('#viewer-toolbar').innerText.replace(/\\n/g, ' | ') };
    } catch (e) { return { err: String(e && e.stack || e) }; }
  })()`);
  if (r.err) console.log('ERR', r.err);
  else { fs.writeFileSync(path.join(outDir, 'pdf-viewer-canvas.png'), Buffer.from(r.url.split(',')[1], 'base64')); console.log('CANVAS', r.w, r.h, '| toolbar:', r.tb); }
  app.exit(0);
});
