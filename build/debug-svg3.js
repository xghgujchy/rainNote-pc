const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const path = require('path'); const fs = require('fs'); const os = require('os'); const { pathToFileURL } = require('url');
const RENDERER_DIR = path.join(__dirname, '..', 'src', 'renderer'); const FIX = path.join(__dirname, 'fixtures');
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
  ipcMain.handle('file:read', async (e, p) => { const st = fs.statSync(p); const ext = path.extname(p).slice(1).toLowerCase(); const k = kindOf(p); const meta = { path: p, name: path.basename(p), dir: path.dirname(p), ext, kind: k, label: labelOf(p), size: st.size, sizeText: 'x', mtime: st.mtimeMs, editable: isEditable(p), url: pathToFileURL(p).toString() }; const data = await describeFile(p); return { meta, data }; });
  for (const ch of ['file:open-external','file:show-in-folder','clipboard:write','clipboard:read','dialog:message','md:render']) { try { ipcMain.handle(ch, () => ''); } catch (e) {} }
  const win = new BrowserWindow({ show: false, webPreferences: { preload: path.join(__dirname, '..', 'src', 'main', 'preload.js'), contextIsolation: true, sandbox: false } });
  await win.loadURL('app://local/index.html'); await new Promise(r => setTimeout(r, 1000));
  const r = await win.webContents.executeJavaScript(`(async () => {
    const raw = await window.moji.file.read(${JSON.stringify(path.join(FIX, 'logo.svg'))});
    const out = { kind: raw.meta.kind, textLen: (raw.data.text||'').length, head: (raw.data.text||'').slice(0, 80) };
    // 直接在页面里测 DOMParser
    const doc = new DOMParser().parseFromString(raw.data.text, 'image/svg+xml');
    out.root = doc.documentElement.nodeName; out.err = !!doc.querySelector('parsererror');
    out.rootHtml = doc.documentElement.outerHTML ? doc.documentElement.outerHTML.slice(0, 120) : '';
    return out;
  })()`);
  console.log('RESULT', JSON.stringify(r));
  app.exit(0);
});
