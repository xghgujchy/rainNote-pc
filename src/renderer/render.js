/* Markdown 预览渲染 + 代码高亮 */
import { libs, sanitize } from './libs.js';
import { esc, copyToClipboard } from './util.js';

const { mdEngine, hljs } = libs;

let hlReady = false;
function highlightCode(root) {
  if (!root) return;
  root.querySelectorAll('pre code').forEach((el) => {
    if (el.dataset.hl === '1') return;
    try {
      const lang = detectLang(el);
      if (lang && hljs.getLanguage(lang)) {
        el.innerHTML = hljs.highlight(el.textContent, { language: lang, ignoreIllegals: true }).value;
      } else {
        const res = hljs.highlightAuto(el.textContent);
        if (res.language) el.innerHTML = res.value;
      }
      el.dataset.hl = '1';
    } catch (e) { /* 忽略高亮失败 */ }
  });
}

function detectLang(codeEl) {
  const pre = codeEl.closest('pre');
  if (pre && pre.dataset.lang) return pre.dataset.lang.toLowerCase();
  const cls = codeEl.className || '';
  const m = /language-([\w+#-]+)/.exec(cls);
  return m ? m[1].toLowerCase() : '';
}

/** 渲染 Markdown 到目标容器（含公式、任务列表、代码高亮、目录与标题折叠） */
export function renderMarkdownTo(container, markdown, opts = {}) {
  if (!container) return;
  let html = '';
  try {
    html = mdEngine.render(markdown || '');
    html = sanitize(html);
  } catch (e) {
    html = `<pre>${String(markdown || '').replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]))}</pre>`;
  }
  container.innerHTML = html;
  container.querySelectorAll('a[href]').forEach(a => { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener'); });
  highlightCode(container);
  enhanceCodeBlocks(container);
  if (opts.enhance !== false) {
    try { enhanceMarkdown(container, opts); } catch (e) { /* 目录/折叠异常不影响正文渲染 */ }
  }
}

/* ---------------- 代码块：语言标签 + 一键复制 ---------------- */
function codeBlockText(pre) {
  const code = pre.querySelector('code');
  const raw = (code ? code.textContent : pre.textContent) || '';
  // 去掉结尾多余空行（Markdown 围栏代码块通常带一个换行）
  return String(raw).replace(/\n+$/, '');
}

async function writeClipboard(text) {
  try {
    if (window.moji && window.moji.clipboard && window.moji.clipboard.write) {
      await window.moji.clipboard.write(text);
      return true;
    }
  } catch (e) { /* 回退到浏览器剪贴板 */ }
  try {
    await copyToClipboard(text);
    return true;
  } catch (e) {
    return false;
  }
}

/** 给 Markdown 预览里的每个代码块加顶部栏（语言 + 复制按钮） */
function enhanceCodeBlocks(container) {
  if (!container) return;
  container.querySelectorAll('pre').forEach((pre) => {
    if (pre.dataset.copyReady === '1') return;
    if (pre.parentElement && pre.parentElement.classList.contains('md-code')) return;

    const wrap = document.createElement('div');
    wrap.className = 'md-code';
    pre.parentNode.insertBefore(wrap, pre);
    wrap.appendChild(pre);

    // 只有显式写了 ```语言 才显示语言标签；自动识别的语言不展示（避免把普通文本误标成 css 等）
    const lang = pre.getAttribute('data-lang') || '';
    const bar = document.createElement('div');
    bar.className = 'md-code-bar';

    const langEl = document.createElement('span');
    langEl.className = 'md-code-lang';
    langEl.textContent = lang || '代码';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'md-code-copy';
    btn.textContent = '复制';
    btn.title = '复制代码';
    btn.setAttribute('aria-label', '复制代码');

    let timer = null;
    btn.addEventListener('click', async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const text = codeBlockText(pre);
      const ok = await writeClipboard(text);
      btn.textContent = ok ? '已复制' : '复制失败';
      btn.classList.toggle('copied', ok);
      btn.classList.toggle('failed', !ok);
      clearTimeout(timer);
      timer = setTimeout(() => {
        btn.textContent = '复制';
        btn.classList.remove('copied', 'failed');
      }, 1600);
    });

    bar.appendChild(langEl);
    bar.appendChild(btn);
    wrap.insertBefore(bar, pre);
    pre.dataset.copyReady = '1';
  });
}

/* ---------------- 标题折叠 + 目录（大纲） ---------------- */
function headingLevel(node) {
  if (!node || node.nodeType !== 1) return 0;
  const m = /^h([1-6])$/i.exec(node.tagName || '');
  return m ? parseInt(m[1], 10) : 0;
}

function mdFoldMap(container) {
  if (!container.__mdFolded) container.__mdFolded = {};
  return container.__mdFolded;
}

/** 按各标题的折叠状态，隐藏属于折叠标题的内容（直到下一个同级或更高级标题） */
function applyMdFold(body) {
  const stack = [];
  const kids = body.children;
  for (let i = 0; i < kids.length; i++) {
    const child = kids[i];
    const lv = headingLevel(child);
    let hide = false;
    if (lv) {
      while (stack.length && stack[stack.length - 1].lv >= lv) stack.pop();
      for (const s of stack) { if (s.folded) { hide = true; break; } }
      child.classList.toggle('md-collapsed', hide);
      stack.push({ lv, folded: child.classList.contains('md-folded') });
    } else {
      for (const s of stack) { if (s.folded) { hide = true; break; } }
      child.classList.toggle('md-collapsed', hide);
    }
  }
}

function setMdFolded(head, on, foldedMap) {
  head.classList.toggle('md-folded', !!on);
  foldedMap[head.getAttribute('data-fold-key')] = !!on;
}

/** 展开目标标题的所有上级折叠标题 */
function unfoldMdAncestors(headings, idx, foldedMap) {
  let lv = parseInt(headings[idx].getAttribute('data-level'), 10);
  for (let i = idx - 1; i >= 0; i--) {
    const l2 = parseInt(headings[i].getAttribute('data-level'), 10);
    if (l2 < lv) {
      if (headings[i].classList.contains('md-folded')) setMdFolded(headings[i], false, foldedMap);
      lv = l2;
    }
  }
}

function enhanceMarkdown(container, opts = {}) {
  let body = container.querySelector('.md-body');
  if (!body) {
    body = document.createElement('div');
    body.className = 'md-body';
    while (container.firstChild) body.appendChild(container.firstChild);
    container.appendChild(body);
  }
  const headings = body.querySelectorAll('h1, h2, h3, h4, h5, h6');
  if (!headings.length) return;
  const foldOn = opts.fold !== false;
  const foldedMap = mdFoldMap(container);

  for (let i = 0; i < headings.length; i++) {
    const h = headings[i];
    const lv = headingLevel(h);
    const text = (h.textContent || '').replace(/\s+/g, ' ').trim();
    const key = lv + ':' + text;
    h.setAttribute('data-level', String(lv));
    h.setAttribute('data-fold-key', key);
    h.setAttribute('id', 'md-h-' + i);
    h.classList.add('md-h');
    if (foldedMap[key]) h.classList.add('md-folded');
    h.addEventListener('click', ((head, k) => (ev) => {
      if (!foldOn) return;
      const t = ev.target;
      if (t && t.closest && t.closest('a')) return; // 标题里的链接正常点击
      if (window.getSelection && String(window.getSelection()).length > 0) return; // 选字时不触发折叠
      const on = !head.classList.contains('md-folded');
      setMdFolded(head, on, foldedMap);
      applyMdFold(body);
    })(h, key));
  }

  // 2 个及以上标题才生成目录
  if (opts.toc !== false && headings.length >= 2) {
    let base = 6;
    for (let i = 0; i < headings.length; i++) base = Math.min(base, parseInt(headings[i].getAttribute('data-level'), 10));
    const toc = document.createElement('div');
    toc.className = 'md-toc';
    toc.setAttribute('data-open', '1');
    let html = '<button class="md-toc-head" type="button" aria-expanded="true">' +
      '<span class="md-toc-ico">▾</span><span class="md-toc-title">目录</span>' +
      '<span class="md-toc-count">' + headings.length + ' 个标题</span></button>' +
      '<div class="md-toc-list">';
    for (let i = 0; i < headings.length; i++) {
      const lv = parseInt(headings[i].getAttribute('data-level'), 10);
      let label = (headings[i].textContent || '').replace(/\s+/g, ' ').trim();
      if (!label) label = '标题 ' + (i + 1);
      const dep = Math.max(0, Math.min(5, lv - base));
      html += '<button class="md-toc-item lv' + dep + '" type="button" data-idx="' + i + '">' + esc(label) + '</button>';
    }
    html += '</div>';
    toc.innerHTML = html;
    body.parentNode.insertBefore(toc, body);

    const headBtn = toc.querySelector('.md-toc-head');
    headBtn.addEventListener('click', () => {
      const closing = toc.getAttribute('data-open') !== '0';
      toc.setAttribute('data-open', closing ? '0' : '1');
      headBtn.setAttribute('aria-expanded', closing ? 'false' : 'true');
      const ico = toc.querySelector('.md-toc-ico');
      if (ico) ico.textContent = closing ? '▸' : '▾';
    });

    const items = toc.querySelectorAll('.md-toc-item');
    items.forEach((item, idx) => {
      item.addEventListener('click', () => {
        const all = body.querySelectorAll('h1, h2, h3, h4, h5, h6');
        if (idx >= all.length) return;
        unfoldMdAncestors(all, idx, foldedMap);
        const target = all[idx];
        if (target.classList.contains('md-folded')) setMdFolded(target, false, foldedMap);
        applyMdFold(body);
        target.classList.add('md-flash');
        setTimeout(() => target.classList.remove('md-flash'), 1200);
        if (target.scrollIntoView) target.scrollIntoView({ block: 'start' });
      });
    });
  }

  if (foldOn) applyMdFold(body);
}

/** 渲染富文本 HTML（内容为编辑器产出的 HTML，经 DOMPurify 清理后展示） */
export function renderHtmlTo(container, html) {
  if (!container) return;
  container.innerHTML = sanitize(html || '');
  container.querySelectorAll('a[href]').forEach(a => { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener'); });
  container.__mdFolded = {};
}

/** 富文本 HTML → 纯文本（用于搜索、摘要、字数统计） */
export function htmlToPlain(html) {
  const s = String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<img[^>]*alt=["']([^"']*)["'][^>]*>/gi, ' $1 ')
    .replace(/<img[^>]*>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|div|h[1-6]|li|tr|blockquote|pre)>/gi, ' ')
    .replace(/<li[^>]*>/gi, ' ')
    .replace(/<\/t[dh]>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}

/** 从 Markdown 提取标题（第一行 # 或首个非空行） */
export function extractTitle(markdown) {
  const lines = String(markdown || '').split(/\r?\n/);
  for (const l of lines) {
    const t = l.trim();
    if (!t) continue;
    const m = /^#{1,3}\s+(.+?)\s*#*$/.exec(t);
    if (m) return m[1].trim();
    return t.replace(/[*_`~>#\[\]]/g, '').slice(0, 40) || '未命名笔记';
  }
  return '未命名笔记';
}

/** 从富文本 HTML 提取标题（第一个 h1/h2，否则取首行文字） */
export function extractTitleFromHtml(html) {
  const s = String(html || '');
  const m = /<h[12][^>]*>([\s\S]*?)<\/h[12]>/i.exec(s);
  if (m) {
    const t = htmlToPlain(m[1]).slice(0, 40);
    if (t) return t;
  }
  const plain = htmlToPlain(s);
  return plain ? plain.slice(0, 40) : '未命名笔记';
}

/** 提取摘要（自动兼容 Markdown / 富文本 HTML） */
export function extractExcerpt(markdown, len = 80, format) {
  const src = String(markdown || '');
  if (format === 'html' || /^\s*<[a-z][\s\S]*>/i.test(src)) {
    return htmlToPlain(src).slice(0, len);
  }
  return src
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~|-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, len);
}

/** 纯文本（用于搜索）：兼容 Markdown / HTML */
export function searchableText(content, format) {
  const src = String(content || '');
  if (format === 'html' || /^\s*<[a-z][\s\S]*>/i.test(src)) return htmlToPlain(src);
  return src;
}

/** 字数统计（中文按字，英文按词） */
export function countWords(text) {
  const s = String(text || '');
  const cjk = (s.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) || []).length;
  const latin = (s.replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, ' ').match(/[A-Za-z0-9]+/g) || []).length;
  return cjk + latin;
}

export { highlightCode };
