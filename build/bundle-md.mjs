import { build } from 'esbuild';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outdir = path.join(root, 'src/renderer/vendor/bundle');
fs.mkdirSync(outdir, { recursive: true });

const contents = `
import MarkdownIt from 'markdown-it';
import mdMath from 'markdown-it-mathjax3';
import hljs from 'highlight.js/lib/common';

export function createMarkdown() {
  const md = new MarkdownIt({ html: true, linkify: true, typographer: false, breaks: false, langPrefix: 'language-' });
  try {
    md.use(mdMath, { tex: { inlineMath: [['$', '$'], ['\\\\(', '\\\\)']], displayMath: [['$$', '$$'], ['\\\\[', '\\\\]']] } });
  } catch (e) { /* 公式插件失败则降级 */ }

  md.core.ruler.after('inline', 'tasklists', function (state) {
    const tokens = state.tokens;
    for (let i = 2; i < tokens.length; i++) {
      if (tokens[i].type !== 'inline') continue;
      if (tokens[i - 1].type !== 'paragraph_open' || tokens[i - 2].type !== 'list_item_open') continue;
      const inline = tokens[i];
      const m = /^\\[([ xX])\\]\\s+/.exec(inline.content);
      if (!m) continue;
      const checked = m[1].toLowerCase() === 'x';
      inline.content = inline.content.slice(m[0].length);
      if (inline.children && inline.children[0] && inline.children[0].type === 'text') {
        inline.children[0].content = inline.children[0].content.replace(/^\\[([ xX])\\]\\s+/, '');
      }
      const box = new state.Token('html_inline', '', 0);
      box.content = '<span class="task-box' + (checked ? ' checked' : '') + '">' + (checked ? '✓' : '') + '</span>';
      inline.children.unshift(box);
      tokens[i - 2].attrJoin('class', 'task-item');
    }
  });

  const defaultFence = md.renderer.rules.fence;
  md.renderer.rules.fence = function (tokens, idx, options, env, self) {
    const info = (tokens[idx].info || '').trim().split(/\\s+/)[0];
    const html = defaultFence(tokens, idx, options, env, self);
    if (!info) return html;
    if (html.includes('data-lang=')) return html;
    return html.replace('<pre>', '<pre data-lang="' + md.utils.escapeHtml(info) + '">');
  };

  md.options.highlight = function (str, lang) {
    try {
      if (lang && hljs.getLanguage(lang)) {
        return '<pre data-lang="' + md.utils.escapeHtml(lang) + '"><code class="hljs language-' + md.utils.escapeHtml(lang) + '">' + hljs.highlight(str, { language: lang, ignoreIllegals: true }).value + '</code></pre>';
      }
      const auto = hljs.highlightAuto(str);
      if (auto.language) return '<pre><code class="hljs language-' + auto.language + '">' + auto.value + '</code></pre>';
    } catch (e) { /* 忽略 */ }
    return '';
  };
  return md;
}
`;

const globalDefines = { 'process.env.NODE_ENV': '"production"' };
await build({
  stdin: { contents, resolveDir: root, loader: 'js' },
  bundle: true, format: 'esm', minify: true, outfile: path.join(outdir, 'markdown.js'),
  define: { ...globalDefines, PACKAGE_VERSION: '"3.2.2"' },
  logLevel: 'warning',
});
// 处理 mathjax 中 eval("require") 的版本探测：替换为安全常量
let js = fs.readFileSync(path.join(outdir, 'markdown.js'), 'utf8');
const before = js.length;
js = js.replace(/eval\("require"\)/g, 'null').replace(/eval\("__dirname"\)/g, '"/"');
fs.writeFileSync(path.join(outdir, 'markdown.js'), js);
console.log('built markdown.js', before, '->', js.length, 'require-eval-left:', (js.match(/eval\("require"\)/g) || []).length);
