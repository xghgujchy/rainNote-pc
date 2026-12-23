const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const path = require('path'); const fs = require('fs'); const os = require('os'); const { pathToFileURL } = require('url');
const RENDERER_DIR = path.join(__dirname, '..', 'src', 'renderer');
const FIX = path.join(__dirname, 'fixtures');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } }]);
app.whenReady().then(async () => {
  protocol.handle('app', (req) => { const u = new URL(req.url); let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html'; const full = path.normalize(path.join(RENDERER_DIR, rel)); return fs.existsSync(full) ? net.fetch(pathToFileURL(full).toString()) : new Response('NF', { status: 404 }); });
  const { describeFile } = require('../src/main/core/parsers.js'); const { kindOf, labelOf, isEditable } = require('../src/main/core/filetypes.js');
  let notes = [];
  ipcMain.handle('app:info', () => ({ version: '1.0.0', sep: path.sep }));
  ipcMain.handle('store:all', () => ({ notes, notebooks: [], settings: {} }));
  ipcMain.handle('store:add-note', (e, n) => { notes.unshift(n); return n; });
  ipcMain.handle('store:update-note', (e, id, p) => ({ id, ...p }));
  ipcMain.handle('store:set-settings', () => true);
  ipcMain.handle('file:read', async (e, p) => { const st = fs.statSync(p); const ext = path.extname(p).slice(1).toLowerCase(); const k = kindOf(p); const meta = { path: p, name: path.basename(p), dir: path.dirname(p), ext, kind: k, label: labelOf(p), size: st.size, sizeText: (st.size/1024).toFixed(1)+' KB', mtime: st.mtimeMs, editable: isEditable(p), url: pathToFileURL(p).toString() }; const data = await describeFile(p); return { meta, data }; });
  for (const ch of ['file:open-external','file:show-in-folder','file:open-dialog','clipboard:write','clipboard:read','dialog:message','file:write','file:save-as','md:render']) { try { ipcMain.handle(ch, () => ''); } catch (e) {} }
  const win = new BrowserWindow({ show: false, width: 1400, height: 900, webPreferences: { preload: path.join(__dirname, '..', 'src', 'main', 'preload.js'), contextIsolation: true, sandbox: false } });
  win.webContents.on('console-message', (e) => { if (e.level >= 2) console.log('CONSOLE', e.message.slice(0, 500)); });
  await win.loadURL('app://local/index.html'); await new Promise(r => setTimeout(r, 1200));
  await win.webContents.executeJavaScript(`window.__mojiOpen(${JSON.stringify(path.join(FIX, 'logo.svg'))})`);
  await new Promise(r => setTimeout(r, 2500));
  const r = await win.webContents.executeJavaScript(`(() => { const b = document.querySelector('#viewer-body'); return { html: b.innerHTML.slice(0, 600), hasSvg: !!b.querySelector('svg'), hasImg: !!b.querySelector('img'), tb: document.querySelector('#viewer-toolbar').innerText.replace(/\\n+/g,' | ') }; })()`);
  console.log('RESULT', JSON.stringify(r));
  app.exit(0);
});
