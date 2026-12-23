/* Markdown 笔记编辑器 */
import { state, api, emit, on } from './state.js';
import { $, $$, toast, debounce, uid, fmtTime, esc } from './util.js';
import { renderMarkdownTo, extractTitle, extractExcerpt, countWords } from './render.js';
import { openTablePicker, tableMarkdown } from './table-picker.js';

let inputEl, previewEl, renderEl, bodyEl;
let saveTimer = null;
let binded = false;

export function initEditor() {
  inputEl = $('#md-input');
  previewEl = $('#md-preview');
  renderEl = $('#md-render');
  bodyEl = $('#editor-body');
  if (binded) return;
  binded = true;

  inputEl.addEventListener('input', onInput);
  inputEl.addEventListener('scroll', syncScroll);
  inputEl.addEventListener('keydown', onKeydown);

  $$('.tbtn[data-md]').forEach(btn => btn.addEventListener('click', () => applyMdAction(btn.dataset.md)));
  $$('#view-mode-seg button').forEach(btn => btn.addEventListener('click', () => setEditorMode(btn.dataset.vm)));
}

/* ---------- 打开一篇笔记进入编辑 ---------- */
export function openNoteInEditor(note, opts = {}) {
  if (!note) return;
  state.activeNote = note;
  state.activeNoteId = note.id;
  state.dirty = false;
  state.notePath = note.filePath || null;
  inputEl.value = note.content || '';
  setEditorMode(state.editorMode, true);
  refreshPreview();
  updateStatus();
  setDirty(false);
  $('#doc-title').textContent = note.title + ' · Markdown 笔记';
  $('#stat-path').textContent = note.filePath || '本地笔记库';
  emit('note:opened', note);
}

export function getEditorNote() {
  return state.activeNote;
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

const refreshPreviewDebounced = debounce(() => refreshPreview(), 120);

export function refreshPreview() {
  if (!renderEl) return;
  renderMarkdownTo(renderEl, inputEl ? inputEl.value : '');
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
    if (note.filePath) {
      await api.file.write(note.filePath, note.content || '');
    }
    const saved = await api.store.updateNote(note.id, {
      title: note.title, content: note.content, updatedAt: note.updatedAt, filePath: note.filePath || null, notebook: note.notebook || '',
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
  const text = inputEl.value || '';
  $('#stat-words').textContent = countWords(text) + ' 字';
  $('#stat-chars').textContent = text.length + ' 字符';
  $('#stat-lines').textContent = (text ? text.split(/\r?\n/).length : 0) + ' 行';
}

/* ---------- 工具栏动作 ---------- */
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
    case 'image': insert = '![' + (sel || '图片描述') + ']()'; break;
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
  if (mod && (e.key === 'b' || e.key === 'B') && !e.shiftKey) {
    // Ctrl+B：交给全局处理侧边栏，但编辑区内加粗用 Ctrl+Shift+B？保持简单：仅编辑区外由全局处理
  }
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

/* ---------- 编辑/新建笔记 ---------- */
export function newNote(kind = 'md') {
  const now = Date.now();
  const note = {
    id: uid('note'),
    title: kind === 'blank' ? '空白便签' : '未命名笔记',
    content: kind === 'blank' ? '' : '# 未命名笔记\n\n',
    createdAt: now, updatedAt: now, filePath: null, notebook: '',
  };
  api.store.addNote(note).then(saved => {
    state.notes.unshift(saved || note);
    state.view = 'editor';
    emit('notes:changed');
    emit('view:editor');
    openNoteInEditor(saved || note);
    setTimeout(() => { inputEl.focus(); }, 60);
    if (kind !== 'blank') {
      setTimeout(() => { inputEl.setSelectionRange(0, inputEl.value.length); }, 80);
    }
  });
}

/* 从文件打开并进入编辑（md/txt/html/code/json） */
export async function openTextFileInEditor(filePath) {
  try {
    const { meta, data } = await api.file.read(filePath);
    let note = state.notes.find(n => n.filePath === filePath);
    if (!note) {
      const now = Date.now();
      note = {
        id: uid('note'), title: meta.name.replace(/\.[^.]+$/, ''), content: data.text || '',
        createdAt: now, updatedAt: now, filePath, notebook: '',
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
  try {
    const res = await api.file.saveAs({
      defaultName: (state.activeNote.title || '未命名笔记') + '.md',
      filters: [{ name: 'Markdown 笔记', extensions: ['md'] }, { name: '纯文本', extensions: ['txt'] }, { name: '全部文件', extensions: ['*'] }],
      content: state.activeNote.content || '',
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

export function focusEditor() { if (inputEl) inputEl.focus(); }
