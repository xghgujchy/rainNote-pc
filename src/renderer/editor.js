/* 笔记编辑器：Markdown 源码 + 富文本（所见即所得）双模式 */
import { state, api, emit, on } from './state.js';
import { $, $$, toast, debounce, uid, fmtTime, esc } from './util.js';
import { renderMarkdownTo, renderHtmlTo, htmlToPlain, extractTitle, extractTitleFromHtml, countWords } from './render.js';
import { openTablePicker, tableMarkdown } from './table-picker.js';

let inputEl, richEl, previewEl, renderEl, bodyEl;
let saveTimer = null;
let binded = false;

/** 当前页面的格式：'md' | 'html' */
function fmtOf(note) { return note && note.format === 'html' ? 'html' : 'md'; }

export function initEditor() {
  inputEl = $('#md-input');
  richEl = $('#rich-input');
  previewEl = $('#md-preview-scroll');
  renderEl = $('#md-render');
  bodyEl = $('#editor-body');
  if (binded) return;
  binded = true;

  inputEl.addEventListener('input', onInput);
  inputEl.addEventListener('scroll', syncScroll);
  inputEl.addEventListener('keydown', onKeydown);
  // 拖入图片文件 / 文本到 Markdown 编辑区
  inputEl.addEventListener('dragover', (e) => { e.preventDefault(); });
  inputEl.addEventListener('drop', (e) => {
    const dt = e.dataTransfer;
    const f = dt && dt.files && dt.files[0];
    if (!f) return;
    const name = (f.name || '').toLowerCase();
    if (/\.(png|jpe?g|gif|bmp|webp|svg)$/.test(name)) {
      e.preventDefault(); e.stopPropagation();
      if (f.path) insertImageFile(f.path);
      else {
        const reader = new FileReader();
        reader.onload = async () => { await insertImageDataUrl(String(reader.result), f.name || '拖入的图片.png'); };
        reader.readAsDataURL(f);
      }
    }
  });

  // 富文本编辑区
  if (richEl) {
    richEl.addEventListener('input', onRichInput);
    richEl.addEventListener('keydown', onRichKeydown);
    richEl.addEventListener('paste', onRichPaste);
    richEl.addEventListener('dragover', (e) => { e.preventDefault(); });
    richEl.addEventListener('drop', onRichDrop);
    richEl.addEventListener('mouseup', updateRichToolbarState);
    richEl.addEventListener('keyup', updateRichToolbarState);
  }

  $$('.tbtn[data-md]').forEach(btn => btn.addEventListener('click', () => applyMdAction(btn.dataset.md)));
  $$('.tbtn[data-rich]').forEach(btn => btn.addEventListener('click', () => applyRichAction(btn.dataset.rich)));
  $$('#view-mode-seg button').forEach(btn => btn.addEventListener('click', () => setEditorMode(btn.dataset.vm)));
  const tgl = $('#btn-toggle-format');
  if (tgl) tgl.onclick = () => toggleFormat();
}

/* ---------- 当前格式切换 ---------- */
export function setEditorFormat(format) {
  const isHtml = format === 'html';
  if (inputEl) inputEl.hidden = isHtml;
  if (richEl) richEl.hidden = !isHtml;
  const mdBar = $('#md-toolbar');
  const richBar = $('#rich-toolbar');
  if (mdBar) mdBar.hidden = isHtml;
  if (richBar) richBar.hidden = !isHtml;
  const guide = $('#btn-md-guide');
  if (guide) guide.hidden = isHtml;
  const tgl = $('#btn-toggle-format');
  if (tgl) tgl.textContent = isHtml ? '⇄ 转为 Markdown' : '⇄ 转为富文本';
  const body = $('#editor-body');
  if (body) body.classList.toggle('fmt-html', isHtml);
}

/* ---------- 打开一篇笔记进入编辑 ---------- */
export function openNoteInEditor(note, opts = {}) {
  if (!note) return;
  state.activeNote = note;
  state.activeNoteId = note.id;
  state.dirty = false;
  state.notePath = note.filePath || null;
  if (renderEl) {
    renderEl.__mdFolded = {}; // 切换页面时清空旧的折叠状态
    renderEl.__tocFolded = {}; // 目录树折叠状态也清空
  }
  const fmt = fmtOf(note);
  setEditorFormat(fmt);
  if (fmt === 'html') {
    if (richEl) richEl.innerHTML = note.content || '';
  } else {
    inputEl.value = note.content || '';
  }
  setEditorMode(state.editorMode, true);
  refreshPreview();
  updateStatus();
  setDirty(false);
  $('#doc-title').textContent = note.title + ' · ' + (fmt === 'html' ? '富文本页面' : 'Markdown 笔记');
  $('#stat-path').textContent = note.filePath || '本地笔记库';
  emit('note:opened', note);
}

export function getEditorNote() {
  return state.activeNote;
}

/** 当前编辑区的纯文本（富文本模式取 innerText，避免 HTML 标签干扰） */
function currentPlain() {
  const note = state.activeNote;
  if (!note) return '';
  return fmtOf(note) === 'html' ? htmlToPlain(note.content || '') : (note.content || '');
}

function onInput() {
  if (!state.activeNote) return;
  state.activeNote.content = inputEl.value;
  const auto = extractTitle(inputEl.value);
  state.activeNote.title = auto === '未命名笔记' && state.activeNote.title ? state.activeNote.title : auto;
  $('#doc-title').textContent = state.activeNote.title + ' · Markdown 笔记';
  setDirty(true);
  refreshPreviewDebounced();
  updateStatus();
  scheduleSave();
}

function onRichInput() {
  if (!state.activeNote) return;
  const html = richEl.innerHTML;
  state.activeNote.content = html;
  const auto = extractTitleFromHtml(html);
  state.activeNote.title = auto === '未命名笔记' && state.activeNote.title ? state.activeNote.title : auto;
  $('#doc-title').textContent = state.activeNote.title + ' · 富文本页面';
  setDirty(true);
  refreshPreviewDebounced();
  updateStatus();
  scheduleSave();
}

const refreshPreviewDebounced = debounce(() => refreshPreview(), 120);

export function refreshPreview() {
  if (!renderEl || !state.activeNote) return;
  if (fmtOf(state.activeNote) === 'html') {
    renderHtmlTo(renderEl, state.activeNote.content || '');
  } else {
    renderMarkdownTo(renderEl, inputEl ? inputEl.value : '');
  }
}

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { persistNote(); }, 700);
}

export async function persistNote(force = false) {
  if (!state.activeNote) return false;
  if (!state.dirty && !force) return false;
  const note = state.activeNote;
  note.updatedAt = Date.now();
  try {
    // 笔记库里的页面以 library.json 为准；仅当显式绑定了外部磁盘文件且为 Markdown 页面时才同步写盘
    if (note.filePath && fmtOf(note) !== 'html') {
      await api.file.write(note.filePath, note.content || '');
    }
    const saved = await api.store.updateNote(note.id, {
      title: note.title, content: note.content, format: fmtOf(note), updatedAt: note.updatedAt,
      filePath: note.filePath || null, notebookId: note.notebookId, sectionId: note.sectionId,
    });
    if (!saved) {
      // 笔记不在库中（例如从文件打开后保存），补登记
      await api.store.addNote(note);
    }
    setDirty(false);
    state.lastSavedAt = Date.now();
    emit('note:saved', note);
    return true;
  } catch (e) {
    toast('保存失败：' + (e.message || e), 'err');
    return false;
  }
}

export function setDirty(v) {
  state.dirty = !!v;
  const el = $('#save-state');
  if (!el) return;
  if (v) { el.textContent = '● 未保存'; el.classList.add('dirty'); }
  else { el.textContent = '已保存'; el.classList.remove('dirty'); }
}

export function setEditorMode(mode, silent = false) {
  state.editorMode = mode;
  if (!bodyEl) return;
  bodyEl.classList.remove('mode-edit', 'mode-split', 'mode-preview');
  bodyEl.classList.add('mode-' + mode);
  $$('#view-mode-seg button').forEach(b => b.classList.toggle('active', b.dataset.vm === mode));
  if (!silent && state.activeNote) refreshPreview();
}

export function toggleSplitMode() {
  const order = ['edit', 'split', 'preview'];
  const next = order[(order.indexOf(state.editorMode) + 1) % order.length];
  setEditorMode(next);
}

function syncScroll() {
  if (state.editorMode !== 'split' || !previewEl) return;
  const max = inputEl.scrollHeight - inputEl.clientHeight;
  if (max <= 0) return;
  const ratio = inputEl.scrollTop / max;
  const pmax = previewEl.scrollHeight - previewEl.clientHeight;
  if (pmax > 0) previewEl.scrollTop = ratio * pmax;
}

function updateStatus() {
  if (!state.activeNote) return;
  const isHtml = fmtOf(state.activeNote) === 'html';
  const plain = currentPlain();
  $('#stat-words').textContent = countWords(plain) + ' 字';
  $('#stat-chars').textContent = plain.length + ' 字符';
  $('#stat-lines').textContent = (plain ? plain.split(/\r?\n/).length : 0) + ' 行';
}

/* ================= 图片插入 ================= */
/** 把本地文件（路径）导入图片库并插入到当前光标处，返回插入的资源元信息 */
export async function insertImageFile(filePath) {
  if (!state.activeNote) return null;
  const meta = await api.assets.importFile(filePath);
  if (!meta || meta.error) { toast('图片插入失败：' + ((meta && meta.error) || '未知错误'), 'err'); return null; }
  insertImageMeta(meta);
  return meta;
}

/** 弹出系统图片选择框，支持多选 */
export async function pickAndInsertImage() {
  if (!state.activeNote) return;
  const list = await api.assets.pickImages();
  if (!list || !list.length) return;
  let ok = 0;
  for (const meta of list) {
    if (meta.error) { toast('部分图片未能插入：' + meta.error, 'warn'); continue; }
    insertImageMeta(meta);
    ok++;
  }
  if (ok) toast(`已插入 ${ok} 张图片`, 'ok');
}

/** 把 dataURL（粘贴的截图等）存为本地图片并插入 */
export async function insertImageDataUrl(dataUrl, name) {
  if (!state.activeNote) return null;
  const meta = await api.assets.saveDataUrl(dataUrl, name || '粘贴的图片.png');
  if (!meta || meta.error) { toast('图片插入失败：' + ((meta && meta.error) || '未知错误'), 'err'); return null; }
  insertImageMeta(meta);
  return meta;
}

function insertImageMeta(meta) {
  const note = state.activeNote;
  if (!note) return;
  if (fmtOf(note) === 'html') {
    insertHtmlAtCaret(`<figure class="rn-img-wrap" data-asset="${esc(meta.rel)}"><img src="${esc(meta.url)}" alt="${esc(meta.name || '图片')}" data-asset="${esc(meta.rel)}"><figcaption>${esc(meta.name || '')}</figcaption></figure><p><br></p>`);
    onRichInput();
  } else {
    // Markdown 页面：插入图片引用（导出的 HTML/DOCX 会解析为本地图片）
    const md = `![${meta.name || '图片'}](${meta.url})\n`;
    const el = inputEl;
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    const prefix = start > 0 && el.value[start - 1] !== '\n' ? '\n' : '';
    el.value = el.value.slice(0, start) + prefix + md + el.value.slice(end);
    const pos = start + prefix.length + md.length;
    el.focus();
    el.setSelectionRange(pos, pos);
    onInput();
  }
}

/* ================= Markdown 工具栏 ================= */
function applyMdAction(action) {
  if (!state.activeNote) return;
  const el = inputEl;
  const start = el.selectionStart, end = el.selectionEnd;
  const value = el.value;
  const sel = value.slice(start, end);
  let insert = '', caret = null, back = 0;

  const wrap = (before, after, placeholder) => {
    const content = sel || placeholder || '';
    insert = before + content + after;
    caret = start + before.length + content.length;
    back = after.length;
  };
  switch (action) {
    case 'bold': wrap('**', '**', '加粗文字'); break;
    case 'italic': wrap('*', '*', '斜体文字'); break;
    case 'strike': wrap('~~', '~~', '删除文字'); break;
    case 'code': wrap('`', '`', 'code'); break;
    case 'h1': case 'h2': case 'h3': {
      const prefix = '#'.repeat(+action[1]) + ' ';
      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
      if (value.slice(lineStart, start).trim() === '') {
        el.setRangeText(prefix, lineStart, start, 'end');
      } else { insert = '\n' + prefix; el.setRangeText(insert, start, end, 'end'); }
      finish(el, start + insert.length);
      return;
    }
    case 'ul': insert = '\n- '; break;
    case 'ol': insert = '\n1. '; break;
    case 'task': insert = '\n- [ ] '; break;
    case 'quote': insert = '\n> '; break;
    case 'codeblock': insert = '\n```\n' + (sel || '') + '\n```\n'; break;
    case 'table': {
      const at = start;
      openTablePicker((rows, cols) => {
        const md = '\n' + tableMarkdown(rows, cols) + '\n';
        el.focus();
        el.setRangeText(md, at, at, 'end');
        finish(el, at + md.length);
      });
      return;
    }
    case 'link': insert = '[' + (sel || '链接文字') + '](' + (sel ? '' : 'https://') + ')'; break;
    case 'image': pickAndInsertImage(); return;
    case 'math': insert = '$$\n' + (sel || 'E = mc^2') + '\n$$'; break;
    case 'hr': insert = '\n---\n'; break;
    default: return;
  }
  el.setRangeText(insert, start, end, 'end');
  finish(el, caret ?? start + insert.length);
}

function finish(el, pos) {
  el.focus();
  if (typeof pos === 'number') el.setSelectionRange(pos, pos);
  onInput();
}

function onKeydown(e) {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key === 's') { e.preventDefault(); persistNote(true).then(() => toast('已保存', 'ok')); return; }
  if (e.key === 'Tab') {
    e.preventDefault();
    const el = inputEl, s = el.selectionStart, en = el.selectionEnd;
    if (e.shiftKey) {
      const before = el.value.slice(0, s);
      const lineStart = before.lastIndexOf('\n') + 1;
      const line = el.value.slice(lineStart, en);
      if (line.startsWith('  ')) {
        el.setRangeText(line.slice(2), lineStart, en, 'end');
      }
    } else {
      el.setRangeText('  ', s, en, 'end');
    }
    onInput();
    return;
  }
  if (e.key === 'Enter') {
    // 自动续写列表
    const el = inputEl, pos = el.selectionStart;
    const before = el.value.slice(0, pos);
    const lineStart = before.lastIndexOf('\n') + 1;
    const line = before.slice(lineStart);
    const m = /^(\s*)([-*+]|\d+\.)\s+(\[[ xX]\]\s+)?(.*)$/.exec(line);
    if (m && m[4].trim() !== '') {
      e.preventDefault();
      const bullet = /^\d+\.$/.test(m[2]) ? (parseInt(m[2], 10) + 1) + '.' : m[2];
      const prefix = '\n' + m[1] + bullet + ' ' + (m[3] ? '[ ] ' : '');
      el.setRangeText(prefix, pos, el.selectionEnd, 'end');
      onInput();
    } else if (m && m[4].trim() === '') {
      e.preventDefault();
      el.setRangeText('', lineStart, pos, 'end');
      onInput();
    }
  }
}

/* ================= 富文本工具栏 ================= */
function inRich() {
  return state.activeNote && fmtOf(state.activeNote) === 'html';
}

/** 在富文本编辑区当前光标/选区处执行命令 */
export function richExec(cmd, value) {
  if (!inRich()) return false;
  if (document.activeElement !== richEl) richEl.focus();
  try {
    const ok = document.execCommand(cmd, false, value === undefined ? null : value);
    if (ok) onRichInput();
    return ok;
  } catch (e) { return false; }
}

function applyRichAction(action) {
  if (!state.activeNote) return;
  if (!inRich()) return;
  richEl.focus();
  switch (action) {
    case 'bold': richExec('bold'); break;
    case 'italic': richExec('italic'); break;
    case 'underline': richExec('underline'); break;
    case 'strike': richExec('strikeThrough'); break;
    case 'size+': case 'size-': changeRichFontSize(action === 'size+' ? 1 : -1); break;
    case 'color': pickRichColor(false); break;
    case 'back': pickRichColor(true); break;
    case 'h1': case 'h2': case 'h3': {
      const cur = currentBlockTag();
      const tag = 'h' + action[1];
      richExec('formatBlock', cur === tag ? '<p>' : '<' + tag + '>');
      break;
    }
    case 'p': richExec('formatBlock', '<p>'); break;
    case 'ul': richExec('insertUnorderedList'); break;
    case 'ol': richExec('insertOrderedList'); break;
    case 'quote': richExec('formatBlock', '<blockquote>'); break;
    case 'code': {
      const sel = window.getSelection();
      const text = sel && sel.toString();
      if (text) richExec('insertHTML', '<code>' + esc(text) + '</code>');
      else richExec('insertHTML', '<code>code</code>');
      break;
    }
    case 'table': {
      const at = richEl;
      const sel = window.getSelection();
      let range = null;
      if (sel && sel.rangeCount && richEl.contains(sel.getRangeAt(0).commonAncestorContainer)) range = sel.getRangeAt(0).cloneRange();
      openTablePicker((rows, cols) => {
        const html = htmlTable(rows + 1, cols);
        at.focus();
        if (range) { const s = window.getSelection(); s.removeAllRanges(); s.addRange(range); }
        insertHtmlAtCaret(html);
        onRichInput();
      });
      break;
    }
    case 'link': {
      const url = window.prompt('链接地址：', 'https://');
      if (!url) return;
      richExec('createLink', url);
      break;
    }
    case 'image': pickAndInsertImage(); break;
    case 'hr': richExec('insertHorizontalRule'); break;
    case 'clear': {
      richExec('removeFormat');
      const cur = currentBlockTag();
      if (/^h[1-3]$/.test(cur)) richExec('formatBlock', '<p>');
      if (cur === 'blockquote') richExec('formatBlock', '<p>');
      break;
    }
  }
  updateRichToolbarState();
}

/** 调整选中文字的字号（用 span 的 font-size 实现，可在 contenteditable 中稳定保存） */
function changeRichFontSize(delta) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) { toast('请先选中要调整的文字', 'info'); return; }
  const range = sel.getRangeAt(0);
  const frag = range.cloneContents();
  const span = document.createElement('span');
  // 取选区起始处的实际字号作为基准
  let base = 15;
  try {
    const host = range.startContainer.parentElement ? range.startContainer.parentElement.closest('span,h1,h2,h3,h4,p,li,blockquote,td,th') : null;
    if (host) base = parseFloat(getComputedStyle(host).fontSize) || 15;
  } catch (e) { /* ignore */ }
  const next = Math.max(10, Math.min(72, Math.round(base + delta * 2)));
  span.style.fontSize = next + 'px';
  span.appendChild(frag);
  range.deleteContents();
  range.insertNode(span);
  // 光标落在新 span 后面
  const r2 = document.createRange();
  r2.setStartAfter(span); r2.collapse(true);
  sel.removeAllRanges(); sel.addRange(r2);
  onRichInput();
}

/** 选择文字颜色 / 背景色 */
function pickRichColor(isBg) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) { toast('请先选中要设置颜色的文字', 'info'); return; }
  const input = document.createElement('input');
  input.type = 'color';
  input.value = isBg ? '#fff3bf' : '#dc2626';
  input.style.position = 'fixed'; input.style.left = '-9999px'; input.style.top = '0';
  document.body.appendChild(input);
  input.addEventListener('input', () => {
    const color = input.value;
    try {
      richExec(isBg ? 'hiliteColor' : 'foreColor', color);
    } catch (e) { /* ignore */ }
    // 某些环境 hiliteColor 不支持，退化为 backColor
    if (isBg) { try { document.execCommand('backColor', false, color); } catch (e) { /* ignore */ } }
    onRichInput();
    input.remove();
  });
  input.addEventListener('change', () => { setTimeout(() => input.remove(), 200); });
  input.click();
}

function currentBlockTag() {
  try {
    let node = window.getSelection().anchorNode;
    while (node && node !== richEl) {
      if (node.nodeType === 1 && /^(H1|H2|H3|P|BLOCKQUOTE|LI|DIV)$/.test(node.tagName)) return node.tagName.toLowerCase();
      node = node.parentNode;
    }
  } catch (e) { /* ignore */ }
  return 'p';
}

/** 在当前选区处插入 HTML 片段（富文本编辑区） */
export function insertHtmlAtCaret(html) {
  if (!richEl) return;
  richEl.focus();
  const sel = window.getSelection();
  let ok = false;
  if (sel && sel.rangeCount && richEl.contains(sel.getRangeAt(0).commonAncestorContainer)) {
    const range = sel.getRangeAt(0);
    range.deleteContents();
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    const frag = tpl.content;
    const last = frag.lastChild;
    range.insertNode(frag);
    if (last) {
      const r = document.createRange();
      r.setStartAfter(last);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
    }
    ok = true;
  }
  if (!ok) richEl.insertAdjacentHTML('beforeend', html);
  onRichInput();
}

function htmlTable(rows, cols) {
  let h = '<table><thead><tr>';
  for (let c = 1; c <= cols; c++) h += `<th>列 ${c}</th>`;
  h += '</tr></thead><tbody>';
  for (let r = 2; r <= rows; r++) {
    h += '<tr>';
    for (let c = 1; c <= cols; c++) h += `<td><br></td>`;
    h += '</tr>';
  }
  h += '</tbody></table><p><br></p>';
  return h;
}

function onRichKeydown(e) {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && (e.key === 'b' || e.key === 'B') && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); richExec('bold'); updateRichToolbarState(); return; }
  if (mod && (e.key === 'i' || e.key === 'I') && !e.shiftKey) { e.preventDefault(); richExec('italic'); updateRichToolbarState(); return; }
  if (mod && (e.key === 'u' || e.key === 'U') && !e.shiftKey) { e.preventDefault(); richExec('underline'); updateRichToolbarState(); return; }
  if (mod && e.key === 's') { e.preventDefault(); persistNote(true).then(() => toast('已保存', 'ok')); return; }
  if (e.key === 'Tab') {
    e.preventDefault();
    document.execCommand('insertText', false, '  ');
    return;
  }
  // 在空编辑区按回车，避免产生 <div> 怪异结构
  if (e.key === 'Enter' && mod) { /* 保留 Ctrl+Enter 默认 */ }
}

function onRichPaste(e) {
  const cd = e.clipboardData;
  if (!cd) return;
  // 1) 粘贴图片（截图 / 复制的图片文件）
  const files = cd.files && cd.files.length ? Array.from(cd.files) : [];
  const imgFile = files.find(f => /^image\//.test(f.type));
  if (imgFile) {
    e.preventDefault();
    const reader = new FileReader();
    reader.onload = async () => { await insertImageDataUrl(String(reader.result), imgFile.name || '粘贴的图片.png'); };
    reader.readAsDataURL(imgFile);
    return;
  }
  // 2) 粘贴的 HTML / 文本走默认（保持纯文本更安全？这里保留默认富文本粘贴，但清理脚本）
  const html = cd.getData('text/html');
  if (html) {
    e.preventDefault();
    const clean = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/on\w+="[^"]*"/gi, '');
    insertHtmlAtCaret(clean);
  }
}

function onRichDrop(e) {
  e.preventDefault();
  e.stopPropagation();
  const dt = e.dataTransfer;
  if (!dt) return;
  const files = dt.files ? Array.from(dt.files) : [];
  const imgFile = files.find(f => /^image\//.test(f.type));
  if (imgFile) {
    const reader = new FileReader();
    reader.onload = async () => { await insertImageDataUrl(String(reader.result), imgFile.name || '拖入的图片.png'); };
    reader.readAsDataURL(imgFile);
    return;
  }
  // 拖入本地图片路径（file.path，Electron 下可用）
  const p = (imgFile && imgFile.path) || (files[0] && files[0].path);
  if (p) {
    const low = p.toLowerCase();
    if (/\.(png|jpe?g|gif|bmp|webp|svg)$/.test(low)) {
      if (document.activeElement !== richEl) richEl.focus();
      insertImageFile(p);
    }
  }
}

function updateRichToolbarState() {
  if (!inRich()) return;
  const map = [['bold', 'bold'], ['italic', 'italic'], ['underline', 'underline'], ['strike', 'strikeThrough']];
  for (const [a, cmd] of map) {
    const btn = document.querySelector(`.tbtn[data-rich="${a}"]`);
    if (!btn) continue;
    try { btn.classList.toggle('on', document.queryCommandState(cmd)); } catch (e) { /* ignore */ }
  }
}

/* ================= Markdown ⇄ 富文本 转换 ================= */
export async function toggleFormat() {
  const note = state.activeNote;
  if (!note) return;
  const cur = fmtOf(note);
  if (cur === 'md') {
    // Markdown → 富文本（用主进程 markdown-it 渲染成 HTML 正文）
    const md = inputEl.value || '';
    let html = '';
    try {
      const res = await api.md.renderDoc(md, '');
      html = stripDocShell((res && res.html) || '');
      if (!html.trim()) html = '<p><br></p>';
    } catch (e) { html = '<p>' + esc(md) + '</p>'; }
    note.format = 'html';
    note.content = html;
    setEditorFormat('html');
    richEl.innerHTML = html;
    refreshPreview();
    updateStatus();
    setDirty(true);
    $('#doc-title').textContent = note.title + ' · 富文本页面';
    toast('已转为富文本页面，可直接编辑并插入图片', 'ok');
  } else {
    // 富文本 → Markdown：把 HTML 内容转成 Markdown（保留标题/列表/引用/链接/图片等基本结构）
    const html = richEl.innerHTML || '';
    const md = htmlToMarkdown(html);
    note.format = 'md';
    note.content = md;
    setEditorFormat('md');
    inputEl.value = md;
    refreshPreview();
    updateStatus();
    setDirty(true);
    $('#doc-title').textContent = note.title + ' · Markdown 笔记';
    toast('已转为 Markdown 页面（复杂样式可能被简化）', 'ok');
  }
  scheduleSave();
}

/** 去掉主进程 markdownToHtml 返回的 <style> 与 <article> 外壳，只留正文 */
export function stripDocShell(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/^\s*<article[^>]*>/i, '')
    .replace(/<\/article>\s*$/i, '')
    .trim();
}

/** 简版 HTML → Markdown（用于富文本转回 Markdown） */
export function htmlToMarkdown(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = String(html || '');
  const walk = (node) => {
    if (node.nodeType === 11) return Array.from(node.childNodes).map(walk).join('');
    if (node.nodeType === 3) return node.textContent.replace(/\u00a0/g, ' ');
    if (node.nodeType !== 1) return '';
    const tag = node.tagName.toLowerCase();
    const inner = () => Array.from(node.childNodes).map(walk).join('');
    switch (tag) {
      case 'h1': return '\n# ' + inner().trim() + '\n';
      case 'h2': return '\n## ' + inner().trim() + '\n';
      case 'h3': return '\n### ' + inner().trim() + '\n';
      case 'h4': case 'h5': case 'h6': return '\n#### ' + inner().trim() + '\n';
      case 'p': case 'div': return '\n' + inner() + '\n';
      case 'br': return '\n';
      case 'strong': case 'b': return '**' + inner() + '**';
      case 'em': case 'i': return '*' + inner() + '*';
      case 'del': case 's': case 'strike': return '~~' + inner() + '~~';
      case 'u': return inner();
      case 'code': return '`' + node.textContent + '`';
      case 'pre': return '\n```\n' + node.textContent + '\n```\n';
      case 'blockquote': return '\n' + inner().split('\n').map(l => l ? '> ' + l : '>').join('\n') + '\n';
      case 'ul': return '\n' + Array.from(node.children).map(li => '- ' + htmlToMarkdown(li.innerHTML).trim()).join('\n') + '\n';
      case 'ol': return '\n' + Array.from(node.children).map((li, i) => (i + 1) + '. ' + htmlToMarkdown(li.innerHTML).trim()).join('\n') + '\n';
      case 'a': return '[' + inner() + '](' + (node.getAttribute('href') || '') + ')';
      case 'img': return '![' + (node.getAttribute('alt') || '图片') + '](' + (node.getAttribute('src') || '') + ')';
      case 'figure': return inner();
      case 'figcaption': return '';
      case 'hr': return '\n---\n';
      case 'table': {
        const rows = Array.from(node.querySelectorAll('tr'));
        if (!rows.length) return '';
        const out = rows.map(tr => '| ' + Array.from(tr.children).map(td => td.textContent.trim()).join(' | ') + ' |');
        out.splice(1, 0, '| ' + Array.from(rows[0].children).map(() => '---').join(' | ') + ' |');
        return '\n' + out.join('\n') + '\n';
      }
      default: return inner();
    }
  };
  return walk(tpl.content).replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

/* ---------- 编辑/新建笔记 ---------- */
export function newNote(kind = 'md', target = {}) {
  const now = Date.now();
  // kind: 'md' | 'rich' | 'blank'
  const format = kind === 'rich' ? 'html' : 'md';
  const nbId = target.notebookId || state.currentNotebookId || (state.notebooks[0] && state.notebooks[0].id) || '';
  const nb = state.notebooks.find(x => x.id === nbId);
  const secId = target.sectionId || state.currentSectionId || (nb && nb.sections[0] && nb.sections[0].id) || '';
  let title = '未命名笔记';
  let content = '';
  if (kind === 'blank') { title = '空白便签'; content = ''; }
  else if (kind === 'rich') { title = '未命名页面'; content = '<h1>未命名页面</h1><p><br></p>'; }
  else { content = '# 未命名笔记\n\n'; }
  const note = {
    id: uid('note'), title, content, format,
    createdAt: now, updatedAt: now, filePath: null,
    notebookId: nbId, sectionId: secId,
  };
  api.store.addNote(note).then(saved => {
    const n = saved || note;
    state.notes.unshift(n);
    state.view = 'editor';
    emit('notes:changed');
    emit('view:editor');
    openNoteInEditor(n);
    setTimeout(() => { (format === 'html' ? richEl : inputEl).focus(); }, 60);
    if (kind === 'md') setTimeout(() => { inputEl.setSelectionRange(0, inputEl.value.length); }, 80);
  });
}

/* 从文件打开并进入编辑（md/txt/html/code/json） */
export async function openTextFileInEditor(filePath) {
  try {
    const { meta, data } = await api.file.read(filePath);
    let note = state.notes.find(n => n.filePath === filePath);
    if (!note) {
      const now = Date.now();
      const ext = (meta.ext || '').toLowerCase();
      note = {
        id: uid('note'), title: meta.name.replace(/\.[^.]+$/, ''), content: data.text || '',
        format: ext === 'html' || ext === 'htm' ? 'html' : 'md',
        createdAt: now, updatedAt: now, filePath,
        notebookId: (state.notebooks[0] || {}).id || '',
        sectionId: ((state.notebooks[0] || {}).sections || [{}])[0].id || '',
      };
      await api.store.addNote(note);
      state.notes.unshift(note);
      emit('notes:changed');
    } else {
      note.content = data.text || '';
      note.updatedAt = Date.now();
    }
    state.view = 'editor';
    state.currentFile = filePath;
    emit('view:editor');
    openNoteInEditor(note);
  } catch (e) { toast('打开失败：' + (e.message || e), 'err'); }
}

/* 文件另存为（编辑器内） */
export async function saveNoteAs() {
  if (!state.activeNote) return;
  const isHtml = fmtOf(state.activeNote) === 'html';
  try {
    const res = await api.file.saveAs({
      defaultName: (state.activeNote.title || '未命名笔记') + (isHtml ? '.html' : '.md'),
      filters: isHtml
        ? [{ name: 'HTML 文档', extensions: ['html'] }, { name: '全部文件', extensions: ['*'] }]
        : [{ name: 'Markdown 笔记', extensions: ['md'] }, { name: '纯文本', extensions: ['txt'] }, { name: '全部文件', extensions: ['*'] }],
      content: isHtml ? ('<!DOCTYPE html>\n<html lang="zh-CN">\n<head><meta charset="utf-8"><title>' + esc(state.activeNote.title || '未命名笔记') + '</title></head>\n<body>\n' + (state.activeNote.content || '') + '\n</body>\n</html>') : (state.activeNote.content || ''),
    });
    if (res && res.ok) {
      state.activeNote.filePath = res.filePath;
      state.notePath = res.filePath;
      await api.store.updateNote(state.activeNote.id, { filePath: res.filePath });
      $('#stat-path').textContent = res.filePath;
      setDirty(false);
      toast('已另存为 ' + res.filePath.split(/[\\/]/).pop(), 'ok');
    }
  } catch (e) { toast('另存为失败：' + (e.message || e), 'err'); }
}

export function focusEditor() {
  if (!state.activeNote) return;
  if (fmtOf(state.activeNote) === 'html' && richEl) richEl.focus();
  else if (inputEl) inputEl.focus();
}

export { onRichInput };
