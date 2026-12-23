/*
 * 渲染层测试：设置弹窗 + 软件更新界面流程（mock 更新后端）
 * 运行：env -u ELECTRON_RUN_AS_NODE electron test-settings-update.js
 */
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

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rainnote-upd-'));
const store = new Store(tmpDir);
const wait = (ms) => new Promise(r => setTimeout(r, ms));
let updateMode = 'has-update';
let downloaded = null;
let installed = null;

app.whenReady().then(async () => {
  protocol.handle('app', (request) => {
    const url = new URL(request.url);
    let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
    const full = path.normalize(path.join(RENDERER_DIR, rel));
    if (!fs.existsSync(full)) return new Response('nf', { status: 404 });
    return net.fetch(pathToFileURL(full).toString());
  });
  ipcMain.handle('app:info', () => ({ version: '1.0.0', platform: process.platform, sep: path.sep, userData: tmpDir }));
  ipcMain.handle('store:all', () => ({ notes: store.data.notes || [], notebooks: [], settings: store.getSettings() }));
  ipcMain.handle('store:set-settings', (e, s) => { store.setSettings(s); return true; });
  ipcMain.handle('store:add-note', (e, n) => store.addNote(n));
  ipcMain.handle('store:update-note', (e, id, patch) => store.updateNote(id, patch));
  ipcMain.handle('md:render', (e, c) => ({ html: markdownToPreviewHtml(c || '', { inline: true }) }));
  ipcMain.handle('md:render-doc', (e, c) => ({ html: markdownToPreviewHtml(c || '', { inline: false }) }));

  let progressListener = null;
  ipcMain.handle('update:check', () => {
    return { ok: true, current: '1.0.0', latest: 'v1.1.0', hasUpdate: true, notes: '修复问题\n新增软件更新', htmlUrl: 'https://github.com/xghgujchy/rainNote-pc/releases', asset: { name: 'rainNote-app-v1.1.0.zip', size: 2048, url: 'https://example.com/x.zip' } };
  });
  ipcMain.handle('update:download', async (e, opts) => {
    downloaded = opts;
    // 模拟下载进度
    for (const p of [30, 60, 100]) {
      win.webContents.send('update:progress', { phase: 'download', got: p * 1024 * 20, total: 2048000 });
      await new Promise(r => setTimeout(r, 120));
    }
    win.webContents.send('update:progress', { phase: 'extract', got: 2048000, total: 2048000 });
    return { ok: true, stageDir: path.join(tmpDir, 'stage'), version: 'v1.1.0' };
  });
  ipcMain.handle('update:install', (e, opts) => { installed = opts; return { ok: true }; });
  ipcMain.handle('update:open-release', () => true);
  ipcMain.handle('update:restart', () => true);

  const win = new BrowserWindow({ width: 1360, height: 880, show: false, webPreferences: { preload: path.join(__dirname, '../src/main/preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false } });
  await win.loadURL('app://local/index.html');
  await wait(1500);

  const results = [];
  const check = (name, ok, detail) => { results.push({ name, ok }); console.log((ok ? '[PASS] ' : '[FAIL] ') + name + (detail !== undefined ? ': ' + JSON.stringify(detail).slice(0, 220) : '')); };

  // 1. 齿轮按钮存在并可打开设置弹窗
  const opened = await win.webContents.executeJavaScript(`(function(){ var b=document.getElementById('btn-settings'); if(!b) return {err:'no btn'}; b.click(); var m=document.getElementById('settings-modal'); return { open: m && !m.hidden, cur: (document.getElementById('upd-current')||{}).textContent, hasCheck: !!document.getElementById('btn-check-update'), hasAuto: !!document.getElementById('set-auto-update') }; })()`);
  check('设置弹窗打开', opened.open && opened.hasCheck && opened.hasAuto, opened);

  // 2. 点击「检查更新」
  await win.webContents.executeJavaScript(`document.getElementById('btn-check-update').click()`);
  await wait(600);
  const afterCheck = await win.webContents.executeJavaScript(`(function(){ var s=document.getElementById('upd-status'); var b=document.getElementById('upd-badge'); var a=document.getElementById('upd-actions'); return { status: s.textContent, badge: b.hidden ? '' : b.textContent, actionsHidden: a.hidden, doBtnHidden: document.getElementById('btn-do-update').hidden, gearDot: document.getElementById('btn-settings').classList.contains('has-update'), notes: document.getElementById('upd-notes').textContent.slice(0,40) }; })()`);
  check('检查更新：提示有新版本', /新版本\s*v1\.1\.0/.test(afterCheck.status) && afterCheck.badge.indexOf('v1.1.0') >= 0 && afterCheck.actionsHidden === false && afterCheck.doBtnHidden === false, afterCheck);
  check('设置按钮出现红点', afterCheck.gearDot === true);

  // 截图：检查到新版本
  await wait(200);
  fs.writeFileSync(path.join(__dirname, 'shots', 'settings-update-pc.png'), (await win.webContents.capturePage()).toPNG());

  // 3. 点击「立即更新」→ 下载并展示进度
  await win.webContents.executeJavaScript(`document.getElementById('btn-do-update').click()`);
  await wait(250);
  const mid = await win.webContents.executeJavaScript(`({ progressHidden: document.getElementById('upd-progress').hidden, status: document.getElementById('upd-status').textContent })`);
  check('下载中显示进度条', mid.progressHidden === false, mid);
  await wait(1300);
  const afterDl = await win.webContents.executeJavaScript(`({ btn: document.getElementById('btn-do-update').textContent, status: document.getElementById('upd-status').textContent, progressHidden: document.getElementById('upd-progress').hidden })`);
  check('下载完成 → 按钮变「安装并重启」', /安装并重启/.test(afterDl.btn) && /下载/.test(afterDl.status), afterDl);
  fs.writeFileSync(path.join(__dirname, 'shots', 'settings-update-ready-pc.png'), (await win.webContents.capturePage()).toPNG());

  // 4. 点击「安装并重启」→ 调 update:install
  await win.webContents.executeJavaScript(`document.getElementById('btn-do-update').click()`);
  await wait(300);
  check('安装动作携带更新目录', !!installed && !!installed.stageDir, installed || {});
  check('下载动作携带 asset', !!downloaded && downloaded.asset && downloaded.asset.name === 'rainNote-app-v1.1.0.zip', downloaded || {});

  // 5. 自动检查开关写入设置
  await win.webContents.executeJavaScript(`(function(){ var a=document.getElementById('set-auto-update'); a.checked=false; a.dispatchEvent(new Event('change')); })()`);
  await wait(200);
  check('自动检查开关写入设置', store.getSettings().autoCheckUpdate === false, store.getSettings());

  const failed = results.filter(r => !r.ok).length;
  console.log('\n' + (failed ? 'FAILED: ' + failed : 'ALL ' + results.length + ' PASS'));
  app.exit(failed ? 1 : 0);
}).catch(e => { console.error(e); app.exit(1); });
