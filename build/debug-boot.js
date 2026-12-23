const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const path = require('path'); const fs = require('fs'); const { pathToFileURL } = require('url');
const RENDERER_DIR = path.join(__dirname, '..', 'src', 'renderer');
app.commandLine.appendSwitch('disable-gpu');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } }]);
app.whenReady().then(async () => {
  protocol.handle('app', (req) => { const u = new URL(req.url); let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html'; const full = path.normalize(path.join(RENDERER_DIR, rel)); return fs.existsSync(full) ? net.fetch(pathToFileURL(full).toString()) : new Response('NF ' + rel, { status: 404 }); });
  const win = new BrowserWindow({ show: false, webPreferences: { preload: path.join(__dirname, '..', 'src', 'main', 'preload.js'), contextIsolation: true, sandbox: false } });
  win.webContents.on('console-message', (e) => { console.log('CONSOLE[' + e.level + ']', e.message.slice(0, 300)); });
  win.webContents.on('preload-error', (e, p, err) => console.log('PRELOAD_ERROR', p, err.message));
  win.webContents.on('did-fail-load', (e, c, d, u) => console.log('FAIL_LOAD', c, d, u));
  await win.loadURL('app://local/index.html');
  await new Promise(r => setTimeout(r, 2500));
  const r = await win.webContents.executeJavaScript(`(async () => {
    const out = {};
    for (const m of ['vendor/bundle/highlight.js','vendor/bundle/dompurify.js','vendor/bundle/xlsx.js','vendor/bundle/mammoth.js','vendor/bundle/docxpreview.js','vendor/bundle/papaparse.js','vendor/bundle/pdfjs.js','vendor/bundle/jszip.js','vendor/bundle/markdown.js','libs.js']) {
      try { await import('./' + m); out[m] = 'ok'; } catch (e) { out[m] = String(e && (e.stack || e.message || e)); }
    }
    return { out };
  })()`).catch(e => ({ err: String(e) }));
  console.log('RESULT', JSON.stringify(r));
  app.exit(0);
});
