const { app, BrowserWindow, protocol, net } = require('electron');
const path = require('path'); const fs = require('fs'); const os = require('os'); const { pathToFileURL } = require('url');
const RENDERER_DIR = path.join(__dirname, '..', 'src', 'renderer');
const outDir = path.join(os.tmpdir(), 'moji-ui-shots');
app.commandLine.appendSwitch('disable-gpu');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } }]);
app.whenReady().then(async () => {
  protocol.handle('app', (req) => { const u = new URL(req.url); let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html'; const full = path.normalize(path.join(RENDERER_DIR, rel)); return fs.existsSync(full) ? net.fetch(pathToFileURL(full).toString()) : new Response('NF', { status: 404 }); });
  const win = new BrowserWindow({ show: false, width: 900, height: 1200, webPreferences: { sandbox: false, offscreen: true } });
  win.webContents.on('console-message', (e) => { if (e.level >= 2) console.log('CONSOLE', e.message.slice(0, 200)); });
  await win.loadURL('app://local/index.html');
  await new Promise(r => setTimeout(r, 1200));
  const pdfB64 = fs.readFileSync(path.join(outDir, 'sample.pdf')).toString('base64');
  const res = await win.webContents.executeJavaScript(`(async () => {
    try {
      const libs = await import('./libs.js');
      const pdfjs = libs.libs.pdfjsLib;
      const bin = atob(${JSON.stringify(pdfB64)}); const u8 = new Uint8Array(bin.length); for (let i=0;i<bin.length;i++) u8[i]=bin.charCodeAt(i);
      const doc = await pdfjs.getDocument({ data: u8 }).promise;
      const page = await doc.getPage(1);
      const vp = page.getViewport({ scale: 1.2 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
      const ctx = canvas.getContext('2d');
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      return { w: canvas.width, h: canvas.height, url: canvas.toDataURL('image/png'), dpr: devicePixelRatio, vp: {w: vp.width, h: vp.height, rot: vp.rotation} };
    } catch (e) { return { err: String(e && e.stack || e) }; }
  })()`);
  if (res.err) console.log('ERR', res.err);
  else { fs.writeFileSync(path.join(outDir, 'pdf-canvas.png'), Buffer.from(res.url.split(',')[1], 'base64')); console.log('DONE', res.w, res.h, res.dpr, res.vp); }
  app.exit(0);
});
