/* Markdown 预览渲染 + 代码高亮 */
import { libs, sanitize } from './libs.js';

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

/** 渲染 Markdown 到目标容器（含公式、任务列表、代码高亮） */
export function renderMarkdownTo(container, markdown) {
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
}

/** 渲染富文本 HTML（内容为编辑器产出的 HTML，经 DOMPurify 清理后展示） */
export function renderHtmlTo(container, html) {
  if (!container) return;
  container.innerHTML = sanitize(html || '');
  container.querySelectorAll('a[href]').forEach(a => { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener'); });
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
