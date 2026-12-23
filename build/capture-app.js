// 截主界面：欢迎页 + 编辑器（带内容）+ 各查看器
const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const path = require('path'); const fs = require('fs'); const os = require('os'); const { pathToFileURL } = require('url');
const RENDERER_DIR = path.join(__dirname, '..', 'src', 'renderer');
const outDir = path.join(os.tmpdir(), 'moji-ui-shots'); fs.rmSync(outDir, { recursive: true, force: true }); fs.mkdirSync(outDir, { recursive: true });
app.commandLine.appendSwitch('disable-gpu');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } }]);

app.whenReady().then(async () => {
  protocol.handle('app', (req) => { const u = new URL(req.url); let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html'; const full = path.normalize(path.join(RENDERER_DIR, rel)); return fs.existsSync(full) ? net.fetch(pathToFileURL(full).toString()) : new Response('NF', { status: 404 }); });
  let notes = []; const settings = {}; const files = [];
  const { exportNote } = require('../src/main/core/exporters.js');
  const { exportNote: _e } = require('../src/main/core/exporters.js');
  ipcMain.handle('app:info', () => ({ version: '1.0.0', platform: process.platform, sep: path.sep }));
  ipcMain.handle('store:all', () => ({ notes, notebooks: [], settings }));
  ipcMain.handle('store:add-note', (e, n) => { notes.unshift(n); return n; });
  ipcMain.handle('store:update-note', (e, id, patch) => { const i = notes.findIndex(x => x.id === id); if (i < 0) return null; notes[i] = { ...notes[i], ...patch }; return notes[i]; });
  ipcMain.handle('store:delete-note', () => true);
  ipcMain.handle('store:set-notebooks', () => true);
  ipcMain.handle('store:set-settings', (e, s) => { Object.assign(settings, s); return true; });
  ipcMain.handle('store:recent', () => []);
  ipcMain.handle('md:render', (e, c) => ({ html: '' }));
  const { describeFile } = require('../src/main/core/parsers.js');
  ipcMain.handle('file:read', async (e, p) => { const st = fs.statSync(p); const ext = path.extname(p).slice(1).toLowerCase(); const { kindOf, labelOf } = require('../src/main/core/filetypes.js'); const { KIND_META } = require('../src/main/core/filetypes.js'); const meta = { path: p, name: path.basename(p), dir: path.dirname(p), ext, kind: kindOf(p), label: labelOf(p), meta: KIND_META[kindOf(p)], size: st.size, sizeText: '—', mtime: st.mtimeMs, editable: true, url: pathToFileURL(p).toString() }; const data = await describeFile(p); return { meta, data }; });
  ipcMain.handle('file:open-external', () => '');
  ipcMain.handle('file:open-dialog', () => []);
  for (const ch of ['file:write','file:save-as','file:export','file:export-preview','file:trash','file:create','note:to-pdf','dialog:pick-folder','dialog:message','clipboard:read','clipboard:write','app:open-path','file:list-dir','file:open-folder-dialog','file:show-in-folder','store:recent']) { try { ipcMain.handle(ch, () => null); } catch (e) {} }

  const win = new BrowserWindow({ show: false, width: 1440, height: 920, backgroundColor: '#f6f5f2', webPreferences: { preload: path.join(__dirname, '..', 'src', 'main', 'preload.js'), contextIsolation: true, sandbox: false, offscreen: false } });
  win.webContents.on('console-message', (e) => { if (e.level >= 2) console.log('CONSOLE', e.message.slice(0, 200)); });
  await win.loadURL('app://local/index.html');
  await new Promise(r => setTimeout(r, 1500));
  let shot = async (name) => { await new Promise(r => setTimeout(r, 700)); const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(outDir, name + '.png'), img.toPNG()); console.log('SHOT', name, img.getSize()); };
  await shot('01-welcome');

  // 新建笔记并输入内容
  await win.webContents.executeJavaScript(`(async () => {
    document.querySelector('#btn-new').click();
    await new Promise(r => setTimeout(r, 500));
    const input = document.querySelector('#md-input');
    input.value = '# 项目周报 · 第 12 周\\n\\n本周完成了 **笔记核心功能** 的开发，当前进度 *85%*。\\n\\n## 本周进展\\n\\n- [x] Markdown 编辑与实时预览\\n- [x] 导出 DOCX / PDF / HTML\\n- [ ] 手机端同步（进行中）\\n- [ ] 云备份\\n\\n## 数据概览\\n\\n| 模块 | 进度 | 负责人 |\\n| --- | --- | --- |\\n| 编辑器 | 100% | 小林 |\\n| 导出 | 90% | 阿May |\\n| 手机端 | 60% | 老周 |\\n\\n## 代码片段\\n\\n\`\`\`js\\nfunction sync(local, remote) {\\n  return merge(local, remote);\\n}\\n\`\`\`\\n\\n> 下周重点：完成手机端打包与联调。\\n\\n行内公式：$E = mc^2$\\n';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await shot('02-editor');

  // 导出弹窗
  await win.webContents.executeJavaScript(`document.querySelector('#btn-export').click()`);
  await shot('03-export-modal');
  await win.webContents.executeJavaScript(`document.querySelector('#export-modal').hidden = true`);

  // PDF 查看器：先用导出器生成一份 PDF 再打开
  const md = '# 产品需求文档\\n\\n## 背景\\n\\n越来越多用户希望在同一个工具中完成**笔记记录**与**文档阅读**。\\n\\n## 目标\\n\\n- 支持 Markdown 笔记\\n- 支持常见文档格式预览\\n- 一键导出 Word / PDF\\n\\n> 预计 12 月完成第一版。\\n';
  await new Promise((res, rej) => { const { makeHtmlFile } = require('../src/main/core/exporters.js'); const html = makeHtmlFile(md, '产品需求文档'); (async () => { const { BrowserWindow: BW } = require('electron'); const pw = new BW({ show: false, width: 900, height: 1200, webPreferences: { sandbox: true } }); const tmp = path.join(outDir, 'pd.html'); fs.writeFileSync(tmp, html); await pw.loadFile(tmp); await new Promise(r => setTimeout(r, 900)); const pdf = await pw.webContents.printToPDF({ printBackground: true, pageSize: 'A4' }); fs.writeFileSync(path.join(outDir, 'sample.pdf'), pdf); pw.destroy(); res(); })(); });
  // 直接调用内部 openPath：通过菜单事件之外的方式——使用 menu:open-file 不可行（需要对话框），改为暴露测试钩子
  try {
    const p = path.join(outDir, 'sample.pdf').replace(/\\/g, '/');
    await win.webContents.executeJavaScript(`window.__mojiOpen(${JSON.stringify(p)})`);
    await new Promise(r => setTimeout(r, 2500));
    await shot('04-pdf-viewer');
  } catch (e) { console.log('PDF_VIEW_FAIL', e.message); }
  app.exit(0);
});
