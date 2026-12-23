const { app, BrowserWindow, protocol, net } = require('electron');
const path = require('path'); const fs = require('fs'); const os = require('os'); const { pathToFileURL } = require('url');
const RENDERER_DIR = path.join(__dirname, '..', 'src', 'renderer');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } }]);
app.whenReady().then(async () => {
  protocol.handle('app', (req) => { const u = new URL(req.url); let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html'; const full = path.normalize(path.join(RENDERER_DIR, rel)); return fs.existsSync(full) ? net.fetch(pathToFileURL(full).toString()) : new Response('NF', { status: 404 }); });
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: false, contextIsolation: false, nodeIntegration: true } });
  win.webContents.on('console-message', (e) => { if (e.level >= 2) console.log('CONSOLE', e.message.slice(0, 400)); });
  await win.loadURL('app://local/index.html'); await new Promise(r => setTimeout(r, 1000));
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160" viewBox="0 0 320 160"><rect width="320" height="160" rx="16" fill="#2563eb"/><text x="160" y="90" font-size="26" fill="#fff" text-anchor="middle" font-family="Arial">MoJi Notes</text></svg>';
  const r = await win.webContents.executeJavaScript(`(async () => {
    const out = {};
    try {
      const doc = new DOMParser().parseFromString(${JSON.stringify(svg)}, 'image/svg+xml');
      out.rootTag = doc.documentElement.tagName;
      out.hasParserError = !!doc.querySelector('parsererror');
      out.text = doc.documentElement.textContent && doc.documentElement.textContent.slice(0, 40);
      const ser = new XMLSerializer().serializeToString(doc.documentElement);
      out.serLen = ser.length; out.serHead = ser.slice(0, 120);
    } catch (e) { out.err = String(e); }
    return out;
  })()`);
  console.log('RESULT', JSON.stringify(r));
  app.exit(0);
});
