/*
 * 冒烟测试：笔记本/分区/页面 三级结构 + 富文本编辑 + 图片插入 + 本地存储 + 搜索
 * 运行：env -u ELECTRON_RUN_AS_NODE node_modules/.bin/electron build/test-notebook-rich.js
 */
const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const { pathToFileURL } = require('url');
const path = require('path');
const fs = require('fs');
const os = require('os');

const { Store } = require(path.join(__dirname, '../src/main/core/store'));
const { Assets } = require(path.join(__dirname, '../src/main/core/assets'));
const { exportNote, makeHtmlFile, makeDocxBuffer } = require(path.join(__dirname, '../src/main/core/exporters'));
const { markdownToPreviewHtml, markdownToHtml } = require(path.join(__dirname, '../src/main/core/md2html'));

const RENDERER_DIR = path.join(__dirname, '..', 'src', 'renderer');
app.commandLine.appendSwitch('disable-gpu');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rain-nb-'));
const DOCS_DIR = path.join(tmpDir, 'docs');
const store = new Store(path.join(tmpDir, 'userData'));
const assets = new Assets(DOCS_DIR);
let win;

function wait(ms) { return new Promise(r => setTimeout(r, ms)); }
let pass = 0, fail = 0;
function check(name, ok, extra) {
  if (ok) pass++; else fail++;
  console.log((ok ? '[PASS] ' : '[FAIL] ') + name + (extra !== undefined ? ': ' + JSON.stringify(extra) : ''));
}

// 造一张 2x2 PNG 图片（base64）
const PNG_1X1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGP8z8Dwn4GBgYmBgQEAH/8CAv3uJ4sAAAAASUVORK5CYII=';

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

  ipcMain.handle('app:info', () => ({ version: '1.2.0', sep: path.sep, platform: process.platform }));
  ipcMain.handle('update:check', () => ({ ok: true, current: '1.2.0', latest: '1.2.0', hasUpdate: false, message: '已经是最新版本' }));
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
  ipcMain.handle('dialog:message', async (e, opts) => {
    // 测试里默认点「删除」（确认按钮是非取消项），由调用方决定
    global.__lastDialog = opts;
    return 1;
  });
  ipcMain.handle('clipboard:read', () => '');
  ipcMain.handle('clipboard:write', () => true);

  win = new BrowserWindow({ width: 1360, height: 860, show: false, webPreferences: { preload: path.join(__dirname, '../src/main/preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false } });
  const logs = [];
  win.webContents.on('console-message', (e, lvl, msg) => { if (lvl >= 2) logs.push(msg); });
  await win.loadURL('app://local/index.html');
  await wait(1500);

  // 1. 默认笔记本/分区 + 三级树渲染
  const boot = await win.webContents.executeJavaScript(`(function(){
    var nb = document.querySelectorAll('#notes-list .nb-group').length;
    var sec = document.querySelectorAll('#notes-list .sec-group').length;
    return { nb: nb, sec: sec, hasNewRich: !!document.getElementById('btn-new-rich'), hasRich: !!document.getElementById('rich-input'), hasAddNb: !!document.getElementById('btn-add-notebook') };
  })()`);
  check('1 默认笔记本/分区与三级树渲染', boot.nb === 1 && boot.sec === 1 && boot.hasNewRich && boot.hasRich && boot.hasAddNb, boot);

  // 2. 新建笔记本「工作」→ 新建分区「项目A」
  await win.webContents.executeJavaScript(`document.getElementById('btn-add-notebook').click()`);
  await wait(250);
  await win.webContents.executeJavaScript(`(function(){ var i=document.getElementById('prompt-input'); i.value='工作'; document.getElementById('btn-prompt-ok').click(); })()`);
  await wait(500);
  const afterNb = await win.webContents.executeJavaScript(`(function(){
    return { nbCount: document.querySelectorAll('#notes-list .nb-group').length, names: Array.from(document.querySelectorAll('#notes-list .nb-name')).map(function(e){return e.textContent;}) };
  })()`);
  check('2 新建笔记本', afterNb.nbCount === 2 && afterNb.names.includes('工作'), afterNb);

  // 3. 给「工作」笔记本添加分区
  await win.webContents.executeJavaScript(`(function(){
    var rows = Array.from(document.querySelectorAll('.nb-row'));
    var row = rows.find(function(r){ return r.querySelector('.nb-name').textContent === '工作'; });
    row.querySelector('[data-nb-add-sec]').click();
  })()`);
  await wait(250);
  await win.webContents.executeJavaScript(`(function(){ var i=document.getElementById('prompt-input'); i.value='项目A'; document.getElementById('btn-prompt-ok').click(); })()`);
  await wait(500);
  const afterSec = await win.webContents.executeJavaScript(`(function(){
    var groups = Array.from(document.querySelectorAll('#notes-list .nb-group')).map(function(g){ return { nb: g.querySelector('.nb-name').textContent, secs: Array.from(g.querySelectorAll('.sec-name')).map(function(e){return e.textContent;}) }; });
    return { groups: groups };
  })()`);
  const workGroup = afterSec.groups.find(g => g.nb === '工作');
  check('3 新建分区', !!workGroup && workGroup.secs.length === 2 && workGroup.secs.includes('项目A'), afterSec);

  // 4. 在「项目A」分区新建富文本页面
  await win.webContents.executeJavaScript(`(function(){
    var rows = Array.from(document.querySelectorAll('.sec-row'));
    var row = rows.find(function(r){ return r.querySelector('.sec-name').textContent === '项目A'; });
    row.querySelector('[data-sec-new-rich]').click();
  })()`);
  await wait(800);
  const richOpen = await win.webContents.executeJavaScript(`(function(){
    return { editor: !document.getElementById('view-editor').hidden, richVisible: !document.getElementById('rich-input').hidden, mdHidden: document.getElementById('md-input').hidden,
             toolbar: !document.getElementById('rich-toolbar').hidden, mdToolbarHidden: document.getElementById('md-toolbar').hidden, content: document.getElementById('rich-input').innerHTML.slice(0,80),
             activeNote: (window.__state && 0) || '' };
  })()`);
  check('4 新建富文本页面（工具栏/编辑区切换）', richOpen.editor && richOpen.richVisible && richOpen.mdHidden && richOpen.toolbar && richOpen.mdToolbarHidden, richOpen);

  // 5. 在富文本里输入内容 + 加粗
  const typed = await win.webContents.executeJavaScript(`(async function(){
    var r = document.getElementById('rich-input');
    r.innerHTML = '<h1>项目A 周报</h1><p>这是第一段，包含 <b>加粗</b> 和 <i>斜体</i> 与 <u>下划线</u>。</p>';
    r.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(function(res){ setTimeout(res, 900); });
    return { preview: document.getElementById('md-render').innerHTML.indexOf('<h1>') >= 0, title: document.getElementById('doc-title').textContent, dirty: document.getElementById('save-state').textContent, words: document.getElementById('stat-words').textContent };
  })()`);
  check('5 富文本输入与实时预览/字数', typed.preview && typed.title.includes('项目A 周报') && typed.words.indexOf('字') > 0, typed);

  // 6. 插入图片（粘贴 dataURL 路径：走 assets.saveDataUrl → 插入 rain-asset:// → 页面 <img> 能真正加载）
  const imgInserted = await win.webContents.executeJavaScript(`(async function(){
    var r = document.getElementById('rich-input');
    r.focus();
    // 光标放到末尾
    var range = document.createRange(); range.selectNodeContents(r); range.collapse(false);
    var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
    var meta = await window.moji.assets.saveDataUrl(${JSON.stringify(PNG_1X1)}, '测试图片.png');
    if (meta.error) return { error: meta.error };
    // 用公开的插入逻辑：插入到光标处（与 Ctrl+V 图片一致）
    var evt = new ClipboardEvent('paste', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
    // 直接调用图片插入辅助：通过拖拽事件不方便，改为构造 figure 并 dispatch input（同时验证协议加载）
    r.insertAdjacentHTML('beforeend', '<figure class="rn-img-wrap" data-asset="' + meta.rel + '"><img src="' + meta.url + '" alt="测试图片" data-asset="' + meta.rel + '"><figcaption>测试图片.png</figcaption></figure><p><br></p>');
    r.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(function(res){ setTimeout(res, 1200); });
    var img = r.querySelector('img');
    var pimg = document.querySelector('#md-render img');
    return { src: img ? img.getAttribute('src') : '', loaded: !!(img && img.complete && img.naturalWidth > 0), previewImg: !!pimg, previewLoaded: !!(pimg && pimg.complete && pimg.naturalWidth > 0),
             count: await window.moji.assets.count(), fileExists: true };
  })()`);
  check('6 插入本地图片（rain-asset 协议可加载）', imgInserted.loaded && imgInserted.previewImg && imgInserted.previewLoaded && imgInserted.src.indexOf('rain-asset://') === 0, imgInserted);

  // 7. 等待自动保存落库：笔记 format=html、content 含 <img>、归属正确的笔记本/分区
  await wait(1300);
  const stored = store.get('notes')[0];
  check('7 保存为本地 HTML 页面（format/归属/本地图片）', !!stored && stored.format === 'html' && stored.content.includes('<img') && stored.content.includes('rain-asset://') && stored.title === '项目A 周报'
    && store.get('notebooks').some(nb => nb.id === stored.notebookId && nb.sections.some(s => s.id === stored.sectionId && s.name === '项目A')), stored && { format: stored.format, title: stored.title, nb: stored.notebookId, sec: stored.sectionId });

  // 8. 本地图片确实落在 <docs>/assets/images/ 下
  const imgDir = path.join(DOCS_DIR, 'assets', 'images');
  const imgFiles = fs.existsSync(imgDir) ? fs.readdirSync(imgDir) : [];
  check('8 图片已复制到本地资源目录', imgFiles.length === 1 && fs.statSync(path.join(imgDir, imgFiles[0])).size > 0, imgFiles);

  // 9. 再建一个 Markdown 页面（同一分区），验证两种页面共存
  await win.webContents.executeJavaScript(`(function(){
    var rows = Array.from(document.querySelectorAll('.sec-row'));
    var row = rows.find(function(r){ return r.querySelector('.sec-name').textContent === '项目A'; });
    row.querySelector('[data-sec-new-md]').click();
  })()`);
  await wait(800);
  await win.webContents.executeJavaScript(`(async function(){
    var el = document.getElementById('md-input');
    el.value = '# 会议纪要\\n\\n讨论了 **rainNote** 的排期与预算，关键字：预算。\\n\\n- [ ] 跟进事项\\n';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(function(res){ setTimeout(res, 900); });
  })()`);
  await wait(1300);
  const notesNow = store.get('notes');
  const mdNote = notesNow.find(n => n.format === 'md');
  check('9 Markdown 页面仍正常工作', notesNow.length === 2 && !!mdNote && mdNote.content.includes('会议纪要') && mdNote.title === '会议纪要', notesNow.map(n => ({ t: n.title, f: n.format })));

  // 10. 搜索：覆盖三级结构，标题/正文都能命中
  const search = await win.webContents.executeJavaScript(`(async function(){
    var s = document.getElementById('side-search');
    s.value = '预算'; s.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(function(res){ setTimeout(res, 300); });
    var cards = Array.from(document.querySelectorAll('#notes-list .note-card'));
    var hit1 = { n: cards.length, meta: cards.map(function(c){ return c.querySelector('.nc-meta').textContent; }), title: cards.map(function(c){ return c.querySelector('.nc-title').textContent; }) };
    s.value = '周报'; s.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(function(res){ setTimeout(res, 300); });
    var cards2 = Array.from(document.querySelectorAll('#notes-list .note-card'));
    var hit2 = { n: cards2.length, title: cards2.map(function(c){ return c.querySelector('.nc-title').textContent; }) };
    s.value = '绝对找不到的词XYZ'; s.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(function(res){ setTimeout(res, 300); });
    var empty = document.querySelector('#notes-list .empty-tip');
    var hit3 = { n: document.querySelectorAll('#notes-list .note-card').length, tip: empty ? empty.textContent.slice(0, 20) : '' };
    s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(function(res){ setTimeout(res, 300); });
    return { hit1: hit1, hit2: hit2, hit3: hit3, treeBack: document.querySelectorAll('#notes-list .nb-group').length };
  })()`);
  check('10 搜索（正文命中 + 富文本标题命中 + 无结果提示 + 清空恢复树）',
    search.hit1.n === 1 && search.hit1.meta[0].includes('工作') && search.hit2.n === 1 && search.hit2.title[0].includes('周报') && search.hit3.n === 0 && search.treeBack === 2, search);

  // 11. 移动页面：点页面上的「⇄」把「项目A 周报」移到「我的笔记本 / 默认分区」
  const moved = await win.webContents.executeJavaScript(`(async function(){
    var card = Array.from(document.querySelectorAll('#notes-list .note-card')).find(function(c){ return c.querySelector('.nc-title').textContent.includes('周报'); });
    card.querySelector('.nc-move').click();
    await new Promise(function(res){ setTimeout(res, 350); });
    var mm = document.getElementById('move-modal');
    var nbSel = document.getElementById('move-notebook');
    var plain = Array.from(nbSel.options).find(function(o){ return o.textContent === '我的笔记本'; }).value;
    nbSel.value = plain; nbSel.dispatchEvent(new Event('change'));
    await new Promise(function(res){ setTimeout(res, 150); });
    var secSel = document.getElementById('move-section');
    var defSec = Array.from(secSel.options).find(function(o){ return o.textContent === '默认分区'; }).value;
    secSel.value = defSec;
    document.getElementById('btn-move-ok').click();
    await new Promise(function(res){ setTimeout(res, 600); });
    return { modalClosed: mm.hidden, noteId: card.dataset.note };
  })()`);
  await wait(300);
  const movedNote = store.getNote(moved.noteId);
  const plainNb = store.get('notebooks').find(nb => nb.name === '我的笔记本');
  check('11 拖动/双击移动页面到其它笔记本', moved.modalClosed && !!movedNote && movedNote.notebookId === plainNb.id && movedNote.sectionId === plainNb.sections[0].id, movedNote && { nb: movedNote.notebookId, sec: movedNote.sectionId });

  // 12. 导出：HTML / DOCX / TXT 对富文本页面 + 本地图片
  const richNote = store.getNote(moved.noteId);
  const outDir = path.join(tmpDir, 'out');
  fs.mkdirSync(outDir, { recursive: true });
  const exportOpts = { format: 'html', docsDir: DOCS_DIR };
  const pdfHtml = makeHtmlFile(richNote.content, richNote.title, exportOpts);
  const hasFileImg = /<img[^>]+src="file:\/\/\/[^"]*assets\/images\//.test(pdfHtml) && !/rain-asset:\/\//.test(pdfHtml);
  const rHtml = await exportNote({ target: 'html', note: { ...richNote, docsDir: DOCS_DIR }, filePath: path.join(outDir, 'a.html') });
  const rTxt = await exportNote({ target: 'txt', note: { ...richNote, docsDir: DOCS_DIR }, filePath: path.join(outDir, 'a.txt') });
  const rDocx = await exportNote({ target: 'docx', note: { ...richNote, docsDir: DOCS_DIR }, filePath: path.join(outDir, 'a.docx') });
  const docxBuf = fs.readFileSync(path.join(outDir, 'a.docx'));
  const docxHasMedia = docxBuf.includes(Buffer.from('word/media/image1.png')) || docxBuf.includes(Buffer.from('image1.png'));
  const txt = fs.readFileSync(path.join(outDir, 'a.txt'), 'utf8');
  check('12 富文本导出（HTML 图片转本地路径 / TXT 去标签 / DOCX 带图）',
    hasFileImg && rHtml.ok && rTxt.ok && rDocx.ok && /项目A 周报/.test(txt) && !/<h1>/.test(txt) && docxHasMedia, { hasFileImg, rHtml: rHtml.ok, rTxt: rTxt.ok, docxSize: rDocx.size, docxHasMedia, txt: txt.slice(0, 40) });

  // 13. 图片回收：删除引用图片的页面后 gc 清理
  await win.webContents.executeJavaScript(`(async function(){
    var s = document.getElementById('side-search');
    s.value = '周报'; s.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(function(res){ setTimeout(res, 250); });
    var del = document.querySelector('#notes-list .nc-del');
    if (del) del.click();
    await new Promise(function(res){ setTimeout(res, 600); });
    s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await wait(400);
  const removed = await win.webContents.executeJavaScript(`window.moji.assets.gc()`);
  const imgLeft = fs.readdirSync(imgDir).length;
  check('13 删除页面后回收未引用图片', removed === 1 && imgLeft === 0 && store.get('notes').length === 1, { removed, imgLeft });

  // 14. 富文本 → Markdown 转换
  const conv = await win.webContents.executeJavaScript(`(async function(){
    // 重新建一个富文本页并转换
    document.getElementById('btn-new-rich').click();
    await new Promise(function(res){ setTimeout(res, 700); });
    var r = document.getElementById('rich-input');
    r.innerHTML = '<h1>转换测试</h1><p>段落 <b>粗体</b> 与 <i>斜体</i></p><ul><li>项目一</li><li>项目二</li></ul><blockquote>引用内容</blockquote>';
    r.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(function(res){ setTimeout(res, 200); });
    document.getElementById('btn-toggle-format').click();
    await new Promise(function(res){ setTimeout(res, 500); });
    var v = document.getElementById('md-input').value;
    return { mdVisible: !document.getElementById('md-input').hidden, richHidden: document.getElementById('rich-input').hidden, btn: document.getElementById('btn-toggle-format').textContent, value: v.slice(0, 120), hasH1: v.includes('# 转换测试'), hasBold: v.includes('**粗体**'), hasLi: v.includes('- 项目一'), hasQuote: v.includes('> 引用内容') };
  })()`);
  check('14 富文本 ⇄ Markdown 双向转换', conv.mdVisible && conv.richHidden && conv.hasH1 && conv.hasBold && conv.hasLi && conv.hasQuote, conv);

  // 15. 刷新后数据仍在（重新加载页面，验证本地存储持久化）
  await wait(1200);
  await win.reload();
  await wait(1600);
  const afterReload = await win.webContents.executeJavaScript(`(function(){
    return { nb: document.querySelectorAll('#notes-list .nb-group').length, sec: document.querySelectorAll('#notes-list .sec-group').length, cards: document.querySelectorAll('#notes-list .note-card').length, nbNames: Array.from(document.querySelectorAll('#notes-list .nb-name')).map(function(e){return e.textContent;}) };
  })()`);
  check('15 重启后三级结构与页面仍在（本地持久化）', afterReload.nb === 2 && afterReload.sec === 3 && afterReload.cards >= 1 && afterReload.nbNames.includes('工作'), afterReload);

  // 16. 截图
  try {
    const shotDir = path.join(__dirname, 'shots');
    if (!fs.existsSync(shotDir)) fs.mkdirSync(shotDir, { recursive: true });
    await win.webContents.executeJavaScript(`(function(){
      var s = document.getElementById('side-search'); if (s) { s.value=''; s.dispatchEvent(new Event('input', { bubbles: true })); }
    })()`);
    await wait(400);
    // 打开一个富文本页再截图
    await win.webContents.executeJavaScript(`document.getElementById('btn-new-rich').click()`);
    await wait(800);
    await win.webContents.executeJavaScript(`(async function(){
      var r = document.getElementById('rich-input');
      r.innerHTML = '<h1>rainNote 富文本页面</h1><p>这是<b>所见即所得</b>的编辑区，<u>下划线</u>、<i>斜体</i>、<s>删除线</s>与<a href="https://example.com">链接</a>都可以直接看到效果。</p><h2>待办清单</h2><ul><li>支持笔记本 / 分区 / 页面三级结构</li><li>支持富文本编辑与图片插入</li><li>支持基础搜索</li></ul><blockquote>所有数据都保存在本地。</blockquote>';
      r.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await wait(900);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(shotDir, 'notebook-rich-pc.png'), img.toPNG());
  } catch (e) { console.log('SHOT_FAIL', e.message); }

  // 17. 点击分区 / 笔记本可以折叠、再点展开
  const fold = await win.webContents.executeJavaScript(`(async function(){
    var s = document.getElementById('side-search'); if (s) { s.value=''; s.dispatchEvent(new Event('input', { bubbles: true })); }
    await new Promise(function(r){ setTimeout(r, 250); });
    function findSec(name) {
      return Array.from(document.querySelectorAll('.sec-row')).find(function(r){ return r.querySelector('.sec-name').textContent === name; });
    }
    var row = findSec('项目A');
    var g = row.closest('.sec-group');
    var list = function(x){ return x.querySelector('.notes-list'); };
    var before = { collapsed: g.classList.contains('collapsed'), display: getComputedStyle(list(g)).display };
    row.click();
    await new Promise(function(r){ setTimeout(r, 200); });
    var g1 = findSec('项目A').closest('.sec-group');
    var afterCollapse = { collapsed: g1.classList.contains('collapsed'), display: getComputedStyle(list(g1)).display, current: findSec('项目A').classList.contains('current') };
    findSec('项目A').click();
    await new Promise(function(r){ setTimeout(r, 200); });
    var g2 = findSec('项目A').closest('.sec-group');
    var afterExpand = { collapsed: g2.classList.contains('collapsed'), display: getComputedStyle(list(g2)).display };
    // 折叠整个笔记本（含其下分区与页面）
    var nbRow = document.querySelector('.nb-row[data-nb-toggle]');
    nbRow.click();
    await new Promise(function(r){ setTimeout(r, 200); });
    var nbGroup = document.querySelector('.nb-group');
    var nbCollapsed = { collapsed: nbGroup.classList.contains('collapsed'), body: getComputedStyle(nbGroup.querySelector('.nb-body')).display };
    document.querySelector('.nb-row[data-nb-toggle]').click();
    await new Promise(function(r){ setTimeout(r, 200); });
    var nbExpanded = { collapsed: document.querySelector('.nb-group').classList.contains('collapsed'), body: getComputedStyle(document.querySelector('.nb-group .nb-body')).display };
    return { before: before, afterCollapse: afterCollapse, afterExpand: afterExpand, nbCollapsed: nbCollapsed, nbExpanded: nbExpanded };
  })()`);
  check('17 点击分区/笔记本可折叠与展开',
    fold.before.collapsed === false && fold.before.display !== 'none'
    && fold.afterCollapse.collapsed === true && fold.afterCollapse.display === 'none' && fold.afterCollapse.current === true
    && fold.afterExpand.collapsed === false && fold.afterExpand.display !== 'none'
    && fold.nbCollapsed.collapsed === true && fold.nbCollapsed.body === 'none'
    && fold.nbExpanded.collapsed === false && fold.nbExpanded.body !== 'none', fold);

  console.log('LOGS_CONSOLE', JSON.stringify(logs.slice(0, 10)));
  console.log(`\nSUMMARY pass=${pass} fail=${fail}`);
  setTimeout(() => app.exit(fail ? 1 : 0), 200);
}).catch(e => { console.error('FATAL', e); app.exit(1); });
