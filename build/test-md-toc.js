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
let lastClip = '';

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
  ipcMain.handle('clipboard:read', () => lastClip);
  ipcMain.handle('clipboard:write', (e, t) => { lastClip = String(t == null ? '' : t); return true; });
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

  /* ---------- 1. 目录生成与层级（左侧侧栏） ---------- */
  const toc = await win.webContents.executeJavaScript(`(function(){
    var el = document.getElementById('md-render');
    var body = el.querySelector('.md-body');
    var pane = document.getElementById('md-preview');
    var side = document.getElementById('md-toc-side');
    var scroll = document.getElementById('md-preview-scroll');
    var t = side ? side.querySelector('.md-toc') : null;
    var items = side ? Array.from(side.querySelectorAll('.md-toc-item')) : [];
    var heads = body ? Array.from(body.querySelectorAll('h1,h2,h3')) : [];
    var sr = side.getBoundingClientRect();
    var rr = el.getBoundingClientRect();
    var cr = scroll.getBoundingClientRect();
    var pr = pane.getBoundingClientRect();
    return {
      hasToc: !!t && side.hidden === false,
      inPane: !!t && side.parentElement === pane && side.nextElementSibling === scroll,
      hiddenInRender: el.querySelectorAll('.md-toc').length === 0,
      leftOfContent: sr.right <= rr.left + 1 && Math.abs(sr.top - cr.top) < 2 && Math.abs(sr.height - cr.height) < 2,
      sideW: Math.round(sr.width), sideLeft: Math.round(sr.left - pr.left),
      count: items.length,
      labels: items.map(function(b){ return b.querySelector('.md-toc-label').textContent; }),
      cls: items.map(function(b){ return b.className; }),
      indents: items.map(function(b){ return parseInt(b.style.paddingLeft, 10); }),
      carets: items.map(function(b){ return b.querySelector('.md-toc-caret').textContent; }),
      countText: t ? t.querySelector('.md-toc-count').textContent : '',
      heads: heads.length,
      headCls: heads.map(function(h){ return h.className; }),
      headLevels: heads.map(function(h){ return h.getAttribute('data-level'); }),
      arrow: heads.length ? getComputedStyle(heads[0], '::before').content : ''
    };
  })()`);
  ok('目录生成在预览左侧栏（不在正文上方）', toc.hasToc && toc.inPane && toc.hiddenInRender && toc.leftOfContent && toc.sideLeft <= 1 && toc.sideW >= 150 && toc.sideW <= 220
    && toc.count === 5 && toc.countText === '5 个标题' && toc.heads === 5, { inPane: toc.inPane, hiddenInRender: toc.hiddenInRender, leftOfContent: toc.leftOfContent, sideLeft: toc.sideLeft, sideW: toc.sideW, count: toc.count, countText: toc.countText, heads: toc.heads });
  ok('目录按标题层级缩进，带子标题的项有折叠箭头', toc.labels.join('|') === '第一章 起点|1.1 背景|1.1.1 细节|1.2 目标|第二章 其他'
    && toc.cls[0].includes('lv0') && toc.cls[1].includes('lv1') && toc.cls[2].includes('lv2')
    && toc.indents[0] < toc.indents[1] && toc.indents[1] < toc.indents[2]
    && toc.carets[0] === '▾' && toc.carets[1] === '▾' && toc.carets[2] === '' && toc.carets[3] === '' && toc.carets[4] === ''
    && toc.cls[0].includes('has-child') && toc.cls[1].includes('has-child') && !toc.cls[4].includes('has-child'), { cls: toc.cls, indents: toc.indents, carets: toc.carets });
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
    var side = document.getElementById('md-toc-side');
    var items = side.querySelectorAll('.md-toc-item');
    items[2].click(); // 1.1.1 细节（上级 第一章、1.1 处于折叠）
    var body = el.querySelector('.md-body');
    var hs = body.querySelectorAll('h1,h2,h3');
    var r = hs[2].getBoundingClientRect();
    var pr = document.getElementById('md-preview-scroll').getBoundingClientRect();
    return { collapsed: el.querySelectorAll('.md-collapsed').length, folded: el.querySelectorAll('.md-folded').length,
      top: Math.round(r.top - pr.top), flash: /md-flash/.test(hs[2].className), winH: Math.round(pr.height),
      active: items[2].classList.contains('active') };
  })()`);
  ok('点目录自动展开上级折叠并滚动定位', jump.collapsed === 0 && jump.folded === 0 && jump.flash === true && jump.active === true && jump.top >= -8 && jump.top < jump.winH, jump);

  /* ---------- 5. 再点目录项会展开目标本身 ---------- */
  const jump2 = await win.webContents.executeJavaScript(`(async function(){
    var el = document.getElementById('md-render');
    var side = document.getElementById('md-toc-side');
    var hs = el.querySelectorAll('.md-body h1, .md-body h2, .md-body h3');
    hs[1].click(); // 折叠 1.1 背景
    var before = el.querySelectorAll('.md-collapsed').length;
    // 重查（折叠不改 DOM 结构）
    side.querySelectorAll('.md-toc-item')[1].click();
    await new Promise(function(r){ setTimeout(r, 60); });
    return { before: before, after: el.querySelectorAll('.md-collapsed').length, folded: el.querySelectorAll('.md-folded').length };
  })()`);
  ok('点目录项会展开已折叠的目标标题', jump2.before === 4 && jump2.after === 0 && jump2.folded === 0, jump2);

  /* ---------- 6. 左侧目录栏可整体收起 / 展开 ---------- */
  const tocToggle = await win.webContents.executeJavaScript(`(function(){
    var side = document.getElementById('md-toc-side');
    var scroll = document.getElementById('md-preview-scroll');
    var t = side.querySelector('.md-toc');
    var rail = side.querySelector('.md-toc-rail');
    var w0 = Math.round(side.getBoundingClientRect().width);
    var c0 = Math.round(scroll.getBoundingClientRect().width);
    var d0 = { toc: getComputedStyle(t).display, rail: getComputedStyle(rail).display, railText: rail.textContent };
    side.querySelector('.md-toc-collapse').click();
    var closed = { cls: side.className, w: Math.round(side.getBoundingClientRect().width), cw: Math.round(scroll.getBoundingClientRect().width),
      toc: getComputedStyle(t).display, rail: getComputedStyle(rail).display, railText: rail.textContent, visible: getComputedStyle(side).display !== 'none' && side.offsetWidth > 0 };
    rail.click();
    var opened = { cls: side.className, w: Math.round(side.getBoundingClientRect().width), cw: Math.round(scroll.getBoundingClientRect().width),
      toc: getComputedStyle(t).display, rail: getComputedStyle(rail).display };
    return { w0: w0, c0: c0, d0: d0, closed: closed, opened: opened };
  })()`);
  ok('左侧目录栏可收起为窄条并可再展开', tocToggle.w0 >= 150 && tocToggle.d0.toc !== 'none' && tocToggle.d0.rail === 'none'
    && /collapsed/.test(tocToggle.closed.cls) && tocToggle.closed.w <= 40 && tocToggle.closed.visible && tocToggle.closed.toc === 'none' && tocToggle.closed.rail !== 'none'
    && tocToggle.closed.railText.includes('目录') && tocToggle.closed.cw > tocToggle.c0
    && !/collapsed/.test(tocToggle.opened.cls) && Math.abs(tocToggle.opened.w - tocToggle.w0) <= 1 && tocToggle.opened.toc !== 'none' && tocToggle.opened.rail === 'none', tocToggle);

  /* ---------- 6.5 目录树按层级折叠 / 展开 ---------- */
  const tree = await win.webContents.executeJavaScript(`(function(){
    var side = document.getElementById('md-toc-side');
    var items = Array.from(side.querySelectorAll('.md-toc-item'));
    function vis() { return items.map(function(it){ return getComputedStyle(it).display !== 'none'; }); }
    var v0 = vis();
    var activeBefore = side.querySelectorAll('.md-toc-item.active').length;
    var flashBefore = document.querySelectorAll('#md-render .md-flash').length;
    // 点 1.1 背景 的箭头：收起它的子项 1.1.1 细节
    items[1].querySelector('.md-toc-caret').click();
    var r1 = { vis: vis(), cls: items[1].className, caret: items[1].querySelector('.md-toc-caret').textContent,
      activeSame: side.querySelectorAll('.md-toc-item.active').length === activeBefore,
      flashSame: document.querySelectorAll('#md-render .md-flash').length === flashBefore };
    // 点 第一章 的箭头：收起 1.1、1.1.1、1.2
    items[0].querySelector('.md-toc-caret').click();
    var r2 = { vis: vis(), cls: items[0].className, caret: items[0].querySelector('.md-toc-caret').textContent };
    // 再展开 第一章（1.1 仍保持折叠）、再展开 1.1
    items[0].querySelector('.md-toc-caret').click();
    var r3 = { vis: vis() };
    items[1].querySelector('.md-toc-caret').click();
    var r4 = { vis: vis(), caret: items[1].querySelector('.md-toc-caret').textContent, cls: items[1].className };
    return { v0: v0, r1: r1, r2: r2, r3: r3, r4: r4 };
  })()`);
  ok('点目录项箭头可折叠子标题（点箭头不跳转）', tree.v0.every(Boolean)
    && tree.r1.vis.join(',') === 'true,true,false,true,true' && /md-toc-folded/.test(tree.r1.cls) && tree.r1.caret === '▸' && tree.r1.activeSame === true && tree.r1.flashSame === true, tree.r1);
  ok('折叠一级目录项会收起其下所有子项', tree.r2.vis.join(',') === 'true,false,false,false,true' && /md-toc-folded/.test(tree.r2.cls) && tree.r2.caret === '▸', tree.r2);
  ok('展开上级后仍保留下级自己的折叠状态，再展开恢复全部', tree.r3.vis.join(',') === 'true,true,false,true,true'
    && tree.r4.vis.every(Boolean) && tree.r4.caret === '▾' && !/md-toc-folded/.test(tree.r4.cls), { r3: tree.r3, r4: tree.r4 });

  /* ---------- 7. 编辑重渲染保留折叠状态（正文折叠 + 目录树折叠） ---------- */
  const persist = await win.webContents.executeJavaScript(`(async function(){
    var input = document.getElementById('md-input');
    var el = document.getElementById('md-render');
    var side = document.getElementById('md-toc-side');
    el.querySelectorAll('.md-body h1, .md-body h2, .md-body h3')[1].click(); // 折叠 1.1 背景
    side.querySelectorAll('.md-toc-item')[0].querySelector('.md-toc-caret').click(); // 目录里折叠 第一章
    input.value = input.value.replace('细节内容二', '细节内容二（已修改）');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(function(r){ setTimeout(r, 700); });
    var body = el.querySelector('.md-body');
    var hs = body.querySelectorAll('h1,h2,h3');
    var items = Array.from(side.querySelectorAll('.md-toc-item'));
    var vis = items.map(function(it){ return getComputedStyle(it).display !== 'none'; });
    return { folded: hs[1].classList.contains('md-folded'), collapsed: el.querySelectorAll('.md-collapsed').length,
      text: body.textContent.includes('细节内容二（已修改）'), toc: items.length,
      tocFolded: /md-toc-folded/.test(items[0].className) && items[0].querySelector('.md-toc-caret').textContent === '▸',
      tocVis: vis.join(',') };
  })()`);
  ok('重新渲染保留折叠状态', persist.folded === true && persist.collapsed === 4 && persist.text && persist.toc === 5
    && persist.tocFolded === true && persist.tocVis === 'true,false,false,false,true', persist);

  /* ---------- 8. 单标题 / 无标题边界 ---------- */
  const edge = await win.webContents.executeJavaScript(`(async function(){
    var input = document.getElementById('md-input');
    var el = document.getElementById('md-render');
    var side = document.getElementById('md-toc-side');
    input.value = '## 只有一个标题\\n\\n正文内容。';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(function(r){ setTimeout(r, 600); });
    var one = { toc: side.hidden === false && !!side.querySelector('.md-toc'), sideHidden: side.hidden, heads: el.querySelectorAll('.md-body .md-h').length, foldedOnClick: false };
    el.querySelector('.md-body .md-h').click();
    one.foldedOnClick = el.querySelector('.md-body .md-h').classList.contains('md-folded');
    input.value = '普通段落，没有标题。\\n\\n第二段。';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(function(r){ setTimeout(r, 600); });
    var none = { toc: !!side.querySelector('.md-toc'), sideHidden: side.hidden, heads: el.querySelectorAll('.md-h').length, body: !!el.querySelector('.md-body'), text: el.textContent.includes('普通段落') };
    return { one: one, none: none };
  })()`);
  ok('单标题不生成目录（侧栏隐藏）但仍可折叠', edge.one.toc === false && edge.one.sideHidden === true && edge.one.heads === 1 && edge.one.foldedOnClick === true, edge.one);
  ok('无标题不生成目录且正文完整', edge.none.toc === false && edge.none.sideHidden === true && edge.none.heads === 0 && edge.none.body && edge.none.text, edge.none);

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

  /* ---------- 9.5 代码块：语言标签 + 一键复制 ---------- */
  const CODE_MD = '## 代码块测试\n\n```powershell\nwbtool --op get --path /Activity/Exercise/State\nwbtool --op get --path /Logbook/IsOpen\nwbtool bypassed\n```\n\n```\nplain line 1\nplain line 2\n```\n';
  await win.webContents.executeJavaScript(`(async function(){
    var input = document.getElementById('md-input');
    input.value = ${JSON.stringify(CODE_MD)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(function(r){ setTimeout(r, 700); });
  })()`);
  const codeUI = await win.webContents.executeJavaScript(`(function(){
    var el = document.getElementById('md-render');
    var wraps = Array.from(el.querySelectorAll('.md-body .md-code'));
    var pres = wraps.map(function(w){ return w.querySelector('pre'); });
    var btns = wraps.map(function(w){ return w.querySelector('.md-code-copy'); });
    var bars = wraps.map(function(w){ return w.querySelector('.md-code-bar'); });
    var langs = wraps.map(function(w){ return w.querySelector('.md-code-lang').textContent; });
    var first = wraps[0];
    return {
      count: wraps.length,
      langs: langs,
      barBeforePre: bars.every(function(b){ return b && (b.compareDocumentPosition(b.nextElementSibling) & Node.DOCUMENT_POSITION_FOLLOWING) > 0 && b.nextElementSibling.tagName === 'PRE'; }),
      btnText: btns.map(function(b){ return b && b.textContent; }),
      preReady: pres.every(function(p){ return p && p.dataset.copyReady === '1'; }),
      oldPseudo: pres[0] ? getComputedStyle(pres[0], '::before').content : '',
      btnType: btns[0] ? btns[0].type : '',
      bg: wraps[0] ? getComputedStyle(wraps[0]).backgroundColor : '',
      preTextHasBtn: pres[0] ? /复制/.test(pres[0].textContent) : false,
      btnH: btns[0] ? Math.round(btns[0].getBoundingClientRect().height) : 0
    };
  })()`);
  ok('每个代码块包裹为 .md-code 且带顶部栏与复制按钮', codeUI.count === 2 && codeUI.langs.join(',') === 'powershell,代码' && codeUI.barBeforePre && codeUI.preReady
    && codeUI.btnText.every(t => t === '复制') && codeUI.btnType === 'button' && codeUI.btnH > 0 && codeUI.preTextHasBtn === false, codeUI);

  await win.webContents.executeJavaScript(`(async function(){
    var el = document.getElementById('md-render');
    el.querySelectorAll('.md-code-copy')[0].click();
    await new Promise(function(r){ setTimeout(r, 150); });
  })()`);
  const copy1 = await win.webContents.executeJavaScript(`(function(){
    var el = document.getElementById('md-render');
    var b = el.querySelectorAll('.md-code-copy')[0];
    var pre = el.querySelectorAll('.md-code pre')[0];
    return { text: b.textContent, cls: b.className, hl: pre.querySelector('.hljs-keyword') ? pre.querySelector('.hljs-keyword').textContent : '' };
  })()`);
  const expect1 = 'wbtool --op get --path /Activity/Exercise/State\nwbtool --op get --path /Logbook/IsOpen\nwbtool bypassed';
  ok('点击复制写入原始代码（不含按钮文字、语法高亮标签已还原）', lastClip === expect1 && !/复制/.test(lastClip), { clip: lastClip, expect: expect1 });
  ok('复制后按钮反馈「已复制」', copy1.text === '已复制' && copy1.cls.includes('copied'), copy1);

  await wait(1750);
  const copy1Reset = await win.webContents.executeJavaScript(`(function(){
    var b = document.querySelectorAll('#md-render .md-code-copy')[0];
    return { text: b.textContent, cls: b.className };
  })()`);
  ok('按钮 1.6 秒后恢复为「复制」', copy1Reset.text === '复制' && !/copied/.test(copy1Reset.cls), copy1Reset);

  await win.webContents.executeJavaScript(`(async function(){
    var el = document.getElementById('md-render');
    el.querySelectorAll('.md-code-copy')[1].click();
    await new Promise(function(r){ setTimeout(r, 150); });
  })()`);
  ok('无语言代码块（显示「代码」）同样可复制纯文本', lastClip === 'plain line 1\nplain line 2', { clip: lastClip });

  /* ---------- 9.6 语法提示页示例里的代码块也有复制按钮 ---------- */
  const guideCopy = await win.webContents.executeJavaScript(`(async function(){
    var b = document.getElementById('btn-md-guide');
    if (!b) return { skip: true };
    b.click();
    await new Promise(function(r){ setTimeout(r, 400); });
    var items = document.querySelectorAll('#mdguide-list .mg-item');
    var totalCode = 0, totalBtn = 0;
    for (var i = 0; i < Math.min(items.length, 12); i++) {
      items[i].click();
      await new Promise(function(r){ setTimeout(r, 60); });
      var r = document.getElementById('mdguide-render');
      totalCode += r.querySelectorAll('.md-code').length;
      totalBtn += r.querySelectorAll('.md-code-copy').length;
    }
    var close = document.querySelector('#mdguide-modal [data-close], #mdguide-modal .modal-close');
    if (close) close.click();
    return { skip: false, totalCode: totalCode, totalBtn: totalBtn };
  })()`);
  if (guideCopy.skip) ok('语法提示页示例代码块有复制按钮', true, { skipped: true });
  else ok('语法提示页示例代码块有复制按钮', guideCopy.totalCode >= 1 && guideCopy.totalCode === guideCopy.totalBtn, guideCopy);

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
      // 目录树若处于折叠态则展开，截图展示完整左侧目录
      var foldedToc = document.querySelectorAll('#md-toc-side .md-toc-item.md-toc-folded');
      foldedToc.forEach(function(it){ var c = it.querySelector('.md-toc-caret'); if (c) c.click(); });
    })()`);
    await wait(300);
    // 隐藏窗口下关闭弹窗后 capturePage 可能拿到旧帧，临时显示一次保证截到最新界面
    try { win.showInactive(); } catch (e) {}
    await wait(500);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(shotDir, 'pc-md-toc-fold.png'), img.toPNG());
    // 目录栏收起后的窄条效果图
    await win.webContents.executeJavaScript(`(function(){
      var b = document.querySelector('#md-toc-side .md-toc-collapse');
      if (b) b.click();
    })()`);
    await wait(250);
    const imgCol = await win.webContents.capturePage();
    fs.writeFileSync(path.join(shotDir, 'pc-md-toc-collapsed.png'), imgCol.toPNG());
    // 代码块复制按钮效果图
    await win.webContents.executeJavaScript(`(async function(){
      var input = document.getElementById('md-input');
      input.value = '## 代码块一键复制\\n\\n' +
        '\`\`\`powershell\\n' +
        'wbtool --op get --path /Activity/Exercise/State\\n' +
        'wbtool --op get --path /Logbook/IsOpen\\n' +
        'wbtool --op get --path /Ui/Test/Roamer/Info\\n' +
        'wbtool bypassed\\n' +
        '\`\`\`\\n\\n正文段落说明。';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(function(r){ setTimeout(r, 700); });
      var btn = document.querySelector('#md-render .md-code-copy');
      if (btn) btn.click();
      await new Promise(function(r){ setTimeout(r, 120); });
    })()`);
    await wait(350);
    const img2 = await win.webContents.capturePage();
    fs.writeFileSync(path.join(shotDir, 'pc-code-copy.png'), img2.toPNG());
    try { win.hide(); } catch (e) {}
  } catch (e) { console.log('SHOT_FAIL', e.message); }

  console.log(`\nSUMMARY pass=${pass} fail=${fail}`);
  setTimeout(() => app.exit(fail ? 1 : 0), 200);
}).catch(e => { console.error('FATAL', e); app.exit(1); });
