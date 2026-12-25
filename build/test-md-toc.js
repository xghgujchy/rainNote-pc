/*
 * 电脑端 Markdown 预览：目录（大纲）+ 标题折叠 测试
 * 运行：env -u ELECTRON_RUN_AS_NODE node_modules/.bin/electron build/test-md-toc.js
 */
const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const { pathToFileURL } = require('url');
const path = require('path');
const fs = require('fs');
const os = require('os');

const { Store } = require(path.join(__dirname, '../src/main/core/store'));
const { Assets } = require(path.join(__dirname, '../src/main/core/assets'));
const { markdownToPreviewHtml, markdownToHtml } = require(path.join(__dirname, '../src/main/core/md2html'));

const RENDERER_DIR = path.join(__dirname, '..', 'src', 'renderer');
app.commandLine.appendSwitch('disable-gpu');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rain-pctoc-'));
const DOCS_DIR = path.join(tmpDir, 'docs');
const store = new Store(path.join(tmpDir, 'userData'));
const assets = new Assets(DOCS_DIR);
let win;

function wait(ms) { return new Promise(r => setTimeout(r, ms)); }
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) pass++; else fail++;
  console.log((cond ? '[PASS] ' : '[FAIL] ') + name + (extra !== undefined ? ': ' + JSON.stringify(extra) : ''));
}

const SAMPLE = `# 第一章 起点

开场白一。

## 1.1 背景

背景内容甲。

### 1.1.1 细节

细节内容一。

细节内容二。

## 1.2 目标

目标内容。

# 第二章 其他

其他内容。
`;

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } },
  { scheme: 'rain-asset', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } },
]);

app.whenReady().then(async () => {
  protocol.handle('app', (request) => {
    const url = new URL(request.url);
    let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    if (!rel) rel = 'index.html';
    const full = path.normalize(path.join(RENDERER_DIR, rel));
    if (!fs.existsSync(full)) return new Response('Not Found: ' + rel, { status: 404 });
    return net.fetch(pathToFileURL(full).toString());
  });
  protocol.handle('rain-asset', (request) => {
    const url = new URL(request.url);
    let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const h = url.hostname || '';
    if (h && h !== 'assets') rel = h + '/' + rel;
    else if (h === 'assets') rel = 'assets/' + rel;
    const full = path.normalize(path.join(DOCS_DIR, rel));
    if (!full.startsWith(path.normalize(DOCS_DIR + path.sep))) return new Response('Forbidden', { status: 403 });
    if (!fs.existsSync(full)) return new Response('Not Found', { status: 404 });
    return net.fetch(pathToFileURL(full).toString());
  });

  ipcMain.handle('app:info', () => ({ version: '1.2.3', sep: path.sep, platform: process.platform }));
  ipcMain.handle('update:check', () => ({ ok: true, current: '1.2.3', latest: '1.2.3', hasUpdate: false, message: '已经是最新版本' }));
  ipcMain.handle('store:all', () => ({ notes: store.get('notes'), notebooks: store.get('notebooks'), settings: store.getSettings() }));
  ipcMain.handle('store:add-note', (e, n) => store.addNote(n));
  ipcMain.handle('store:update-note', (e, id, patch) => store.updateNote(id, patch));
  ipcMain.handle('store:delete-note', (e, id) => store.deleteNote(id));
  ipcMain.handle('store:set-settings', (e, s) => { store.setSettings(s); return true; });
  ipcMain.handle('store:recent', () => []);
  ipcMain.handle('store:add-notebook', (e, name) => store.addNotebook(name));
  ipcMain.handle('store:rename-notebook', (e, id, name) => store.renameNotebook(id, name));
  ipcMain.handle('store:delete-notebook', (e, id) => store.deleteNotebook(id));
  ipcMain.handle('store:add-section', (e, nb, name) => store.addSection(nb, name));
  ipcMain.handle('store:rename-section', (e, nb, sec, name) => store.renameSection(nb, sec, name));
  ipcMain.handle('store:delete-section', (e, nb, sec) => store.deleteSection(nb, sec));
  ipcMain.handle('store:move-note', (e, noteId, nb, sec) => store.moveNote(noteId, nb, sec));
  ipcMain.handle('assets:pick-images', () => []);
  ipcMain.handle('assets:import-file', (e, p) => { try { return assets.importFile(p); } catch (err) { return { error: err.message }; } });
  ipcMain.handle('assets:save-data-url', (e, { dataUrl, name }) => { try { return assets.saveDataUrl(dataUrl, name); } catch (err) { return { error: err.message }; } });
  ipcMain.handle('assets:gc', () => assets.gc(store.get('notes').map(n => n.content || '')));
  ipcMain.handle('assets:count', () => assets.count());
  ipcMain.handle('md:render', (e, c) => ({ html: markdownToPreviewHtml(c || '') }));
  ipcMain.handle('md:render-doc', (e, c, t) => ({ html: markdownToHtml(c || '', { title: t || '', inline: false }) }));
  ipcMain.handle('dialog:message', async () => 1);
  ipcMain.handle('clipboard:read', () => '');
  ipcMain.handle('clipboard:write', () => true);
  ipcMain.handle('file:save-as', async () => ({ ok: false }));
  ipcMain.handle('file:open-dialog', async () => ({ canceled: true }));
  ipcMain.handle('file:export', async () => ({ ok: false }));

  win = new BrowserWindow({ width: 1360, height: 860, show: false, webPreferences: { preload: path.join(__dirname, '../src/main/preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false } });
  const logs = [];
  win.webContents.on('console-message', (e, lvl, msg) => { if (lvl >= 2) logs.push(msg); });
  await win.loadURL('app://local/index.html');
  await wait(1500);

  // 新建 Markdown 笔记并输入含多个标题的示例
  await win.webContents.executeJavaScript(`(async function(){
    document.querySelector('#btn-new').click();
    await new Promise(function(r){ setTimeout(r, 400); });
    var input = document.getElementById('md-input');
    input.value = ${JSON.stringify(SAMPLE)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(function(r){ setTimeout(r, 800); });
  })()`);

  /* ---------- 1. 目录生成与层级 ---------- */
  const toc = await win.webContents.executeJavaScript(`(function(){
    var el = document.getElementById('md-render');
    var body = el.querySelector('.md-body');
    var t = el.querySelector('.md-toc');
    var items = t ? Array.from(t.querySelectorAll('.md-toc-item')) : [];
    var heads = body ? Array.from(body.querySelectorAll('h1,h2,h3')) : [];
    return {
      hasToc: !!t, firstIsToc: !!t && el.firstElementChild === t,
      beforeBody: !!t && !!body && (t.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING) > 0,
      count: items.length, labels: items.map(function(b){ return b.textContent; }),
      cls: items.map(function(b){ return b.className; }),
      countText: t ? t.querySelector('.md-toc-count').textContent : '',
      heads: heads.length,
      headCls: heads.map(function(h){ return h.className; }),
      headLevels: heads.map(function(h){ return h.getAttribute('data-level'); }),
      arrow: heads.length ? getComputedStyle(heads[0], '::before').content : ''
    };
  })()`);
  ok('目录生成且位于正文前（5 个标题）', toc.hasToc && toc.firstIsToc && toc.beforeBody && toc.count === 5 && toc.countText === '5 个标题' && toc.heads === 5, { count: toc.count, countText: toc.countText, heads: toc.heads });
  ok('目录按标题层级缩进', toc.labels[0] === '第一章 起点' && toc.labels[1] === '1.1 背景' && toc.labels[2] === '1.1.1 细节' && toc.cls[0].includes('lv0') && toc.cls[1].includes('lv1') && toc.cls[2].includes('lv2'), toc.cls);
  ok('标题带折叠标记与 ▾ 箭头', toc.headCls.every(c => c.includes('md-h')) && toc.headLevels.join(',') === '1,2,3,2,1' && toc.arrow.includes('▾'), { cls: toc.headCls, levels: toc.headLevels, arrow: toc.arrow });

  /* ---------- 2. 折叠二级标题 ---------- */
  const fold2 = await win.webContents.executeJavaScript(`(function(){
    var el = document.getElementById('md-render');
    var body = el.querySelector('.md-body');
    var hs = body.querySelectorAll('h1,h2,h3');
    hs[1].click(); // 1.1 背景
    var hidden = Array.from(body.children).filter(function(c){ return c.classList.contains('md-collapsed'); });
    var folded = body.querySelectorAll('.md-folded').length;
    return { folded: folded, hidden: hidden.length, hiddenTags: hidden.map(function(c){ return c.tagName; }),
      arrow: getComputedStyle(hs[1], '::before').content,
      vis: Array.from(body.children).filter(function(c){ return !c.classList.contains('md-collapsed'); }).map(function(c){ return (c.textContent || '').slice(0, 12); }) };
  })()`);
  ok('折叠二级标题会隐藏其下三级标题与段落', fold2.folded === 1 && fold2.hidden === 4 && fold2.arrow.includes('▸')
    && fold2.vis.some(t => t.includes('开场白一')) && fold2.vis.some(t => t.includes('目标内容')) && !fold2.vis.some(t => t.includes('细节内容')), fold2);

  /* ---------- 3. 折叠一级标题会收起所有下级 ---------- */
  const fold1 = await win.webContents.executeJavaScript(`(function(){
    var el = document.getElementById('md-render');
    var body = el.querySelector('.md-body');
    var hs = body.querySelectorAll('h1,h2,h3');
    hs[0].click(); // 第一章 起点
    var hidden = Array.from(body.children).filter(function(c){ return c.classList.contains('md-collapsed'); });
    var vis = Array.from(body.children).filter(function(c){ return !c.classList.contains('md-collapsed'); }).map(function(c){ return (c.textContent || '').slice(0, 12); });
    return { hidden: hidden.length, vis: vis };
  })()`);
  ok('折叠一级标题连同子标题一起收起', fold1.hidden === 8 && fold1.vis.length === 3
    && fold1.vis[0].includes('第一章 起点') && fold1.vis[1].includes('第二章 其他') && fold1.vis[2].includes('其他内容'), fold1);

  /* ---------- 4. 点目录跳转：自动展开上级并定位 ---------- */
  const jump = await win.webContents.executeJavaScript(`(function(){
    var el = document.getElementById('md-render');
    var items = el.querySelectorAll('.md-toc-item');
    items[2].click(); // 1.1.1 细节（上级 第一章、1.1 处于折叠）
    var body = el.querySelector('.md-body');
    var hs = body.querySelectorAll('h1,h2,h3');
    var r = hs[2].getBoundingClientRect();
    var pr = document.getElementById('md-preview').getBoundingClientRect();
    return { collapsed: el.querySelectorAll('.md-collapsed').length, folded: el.querySelectorAll('.md-folded').length,
      top: Math.round(r.top - pr.top), flash: /md-flash/.test(hs[2].className), winH: Math.round(pr.height) };
  })()`);
  ok('点目录自动展开上级折叠并滚动定位', jump.collapsed === 0 && jump.folded === 0 && jump.flash === true && jump.top >= -8 && jump.top < jump.winH, jump);

  /* ---------- 5. 再点目录项会展开目标本身 ---------- */
  const jump2 = await win.webContents.executeJavaScript(`(async function(){
    var el = document.getElementById('md-render');
    var hs = el.querySelectorAll('.md-body h1, .md-body h2, .md-body h3');
    hs[1].click(); // 折叠 1.1 背景
    var before = el.querySelectorAll('.md-collapsed').length;
    // 重查（折叠不改 DOM 结构）
    el.querySelectorAll('.md-toc-item')[1].click();
    await new Promise(function(r){ setTimeout(r, 60); });
    return { before: before, after: el.querySelectorAll('.md-collapsed').length, folded: el.querySelectorAll('.md-folded').length };
  })()`);
  ok('点目录项会展开已折叠的目标标题', jump2.before === 4 && jump2.after === 0 && jump2.folded === 0, jump2);

  /* ---------- 6. 目录可收起 / 展开 ---------- */
  const tocToggle = await win.webContents.executeJavaScript(`(function(){
    var el = document.getElementById('md-render');
    var t = el.querySelector('.md-toc');
    var head = t.querySelector('.md-toc-head');
    var list = t.querySelector('.md-toc-list');
    var d0 = getComputedStyle(list).display;
    head.click();
    var closed = { open: t.getAttribute('data-open'), display: getComputedStyle(list).display, ico: t.querySelector('.md-toc-ico').textContent, aria: head.getAttribute('aria-expanded') };
    head.click();
    var opened = { open: t.getAttribute('data-open'), display: getComputedStyle(list).display, ico: t.querySelector('.md-toc-ico').textContent, aria: head.getAttribute('aria-expanded') };
    return { d0: d0, closed: closed, opened: opened };
  })()`);
  ok('目录标题可收起与展开', tocToggle.d0 !== 'none' && tocToggle.closed.open === '0' && tocToggle.closed.display === 'none' && tocToggle.closed.ico === '▸' && tocToggle.closed.aria === 'false'
    && tocToggle.opened.open === '1' && tocToggle.opened.display !== 'none' && tocToggle.opened.ico === '▾' && tocToggle.opened.aria === 'true', tocToggle);

  /* ---------- 7. 编辑重渲染保留折叠状态 ---------- */
  const persist = await win.webContents.executeJavaScript(`(async function(){
    var input = document.getElementById('md-input');
    var el = document.getElementById('md-render');
    el.querySelectorAll('.md-body h1, .md-body h2, .md-body h3')[1].click(); // 折叠 1.1 背景
    input.value = input.value.replace('细节内容二', '细节内容二（已修改）');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(function(r){ setTimeout(r, 700); });
    var body = el.querySelector('.md-body');
    var hs = body.querySelectorAll('h1,h2,h3');
    return { folded: hs[1].classList.contains('md-folded'), collapsed: el.querySelectorAll('.md-collapsed').length,
      text: body.textContent.includes('细节内容二（已修改）'), toc: el.querySelectorAll('.md-toc-item').length };
  })()`);
  ok('重新渲染保留折叠状态', persist.folded === true && persist.collapsed === 4 && persist.text && persist.toc === 5, persist);

  /* ---------- 8. 单标题 / 无标题边界 ---------- */
  const edge = await win.webContents.executeJavaScript(`(async function(){
    var input = document.getElementById('md-input');
    var el = document.getElementById('md-render');
    input.value = '## 只有一个标题\\n\\n正文内容。';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(function(r){ setTimeout(r, 600); });
    var one = { toc: !!el.querySelector('.md-toc'), heads: el.querySelectorAll('.md-body .md-h').length, foldedOnClick: false };
    el.querySelector('.md-body .md-h').click();
    one.foldedOnClick = el.querySelector('.md-body .md-h').classList.contains('md-folded');
    input.value = '普通段落，没有标题。\\n\\n第二段。';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(function(r){ setTimeout(r, 600); });
    var none = { toc: !!el.querySelector('.md-toc'), heads: el.querySelectorAll('.md-h').length, body: !!el.querySelector('.md-body'), text: el.textContent.includes('普通段落') };
    return { one: one, none: none };
  })()`);
  ok('单标题不生成目录但仍可折叠', edge.one.toc === false && edge.one.heads === 1 && edge.one.foldedOnClick === true, edge.one);
  ok('无标题不生成目录且正文完整', edge.none.toc === false && edge.none.heads === 0 && edge.none.body && edge.none.text, edge.none);

  /* ---------- 9. 语法提示页示例不插目录（保持示例干净） ---------- */
  const guide = await win.webContents.executeJavaScript(`(async function(){
    var b = document.getElementById('btn-md-guide');
    if (!b) return { skip: true };
    b.click();
    await new Promise(function(r){ setTimeout(r, 400); });
    var items = document.querySelectorAll('#mdguide-list .mg-item');
    var has = 0, toc = 0;
    for (var i = 0; i < Math.min(items.length, 8); i++) {
      items[i].click();
      await new Promise(function(r){ setTimeout(r, 80); });
      var r = document.getElementById('mdguide-render');
      if (r.innerHTML.length > 0) has++;
      if (r.querySelector('.md-toc')) toc++;
    }
    var close = document.querySelector('#mdguide-modal [data-close], #mdguide-modal .modal-close');
    if (close) close.click();
    return { skip: false, items: items.length, has: has, toc: toc };
  })()`);
  if (guide.skip) ok('语法提示页示例不插目录', true, { skipped: true });
  else ok('语法提示页示例不插目录（保持示例干净）', guide.has >= 1 && guide.toc === 0, guide);

  /* ---------- 10. 无控制台错误 ---------- */
  const real = logs.filter(l => !/Electron Security Warning/.test(l));
  ok('无控制台错误', real.length === 0, real.slice(0, 5));

  /* ---------- 11. 截图（目录 + 折叠效果） ---------- */
  try {
    const shotDir = path.join(__dirname, 'shots');
    if (!fs.existsSync(shotDir)) fs.mkdirSync(shotDir, { recursive: true });
    await win.webContents.executeJavaScript(`(async function(){
      var gm = document.getElementById('mdguide-modal');
      if (gm) { gm.hidden = true; }
      var input = document.getElementById('md-input');
      input.blur();
      if (window.getSelection) { try { window.getSelection().removeAllRanges(); } catch (e) {} }
      input.value = ${JSON.stringify(SAMPLE)};
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(function(r){ setTimeout(r, 700); });
      var hs = document.querySelectorAll('#md-render .md-body h1, #md-render .md-body h2, #md-render .md-body h3');
      // 之前步骤折叠过「1.1 背景」，重渲染后保持折叠；若被展开则重新折叠用于截图
      if (hs[1] && !hs[1].classList.contains('md-folded')) hs[1].click();
    })()`);
    await wait(300);
    // 隐藏窗口下关闭弹窗后 capturePage 可能拿到旧帧，临时显示一次保证截到最新界面
    try { win.showInactive(); } catch (e) {}
    await wait(500);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(shotDir, 'pc-md-toc-fold.png'), img.toPNG());
    try { win.hide(); } catch (e) {}
  } catch (e) { console.log('SHOT_FAIL', e.message); }

  console.log(`\nSUMMARY pass=${pass} fail=${fail}`);
  setTimeout(() => app.exit(fail ? 1 : 0), 200);
}).catch(e => { console.error('FATAL', e); app.exit(1); });
