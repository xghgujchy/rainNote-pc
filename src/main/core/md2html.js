'use strict';
/**
 * Markdown 渲染引擎（统一输出带内联样式的 HTML，供编辑预览 / 导出 Word / PDF / HTML 复用）
 */
const path = require('path');
const MarkdownIt = require('markdown-it');
const mdMath = require('markdown-it-mathjax3');

const md = new MarkdownIt({
  html: true,
  linkify: true,
  typographer: false,
  breaks: false,
  langPrefix: 'language-',
});

// 数学公式（$...$ 行内，$$...$$ 块级）
try {
  md.use(mdMath, { tex: { inlineMath: [['$', '$'], ['\\(', '\\)']], displayMath: [['$$', '$$'], ['\\[', '\\]']] } });
} catch (e) { /* 可选依赖，失败则降级为普通文本 */ }

// 任务列表 - [ ] / - [x]
md.core.ruler.after('inline', 'tasklists', function tasklists(state) {
  const tokens = state.tokens;
  for (let i = 2; i < tokens.length; i++) {
    if (tokens[i].type !== 'inline') continue;
    if (tokens[i - 1].type !== 'paragraph_open' || tokens[i - 2].type !== 'list_item_open') continue;
    const inline = tokens[i];
    const m = /^\[([ xX])\]\s+/.exec(inline.content);
    if (!m) continue;
    const checked = m[1].toLowerCase() === 'x';
    inline.content = inline.content.slice(m[0].length);
    if (inline.children && inline.children[0] && inline.children[0].type === 'text') {
      inline.children[0].content = inline.children[0].content.replace(/^\[([ xX])\]\s+/, '');
    }
    const box = new state.Token('html_inline', '', 0);
    box.content = '<span class="task-box' + (checked ? ' checked' : '') + '">' + (checked ? '✓' : '') + '</span>';
    inline.children.unshift(box);
    tokens[i - 2].attrJoin('class', 'task-item');
  }
});

// 让代码块带上语言标签
const defaultFence = md.renderer.rules.fence;
md.renderer.rules.fence = function (tokens, idx, options, env, self) {
  const info = (tokens[idx].info || '').trim().split(/\s+/)[0];
  const html = defaultFence(tokens, idx, options, env, self);
  if (!info) return html;
  return html.replace('<pre>', '<pre data-lang="' + md.utils.escapeHtml(info) + '">');
};

/** 内联样式表 —— 导出 Word/PDF 时保持一致的排版 */
const DOC_CSS = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
body {
  font-family: "Segoe UI", "Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Hiragino Sans GB", sans-serif;
  font-size: 15px; line-height: 1.78; color: #1f2937; margin: 0; background: #fff;
  -webkit-font-smoothing: antialiased; word-wrap: break-word;
}
.doc { max-width: 860px; margin: 0 auto; padding: 10px 6px; }
h1, h2, h3, h4, h5, h6 { color: #0f172a; font-weight: 700; line-height: 1.35; margin: 1.5em 0 0.6em; }
h1 { font-size: 1.9em; padding-bottom: .3em; border-bottom: 2px solid #e5e7eb; margin-top: .4em; }
h2 { font-size: 1.5em; padding-bottom: .25em; border-bottom: 1px solid #eef0f3; }
h3 { font-size: 1.25em; }
h4 { font-size: 1.08em; }
h5, h6 { font-size: 1em; color: #475569; }
p { margin: 0.7em 0; }
a { color: #2563eb; text-decoration: none; border-bottom: 1px solid #bfdbfe; }
strong { font-weight: 700; color: #0f172a; }
em { font-style: italic; }
del { color: #94a3b8; }
hr { border: none; border-top: 1px solid #e2e8f0; margin: 1.8em 0; }
blockquote { margin: 1em 0; padding: .55em 1.1em; border-left: 4px solid #3b82f6; background: #f1f5ff; color: #334155; border-radius: 0 8px 8px 0; }
blockquote p { margin: .35em 0; }
ul, ol { padding-left: 1.6em; margin: .6em 0; }
li { margin: .28em 0; }
li.task-item { list-style: none; margin-left: -1.25em; }
.task-box { display: inline-block; width: 1.05em; height: 1.05em; line-height: 1.05em; text-align: center; border: 1.5px solid #94a3b8; border-radius: 4px; margin-right: .45em; font-size: .8em; vertical-align: -0.08em; color: #fff; }
.task-box.checked { background: #3b82f6; border-color: #3b82f6; }
code { font-family: "JetBrains Mono", "Cascadia Code", Consolas, "SF Mono", Menlo, monospace; font-size: .88em; background: #f1f5f9; color: #be123c; padding: .12em .38em; border-radius: 4px; }
pre { background: #0f172a; color: #e2e8f0; padding: 14px 16px; border-radius: 10px; overflow-x: auto; line-height: 1.55; font-size: .88em; margin: 1em 0; position: relative; }
pre code { background: transparent; color: inherit; padding: 0; font-size: 1em; white-space: pre; }
pre[data-lang]::before { content: attr(data-lang); position: absolute; top: 0; right: 0; padding: 2px 10px; font-size: 11px; color: #94a3b8; background: #1e293b; border-radius: 0 10px 0 8px; letter-spacing: .04em; }
table { border-collapse: collapse; width: 100%; margin: 1em 0; font-size: .95em; display: table; }
th, td { border: 1px solid #dbe2ea; padding: 7px 12px; text-align: left; vertical-align: top; }
th { background: #f1f5f9; font-weight: 700; color: #0f172a; }
tr:nth-child(even) td { background: #fafbfc; }
img { max-width: 100%; height: auto; border-radius: 8px; margin: .4em 0; }
kbd { font-family: Consolas, monospace; font-size: .85em; padding: .1em .45em; border: 1px solid #cbd5e1; border-bottom-width: 2px; border-radius: 4px; background: #f8fafc; }
mark { background: #fef08a; padding: 0 .15em; border-radius: 2px; }
mjx-container { overflow-x: auto; overflow-y: hidden; max-width: 100%; }
mjx-container[display="true"] { margin: 1em 0 !important; text-align: center; }
.callout { border-left: 4px solid #3b82f6; background: #eff6ff; padding: 10px 14px; border-radius: 0 8px 8px 0; margin: 1em 0; }
@media print { body { font-size: 12pt; } .doc { max-width: none; padding: 0; } pre { white-space: pre-wrap; word-break: break-all; } }
`;

/** 把正文 HTML 套进文档外壳（inline=true 输出完整 HTML 文件，否则输出内联样式片段） */
function documentHtml(body, title, inline) {
  const t = title ? escapeHtml(title) : '文档';
  if (inline) {
    // 传入完整独立 HTML 文件（导出 .html）
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t}</title>
<style>${DOC_CSS}
body { background: #f3f5f9; padding: 28px 16px; }
.sheet { background: #fff; max-width: 920px; margin: 0 auto; padding: 44px 56px; border-radius: 14px; box-shadow: 0 8px 30px rgba(15,23,42,.08); }
@media print { body { background: #fff; padding: 0; } .sheet { box-shadow: none; padding: 0; border-radius: 0; } }
</style>
</head>
<body>
<article class="doc sheet">
${body || ''}
</article>
</body>
</html>`;
  }
  return `<style>${DOC_CSS}</style><article class="doc">${body || ''}</article>`;
}

/** 把 Markdown 转成文档级 HTML（含 <style>） */
function markdownToHtml(markdown, opts = {}) {
  return documentHtml(md.render(markdown || ''), opts.title, !!opts.inline);
}

/** 富文本（HTML 正文）转成文档级 HTML */
function htmlToDocumentHtml(bodyHtml, opts = {}) {
  return documentHtml(bodyHtml || '', opts.title, !!opts.inline);
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** 预览用 HTML（渲染器内嵌，样式由渲染器页面提供） */
function markdownToPreviewHtml(markdown) {
  return md.render(markdown || '');
}

module.exports = { md, markdownToHtml, htmlToDocumentHtml, markdownToPreviewHtml, escapeHtml, DOC_CSS };
