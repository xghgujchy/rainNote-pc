/* rainNote · 渲染层主入口 */
import { state, api, emit, on, KIND_META, EXPORT_TARGETS } from './state.js';
import { $, $$, toast, esc, fmtTime, uid, baseName } from './util.js';
import { libs } from './libs.js';
import { renderMarkdownTo, extractTitle, extractExcerpt, countWords, searchableText } from './render.js';
import { initEditor, openNoteInEditor, newNote, openTextFileInEditor, persistNote, setEditorMode, toggleSplitMode, saveNoteAs, getEditorNote, refreshPreview, insertImageFile } from './editor.js';
import { renderDocx, renderSheet, renderPptx, renderEpub, renderText, renderImage, renderMedia, renderUnsupported } from './view-office.js';
import { renderPdf } from './view-pdf.js';
import { openMdGuide } from './md-guide.js';
import { openSettings, doCheckUpdate } from './settings.js';

/* 测试钩子：便于自动化验证（不影响正常使用） */
if (location.protocol === 'app:' && location.search.includes('test=1')) {
  // 仅测试环境暴露
}

/* ================= 启动 ================= */
(async function boot() {
  try {
    const info = await api.appInfo();
    // contextBridge 暴露的 moji 对象被冻结，不能直接挂字段，因此把分隔符存到 window
    window.__rainSep = info.sep || '/';
    state.appInfo = info;
    $('#about-version').textContent = info.version;
  } catch (e) { /* ignore */ }
  const all = await api.store.all();
  state.notes = (all.notes || []).map(n => ({ ...n, format: n.format === 'html' ? 'html' : 'md' }));
  state.dragNoteId = null;
  state.notebooks = normalizeNotebooks(all.notebooks || []);
  state.settings = all.settings || {};
  // 恢复上次选中的笔记本 / 分区；缺失时默认选第一个
  const lastNb = state.notebooks.find(x => x.id === state.settings.lastNotebookId);
  state.currentNotebookId = (lastNb || state.notebooks[0] || {}).id || '';
  const curNb = state.notebooks.find(x => x.id === state.currentNotebookId);
  const lastSec = curNb && curNb.sections.find(s => s.id === state.settings.lastSectionId);
  state.currentSectionId = (lastSec || (curNb && curNb.sections[0]) || {}).id || '';
  state.editorMode = state.settings.editorMode || 'split';
  state.recent = (state.settings.recent || []);
  initEditor();
  bindGlobal();
  bindMenu();
  bindCustomEvents();
  renderNotesList();
  renderRecent();
  $('#md-input').value = '';
  setEditorMode(state.editorMode, true);
  if (state.recent.length) renderWelcomeRecent();
  // 支持命令行参数：直接打开文件
  const launch = new URLSearchParams(location.search).get('file');
  if (launch) openPath(launch);
  // 启动后自动检查更新（可在「设置」里关闭）；延迟执行，避免拖慢启动
  if (state.settings.autoCheckUpdate !== false) {
    setTimeout(() => { doCheckUpdate(false).catch(() => {}); }, 2500);
  }
})();

/* ================= 视图切换 ================= */
function setView(v) {
  state.view = v;
  $('#view-welcome').hidden = v !== 'welcome';
  $('#view-editor').hidden = v !== 'editor';
  $('#view-viewer').hidden = v !== 'viewer';
  $('#btn-mode').style.display = v === 'editor' ? '' : 'none';
}

function showWelcome() {
  disposeViewer();
  state.view = 'welcome';
  state.activeNote = null;
  state.currentFile = null;
  setView('welcome');
  $('#doc-title').textContent = '未打开文件';
  renderWelcomeRecent();
}

/* ================= 打开文件：分发到对应查看器 ================= */
async function openPath(p) {
  try {
    await persistNote();
    setView('viewer');
    $('#doc-title').textContent = baseName(p) + ' · 正在打开…';
    // 若为可编辑文本类（md/txt/html/code/json/svg/csv）？md 进编辑器；其余进查看器
    const probe = await probeKind(p);
    if (probe.kind === 'md') { await openTextFileInEditor(p); return; }
    if (probe.editable && probe.kind !== 'csv' && probe.kind !== 'svg') {
      // txt/html/code/json 直接在编辑器打开
      await openTextFileInEditor(p); return;
    }
    if (probe.kind === 'csv' || probe.kind === 'svg') {
      await showFileViewer(p); return;
    }
    await showFileViewer(p);
  } catch (e) {
    toast('打开失败：' + (e.message || e), 'err', { duration: 5000 });
    showWelcome();
  }
}

async function probeKind(p) {
  // 快速探测类型（根据扩展名，无需读大文件）
  const ext = (p.split('.').pop() || '').toLowerCase();
  const map = { md: 'md', markdown: 'md', txt: 'txt', log: 'txt', html: 'html', htm: 'html', json: 'json' };
  const kindOf = detectKindByExt(ext);
  return { kind: kindOf.kind, editable: kindOf.editable };
}
function detectKindByExt(ext) {
  const editableKinds = new Set(['md', 'txt', 'html', 'code', 'json', 'svg', 'csv']);
  const table = { md: 'md', markdown: 'md', mdown: 'md', mkd: 'md', mdx: 'md', txt: 'txt', log: 'txt', ini: 'txt', conf: 'txt', env: 'txt', text: 'txt', html: 'html', htm: 'html', xhtml: 'html', json: 'json', jsonc: 'json', json5: 'json', svg: 'svg', csv: 'csv', tsv: 'csv', js: 'code', mjs: 'code', cjs: 'code', ts: 'code', tsx: 'code', jsx: 'code', java: 'code', kt: 'code', py: 'code', c: 'code', h: 'code', cpp: 'code', hpp: 'code', cc: 'code', cs: 'code', go: 'code', rs: 'code', rb: 'code', php: 'code', swift: 'code', sql: 'code', sh: 'code', bash: 'code', bat: 'code', ps1: 'code', css: 'code', scss: 'code', less: 'code', vue: 'code', yaml: 'code', yml: 'code', toml: 'code', xml: 'code', rtf: 'rtf', docx: 'docx', docm: 'docx', dotx: 'docx', doc: 'doc', xlsx: 'xlsx', xlsm: 'xlsx', xls: 'xls', pptx: 'pptx', pptm: 'pptx', ppsx: 'pptx', ppt: 'ppt', pps: 'ppt', pdf: 'pdf', epub: 'epub', mobi: 'epub', rtf: 'rtf' };
  const kind = table[ext] || 'other';
  return { kind, editable: editableKinds.has(kind) };
}

async function showFileViewer(p) {
  // 清理旧查看器
  disposeViewer();
  state.currentFile = p;
  setView('viewer');
  const body = $('#viewer-body');
  const tb = $('#viewer-toolbar');
  tb.innerHTML = `<span class="vt-title">${esc(baseName(p))}</span><span class="vt-meta">正在读取…</span>`;
  body.innerHTML = `<div class="vb-center"><div class="viewer-loading"><div class="spinner"></div>正在读取文件…</div></div>`;
  $('#doc-title').textContent = baseName(p) + ' · 正在打开…';
  let result;
  try {
    result = await api.file.read(p);
  } catch (e) {
    body.innerHTML = `<div class="vb-center"><div class="unsupported"><div class="big-file-icon" style="background:#dc2626">!</div><h3>无法读取文件</h3><p>${esc(e.message || String(e))}</p></div></div>`;
    return;
  }
  const { meta, data } = result;
  state.currentMeta = meta;
  state.recent = state.recent.filter(x => x !== p); state.recent.unshift(p); state.recent = state.recent.slice(0, 20);
  api.store.setSettings({ recent: state.recent });
  renderRecent();
  $('#doc-title').textContent = meta.name + ' · ' + (KIND_META[meta.kind] ? KIND_META[meta.kind].label : '文件');

  const ctx = { meta: KIND_META[meta.kind] };
  let viewer = null;
  try {
    switch (meta.kind) {
      case 'pdf': viewer = await renderPdf(body, meta, data, ctx); break;
      case 'docx': viewer = await renderDocx(body, meta, data, ctx); break;
      case 'xlsx': case 'xls': case 'csv': viewer = await renderSheet(body, meta, data, ctx); break;
      case 'pptx': case 'ppt': viewer = await renderPptx(body, meta, data, ctx); break;
      case 'epub': viewer = await renderEpub(body, meta, data, ctx); break;
      case 'image': viewer = await renderImage(body, meta, data, ctx); break;
      case 'audio': case 'video': viewer = await renderMedia(body, meta, data, ctx); break;
      case 'txt': case 'code': case 'json': case 'html': case 'svg': case 'rtf': viewer = await renderText(body, meta, data, ctx); break;
      default: viewer = await renderUnsupported(body, meta, data, ctx); break;
    }
  } catch (e) {
    body.innerHTML = `<div class="vb-center"><div class="unsupported"><div class="big-file-icon" style="background:#dc2626">!</div><h3>渲染失败</h3><p>${esc(e.message || String(e))}</p></div></div>`;
  }
  state.viewer = viewer || { cleanup() {} };
  renderNotesList();
}

function disposeViewer() {
  if (state.viewer && typeof state.viewer.cleanup === 'function') { try { state.viewer.cleanup(); } catch (e) {} }
  state.viewer = null;
}

/* ================= 侧边栏 ================= */
function bindGlobal() {
  // 顶部按钮
  $('#btn-new').onclick = () => newNote('md');
  $('#btn-open').onclick = () => openFileDialog();
  $('#btn-folder').onclick = () => openFolderDialog();
  $('#btn-save').onclick = () => saveCurrent();
  $('#btn-export').onclick = () => openExportModal();
  $('#btn-sidebar').onclick = () => toggleSidebar();
  $('#btn-mode').onclick = () => toggleSplitMode();

  // 欢迎页
  $('#w-new-md').onclick = () => newNote('md');
  $('#w-open').onclick = () => openFileDialog();
  $('#w-folder').onclick = () => openFolderDialog();

  // 侧边栏 tab
  $$('.side-tab').forEach(t => t.onclick = () => switchSideTab(t.dataset.tab));
  $('#side-search').oninput = (e) => { renderNotesList(e.target.value); renderFolderList(e.target.value); };
  $('#btn-new-md').onclick = () => newNote('md');
  $('#btn-new-blank').onclick = () => newNote('blank');
  const btnRich = $('#btn-new-rich');
  if (btnRich) btnRich.onclick = () => newNote('rich');
  const btnAddNb = $('#btn-add-notebook');
  if (btnAddNb) btnAddNb.onclick = () => promptInput({ title: '新建笔记本', label: '笔记本名称', value: '新笔记本', placeholder: '例如：工作、学习、生活' }).then(async (name) => {
    if (!name) return;
    const nb = await api.store.addNotebook(name);
    if (nb) {
      state.notebooks.push(nb);
      state.currentNotebookId = nb.id;
      state.currentSectionId = nb.sections[0].id;
      persistLastSelection();
      renderNotesList($('#side-search').value);
      toast(`已创建笔记本「${nb.name}」`, 'ok');
    }
  });

  // Markdown 语法提示页
  const guideBtn = $('#btn-md-guide');
  if (guideBtn) guideBtn.onclick = () => openMdGuide(insertGuideSample);

  // 设置与软件更新
  const settingsBtn = $('#btn-settings');
  if (settingsBtn) settingsBtn.onclick = () => openSettings();

  // 弹窗关闭
  $$('[data-close]').forEach(b => b.onclick = () => { $('#' + b.dataset.close).hidden = true; });
  $$('.modal-mask').forEach(m => m.addEventListener('mousedown', e => { if (e.target === m) m.hidden = true; }));

  // 导出
  $('#btn-do-export').onclick = doExport;

  // 键盘快捷键
  window.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod) return;
    const k = e.key.toLowerCase();
    if (k === 's') { e.preventDefault(); saveCurrent(); }
    else if (k === 'o' && e.shiftKey) { e.preventDefault(); openFolderDialog(); }
    else if (k === 'o') { e.preventDefault(); openFileDialog(); }
    else if (k === 'n' && e.shiftKey) { e.preventDefault(); newNote('blank'); }
    else if (k === 'n') { e.preventDefault(); newNote('md'); }
    else if (k === 'b' && !isInEditor()) { e.preventDefault(); toggleSidebar(); }
    else if (k === 'e') { if (state.view === 'editor') { e.preventDefault(); toggleSplitMode(); } }
    else if (k === 'f' && state.view === 'editor') { e.preventDefault(); focusPreviewSearch(); }
    else if (k === 'h' && e.shiftKey) { e.preventDefault(); openMdGuide(insertGuideSample); }
  });
  // 拖拽打开（编辑器内的图片拖入由编辑器自己处理并阻止冒泡）
  const prevent = (e) => { e.preventDefault(); e.stopPropagation(); };
  window.addEventListener('dragover', prevent);
  window.addEventListener('drop', async (e) => {
    prevent(e);
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f && f.path) openPath(f.path);
  });
}

function isInEditor() {
  const ae = document.activeElement;
  return ae && (ae.id === 'md-input' || ae.id === 'rich-input' || (ae && ae.closest && !!ae.closest('#rich-input')));
}

function toggleSidebar() {
  state.sidebarCollapsed = !state.sidebarCollapsed;
  $('#sidebar').classList.toggle('collapsed', state.sidebarCollapsed);
}

function switchSideTab(tab) {
  state.sideTab = tab;
  $$('.side-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
  $$('.side-pane').forEach(p => p.classList.toggle('active', p.id === 'pane-' + tab));
  if (tab === 'files') renderFolderList($('#side-search').value);
}

function bindMenu() {
  api.onMenu((name, payload) => {
    if (name === 'new-note') newNote(payload && payload.kind === 'blank' ? 'blank' : 'md');
    else if (name === 'open-file') openFileDialog();
    else if (name === 'open-folder') openFolderDialog();
    else if (name === 'save') saveCurrent();
    else if (name === 'save-as') { if (state.view === 'editor') saveNoteAs(); else if (state.currentFile) saveFileCopy(); }
    else if (name === 'find') focusPreviewSearch();
    else if (name === 'toggle-sidebar') toggleSidebar();
    else if (name === 'toggle-split') toggleSplitMode();
    else if (name === 'md-guide') openMdGuide(insertGuideSample);
    else if (name === 'check-update') { openSettings(); doCheckUpdate(true); }
    else if (name === 'about') $('#about-modal').hidden = false;
  });
}

/* ================= 文件对话框 ================= */
async function openFileDialog() {
  try {
    const metas = await api.file.openDialog({ title: '打开文件', multi: true });
    for (const m of metas) {
      if (m.error) { toast('无法打开：' + m.error, 'err'); continue; }
      await openMeta(m);
    }
  } catch (e) { toast('打开失败：' + (e.message || e), 'err'); }
}

async function openMeta(meta) {
  if (!meta || !meta.path) return;
  if (meta.kind === 'md') { await openTextFileInEditor(meta.path); return; }
  if (meta.kind === 'txt' || meta.kind === 'html' || meta.kind === 'code' || meta.kind === 'json') { await openTextFileInEditor(meta.path); return; }
  await showFileViewer(meta.path);
}

async function openFolderDialog() {
  const dir = await api.file.openFolderDialog();
  if (!dir) return;
  await loadFolder(dir);
}

async function loadFolder(dir) {
  const res = await api.file.listDir(dir);
  state.folder = { open: true, path: dir, entries: res.entries || [] };
  state.folderError = res.error;
  switchSideTab('files');
  renderFolderList('');
  if (!state.sidebarCollapsed) { /* 保持 */ } else toggleSidebar();
}

async function renderFolderList(filter) {
  const el = $('#folder-list');
  const head = $('#folder-head');
  if (!state.folder.open) { head.innerHTML = '<span>未打开文件夹</span>'; el.innerHTML = `<div class="empty-tip">点击顶部「文件夹」按钮<br>或按 Ctrl+Shift+O 打开</div>`; return; }
  head.innerHTML = `<span title="${esc(state.folder.path)}">📁 ${esc(state.folder.path)}</span>`;
  const q = (filter || '').trim().toLowerCase();
  const entries = state.folder.entries.filter(e => !q || e.name.toLowerCase().includes(q));
  if (!entries.length) { el.innerHTML = `<div class="empty-tip">没有匹配的文件</div>`; return; }
  el.innerHTML = entries.map(e => {
    if (e.dir) {
      return `<div class="file-row" data-dir="${esc(e.path)}"><div class="f-badge" style="background:#a16207">DIR</div><div class="f-info"><div class="f-name">${esc(e.name)}</div><div class="f-meta">文件夹</div></div></div>`;
    }
    const km = KIND_META[e.kind] || KIND_META.other;
    return `<div class="file-row${state.currentFile === e.path ? ' active' : ''}" data-file="${esc(e.path)}"><div class="f-badge" style="background:${km.color}">${esc(e.label || 'FILE')}</div><div class="f-info"><div class="f-name" title="${esc(e.name)}">${esc(e.name)}</div><div class="f-meta">${esc(km.label)} · ${esc(e.sizeText || '')}</div></div></div>`;
  }).join('');
  el.querySelectorAll('.file-row').forEach(row => {
    row.onclick = async () => {
      if (row.dataset.dir) { await loadFolder(row.dataset.dir); return; }
      const p = row.dataset.file;
      await openPath(p);
      // 更新高亮
      el.querySelectorAll('.file-row').forEach(r => r.classList.toggle('active', r.dataset.file === p));
    };
  });
}

/* ================= 最近文件 ================= */
function renderRecent() {
  const el = $('#recent-list');
  if (!el) return;
  const list = state.recent || [];
  if (!list.length) { el.innerHTML = `<div class="empty-tip">还没有打开过文件</div>`; return; }
  el.innerHTML = list.map(p => {
    const name = baseName(p);
    const km = KIND_META[detectKindByExt((name.split('.').pop() || '').toLowerCase()).kind] || KIND_META.other;
    return `<div class="file-row" data-file="${esc(p)}"><div class="f-badge" style="background:${km.color}">${esc((name.split('.').pop() || 'FILE').slice(0, 4).toUpperCase())}</div><div class="f-info"><div class="f-name" title="${esc(p)}">${esc(name)}</div><div class="f-meta" title="${esc(p)}">${esc(p)}</div></div></div>`;
  }).join('');
  el.querySelectorAll('.file-row').forEach(row => row.onclick = () => openPath(row.dataset.file));
}

function renderWelcomeRecent() {
  const el = $('#welcome-recent');
  if (!el) return;
  const list = (state.recent || []).slice(0, 5);
  if (!list.length) { el.innerHTML = ''; return; }
  el.innerHTML = `<h4>最近打开</h4>` + list.map(p => {
    const name = baseName(p);
    const km = KIND_META[detectKindByExt((name.split('.').pop() || '').toLowerCase()).kind] || KIND_META.other;
    return `<div class="recent-card" data-file="${esc(p)}"><div class="f-badge" style="background:${km.color}">${esc((name.split('.').pop() || 'FILE').slice(0, 4).toUpperCase())}</div><div class="f-info"><div class="f-name">${esc(name)}</div><div class="f-meta">${esc(p)}</div></div></div>`;
  }).join('');
  el.querySelectorAll('.recent-card').forEach(c => c.onclick = () => openPath(c.dataset.file));
}

/* ================= 笔记本 / 分区 / 页面 三级树 ================= */
function normalizeNotebooks(list) {
  const out = (Array.isArray(list) ? list : []).filter(nb => nb && nb.id).map(nb => ({
    id: nb.id,
    name: nb.name || '未命名笔记本',
    createdAt: nb.createdAt || Date.now(),
    sections: (Array.isArray(nb.sections) ? nb.sections : []).filter(s => s && s.id).map(s => ({
      id: s.id, name: s.name || '未命名分区', createdAt: s.createdAt || Date.now(),
    })),
  }));
  if (!out.length) {
    out.push({ id: 'nb_local_default', name: '我的笔记本', createdAt: Date.now(), sections: [{ id: 'sec_local_default', name: '默认分区', createdAt: Date.now() }] });
  }
  for (const nb of out) if (!nb.sections.length) nb.sections.push({ id: 'sec_' + nb.id + '_default', name: '默认分区', createdAt: Date.now() });
  return out;
}

function currentNotebook() {
  return state.notebooks.find(nb => nb.id === state.currentNotebookId) || state.notebooks[0] || null;
}

function persistLastSelection() {
  api.store.setSettings({ lastNotebookId: state.currentNotebookId, lastSectionId: state.currentSectionId }).catch(() => {});
}

/** 通用输入弹窗：返回 Promise<string|null> */
let promptResolve = null;
function promptInput(opts = {}) {
  const modal = $('#prompt-modal');
  if (!modal) return Promise.resolve(null);
  $('#prompt-title').textContent = opts.title || '输入名称';
  $('#prompt-label').textContent = opts.label || '名称';
  const inp = $('#prompt-input');
  inp.value = opts.value || '';
  inp.placeholder = opts.placeholder || '';
  modal.hidden = false;
  setTimeout(() => { inp.focus(); inp.select(); }, 40);
  return new Promise((resolve) => {
    const done = (v) => {
      modal.hidden = true;
      $('#btn-prompt-ok').onclick = null;
      inp.onkeydown = null;
      promptResolve = null;
      resolve(v);
    };
    promptResolve = done;
    $('#btn-prompt-ok').onclick = () => { const v = inp.value.trim(); if (!v) { inp.focus(); return; } done(v); };
    inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); const v = inp.value.trim(); if (v) done(v); } else if (e.key === 'Escape') { e.preventDefault(); done(null); } };
    modal.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => done(null); });
  });
}

/** 页面所在的分区 / 笔记本（兼容找不到归属的旧数据） */
function locOf(note) {
  for (const nb of state.notebooks) {
    for (const sec of nb.sections) {
      if (sec.id === note.sectionId && nb.id === note.notebookId) return { nb, sec };
      if (sec.id === note.sectionId) return { nb, sec };
    }
  }
  return { nb: currentNotebook(), sec: null };
}

function activeNoteId() {
  return state.activeNote && state.view === 'editor' ? state.activeNote.id : '';
}

function noteCardHtml(n) {
  const active = n.id === activeNoteId();
  const fmt = n.format === 'html' ? 'html' : 'md';
  const excerpt = extractExcerpt(n.content, 42, fmt) || '空白笔记';
  return `<div class="note-card${active ? ' active' : ''}" data-note="${esc(n.id)}">
      <div class="nc-title"><span class="nc-fmt ${fmt}">${fmt === 'html' ? '富文本' : 'MD'}</span>${esc(n.title || '未命名笔记')}</div>
      <div class="nc-meta"><span>${fmtTime(n.updatedAt || n.createdAt)}</span>${n.filePath ? '<span>· 文件</span>' : ''}${n.source ? '<span>· 导入</span>' : ''}</div>
      <div class="nc-excerpt">${esc(excerpt)}</div>
      <button class="nc-del" title="删除页面" data-del="${esc(n.id)}">✕</button>
      <button class="nc-move" title="移动到其它笔记本 / 分区（也可直接拖动页面）" data-move="${esc(n.id)}">⇄</button>
    </div>`;
}

/** 搜索所有页面的标题 + 正文（覆盖三级结构），命中时展示所在位置 */
function renderSearchResults(el, q) {
  const kw = q.toLowerCase();
  const hits = [];
  for (const n of state.notes) {
    const title = (n.title || '').toLowerCase();
    const body = searchableText(n.content, n.format).toLowerCase();
    const inTitle = title.includes(kw);
    const inBody = body.includes(kw);
    if (!inTitle && !inBody) continue;
    let snippet = '';
    if (inBody) {
      const idx = body.indexOf(kw);
      const from = Math.max(0, idx - 16);
      const raw = searchableText(n.content, n.format);
      snippet = (from > 0 ? '…' : '') + raw.slice(from, from + 52).replace(/\s+/g, ' ') + (from + 52 < raw.length ? '…' : '');
    }
    const { nb, sec } = locOf(n);
    hits.push({ n, inTitle, inBody, snippet, nbName: nb ? nb.name : '', secName: sec ? sec.name : '' });
  }
  hits.sort((a, b) => (b.n.updatedAt || 0) - (a.n.updatedAt || 0));
  if (!hits.length) {
    el.innerHTML = `<div class="empty-tip">没有找到匹配「${esc(q)}」的页面<br>搜索会同时匹配标题和正文（含图片说明）</div>`;
    return;
  }
  el.innerHTML = `<div class="side-result-count">共找到 ${hits.length} 个页面</div>` + hits.map(h => {
    const active = h.n.id === activeNoteId();
    const fmt = h.n.format === 'html' ? 'html' : 'md';
    const where = [h.nbName, h.secName].filter(Boolean).join(' / ');
    const excerpt = h.snippet || extractExcerpt(h.n.content, 42, fmt) || '空白笔记';
    return `<div class="note-card${active ? ' active' : ''}" data-note="${esc(h.n.id)}">
      <div class="nc-title"><span class="nc-fmt ${fmt}">${fmt === 'html' ? '富文本' : 'MD'}</span>${esc(h.n.title || '未命名笔记')}</div>
      <div class="nc-meta"><span>${esc(where)}</span></div>
      <div class="nc-excerpt">${esc(excerpt)}</div>
      <button class="nc-del" title="删除页面" data-del="${esc(h.n.id)}">✕</button>
    </div>`;
  }).join('');
  bindNoteCardEvents(el);
}

function bindNoteCardEvents(el) {
  el.querySelectorAll('.note-card').forEach(card => {
    card.onclick = (e) => {
      if (e.target.closest('.nc-del') || e.target.closest('.nc-move')) return;
      const note = state.notes.find(n => n.id === card.dataset.note);
      if (note) { openNoteInEditor(note); setView('editor'); }
    };
    card.ondblclick = (e) => {
      if (e.target.closest('.nc-del') || e.target.closest('.nc-move')) return;
      const note = state.notes.find(n => n.id === card.dataset.note);
      if (!note) return;
      const { nb, sec } = locOf(note);
      if (nb && sec) { state.currentNotebookId = nb.id; state.currentSectionId = sec.id; persistLastSelection(); }
      openMoveModal(note);
    };
    // 拖动页面到某个分区，快速移动
    card.draggable = true;
    card.ondragstart = (e) => {
      const id = card.dataset.note;
      state.dragNoteId = id;
      try { e.dataTransfer.setData('text/plain', id); e.dataTransfer.effectAllowed = 'move'; } catch (err) { /* ignore */ }
      card.classList.add('dragging');
    };
    card.ondragend = () => { card.classList.remove('dragging'); state.dragNoteId = null; };
  });
  // 分区作为放置目标
  el.querySelectorAll('.sec-row').forEach(row => {
    row.ondragover = (e) => { if (!state.dragNoteId) return; e.preventDefault(); e.stopPropagation(); row.classList.add('drop-target'); };
    row.ondragleave = () => row.classList.remove('drop-target');
    row.ondrop = async (e) => {
      if (!state.dragNoteId) return;
      e.preventDefault(); e.stopPropagation();
      row.classList.remove('drop-target');
      const noteId = state.dragNoteId;
      state.dragNoteId = null;
      const nbId = row.dataset.nbOfSec, secId = row.dataset.secToggle;
      await moveNoteTo(noteId, nbId, secId);
    };
  });
  el.querySelectorAll('.nc-move').forEach(btn => btn.onclick = (e) => {
    e.stopPropagation();
    const note = state.notes.find(n => n.id === btn.dataset.move);
    if (note) openMoveModal(note);
  });
  el.querySelectorAll('.nc-del').forEach(btn => btn.onclick = async (e) => {
    e.stopPropagation();
    const id = btn.dataset.del;
    const idx = state.notes.findIndex(n => n.id === id);
    if (idx < 0) return;
    const n = state.notes[idx];
    const r = await api.dialog.message({ type: 'question', title: '删除页面', message: `确定删除「${n.title || '未命名笔记'}」吗？`, detail: '页面会从当前笔记本中移除；如果它对应着磁盘上的外部文件，原文件不会被删除。', buttons: ['取消', '删除'], defaultId: 0, cancelId: 0 });
    if (r !== 1) return;
    await api.store.deleteNote(id);
    state.notes.splice(idx, 1);
    if (state.activeNote && state.activeNote.id === id) { state.activeNote = null; showWelcome(); }
    renderNotesList($('#side-search').value);
    toast('已删除页面', 'info');
  });
}

function renderNotesList(filter) {
  const el = $('#notes-list');
  if (!el) return;
  const q = (filter || '').trim();
  if (q) { renderSearchResults(el, q); return; }

  const nb = currentNotebook();
  if (!nb) { el.innerHTML = `<div class="empty-tip">还没有笔记本</div>`; return; }

  let html = '';
  for (const nbItem of state.notebooks) {
    const nbNotes = state.notes.filter(n => n.notebookId === nbItem.id);
    const nbCollapsed = !!state.collapsedNotebooks[nbItem.id];
    const isCurNb = nbItem.id === state.currentNotebookId;
    html += `<div class="nb-group${nbCollapsed ? ' collapsed' : ''}" data-nb="${esc(nbItem.id)}">
      <div class="nb-row" data-nb-toggle="${esc(nbItem.id)}">
        <span class="nb-caret">▾</span><span class="nb-ico">📓</span>
        <span class="nb-name" title="${esc(nbItem.name)}">${esc(nbItem.name)}</span>
        <span class="nb-count">${nbNotes.length}</span>
        <span class="row-actions">
          <button class="ra-btn" data-nb-add-sec="${esc(nbItem.id)}" title="在「${esc(nbItem.name)}」下新建分区">＋</button>
          <button class="ra-btn" data-nb-rename="${esc(nbItem.id)}" title="重命名笔记本">✎</button>
          ${state.notebooks.length > 1 ? `<button class="ra-btn" data-nb-del="${esc(nbItem.id)}" title="删除笔记本（页面会转移到其它笔记本）">🗑</button>` : ''}
        </span>
      </div>
      <div class="nb-body">
        ${nbItem.sections.map(sec => {
          const secNotes = state.notes.filter(n => n.notebookId === nbItem.id && n.sectionId === sec.id);
          const secCollapsed = !!state.collapsedSections[sec.id];
          const isCurSec = isCurNb && sec.id === state.currentSectionId;
          return `<div class="sec-group${secCollapsed ? ' collapsed' : ''}" data-sec="${esc(sec.id)}" data-nb-of-sec="${esc(nbItem.id)}">
            <div class="sec-row${isCurSec ? ' current' : ''}" data-sec-toggle="${esc(sec.id)}" data-nb-of-sec="${esc(nbItem.id)}">
              <span class="sec-caret">▾</span><span class="sec-ico">📂</span>
              <span class="sec-name" title="${esc(sec.name)}">${esc(sec.name)}</span>
              <span class="sec-count">${secNotes.length}</span>
              <span class="row-actions">
                <button class="ra-btn" data-sec-new-md="${esc(sec.id)}" data-nb-of-sec="${esc(nbItem.id)}" title="在此分区新建 Markdown 页面">M↓</button>
                <button class="ra-btn" data-sec-new-rich="${esc(sec.id)}" data-nb-of-sec="${esc(nbItem.id)}" title="在此分区新建富文本页面">✎</button>
                <button class="ra-btn" data-sec-rename="${esc(sec.id)}" data-nb-of-sec="${esc(nbItem.id)}" title="重命名分区">✎</button>
                <button class="ra-btn" data-sec-del="${esc(sec.id)}" data-nb-of-sec="${esc(nbItem.id)}" title="删除分区（页面会转移到本笔记本的第一个分区）">🗑</button>
              </span>
            </div>
            <div class="notes-list">${secNotes.length ? secNotes.map(noteCardHtml).join('') : `<div class="empty-tip" style="padding:10px 6px">分区为空，点「M↓」或「✎」新建页面</div>`}</div>
          </div>`;
        }).join('')}
      </div>
    </div>`;
  }
  el.innerHTML = html;

  // 折叠 / 展开 + 选中当前笔记本
  el.querySelectorAll('.nb-row').forEach(row => {
    row.onclick = (e) => {
      if (e.target.closest('.ra-btn')) return;
      const id = row.dataset.nbToggle;
      state.collapsedNotebooks[id] = !state.collapsedNotebooks[id];
      state.currentNotebookId = id;
      const nbObj = state.notebooks.find(x => x.id === id);
      if (nbObj && !nbObj.sections.some(s => s.id === state.currentSectionId)) state.currentSectionId = nbObj.sections[0].id;
      persistLastSelection();
      renderNotesList();
    };
  });
  el.querySelectorAll('.sec-row').forEach(row => {
    row.onclick = (e) => {
      if (e.target.closest('.ra-btn')) return;
      const secId = row.dataset.secToggle;
      const nbId = row.dataset.nbOfSec;
      // 点分区：先折叠/展开该分区下的页面，再设为当前分区
      state.collapsedSections[secId] = !state.collapsedSections[secId];
      state.collapsedNotebooks[nbId] = false;
      state.currentNotebookId = nbId;
      state.currentSectionId = secId;
      persistLastSelection();
      renderNotesList();
    };
  });
  // 笔记本操作
  el.querySelectorAll('[data-nb-add-sec]').forEach(btn => btn.onclick = async (e) => {
    e.stopPropagation();
    const nbId = btn.dataset.nbAddSec;
    const name = await promptInput({ title: '新建分区', label: '分区名称', value: '新分区', placeholder: '例如：第一章、待办、灵感' });
    if (!name) return;
    const sec = await api.store.addSection(nbId, name);
    if (sec) {
      const nbObj = state.notebooks.find(x => x.id === nbId);
      if (nbObj) nbObj.sections.push(sec);
      state.currentNotebookId = nbId; state.currentSectionId = sec.id;
      persistLastSelection();
      renderNotesList($('#side-search').value);
      toast(`已创建分区「${sec.name}」`, 'ok');
    }
  });
  el.querySelectorAll('[data-nb-rename]').forEach(btn => btn.onclick = async (e) => {
    e.stopPropagation();
    const nbId = btn.dataset.nbRename;
    const nbObj = state.notebooks.find(x => x.id === nbId);
    if (!nbObj) return;
    const name = await promptInput({ title: '重命名笔记本', label: '笔记本名称', value: nbObj.name });
    if (!name || name === nbObj.name) return;
    const updated = await api.store.renameNotebook(nbId, name);
    if (updated) { nbObj.name = updated.name || name; renderNotesList($('#side-search').value); toast('已重命名', 'ok'); }
  });
  el.querySelectorAll('[data-nb-del]').forEach(btn => btn.onclick = async (e) => {
    e.stopPropagation();
    const nbId = btn.dataset.nbDel;
    const nbObj = state.notebooks.find(x => x.id === nbId);
    if (!nbObj) return;
    const count = state.notes.filter(n => n.notebookId === nbId).length;
    const r = await api.dialog.message({ type: 'question', title: '删除笔记本', message: `确定删除笔记本「${nbObj.name}」吗？`, detail: count ? `其中的 ${count} 个页面会转移到其它笔记本的第一个分区。` : '这是空笔记本，删除后无法恢复。', buttons: ['取消', '删除'], defaultId: 0, cancelId: 0 });
    if (r !== 1) return;
    await api.store.deleteNotebook(nbId);
    state.notebooks = normalizeNotebooks(state.notebooks.filter(x => x.id !== nbId));
    const first = state.notebooks[0];
    const firstSec = first.sections[0];
    for (const n of state.notes) if (n.notebookId === nbId) { n.notebookId = first.id; n.sectionId = firstSec.id; }
    if (state.currentNotebookId === nbId) { state.currentNotebookId = first.id; state.currentSectionId = firstSec.id; persistLastSelection(); }
    renderNotesList($('#side-search').value);
    toast('已删除笔记本', 'info');
  });
  // 分区操作
  el.querySelectorAll('[data-sec-new-md]').forEach(btn => btn.onclick = (e) => {
    e.stopPropagation();
    selectSection(btn.dataset.nbOfSec, btn.dataset.secNewMd);
    newNote('md', { notebookId: btn.dataset.nbOfSec, sectionId: btn.dataset.secNewMd });
  });
  el.querySelectorAll('[data-sec-new-rich]').forEach(btn => btn.onclick = (e) => {
    e.stopPropagation();
    selectSection(btn.dataset.nbOfSec, btn.dataset.secNewRich);
    newNote('rich', { notebookId: btn.dataset.nbOfSec, sectionId: btn.dataset.secNewRich });
  });
  el.querySelectorAll('[data-sec-rename]').forEach(btn => btn.onclick = async (e) => {
    e.stopPropagation();
    const nbId = btn.dataset.nbOfSec, secId = btn.dataset.secRename;
    const nbObj = state.notebooks.find(x => x.id === nbId);
    const sec = nbObj && nbObj.sections.find(s => s.id === secId);
    if (!sec) return;
    const name = await promptInput({ title: '重命名分区', label: '分区名称', value: sec.name });
    if (!name || name === sec.name) return;
    const updated = await api.store.renameSection(nbId, secId, name);
    if (updated) { sec.name = updated.name || name; renderNotesList($('#side-search').value); toast('已重命名', 'ok'); }
  });
  el.querySelectorAll('[data-sec-del]').forEach(btn => btn.onclick = async (e) => {
    e.stopPropagation();
    const nbId = btn.dataset.nbOfSec, secId = btn.dataset.secDel;
    const nbObj = state.notebooks.find(x => x.id === nbId);
    const sec = nbObj && nbObj.sections.find(s => s.id === secId);
    if (!sec) return;
    const count = state.notes.filter(n => n.sectionId === secId).length;
    const r = await api.dialog.message({ type: 'question', title: '删除分区', message: `确定删除分区「${sec.name}」吗？`, detail: count ? `其中的 ${count} 个页面会转移到本笔记本的第一个分区。` : '这是空分区，删除后无法恢复。', buttons: ['取消', '删除'], defaultId: 0, cancelId: 0 });
    if (r !== 1) return;
    await api.store.deleteSection(nbId, secId);
    nbObj.sections = nbObj.sections.filter(s => s.id !== secId);
    if (!nbObj.sections.length) nbObj.sections.push({ id: 'sec_' + nbObj.id + '_default', name: '默认分区', createdAt: Date.now() });
    const target = nbObj.sections[0];
    for (const n of state.notes) if (n.sectionId === secId) { n.notebookId = nbId; n.sectionId = target.id; }
    if (state.currentSectionId === secId) { state.currentSectionId = target.id; persistLastSelection(); }
    renderNotesList($('#side-search').value);
    toast('已删除分区', 'info');
  });

  bindNoteCardEvents(el);
}

/** 选中某个分区（同步高亮与「新建」的归属） */
function selectSection(nbId, secId) {
  state.currentNotebookId = nbId;
  state.currentSectionId = secId;
  state.collapsedNotebooks[nbId] = false;
  state.collapsedSections[secId] = false;
  persistLastSelection();
}

/* ================= 移动页面 到其它笔记本 / 分区 ================= */
let movingNoteId = null;

/** 把页面移动到指定笔记本 / 分区（同时更新本地存储与界面） */
async function moveNoteTo(noteId, nbId, secId) {
  const note = state.notes.find(n => n.id === noteId);
  if (!note) return false;
  if (note.notebookId === nbId && note.sectionId === secId) { toast('页面已在该分区中', 'info'); return true; }
  const updated = await api.store.moveNote(noteId, nbId, secId);
  if (!updated) { toast('移动失败', 'err'); return false; }
  note.notebookId = updated.notebookId || nbId;
  note.sectionId = updated.sectionId || secId;
  const nbObj = state.notebooks.find(x => x.id === note.notebookId);
  const sec = nbObj && nbObj.sections.find(s => s.id === note.sectionId);
  state.collapsedNotebooks[note.notebookId] = false;
  if (sec) state.collapsedSections[note.sectionId] = false;
  // 若当前编辑的正是这个页面，同步其归属
  if (state.activeNote && state.activeNote.id === noteId) { state.activeNote.notebookId = note.notebookId; state.activeNote.sectionId = note.sectionId; }
  renderNotesList($('#side-search').value);
  toast(`已移动到「${nbObj ? nbObj.name : ''}${sec ? ' / ' + sec.name : ''}」`, 'ok');
  return true;
}

function openMoveModal(note) {
  movingNoteId = note.id;
  const nbSel = $('#move-notebook');
  const secSel = $('#move-section');
  nbSel.innerHTML = state.notebooks.map(nb => `<option value="${esc(nb.id)}">${esc(nb.name)}</option>`).join('');
  const { nb } = locOf(note);
  nbSel.value = (nb && nb.id) || state.notebooks[0].id;
  const fillSec = () => {
    const cur = state.notebooks.find(x => x.id === nbSel.value);
    secSel.innerHTML = cur ? cur.sections.map(s => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('') : '';
    if (cur && cur.id === note.notebookId && cur.sections.some(s => s.id === note.sectionId)) secSel.value = note.sectionId;
  };
  fillSec();
  nbSel.onchange = fillSec;
  $('#btn-move-ok').onclick = async () => {
    const nid = nbSel.value, sid = secSel.value;
    const ok = await moveNoteTo(note.id, nid, sid);
    if (ok) $('#move-modal').hidden = true;
  };
  $('#move-modal').hidden = false;
}

/* ================= 保存 / 导出 ================= */
async function saveCurrent() {
  if (state.view === 'editor') {
    const ok = await persistNote(true);
    if (ok) toast('已保存', 'ok');
  } else if (state.currentFile) {
    toast('当前为只读查看模式，可使用「另存为」或在内置编辑器中编辑', 'info');
  } else {
    toast('没有需要保存的内容', 'info');
  }
}

async function saveFileCopy() {
  if (!state.currentFile) return;
  const r = await api.file.saveAs({ defaultName: baseName(state.currentFile), filters: [{ name: '全部文件', extensions: ['*'] }], content: '' });
  if (r && r.ok) toast('已保存副本', 'ok');
}

function openExportModal() {
  if (state.view !== 'editor' || !state.activeNote) {
    if (state.view === 'viewer' && state.currentFile) {
      // 查看器里：提供把文件另存为副本 / 用系统打开
      toast('查看模式下暂不支持导出，请先「转为笔记」或使用「系统打开」', 'info');
      return;
    }
    toast('请先打开或新建一篇笔记', 'info');
    return;
  }
  const note = state.activeNote;
  $('#export-filename').value = note.title || '未命名笔记';
  state.exportTarget = 'docx';
  const grid = $('#export-grid');
  grid.innerHTML = Object.entries(EXPORT_TARGETS).map(([key, t]) => `
    <div class="export-opt${key === state.exportTarget ? ' active' : ''}" data-target="${key}">
      <div class="eo-top"><span class="eo-badge" style="background:${t.badge}">${t.ext.toUpperCase()}</span><b>${esc(t.name)}</b></div>
      <small>${esc(t.desc)}</small>
    </div>`).join('');
  grid.querySelectorAll('.export-opt').forEach(opt => opt.onclick = () => {
    state.exportTarget = opt.dataset.target;
    grid.querySelectorAll('.export-opt').forEach(o => o.classList.toggle('active', o === opt));
    $('#export-tip').textContent = '将导出为 ' + EXPORT_TARGETS[state.exportTarget].name + '：' + EXPORT_TARGETS[state.exportTarget].desc;
  });
  $('#export-tip').textContent = '将导出为 ' + EXPORT_TARGETS[state.exportTarget].name + '：' + EXPORT_TARGETS[state.exportTarget].desc;
  $('#export-modal').hidden = false;
  setTimeout(() => $('#export-filename').focus(), 50);
}

async function doExport() {
  if (!state.activeNote) return;
  const target = state.exportTarget;
  const info = EXPORT_TARGETS[target];
  const name = ($('#export-filename').value || '未命名笔记').trim() || '未命名笔记';
  const note = { ...state.activeNote, title: name, content: state.activeNote.content || '' };
  // 先保存
  await persistNote();
  try {
    const btn = $('#btn-do-export');
    btn.disabled = true; btn.textContent = target === 'pdf' ? '正在生成 PDF…' : '正在导出…';
    let safeTitle = name.replace(/[\\/:*?"<>|]/g, '_');
    // 使用主进程对话框让用户选择保存位置
    const res = await api.file.exportNote({ target, note: { ...note, title: safeTitle }, savePath: undefined });
    btn.disabled = false; btn.textContent = '导出';
    if (res && res.canceled) return;
    if (res && res.ok) {
      $('#export-modal').hidden = true;
      const fname = res.filePath.split(/[\\/]/).pop();
      toast(`已导出 ${info.name}：${fname}`, 'ok', { duration: 6000, link: { text: '打开', onClick: () => api.file.openExternal(res.filePath) } });
      // 若导出的是 md 且之前没有路径，不改动当前笔记路径
    }
  } catch (e) {
    const btn = $('#btn-do-export'); btn.disabled = false; btn.textContent = '导出';
    toast('导出失败：' + (e.message || e), 'err', { duration: 6000 });
  }
}

window.__mojiOpen = openPath;
window.__mojiShowWelcome = showWelcome;

/* ================= 自定义事件（跨模块） ================= */
function bindCustomEvents() {
  // 笔记在编辑器中打开 -> 更新侧栏高亮
  on('view:editor', () => { setView('editor'); });
  on('note:opened', (note) => {
    // 打开页面时自动展开它所在的笔记本与分区，避免左侧树里看不到当前页
    if (note && note.notebookId) {
      state.collapsedNotebooks[note.notebookId] = false;
      if (note.sectionId) state.collapsedSections[note.sectionId] = false;
    }
    setView('editor');
    renderNotesList($('#side-search').value);
  });
  on('notes:changed', () => { renderNotesList($('#side-search').value); });
  on('note:saved', () => { renderNotesList($('#side-search').value); });
  // 文件请求编辑（txt/code 等查看器里的「编辑」按钮）
  window.addEventListener('file:edit-request', async (e) => {
    const meta = e.detail;
    await openTextFileInEditor(meta.path);
  });
  // 导入的笔记打开
  window.addEventListener('note:import-open', (e) => {
    const note = e.detail;
    state.notes.unshift(note);
    renderNotesList($('#side-search').value);
    setView('editor');
    openNoteInEditor(note);
  });
}

/* 预览内查找（简单高亮） */
function focusPreviewSearch() {
  if (state.view !== 'editor') return;
  const kw = prompt('在预览中查找：');
  if (!kw) return;
  const root = $('#md-render');
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let found = 0, first = null;
  const nodes = [];
  while (walker.nextNode()) { if (walker.currentNode.textContent.toLowerCase().includes(kw.toLowerCase())) nodes.push(walker.currentNode); }
  if (!nodes.length) { toast('未找到「' + kw + '」', 'warn'); return; }
  for (const n of nodes) {
    const idx = n.textContent.toLowerCase().indexOf(kw.toLowerCase());
    const range = document.createRange();
    range.setStart(n, idx); range.setEnd(n, idx + kw.length);
    const mark = document.createElement('mark');
    try { range.surroundContents(mark); found++; if (!first) first = mark; } catch (err) {}
  }
  if (first) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
  toast(`找到 ${nodes.length} 处匹配`, 'ok');
  setTimeout(() => { root.querySelectorAll('mark').forEach(m => { const p = m.parentNode; p.replaceChild(document.createTextNode(m.textContent), m); p.normalize(); }); }, 2600);
}


/* ================= Markdown 提示页：插入示例 ================= */
function insertGuideSample(md) {
  if (typeof md !== 'string') return;
  if (state.view !== 'editor' || !state.activeNote) {
    // 不在编辑器时先新建一篇笔记
    newNote('md');
    setTimeout(() => insertGuideSample(md), 300);
    return;
  }
  const el = $('#md-input');
  if (!el) return;
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? el.value.length;
  const prefix = start > 0 && el.value[start - 1] !== '\n' ? '\n\n' : '';
  const text = prefix + md + '\n';
  el.value = el.value.slice(0, start) + text + el.value.slice(end);
  const pos = start + text.length;
  el.focus();
  el.setSelectionRange(pos, pos);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  refreshPreview();
}
