/*
 * 冒烟测试：Markdown 语法提示页 + 插入表格行列选择
 * 运行：env -u ELECTRON_RUN_AS_NODE electron test-guide-table.js
 */
const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const { pathToFileURL } = require('url');
const path = require('path');
const fs = require('fs');
const os = require('os');

// 复用主进程逻辑
const { Store } = require(path.join(__dirname, '../src/main/core/store'));
const { describeFile } = require(path.join(__dirname, '../src/main/core/parsers'));
const { markdownToPreviewHtml } = require(path.join(__dirname, '../src/main/core/md2html'));

const RENDERER_DIR = path.join(__dirname, '..', 'src', 'renderer');
app.commandLine.appendSwitch('disable-gpu');
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } },
]);
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moji-gt-'));
const store = new Store(tmpDir);
let win;

app.whenReady().then(async () => {
  protocol.handle('app', (request) => {
    const url = new URL(request.url);
    let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    if (!rel) rel = 'index.html';
    const full = path.normalize(path.join(RENDERER_DIR, rel));
    if (!fs.existsSync(full)) return new Response('Not Found: ' + rel, { status: 404 });
    return net.fetch(pathToFileURL(full).toString());
  });
  ipcMain.handle('app:info', () => ({ version: '1.0.0', sep: path.sep, platform: process.platform }));
  ipcMain.handle('update:check', () => ({ ok: true, current: '1.0.0', latest: '1.0.0', hasUpdate: false, message: '已经是最新版本' }));
  ipcMain.handle('store:all', () => ({ notes: store.data.notes || [], notebooks: store.data.notebooks || [], settings: store.getSettings() }));
  ipcMain.handle('store:set-settings', (e, s) => { store.setSettings(s); return true; });
ipcMain.handle('store:add-note', (e, n) => { store.addNote(n); return n; });
ipcMain.handle('store:update-note', (e, id, patch) => { store.updateNote(id, patch); return { id, ...patch }; });
ipcMain.handle('store:recent', () => []);
  ipcMain.handle('md:render', (e, c) => ({ html: markdownToPreviewHtml(c, { inline: true }) }));
  ipcMain.handle('md:render-doc', (e, c) => ({ html: markdownToPreviewHtml(c, { inline: false }) }));

  win = new BrowserWindow({ width: 1280, height: 800, show: false, webPreferences: { preload: path.join(__dirname, '../src/main/preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false } });
  await win.loadURL('app://local/index.html');
  await wait(1200);

  // 1. 新建笔记进入编辑器
  await win.webContents.executeJavaScript(`document.getElementById('btn-new').click()`);
  await wait(700);
  const view = await win.webContents.executeJavaScript(`({ editor: !document.getElementById('view-editor').hidden, input: document.getElementById('md-input') ? document.getElementById('md-input').value : '', btn: !!document.getElementById('btn-md-guide') })`);
  console.log('STEP1 editor visible:', JSON.stringify(view));

  // 2. 打开语法提示页
  await win.webContents.executeJavaScript(`document.getElementById('btn-md-guide').click()`);
  await wait(400);
  const guide = await win.webContents.executeJavaScript(`(function(){
    var m=document.getElementById('mdguide-modal');
    var items=document.querySelectorAll('#mdguide-list .mg-item');
    var render=document.getElementById('mdguide-render');
    return { open: m && !m.hidden, items: items.length, renderHtml: render ? render.innerHTML.length : 0,
             src: (document.getElementById('mdguide-src')||{}).textContent || '',
             firstTitle: items[0] ? items[0].querySelector('.mg-title').textContent : '' };
  })()`);
  const gOk = guide.open && guide.items >= 10 && guide.renderHtml > 10;
  console.log((gOk ? '[PASS]' : '[FAIL]') + ' 语法提示页:', JSON.stringify(guide));

  // 3. 在提示页里选「表格」看效果预览
  await win.webContents.executeJavaScript(`document.querySelectorAll('#mdguide-list .mg-item')[8].click()`);
  await wait(250);
  const tableItem = await win.webContents.executeJavaScript(`({ title: (document.querySelectorAll('#mdguide-list .mg-item')[8].querySelector('.mg-title')||{}).textContent, src: document.getElementById('mdguide-src').textContent, html: document.getElementById('mdguide-render').innerHTML.slice(0,80) })`);
  console.log((tableItem.src.indexOf('| --- |') >= 0 && tableItem.html.indexOf('<table') >= 0 ? '[PASS]' : '[FAIL]') + ' 提示页表格示例:', JSON.stringify(tableItem).slice(0, 200));

  // 4. 点「插入示例」应写入编辑器
  await win.webContents.executeJavaScript(`document.querySelector('#mdguide-list .mg-insert').click()`);
  await wait(500);
  const afterInsert = await win.webContents.executeJavaScript(`({ modalClosed: document.getElementById('mdguide-modal').hidden, value: document.getElementById('md-input').value.slice(0,120), hasHeading: document.getElementById('md-input').value.indexOf('## 二级标题') >= 0, preview: document.getElementById('md-render').innerHTML.length })`);
  console.log((afterInsert.modalClosed && afterInsert.hasHeading ? '[PASS]' : '[FAIL]') + ' 插入示例到编辑器:', JSON.stringify(afterInsert));

  // 5. 点工具栏「表格」→ 弹窗出现
  await win.webContents.executeJavaScript(`document.querySelector('.tbtn[data-md="table"]').click()`);
  await wait(350);
  const picker = await win.webContents.executeJavaScript(`(function(){
    var m=document.getElementById('table-modal');
    return { open: m && !m.hidden, rows: document.getElementById('tp-rows').value, cols: document.getElementById('tp-cols').value,
             gridRows: document.querySelectorAll('#tp-grid .tp-row-grid').length, cells: document.querySelectorAll('#tp-grid .tp-cell').length,
             tip: document.getElementById('tp-tip').textContent };
  })()`);
  console.log((picker.open && picker.gridRows === 4 && picker.cells === 12 ? '[PASS]' : '[FAIL]') + ' 表格弹窗打开:', JSON.stringify(picker));

  // 6. 改成 5 行 4 列
  await win.webContents.executeJavaScript(`(function(){
    var r=document.getElementById('tp-rows'); r.value='5'; r.dispatchEvent(new Event('input',{bubbles:true}));
    var c=document.getElementById('tp-cols'); c.value='4'; c.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  await wait(200);
  const grid2 = await win.webContents.executeJavaScript(`({ gridRows: document.querySelectorAll('#tp-grid .tp-row-grid').length, cells: document.querySelectorAll('#tp-grid .tp-cell').length, tip: document.getElementById('tp-tip').textContent })`);
  console.log((grid2.gridRows === 6 && grid2.cells === 24 ? '[PASS]' : '[FAIL]') + ' 行列改变后预览更新:', JSON.stringify(grid2));

  // 7. 点加减按钮
  await win.webContents.executeJavaScript(`document.querySelector('[data-step="cols+"]').click()`);
  await wait(150);
  const cPlus = await win.webContents.executeJavaScript(`document.getElementById('tp-cols').value`);
  console.log((cPlus === '5' ? '[PASS]' : '[FAIL]') + ' 列数 +1 按钮:', cPlus);

  // 8. 插入表格
  await win.webContents.executeJavaScript(`document.getElementById('btn-insert-table').click()`);
  await wait(500);
  const afterTable = await win.webContents.executeJavaScript(`(function(){
    var v=document.getElementById('md-input').value; var idx=v.lastIndexOf('| 列 1');
    return { modalClosed: document.getElementById('table-modal').hidden, snippet: v.slice(idx, idx+260), tables: document.getElementById('md-render').querySelectorAll('table').length };
  })()`);
  const tOk = afterTable.modalClosed && afterTable.snippet.indexOf('| 列 5 |') >= 0 && afterTable.tables >= 1;
  console.log((tOk ? '[PASS]' : '[FAIL]') + ' 插入 5 行 5 列表格:', JSON.stringify(afterTable));

  // 9. 截图
  await win.webContents.executeJavaScript(`document.getElementById('btn-md-guide').click()`);
  await wait(500);
  const img1 = await win.webContents.capturePage();
  fs.writeFileSync(path.join(__dirname, 'shots', 'guide-pc-1.png'), img1.toPNG());
  await win.webContents.executeJavaScript(`document.querySelector('[data-close="mdguide-modal"]').click()`);
  await win.webContents.executeJavaScript(`document.querySelector('.tbtn[data-md="table"]').click()`);
  await wait(300);
  const img2 = await win.webContents.capturePage();
  fs.writeFileSync(path.join(__dirname, 'shots', 'table-picker-pc.png'), img2.toPNG());

  app.exit(0);
}).catch(e => { console.error('ERR', e); app.exit(1); });

function wait(ms) { return new Promise(r => setTimeout(r, ms)); }
