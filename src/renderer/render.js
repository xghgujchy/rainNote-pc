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

/** 提取摘要 */
export function extractExcerpt(markdown, len = 80) {
  return String(markdown || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~|-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, len);
}

/** 字数统计（中文按字，英文按词） */
export function countWords(text) {
  const s = String(text || '');
  const cjk = (s.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) || []).length;
  const latin = (s.replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, ' ').match(/[A-Za-z0-9]+/g) || []).length;
  return cjk + latin;
}

export { highlightCode };
