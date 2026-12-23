/* 单独截取 Markdown 语法提示页（电脑端） */
const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const { pathToFileURL } = require('url');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { Store } = require('../src/main/core/store');
const { markdownToPreviewHtml } = require('../src/main/core/md2html');

const RENDERER_DIR = path.join(__dirname, '..', 'src', 'renderer');
app.commandLine.appendSwitch('disable-gpu');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } }]);
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moji-gs-'));
const store = new Store(tmpDir);
const wait = (ms) => new Promise(r => setTimeout(r, ms));

app.whenReady().then(async () => {
  protocol.handle('app', (request) => {
    const url = new URL(request.url);
    let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
    const full = path.normalize(path.join(RENDERER_DIR, rel));
    if (!fs.existsSync(full)) return new Response('nf', { status: 404 });
    return net.fetch(pathToFileURL(full).toString());
  });
  ipcMain.handle('app:info', () => ({ version: '1.0.0', sep: path.sep, platform: process.platform }));
  ipcMain.handle('store:all', () => ({ notes: store.data.notes || [], notebooks: store.data.notebooks || [], settings: store.getSettings() }));
  ipcMain.handle('store:set-settings', (e, s) => { store.setSettings(s); return true; });
  ipcMain.handle('store:add-note', (e, n) => { store.addNote(n); return n; });
  ipcMain.handle('store:update-note', (e, id, patch) => { store.updateNote(id, patch); return { id, ...patch }; });
  ipcMain.handle('md:render', (e, c) => ({ html: markdownToPreviewHtml(c || '', { inline: true }) }));
  ipcMain.handle('md:render-doc', (e, c) => ({ html: markdownToPreviewHtml(c || '', { inline: false }) }));

  const win = new BrowserWindow({ width: 1400, height: 900, show: false, webPreferences: { preload: path.join(__dirname, '../src/main/preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false } });
  await win.loadURL('app://local/index.html');
  await wait(1500);
  await win.webContents.executeJavaScript(`document.getElementById('btn-new').click()`);
  await wait(800);
  win.webContents.on('console-message', (e, lvl, msg) => console.log('[console]', msg));
  const r = await win.webContents.executeJavaScript(`(function(){ try { document.getElementById('btn-md-guide').click(); var m=document.getElementById('mdguide-modal'); return {hidden:m.hidden, items:document.querySelectorAll('#mdguide-list .mg-item').length, hasFn: typeof document.getElementById('btn-md-guide').onclick}; } catch(e){ return 'ERR:'+e.message; } })()`);
  console.log('after click:', JSON.stringify(r));
  await wait(500);
  // 再点一次第 1 项，触发重绘，避免 show:false 窗口首帧未刷新的问题
  await win.webContents.executeJavaScript(`document.querySelectorAll('#mdguide-list .mg-item')[0].click()`);
  await wait(900);
  const s1 = await win.webContents.capturePage();
  fs.writeFileSync(path.join(__dirname, 'shots', 'guide-pc.png'), s1.toPNG());
  // 再选「表格」项
  await win.webContents.executeJavaScript(`document.querySelectorAll('#mdguide-list .mg-item')[8].click()`);
  await wait(500);
  const s2 = await win.webContents.capturePage();
  fs.writeFileSync(path.join(__dirname, 'shots', 'guide-pc-table.png'), s2.toPNG());
  console.log('done');
  app.exit(0);
}).catch(e => { console.error(e); app.exit(1); });
