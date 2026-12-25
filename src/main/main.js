'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, protocol, net, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { pathToFileURL } = require('url');
const { Store, makeId } = require('./core/store');
const { Assets } = require('./core/assets');
const { describeFile, fmtSize } = require('./core/parsers');
const { exportNote, safeName, makeHtmlFile, makeDocxBuffer } = require('./core/exporters');
const { docxToPrintHtml, pdfToDocx } = require('./core/convert');
const { kindOf, labelOf, isEditable, DIALOG_FILTERS, EXPORT_TARGETS, KIND_META } = require('./core/filetypes');
const { markdownToPreviewHtml, markdownToHtml } = require('./core/md2html');
const updater = require('./updater');

const isDev = !app.isPackaged;
let mainWindow = null;
let store = null;
let assets = null;
let printWin = null;

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } },
  { scheme: 'rain-asset', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } },
]);

const RENDERER_DIR = path.join(__dirname, '..', 'renderer');
/** 本地资源目录（插入的图片等），与 library.json 同放在 userData 下 */
const DOCS_DIR = path.join(app.getPath('userData'), 'docs');

function createWindow() {
  const settings = store.getSettings();
  const bounds = settings.windowBounds || { width: 1400, height: 900 };
  mainWindow = new BrowserWindow({
    ...bounds,
    minWidth: 1024,
    minHeight: 640,
    title: 'rainNote',
    backgroundColor: '#f7f6f3',
    show: false,
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      webSecurity: true,
    },
  });
  if (settings.windowMaximized) mainWindow.maximize();
  mainWindow.once('ready-to-show', () => { mainWindow.show(); });
  mainWindow.loadURL('app://local/index.html');
  if (isDev && process.argv.includes('--dev')) mainWindow.webContents.openDevTools({ mode: 'detach' });

  const saveBounds = () => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized()) return;
    const b = mainWindow.getNormalBounds();
    store.setSettings({ windowBounds: { x: b.x, y: b.y, width: b.width, height: b.height }, windowMaximized: mainWindow.isMaximized() });
  };
  mainWindow.on('resize', debounce(saveBounds, 500));
  mainWindow.on('move', debounce(saveBounds, 500));
  mainWindow.on('maximize', saveBounds);
  mainWindow.on('unmaximize', saveBounds);
  mainWindow.on('closed', () => { mainWindow = null; });

  // 外部链接用系统浏览器打开
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('app://local/')) { e.preventDefault(); if (/^https?:/i.test(url)) shell.openExternal(url); }
  });
}

function debounce(fn, ms) {
  let t = null;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

function buildMenu() {
  const template = [
    {
      label: '文件(&F)',
      submenu: [
        { label: '新建 Markdown 笔记', accelerator: 'CmdOrCtrl+N', click: () => send('menu:new-note', { kind: 'md' }) },
        { label: '新建空白笔记', accelerator: 'CmdOrCtrl+Shift+N', click: () => send('menu:new-note', { kind: 'blank' }) },
        { type: 'separator' },
        { label: '打开文件…', accelerator: 'CmdOrCtrl+O', click: () => send('menu:open-file') },
        { label: '打开文件夹…', accelerator: 'CmdOrCtrl+Shift+O', click: () => send('menu:open-folder') },
        { type: 'separator' },
        { label: '保存', accelerator: 'CmdOrCtrl+S', click: () => send('menu:save') },
        { label: '另存为…', accelerator: 'CmdOrCtrl+Shift+S', click: () => send('menu:save-as') },
        { type: 'separator' },
        { label: '退出', role: 'quit' },
      ],
    },
    {
      label: '编辑(&E)',
      submenu: [
        { label: '撤销', role: 'undo' }, { label: '重做', role: 'redo' }, { type: 'separator' },
        { label: '剪切', role: 'cut' }, { label: '复制', role: 'copy' }, { label: '粘贴', role: 'paste' }, { label: '全选', role: 'selectAll' },
        { type: 'separator' },
        { label: '查找', accelerator: 'CmdOrCtrl+F', click: () => send('menu:find') },
      ],
    },
    {
      label: '视图(&V)',
      submenu: [
        { label: '切换侧边栏', accelerator: 'CmdOrCtrl+B', click: () => send('menu:toggle-sidebar') },
        { label: '显示/隐藏 编辑区', accelerator: 'CmdOrCtrl+E', click: () => send('menu:toggle-split') },
        { type: 'separator' },
        { label: '放大', role: 'zoomIn' }, { label: '缩小', role: 'zoomOut' }, { label: '重置缩放', role: 'resetZoom' },
        { type: 'separator' },
        { label: '切换全屏', role: 'togglefullscreen' },
        { label: '开发者工具', accelerator: 'F12', role: 'toggleDevTools' },
      ],
    },
    {
      label: '帮助(&H)',
      submenu: [
        { label: 'Markdown 语法提示', accelerator: 'CmdOrCtrl+Shift+H', click: () => send('menu:md-guide') },
        { type: 'separator' },
        { label: '检查更新…', click: () => send('menu:check-update') },
        { label: '关于 rainNote', click: () => send('menu:about') },
        { label: '打开数据目录', click: () => shell.openPath(app.getPath('userData')) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

/* ---------------- 隐藏窗口：用于把 HTML/Markdown 打印成 PDF ---------------- */
async function printHtmlToPdf(html, outPath, options = {}) {
  return new Promise((resolve, reject) => {
    const win = new BrowserWindow({
      show: false,
      width: 900, height: 1200,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, offscreen: false },
    });
    win.webContents.once('did-finish-load', async () => {
      try {
        // 等待字体 & 数学公式 & 图片渲染完成
        await win.webContents.executeJavaScript(`new Promise(r => { const done = () => setTimeout(r, 280); if (document.fonts && document.fonts.ready) document.fonts.ready.then(done); else done(); })`).catch(() => {});
        const data = await win.webContents.printToPDF({
          printBackground: true,
          pageSize: 'A4',
          margins: { marginType: 'default' },
          preferCSSPageSize: false,
          ...options,
        });
        if (outPath) fs.writeFileSync(outPath, data);
        win.destroy();
        resolve(data);
      } catch (e) { try { win.destroy(); } catch (_) {} reject(e); }
    });
    win.webContents.once('did-fail-load', (e, code, desc) => { try { win.destroy(); } catch (_) {} reject(new Error('页面加载失败: ' + desc)); });
    const tmpFile = path.join(os.tmpdir(), `moji-print-${Date.now()}.html`);
    fs.writeFileSync(tmpFile, html, 'utf8');
    win.loadFile(tmpFile).catch(err => reject(err));
    setTimeout(() => { try { if (!win.isDestroyed()) { win.destroy(); reject(new Error('PDF 生成超时')); } } catch (_) {} }, 60000);
  });
}

/* ---------------- 打开/读取本地文件 ---------------- */
function fileMeta(filePath) {
  const st = fs.statSync(filePath);
  return {
    path: filePath,
    name: path.basename(filePath),
    dir: path.dirname(filePath),
    ext: path.extname(filePath).replace('.', '').toLowerCase(),
    kind: kindOf(filePath),
    label: labelOf(filePath),
    meta: KIND_META[kindOf(filePath)],
    size: st.size,
    sizeText: fmtSize(st.size),
    mtime: st.mtimeMs,
    editable: isEditable(filePath),
    url: pathToFileURL(filePath).toString(),
  };
}

function recentAdd(filePath) {
  const s = store.getSettings();
  const list = (s.recent || []).filter(p => p !== filePath);
  list.unshift(filePath);
  store.setSettings({ recent: list.slice(0, 20) });
}

/* ---------------- IPC ---------------- */
function registerIpc() {
  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    platform: process.platform,
    userData: app.getPath('userData'),
    documents: app.getPath('documents'),
    sep: path.sep,
    isDev,
  }));

  // 软件更新
  ipcMain.handle('update:check', async () => updater.checkUpdate(app.getVersion()));
  ipcMain.handle('update:download', async (e, { asset, version }) => {
    try {
      const staged = await updater.downloadAndStage({ asset, version }, mainWindow);
      return { ok: true, stageDir: staged.stageDir, version: staged.version };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });
  ipcMain.handle('update:install', async (e, { stageDir }) => {
    try {
      if (!stageDir || !fs.existsSync(stageDir)) return { ok: false, error: '没有找到已下载的更新' };
      // 校验 stageDir 在临时目录内，避免任意路径写入
      const tmpRoot = path.resolve(os.tmpdir());
      if (!path.resolve(stageDir).startsWith(tmpRoot)) return { ok: false, error: '无效的更新目录' };
      const stagedApp = updater._internals.findAppRoot(stageDir);
      if (!stagedApp) return { ok: false, error: '更新包内容不完整' };
      const appDir = path.join(process.resourcesPath, 'app');
      const r = updater.applyAndRestart(stagedApp, { appDir, exePath: process.execPath, installRoot: path.dirname(process.execPath) });
      return { ok: true, ...r };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });
  ipcMain.handle('update:open-release', (e, url) => {
    const target = (url && /^https?:/i.test(url)) ? url : `https://github.com/${updater.repoConfig().owner}/${updater.repoConfig().repo}/releases`;
    shell.openExternal(target);
    return true;
  });
  ipcMain.handle('update:restart', () => {
    app.relaunch();
    app.exit(0);
    return true;
  });

  ipcMain.handle('store:all', () => ({
    notes: store.get('notes'),
    notebooks: store.get('notebooks'),
    settings: store.getSettings(),
  }));
  ipcMain.handle('store:add-note', (e, note) => store.addNote(note));
  ipcMain.handle('store:update-note', (e, id, patch) => store.updateNote(id, patch));
  ipcMain.handle('store:delete-note', (e, id) => store.deleteNote(id));
  ipcMain.handle('store:set-notebooks', (e, list) => { store.setNotebooks(list); return true; });
  ipcMain.handle('store:set-settings', (e, s) => { store.setSettings(s); return true; });
  ipcMain.handle('store:recent', () => store.getSettings().recent || []);

  // 笔记本 / 分区 / 页面移动
  ipcMain.handle('store:add-notebook', (e, name) => store.addNotebook(name));
  ipcMain.handle('store:rename-notebook', (e, id, name) => store.renameNotebook(id, name));
  ipcMain.handle('store:delete-notebook', (e, id) => store.deleteNotebook(id));
  ipcMain.handle('store:add-section', (e, notebookId, name) => store.addSection(notebookId, name));
  ipcMain.handle('store:rename-section', (e, notebookId, sectionId, name) => store.renameSection(notebookId, sectionId, name));
  ipcMain.handle('store:delete-section', (e, notebookId, sectionId) => store.deleteSection(notebookId, sectionId));
  ipcMain.handle('store:move-note', (e, noteId, notebookId, sectionId) => store.moveNote(noteId, notebookId, sectionId));

  // 本地图片资源：插入图片 → 复制到 <userData>/docs/assets/images/
  ipcMain.handle('assets:pick-images', async (e) => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择图片',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg'] }],
    });
    if (res.canceled) return [];
    const out = [];
    for (const p of res.filePaths) {
      try { out.push(assets.importFile(p)); } catch (err) { out.push({ error: err.message, name: path.basename(p) }); }
    }
    return out;
  });
  ipcMain.handle('assets:import-file', (e, filePath) => {
    try { return assets.importFile(filePath); } catch (err) { return { error: err.message }; }
  });
  ipcMain.handle('assets:save-data-url', (e, { dataUrl, name }) => {
    try { return assets.saveDataUrl(dataUrl, name); } catch (err) { return { error: err.message }; }
  });
  ipcMain.handle('assets:gc', () => {
    try { return assets.gc(store.get('notes').map(n => n.content || '')); } catch (err) { return 0; }
  });
  ipcMain.handle('assets:count', () => assets.count());

  // Markdown 渲染（主进程统一引擎，保证与导出效果一致）
  ipcMain.handle('md:render', (e, content) => ({ html: markdownToPreviewHtml(content || '') }));
  ipcMain.handle('md:render-doc', (e, content, title) => ({ html: markdownToHtml(content || '', { title: title || '', inline: false }) }));

  // 打开文件对话框
  ipcMain.handle('file:open-dialog', async (e, opts = {}) => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: opts.title || '打开文件',
      properties: ['openFile', ...(opts.multi ? ['multiSelections'] : [])],
      filters: opts.filters || DIALOG_FILTERS,
    });
    if (res.canceled) return [];
    return res.filePaths.map(p => { try { recentAdd(p); return fileMeta(p); } catch (err) { return { path: p, error: err.message }; } });
  });

  // 打开文件夹
  ipcMain.handle('file:open-folder-dialog', async () => {
    const res = await dialog.showOpenDialog(mainWindow, { title: '选择文件夹', properties: ['openDirectory'] });
    if (res.canceled || !res.filePaths.length) return null;
    return res.filePaths[0];
  });
  ipcMain.handle('file:list-dir', (e, dir) => {
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true }).map(d => {
        const full = path.join(dir, d.name);
        if (d.isDirectory()) return { name: d.name, path: full, dir: true };
        try { return { ...fileMeta(full), dir: false }; } catch (err) { return { name: d.name, path: full, dir: false, kind: 'other', label: 'FILE', sizeText: '—' }; }
      });
      entries.sort((a, b) => (b.dir ? 1 : 0) - (a.dir ? 1 : 0) || a.name.localeCompare(b.name, 'zh-CN'));
      return { dir, entries };
    } catch (err) { return { dir, entries: [], error: err.message }; }
  });

  // 读取文件内容（按类型解析）
  ipcMain.handle('file:read', async (e, filePath) => {
    if (!filePath || !fs.existsSync(filePath)) throw new Error('文件不存在: ' + filePath);
    const meta = fileMeta(filePath);
    const data = await describeFile(filePath);
    recentAdd(filePath);
    return { meta, data };
  });

  // 写文本文件（编辑保存）
  ipcMain.handle('file:write', (e, filePath, text) => {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, text, 'utf8');
    return { ok: true, mtime: fs.statSync(filePath).mtimeMs, size: fs.statSync(filePath).size };
  });

  // 另存为
  ipcMain.handle('file:save-as', async (e, { defaultName, filters, content }) => {
    const res = await dialog.showSaveDialog(mainWindow, { title: '另存为', defaultPath: defaultName, filters: filters || [{ name: '全部文件', extensions: ['*'] }] });
    if (res.canceled || !res.filePath) return null;
    fs.writeFileSync(res.filePath, content, 'utf8');
    return { ok: true, filePath: res.filePath };
  });

  // 导出
  ipcMain.handle('file:export', async (e, { target, note, savePath }) => {
    const info = EXPORT_TARGETS[target];
    if (!info) throw new Error('未知导出格式: ' + target);
    let filePath = savePath;
    if (!filePath) {
      const res = await dialog.showSaveDialog(mainWindow, {
        title: `导出为 ${info.name}`,
        defaultPath: path.join(app.getPath('documents'), `${safeName(note.title || '未命名笔记')}.${info.ext}`),
        filters: [{ name: info.name, extensions: [info.ext] }],
      });
      if (res.canceled || !res.filePath) return { canceled: true };
      filePath = res.filePath;
    }
    if (target === 'pdf') {
      const html = makeHtmlFile(note.content || '', note.title || '未命名笔记', { format: note.format || 'md', docsDir: DOCS_DIR });
      const buf = await printHtmlToPdf(html, filePath);
      return { ok: true, filePath, size: buf.length };
    }
    // 导出前补齐 docsDir，让正文里的 rain-asset:// 能还原成本地图片路径
    const out = await exportNote({ target, note: { ...note, docsDir: DOCS_DIR }, filePath });
    return out;
  });

  // 导出预览（返回 HTML 供渲染层预览，不落盘）
  ipcMain.handle('file:export-preview', async (e, { target, note }) => {
    const n = { ...note, docsDir: DOCS_DIR };
    if (target === 'pdf' || target === 'html') return { html: makeHtmlFile(n.content || '', n.title || '未命名笔记', { format: n.format || 'md', docsDir: DOCS_DIR }) };
    if (target === 'docx') { const buf = await makeDocxBuffer(n.content || '', n.title || '未命名笔记', { format: n.format || 'md', docsDir: DOCS_DIR }); return { base64: buf.toString('base64'), size: buf.length }; }
    return null;
  });

  // Word (.docx) → PDF：mammoth 转 HTML 后用隐藏窗口打印成 PDF
  ipcMain.handle('file:docx-to-pdf', async (e, { filePath, savePath } = {}) => {
    if (!filePath || !fs.existsSync(filePath)) throw new Error('文件不存在: ' + filePath);
    let outPath = savePath;
    if (!outPath) {
      const base = path.basename(filePath, path.extname(filePath));
      const res = await dialog.showSaveDialog(mainWindow, {
        title: 'Word 转为 PDF',
        defaultPath: path.join(path.dirname(filePath), base + '.pdf'),
        filters: [{ name: 'PDF 文档', extensions: ['pdf'] }],
      });
      if (res.canceled || !res.filePath) return { canceled: true };
      outPath = res.filePath;
    }
    const { html } = await docxToPrintHtml(filePath);
    const buf = await printHtmlToPdf(html, outPath);
    return { ok: true, filePath: outPath, size: buf.length };
  });

  // PDF → Word (.docx)：pdf.js 提取文字重组段落，再用 html2docx 生成 docx
  ipcMain.handle('file:pdf-to-docx', async (e, { filePath, savePath } = {}) => {
    if (!filePath || !fs.existsSync(filePath)) throw new Error('文件不存在: ' + filePath);
    let outPath = savePath;
    const base = path.basename(filePath, path.extname(filePath));
    if (!outPath) {
      const res = await dialog.showSaveDialog(mainWindow, {
        title: 'PDF 转为 Word',
        defaultPath: path.join(path.dirname(filePath), base + '.docx'),
        filters: [{ name: 'Word 文档', extensions: ['docx'] }],
      });
      if (res.canceled || !res.filePath) return { canceled: true };
      outPath = res.filePath;
    }
    const r = await pdfToDocx(filePath, { title: base });
    fs.writeFileSync(outPath, r.buffer);
    return { ok: true, filePath: outPath, size: r.buffer.length, pages: r.pages, paragraphs: r.paragraphs, headings: r.headings };
  });

  // 用系统默认程序打开
  ipcMain.handle('file:open-external', (e, filePath) => shell.openPath(filePath));
  ipcMain.handle('file:show-in-folder', (e, filePath) => { shell.showItemInFolder(filePath); return true; });

  // 删除（进回收站）
  ipcMain.handle('file:trash', async (e, filePath) => {
    try { await shell.trashItem(filePath); return { ok: true }; } catch (err) { return { ok: false, error: err.message }; }
  });

  // 新建文件（在笔记目录）
  ipcMain.handle('file:create', (e, { dir, name, content }) => {
    fs.mkdirSync(dir, { recursive: true });
    let target = path.join(dir, name);
    let i = 1;
    while (fs.existsSync(target)) {
      const ext = path.extname(name); const base = path.basename(name, ext);
      target = path.join(dir, `${base} (${i++})${ext}`);
    }
    fs.writeFileSync(target, content || '', 'utf8');
    return fileMeta(target);
  });

  // 导出 PDF（从笔记）
  ipcMain.handle('note:to-pdf', async (e, note) => {
    const html = makeHtmlFile(note.content || '', note.title || '未命名笔记', { format: note.format || 'md', docsDir: DOCS_DIR });
    const buf = await printHtmlToPdf(html, null);
    return { base64: buf.toString('base64'), size: buf.length };
  });

  // 剪贴板
  ipcMain.handle('clipboard:read', () => clipboard.readText());
  ipcMain.handle('clipboard:write', (e, t) => { clipboard.writeText(t || ''); return true; });

  // 文件夹/目录选择
  ipcMain.handle('dialog:pick-folder', async () => {
    const res = await dialog.showOpenDialog(mainWindow, { title: '选择保存位置', properties: ['openDirectory', 'createDirectory'] });
    return res.canceled ? null : res.filePaths[0];
  });
  ipcMain.handle('dialog:message', async (e, opts) => {
    const res = await dialog.showMessageBox(mainWindow, {
      type: opts.type || 'info', title: opts.title || 'rainNote', message: opts.message || '',
      detail: opts.detail || '', buttons: opts.buttons || ['确定'], defaultId: opts.defaultId ?? 0, cancelId: opts.cancelId ?? 0,
    });
    return res.response;
  });
  ipcMain.handle('app:open-path', (e, p) => shell.openPath(p));
}

/* ---------------- 生命周期 ---------------- */
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); }
  });

  app.whenReady().then(() => {
    store = new Store(app.getPath('userData'));
    assets = new Assets(DOCS_DIR);
    // 自定义协议：app://local/... 指向渲染层目录
    protocol.handle('app', (request) => {
      const url = new URL(request.url);
      let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
      if (!rel) rel = 'index.html';
      const full = path.normalize(path.join(RENDERER_DIR, rel));
      if (!full.startsWith(RENDERER_DIR)) return new Response('Forbidden', { status: 403 });
      if (!fs.existsSync(full)) return new Response('Not Found: ' + rel, { status: 404 });
      return net.fetch(pathToFileURL(full).toString());
    });
    // 自定义协议：rain-asset://assets/images/xxx.png → 本地图片资源
    protocol.handle('rain-asset', (request) => {
      const url = new URL(request.url);
      // rain-asset://assets/images/a%20b.png → pathname=/images/a b.png，hostname=assets
      let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
      const h = url.hostname || '';
      if (h && h !== 'assets') rel = h + '/' + rel;
      else if (h === 'assets') rel = 'assets/' + rel;
      const full = path.normalize(path.join(DOCS_DIR, rel));
      const root = path.normalize(DOCS_DIR + path.sep);
      if (!full.startsWith(root)) return new Response('Forbidden', { status: 403 });
      if (!fs.existsSync(full)) return new Response('Not Found', { status: 404 });
      return net.fetch(pathToFileURL(full).toString());
    });
    registerIpc();
    buildMenu();
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });

  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
