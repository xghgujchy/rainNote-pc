/* Office 文档查看器：Word (.docx) / 表格 / 演示 / EPUB / 纯文本 / HTML / 代码 / 媒体 */
import { state, api } from './state.js';
import { libs, sanitize } from './libs.js';
import { $, $$, toast, esc, fmtBytes } from './util.js';

/* ============ Word .docx ============ */
export async function renderDocx(container, meta, data, ctx) {
  const tb = $('#viewer-toolbar');
  tb.innerHTML = `
    <span class="vt-title">${esc(meta.name)}</span>
    <span class="vt-meta">Word 文档 · ${meta.sizeText}</span>
    <button class="vt-btn" id="docx-zoom-out">−</button><span class="vt-zoom" id="docx-zoom-label">100%</span><button class="vt-btn" id="docx-zoom-in">＋</button>
    <button class="vt-btn" id="docx-extract" title="转为 Markdown 笔记">转为笔记</button>
    <button class="vt-btn" id="docx-to-pdf" title="把这个 Word 文档转为 PDF">转为 PDF</button>
    <button class="vt-btn" id="docx-open-ext">系统打开</button>
    <button class="vt-btn primary" id="docx-save-md" title="另存为 Markdown">另存为 MD</button>`;
  container.innerHTML = `<div class="vb-center"><div class="viewer-loading"><div class="spinner"></div>正在解析 Word 文档…</div></div>`;
  try {
    let buf = data.bytes;
    if (!buf && data.bytesBase64) {
      const bin = atob(data.bytesBase64); const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      buf = u8.buffer;
    }
    const scroll = document.createElement('div');
    scroll.className = 'docx-scroll';
    container.innerHTML = '';
    const center = document.createElement('div');
    center.className = 'vb-center';
    center.appendChild(scroll);
    container.appendChild(center);
    let zoom = 1;
    const applyZoom = () => { scroll.style.transform = `scale(${zoom})`; scroll.style.transformOrigin = 'top center'; $('#docx-zoom-label').textContent = Math.round(zoom * 100) + '%'; };
    $('#docx-zoom-in').onclick = () => { zoom = Math.min(2.2, zoom + 0.1); applyZoom(); };
    $('#docx-zoom-out').onclick = () => { zoom = Math.max(0.5, zoom - 0.1); applyZoom(); };
    $('#docx-open-ext').onclick = () => api.file.openExternal(meta.path);
    // docx-preview 渲染
    const docx = await import('./vendor/bundle/docxpreview.js');
    await docx.renderAsync(buf, scroll, null, {
      className: 'docx', inWrapper: true, ignoreWidth: false, ignoreHeight: false, ignoreFonts: false,
      breakPages: true, ignoreLastRenderedPageBreak: true, experimental: false, trimXmlDeclaration: true, useBase64URL: true, renderHeaders: true, renderFooters: true, renderFootnotes: true, renderEndnotes: true,
    });
    // 转为 Markdown 笔记：用 mammoth 转 HTML 再转文本
    $('#docx-extract').onclick = async () => {
      try {
        const res = await libs.mammoth.convertToHtml({ arrayBuffer: buf });
        const html = res.value || '';
        const md = htmlToMarkdown(html);
        await createNoteFromImport(meta.name.replace(/\.docx$/i, ''), md, meta.path);
        toast('已导入为新笔记', 'ok');
      } catch (e) { toast('转换失败：' + e.message, 'err'); }
    };
    $('#docx-save-md').onclick = async () => {
      try {
        const res = await libs.mammoth.convertToHtml({ arrayBuffer: buf });
        const md = htmlToMarkdown(res.value || '');
        const out = await api.file.saveAs({ defaultName: meta.name.replace(/\.docx$/i, '') + '.md', filters: [{ name: 'Markdown', extensions: ['md'] }], content: md });
        if (out && out.ok) toast('已另存为 ' + out.filePath.split(/[\\/]/).pop(), 'ok');
      } catch (e) { toast('导出失败：' + e.message, 'err'); }
    };
    // Word → PDF（主进程 mammoth 转 HTML + 隐藏窗口打印，保留样式、表格、图片）
    $('#docx-to-pdf').onclick = async () => {
      const btn = $('#docx-to-pdf');
      if (!btn || btn.disabled) return;
      const old = btn.textContent;
      btn.disabled = true; btn.textContent = '正在转换…';
      try {
        const out = await api.file.docxToPdf({ filePath: meta.path });
        if (out && out.canceled) return;
        if (out && out.ok) {
          toast(`已转为 PDF：${out.filePath.split(/[\\/]/).pop()}`, 'ok', { duration: 6000, link: { text: '打开', onClick: () => api.file.openExternal(out.filePath) } });
        }
      } catch (e) {
        toast('转换失败：' + (e.message || e), 'err', { duration: 6000 });
      } finally {
        btn.disabled = false; btn.textContent = old;
      }
    };
  } catch (e) {
    showError(container, 'Word 文档解析失败', e.message || String(e));
  }
  return { cleanup() {} };
}

/** 简易 HTML → Markdown（用于 Word 转笔记） */
export function htmlToMarkdown(html) {
  const div = document.createElement('div');
  div.innerHTML = sanitize(html);
  const walk = (node, listLevel = 0, ordered = false) => {
    let out = '';
    for (const ch of Array.from(node.childNodes)) {
      if (ch.nodeType === 3) { out += ch.textContent; continue; }
      if (ch.nodeType !== 1) continue;
      const tag = ch.tagName.toLowerCase();
      const inner = walk(ch, listLevel, ordered);
      switch (tag) {
        case 'h1': out += '\n# ' + inner.trim() + '\n'; break;
        case 'h2': out += '\n## ' + inner.trim() + '\n'; break;
        case 'h3': out += '\n### ' + inner.trim() + '\n'; break;
        case 'h4': out += '\n#### ' + inner.trim() + '\n'; break;
        case 'h5': out += '\n##### ' + inner.trim() + '\n'; break;
        case 'h6': out += '\n###### ' + inner.trim() + '\n'; break;
        case 'p': { const t = inner.trim(); if (t) out += '\n' + t + '\n'; break; }
        case 'br': out += '  \n'; break;
        case 'strong': case 'b': out += '**' + inner + '**'; break;
        case 'em': case 'i': out += '*' + inner + '*'; break;
        case 'del': case 's': case 'strike': out += '~~' + inner + '~~'; break;
        case 'code': out += '`' + inner + '`'; break;
        case 'pre': out += '\n```\n' + inner.replace(/^\n+|\n+$/g, '') + '\n```\n'; break;
        case 'blockquote': out += '\n' + inner.split('\n').map(l => l ? '> ' + l : '>').join('\n') + '\n'; break;
        case 'ul': out += '\n' + Array.from(ch.children).map(li => { const t = walk(li, listLevel + 1, false).trim(); return t ? '  '.repeat(listLevel) + '- ' + t.replace(/\n/g, '\n' + '  '.repeat(listLevel + 1)) : ''; }).join('\n') + '\n'; continue;
        case 'ol': out += '\n' + Array.from(ch.children).map((li, i) => { const t = walk(li, listLevel + 1, true).trim(); return t ? '  '.repeat(listLevel) + (i + 1) + '. ' + t.replace(/\n/g, '\n' + '  '.repeat(listLevel + 1)) : ''; }).join('\n') + '\n'; continue;
        case 'li': out += inner; break;
        case 'a': { const href = ch.getAttribute('href') || ''; out += href ? `[${inner}](${href})` : inner; break; }
        case 'img': out += `![${ch.getAttribute('alt') || '图片'}](${ch.getAttribute('src') || ''})`; break;
        case 'table': out += '\n' + tableToMd(ch) + '\n'; break;
        case 'hr': out += '\n---\n'; break;
        case 'sup': out += '<sup>' + inner + '</sup>'; break;
        case 'sub': out += '<sub>' + inner + '</sub>'; break;
        default: out += inner;
      }
    }
    return out;
  };
  return walk(div).replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
function tableToMd(table) {
  const rows = Array.from(table.querySelectorAll('tr'));
  if (!rows.length) return '';
  const data = rows.map(tr => Array.from(tr.children).map(td => td.textContent.replace(/\|/g, '\\|').replace(/\n/g, ' ').trim()));
  const cols = Math.max(...data.map(r => r.length));
  const line = (r) => '| ' + Array.from({ length: cols }, (_, i) => r[i] || '').join(' | ') + ' |';
  return [line(data[0]), '| ' + Array.from({ length: cols }, () => '---').join(' | ') + ' |', ...data.slice(1).map(line)].join('\n');
}

async function createNoteFromImport(title, content, filePath) {
  const now = Date.now();
  const note = { id: 'note_' + now.toString(36) + '_' + Math.random().toString(36).slice(2, 7), title, content, createdAt: now, updatedAt: now, filePath: null, notebook: '', source: filePath };
  const saved = await api.store.addNote(note);
  state.notes.unshift(saved || note);
  // 直接进入编辑器
  const ev = new CustomEvent('note:import-open', { detail: saved || note });
  window.dispatchEvent(ev);
}

function showError(container, title, detail) {
  container.innerHTML = `<div class="vb-center"><div class="unsupported"><div class="big-file-icon" style="background:#64748b">!</div><h3>${esc(title)}</h3><p>${esc(detail || '')}</p></div></div>`;
}

/* ============ Excel / CSV ============ */
export async function renderSheet(container, meta, data, ctx) {
  const tb = $('#viewer-toolbar');
  const wb = {};
  let sheetNames = [];
  if (data.kind === 'csv') {
    sheetNames = ['Sheet1'];
    wb['Sheet1'] = { rows: data.csvData || [], merges: [], cols: [] };
  } else {
    sheetNames = data.sheets || Object.keys(data.workbook || {});
    Object.assign(wb, data.workbook || {});
  }
  let activeSheet = sheetNames[0] || 'Sheet1';
  let activeCell = null;

  tb.innerHTML = `
    <span class="vt-title">${esc(meta.name)}</span>
    <span class="vt-meta">${sheetNames.length} 个工作表 · ${meta.sizeText}</span>
    <span class="vt-sep"></span>
    <span class="vt-search"><input class="vt-input" id="sheet-search" placeholder="查找单元格…" style="width:150px"></span>
    <button class="vt-btn" id="sheet-prev" title="上一个匹配">‹</button><span class="vt-zoom" id="sheet-match">–</span><button class="vt-btn" id="sheet-next" title="下一个匹配">›</button>
    <span class="vt-sep"></span>
    <button class="vt-btn" id="sheet-open-ext">系统打开</button>
    <button class="vt-btn primary" id="sheet-save-csv" title="另存为 CSV">导出 CSV</button>`;

  container.innerHTML = `<div class="sheet-wrap"><div class="sheet-tabs" id="sheet-tabs"></div><div class="sheet-scroll" id="sheet-scroll"></div></div>`;
  const tabsEl = $('#sheet-tabs'), scrollEl = $('#sheet-scroll');

  function renderTabs() {
    tabsEl.innerHTML = sheetNames.map(sn => `<button class="sheet-tab${sn === activeSheet ? ' active' : ''}" data-sheet="${esc(sn)}">${esc(sn)}</button>`).join('');
    tabsEl.querySelectorAll('.sheet-tab').forEach(b => b.onclick = () => { activeSheet = b.dataset.sheet; renderSheetTable(); renderTabs(); });
  }

  function renderSheetTable() {
    const sheet = wb[activeSheet] || { rows: [] };
    const rows = sheet.rows || [];
    const maxCols = rows.reduce((m, r) => Math.max(m, (r || []).length), 0);
    let html = '<table class="sheet-table"><thead><tr><th class="corner">#</th>';
    for (let c = 0; c < maxCols; c++) html += `<th>${colName(c)}</th>`;
    html += '</tr></thead><tbody>';
    rows.forEach((r, ri) => {
      html += `<tr><td class="rowhead">${ri + 1}</td>`;
      for (let c = 0; c < maxCols; c++) {
        const v = r[c];
        const text = v == null ? '' : (typeof v === 'number' ? formatNum(v) : String(v));
        const isNum = typeof v === 'number';
        html += `<td data-r="${ri}" data-c="${c}" class="${isNum ? 'num' : ''}" style="${isNum ? 'text-align:right;' : ''}">${esc(text)}</td>`;
      }
      html += '</tr>';
    });
    html += '</tbody></table>';
    scrollEl.innerHTML = html;
    scrollEl.querySelectorAll('td[data-r]').forEach(td => {
      td.onclick = () => {
        scrollEl.querySelectorAll('td.sel').forEach(x => x.classList.remove('sel'));
        td.classList.add('sel');
        activeCell = { r: +td.dataset.r, c: +td.dataset.c, v: td.textContent };
      };
    });
  }
  function formatNum(v) {
    if (Number.isInteger(v)) return String(v);
    return String(Math.round(v * 1e10) / 1e10);
  }
  function colName(c) {
    let s = ''; c += 1;
    while (c > 0) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); }
    return s;
  }

  // 搜索
  let matches = [], matchIdx = -1;
  const doSearch = (kw) => {
    matches = []; matchIdx = -1;
    scrollEl.querySelectorAll('td.hit').forEach(x => x.classList.remove('hit'));
    const q = (kw || '').trim().toLowerCase();
    if (!q) { $('#sheet-match').textContent = '–'; return; }
    scrollEl.querySelectorAll('td[data-r]').forEach(td => {
      if (td.textContent.toLowerCase().includes(q)) { td.classList.add('hit'); matches.push(td); }
    });
    $('#sheet-match').textContent = matches.length ? `0/${matches.length}` : '无匹配';
    if (matches.length) { matchIdx = 0; focusMatch(); }
  };
  const focusMatch = () => {
    if (!matches.length) return;
    const td = matches[(matchIdx + matches.length) % matches.length];
    $('#sheet-match').textContent = `${((matchIdx + matches.length) % matches.length) + 1}/${matches.length}`;
    td.scrollIntoView({ block: 'center', inline: 'center' });
    td.style.outline = '2px solid #f59e0b';
    setTimeout(() => { td.style.outline = ''; }, 900);
  };

  renderTabs();
  renderSheetTable();

  $('#sheet-search').oninput = (e) => doSearch(e.target.value);
  $('#sheet-search').onkeydown = (e) => { if (e.key === 'Enter') { matchIdx = matchIdx + (e.shiftKey ? -1 : 1); focusMatch(); } };
  $('#sheet-prev').onclick = () => { if (matches.length) { matchIdx--; focusMatch(); } };
  $('#sheet-next').onclick = () => { if (matches.length) { matchIdx++; focusMatch(); } };
  $('#sheet-open-ext').onclick = () => api.file.openExternal(meta.path);
  $('#sheet-save-csv').onclick = async () => {
    const sheet = wb[activeSheet];
    const rows = sheet ? sheet.rows : [];
    const csv = (rows || []).map(r => (r || []).map(c => {
      const s = c == null ? '' : String(c);
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join(',')).join('\r\n');
    const out = await api.file.saveAs({ defaultName: meta.name.replace(/\.(xlsx|xls|csv)$/i, '') + ' - ' + activeSheet + '.csv', filters: [{ name: 'CSV 表格', extensions: ['csv'] }], content: '\uFEFF' + csv });
    if (out && out.ok) toast('已导出 ' + out.filePath.split(/[\\/]/).pop(), 'ok');
  };
  return { cleanup() {} };
}

/* ============ PowerPoint ============ */
export async function renderPptx(container, meta, data, ctx) {
  const tb = $('#viewer-toolbar');
  const slides = data.slides || [];
  tb.innerHTML = `
    <span class="vt-title">${esc(meta.name)}</span>
    <span class="vt-meta">${slides.length} 页幻灯片 · ${meta.sizeText}</span>
    <button class="vt-btn" id="pptx-open-ext">系统打开</button>
    <button class="vt-btn primary" id="pptx-to-note" title="把幻灯片内容整理为 Markdown 笔记">转为笔记</button>`;
  if (!slides.length) {
    container.innerHTML = `<div class="vb-center"><div class="unsupported"><h3>未能解析出幻灯片</h3><p>该文件可能为旧版 .ppt 格式。已为你提供「系统打开」按钮，可用 PowerPoint / WPS 打开。</p></div></div>`;
    $('#pptx-open-ext').onclick = () => api.file.openExternal(meta.path);
    $('#pptx-to-note').disabled = true;
    return { cleanup() {} };
  }
  container.innerHTML = `<div class="vb-center"><div class="pptx-grid">${slides.map(s => {
    const texts = s.texts.filter(t => t.trim());
    const title = texts[0] || `第 ${s.index} 页`;
    const lines = texts.slice(1);
    return `<div class="slide-card">
      <h3 class="slide-title">${esc(title)}</h3>
      ${lines.map(l => `<div class="slide-line">${esc(l)}</div>`).join('')}
      ${s.images.length ? `<div class="slide-imgs">${s.images.slice(0, 6).map(src => `<img src="${src}" alt="">`).join('')}</div>` : ''}
      <span class="slide-num">${s.index} / ${slides.length}</span>
    </div>`;
  }).join('')}</div></div>`;
  $('#pptx-open-ext').onclick = () => api.file.openExternal(meta.path);
  $('#pptx-to-note').onclick = async () => {
    const md = `# ${meta.name.replace(/\.pptx?$/i, '')}\n\n` + slides.map(s => {
      const texts = s.texts.filter(t => t.trim());
      if (!texts.length) return '';
      return `## 第 ${s.index} 页 · ${texts[0]}\n\n` + texts.slice(1).map(t => '- ' + t).join('\n');
    }).filter(Boolean).join('\n\n');
    await createNoteFromImport(meta.name.replace(/\.pptx?$/i, '') + '（幻灯片笔记）', md, meta.path);
    toast('已转为笔记', 'ok');
  };
  return { cleanup() {} };
}

/* ============ EPUB ============ */
export async function renderEpub(container, meta, data, ctx) {
  const tb = $('#viewer-toolbar');
  const book = data.epub || { title: meta.name, chapters: [] };
  tb.innerHTML = `
    <span class="vt-title">${esc(book.title || meta.name)}</span>
    <span class="vt-meta">${book.author ? esc(book.author) + ' · ' : ''}${book.chapters.length} 章 · ${meta.sizeText}</span>
    <button class="vt-btn" id="epub-toc-toggle">目录</button>
    <button class="vt-btn" id="epub-prev">‹ 上一章</button>
    <button class="vt-btn" id="epub-next">下一章 ›</button>
    <button class="vt-btn" id="epub-open-ext">系统打开</button>`;
  let idx = 0;
  container.innerHTML = `<div class="epub-reader"><aside class="epub-toc" id="epub-toc"></aside><div class="epub-content" id="epub-content"><div class="epub-chapter" id="epub-chapter"></div><div class="epub-nav"><button class="vt-btn" id="epub-prev2">‹ 上一章</button><button class="vt-btn" id="epub-next2">下一章 ›</button></div></div></div>`;
  const tocEl = $('#epub-toc'), chapterEl = $('#epub-chapter'), contentEl = $('#epub-content');
  if (!book.chapters.length) {
    chapterEl.innerHTML = `<div class="unsupported"><h3>未能解析出章节</h3><p>这本电子书可能使用了不支持的格式。</p></div>`;
    return { cleanup() {} };
  }
  function renderToc() {
    tocEl.innerHTML = book.chapters.map((c, i) => `<div class="epub-toc-item${i === idx ? ' active' : ''}" data-i="${i}" title="${esc(c.title)}">${esc(c.title)}</div>`).join('');
    tocEl.querySelectorAll('.epub-toc-item').forEach(el => el.onclick = () => show(+el.dataset.i));
  }
  function show(i) {
    idx = Math.max(0, Math.min(book.chapters.length - 1, i));
    const ch = book.chapters[idx];
    chapterEl.innerHTML = sanitize(ch.html || '');
    contentEl.scrollTop = 0;
    renderToc();
  }
  show(0);
  $('#epub-prev').onclick = () => show(idx - 1);
  $('#epub-next').onclick = () => show(idx + 1);
  $('#epub-prev2').onclick = () => show(idx - 1);
  $('#epub-next2').onclick = () => show(idx + 1);
  $('#epub-toc-toggle').onclick = () => { tocEl.hidden = !tocEl.hidden; };
  $('#epub-open-ext').onclick = () => api.file.openExternal(meta.path);
  return { cleanup() {} };
}

/* ============ 文本 / 代码 / JSON / HTML / SVG ============ */
export async function renderText(container, meta, data, ctx) {
  const kind = data.kind;
  const text = data.text || '';
  const tb = $('#viewer-toolbar');
  const isHtml = kind === 'html';
  const isCode = kind === 'code' || kind === 'json';
  const isSvg = kind === 'svg';
  const lines = text.split(/\r?\n/).length;

  tb.innerHTML = `
    <span class="vt-title">${esc(meta.name)}</span>
    <span class="vt-meta">${esc((ctx.meta && ctx.meta.label) || '')} · ${lines} 行 · ${meta.sizeText}</span>
    ${isHtml ? `<div class="seg" id="html-mode-seg"><button data-hm="preview" class="active">预览</button><button data-hm="source">源码</button></div>` : ''}
    ${isSvg ? `<div class="seg" id="svg-mode-seg"><button data-sm="preview" class="active">预览</button><button data-sm="source">源码</button></div>` : ''}
    <button class="vt-btn" id="text-copy">复制</button>
    ${kind !== 'svg' ? `<button class="vt-btn" id="text-open-ext">系统打开</button>` : ''}
    <button class="vt-btn primary" id="text-edit" title="在内置编辑器中打开">编辑</button>`;

  function showSource() {
    if (isCode) {
      container.innerHTML = `<div class="vb-center" style="align-items:stretch"><div class="code-wrap"><pre><code>${esc(text)}</code></pre></div></div>`;
      const codeEl = container.querySelector('code');
      try {
        const lang = (meta.ext === 'js' || meta.ext === 'mjs') ? 'javascript' : (meta.ext === 'ts' ? 'typescript' : meta.ext);
        if (libs.hljs.getLanguage(lang)) codeEl.innerHTML = libs.hljs.highlight(text, { language: lang, ignoreIllegals: true }).value;
        else codeEl.innerHTML = libs.hljs.highlightAuto(text).value;
      } catch (e) {}
    } else if (isHtml || isSvg) {
      container.innerHTML = `<div class="vb-center" style="align-items:stretch"><div class="code-wrap"><pre><code>${esc(text)}</code></pre></div></div>`;
      try { container.querySelector('code').innerHTML = libs.hljs.highlightAuto(text).value; } catch (e) {}
    } else {
      container.innerHTML = `<div class="vb-center" style="align-items:stretch"><div class="text-pane"><pre>${esc(text)}</pre></div></div>`;
    }
  }
  function showPreview() {
    if (isSvg) {
      container.innerHTML = `<div class="vb-center"><div style="background:#fff;border-radius:12px;padding:20px;box-shadow:0 2px 12px rgba(15,23,42,.08);max-width:100%">${sanitizeSvg(text)}</div></div>`;
    } else if (isHtml) {
      container.innerHTML = `<div class="vb-center"><div class="html-preview"></div></div>`;
      const box = container.querySelector('.html-preview');
      // 使用 sandbox iframe 预览，避免脚本影响主界面
      const iframe = document.createElement('iframe');
      iframe.style.cssText = 'width:100%;min-height:70vh;border:none;background:#fff;';
      iframe.setAttribute('sandbox', 'allow-same-origin');
      iframe.srcdoc = text;
      box.appendChild(iframe);
    }
  }
  function sanitizeSvg(sourceText) {
    // 仅允许 svg 标签，移除脚本与事件属性
    try {
      const doc = new DOMParser().parseFromString(sourceText, 'image/svg+xml');
      const root = doc.documentElement;
      if (!root || root.nodeName.toLowerCase() !== 'svg') return `<pre>${esc(sourceText)}</pre>`;
      root.querySelectorAll('script').forEach(s => s.remove());
      root.querySelectorAll('*').forEach(el => { Array.from(el.attributes).forEach(a => { if (/^on/i.test(a.name)) el.removeAttribute(a.name); }); });
      return new XMLSerializer().serializeToString(root);
    } catch (e) { return `<pre>${esc(sourceText)}</pre>`; }
  }

  const show = (mode) => {
    if (isSvg && mode === 'preview') showPreview();
    else if (isHtml && mode === 'preview') showPreview();
    else showSource();
  };

  show(isHtml || isSvg ? 'preview' : 'source');

  if (isHtml) {
    $$('#html-mode-seg button').forEach(b => b.onclick = () => {
      $$('#html-mode-seg button').forEach(x => x.classList.toggle('active', x === b));
      show(b.dataset.hm);
    });
  }
  if (isSvg) {
    $$('#svg-mode-seg button').forEach(b => b.onclick = () => {
      $$('#svg-mode-seg button').forEach(x => x.classList.toggle('active', x === b));
      show(b.dataset.sm);
    });
  }
  $('#text-copy').onclick = async () => { await api.clipboard.write(text); toast('已复制到剪贴板', 'ok'); };
  const extBtn = $('#text-open-ext'); if (extBtn) extBtn.onclick = () => api.file.openExternal(meta.path);
  $('#text-edit').onclick = () => { window.dispatchEvent(new CustomEvent('file:edit-request', { detail: meta })); };
  return { cleanup() {} };
}

/* ============ 图片 / 媒体 ============ */
export async function renderImage(container, meta, data, ctx) {
  const tb = $('#viewer-toolbar');
  let zoom = 1;
  tb.innerHTML = `
    <span class="vt-title">${esc(meta.name)}</span>
    <span class="vt-meta">图片 · ${meta.sizeText}</span>
    <button class="vt-btn" id="img-zoom-out">−</button><span class="vt-zoom" id="img-zoom-label">100%</span><button class="vt-btn" id="img-zoom-in">＋</button>
    <button class="vt-btn" id="img-fit">适应窗口</button>
    <button class="vt-btn" id="img-open-ext">系统打开</button>
    <button class="vt-btn primary" id="img-open-ext2">用系统看图</button>`;
  container.innerHTML = `<div class="img-viewer"><img id="img-main" src="${meta.url}" alt="${esc(meta.name)}"></div>`;
  const img = $('#img-main');
  const apply = () => { img.style.transform = `scale(${zoom})`; $('#img-zoom-label').textContent = Math.round(zoom * 100) + '%'; };
  $('#img-zoom-in').onclick = () => { zoom = Math.min(6, zoom * 1.25); apply(); };
  $('#img-zoom-out').onclick = () => { zoom = Math.max(0.2, zoom / 1.25); apply(); };
  $('#img-fit').onclick = () => { zoom = 1; apply(); };
  $('#img-open-ext').onclick = () => api.file.openExternal(meta.path);
  $('#img-open-ext2').onclick = () => api.file.openExternal(meta.path);
  img.onwheel = (e) => { if (e.ctrlKey) { e.preventDefault(); zoom = Math.max(0.2, Math.min(6, zoom * (e.deltaY < 0 ? 1.12 : 0.88))); apply(); } };
  return { cleanup() {} };
}

export async function renderMedia(container, meta, data, ctx) {
  const tb = $('#viewer-toolbar');
  const kind = data.kind;
  tb.innerHTML = `
    <span class="vt-title">${esc(meta.name)}</span>
    <span class="vt-meta">${kind === 'audio' ? '音频' : '视频'} · ${meta.sizeText}</span>
    <button class="vt-btn primary" id="media-open-ext">系统打开</button>`;
  if (kind === 'audio') {
    container.innerHTML = `<div class="vb-center"><div class="media-viewer"><div class="media-cover">♪</div><div class="media-name">${esc(meta.name)}</div><div class="media-sub">${meta.sizeText}</div><audio controls autoplay src="${meta.url}"></audio></div></div>`;
  } else {
    container.innerHTML = `<div class="vb-center"><div class="media-viewer"><video controls src="${meta.url}" playsinline></video><div class="media-name">${esc(meta.name)}</div><div class="media-sub">${meta.sizeText}</div></div></div>`;
  }
  $('#media-open-ext').onclick = () => api.file.openExternal(meta.path);
  return { cleanup() {} };
}

/* ============ 不支持 / 其他 ============ */
export async function renderUnsupported(container, meta, data, ctx) {
  const tb = $('#viewer-toolbar');
  const kind = meta.kind;
  tb.innerHTML = `
    <span class="vt-title">${esc(meta.name)}</span>
    <span class="vt-meta">${esc(meta.label || '')} · ${meta.sizeText}</span>
    <button class="vt-btn" id="un-open-ext">系统打开</button>
    <button class="vt-btn" id="un-show-folder">在文件夹中显示</button>`;
  const m = (ctx.meta || {});
  let hint = '该格式暂不支持在应用内直接渲染。';
  if (kind === 'doc') hint = '这是旧版 Word 97-2003 (.doc) 文档，浏览器内核无法直接渲染。请点击「系统打开」用 Word / WPS 打开，或先另存为 .docx 后再打开。';
  if (kind === 'xls') hint = '这是旧版 Excel 97-2003 (.xls) 工作簿，已尝试用表格引擎读取，但该文件可能加密或格式损坏。可点击「系统打开」。';
  if (kind === 'ppt') hint = '这是旧版 PowerPoint 97-2003 (.ppt) 演示文稿，暂不支持直接渲染。请点击「系统打开」用 PowerPoint / WPS 打开。';
  if (kind === 'rtf') hint = 'RTF 富文本文档暂不支持直接渲染，请使用「系统打开」。';
  if (kind === 'archive') hint = '压缩包文件请使用系统解压工具打开。';
  container.innerHTML = `<div class="vb-center"><div class="unsupported">
    <div class="big-file-icon" style="background:${(m.color || '#64748b')}">${esc(meta.label || 'FILE')}</div>
    <h3>${esc(meta.label || '文件')} · ${esc(meta.name)}</h3>
    <p>${esc(hint)}<br>大小：${esc(meta.sizeText)}</p>
    <div class="u-actions"><button class="vt-btn primary" id="un-open-ext2">用系统默认程序打开</button><button class="vt-btn" id="un-copy-path">复制路径</button></div>
  </div></div>`;
  $('#un-open-ext').onclick = () => api.file.openExternal(meta.path);
  $('#un-open-ext2').onclick = () => api.file.openExternal(meta.path);
  $('#un-show-folder').onclick = () => api.file.showInFolder(meta.path);
  $('#un-copy-path').onclick = async () => { await api.clipboard.write(meta.path); toast('路径已复制', 'ok'); };
  return { cleanup() {} };
}

/* 导出给主流程复用 */
export async function createNoteFromImportExport(title, content, filePath) {
  await createNoteFromImport(title, content, filePath);
}
