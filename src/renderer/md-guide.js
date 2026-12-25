/* rainNote · Markdown 语法提示页（手动打开的速查表 + 示例） */
import { $, $$, toast } from './util.js';
import { api } from './state.js';
import { renderMarkdownTo } from './render.js';

/** 速查表条目：md 为插入到编辑器的源码，title 为说明 */
export const MD_GUIDE_ITEMS = [
  {
    title: '标题',
    desc: '在文字前面加 # 号，# 越多标题越小。注意 # 后面要有一个空格。',
    md: '# 一级标题\n## 二级标题\n### 三级标题',
  },
  {
    title: '加粗 / 斜体 / 删除线',
    desc: '用成对的符号把文字包起来：** 加粗，* 斜体，~~ 删除线。',
    md: '这是 **加粗文字**，这是 *斜体文字*，这是 ~~删除线~~。',
  },
  {
    title: '段落与换行',
    desc: '直接回车换行；想另起一段，就空一行。',
    md: '第一段文字。\n\n第二段文字。',
  },
  {
    title: '无序列表',
    desc: '每行以 - 或 * 开头，后面加一个空格。',
    md: '- 苹果\n- 香蕉\n- 橘子',
  },
  {
    title: '有序列表',
    desc: '每行以 数字. 开头，后面加一个空格。',
    md: '1. 打开应用\n2. 新建笔记\n3. 开始书写',
  },
  {
    title: '任务清单',
    desc: '- [ ] 表示未完成，- [x] 表示已完成。',
    md: '- [ ] 待办事项\n- [x] 已完成事项',
  },
  {
    title: '引用',
    desc: '在段落前加 > 号，适合摘录和强调。',
    md: '> 好的笔记是思考的痕迹。',
  },
  {
    title: '代码',
    desc: '行内代码用一对反引号包起来；代码块用三个反引号。',
    md: '行内代码：`console.log("你好")`\n\n```js\nfunction greet(name) {\n  return "你好，" + name;\n}\n```',
  },
  {
    title: '表格',
    desc: '第一行是表头，第二行用 --- 分隔每一列，竖线 | 分列。',
    md: '| 名称 | 数量 | 备注 |\n| --- | --- | --- |\n| 苹果 | 3 | 新鲜 |\n| 香蕉 | 5 | 待买 |',
  },
  {
    title: '链接与图片',
    desc: '链接写成 [文字](网址)；图片在方括号前加一个感叹号。',
    md: '[百度一下](https://www.baidu.com)\n\n![图片说明](图片地址)',
  },
  {
    title: '分割线',
    desc: '单独一行写三个减号 ---。',
    md: '---',
  },
  {
    title: '数学公式',
    desc: '行内公式用一对 $ 包起来，独立成行的公式用两对 $$ 包起来。',
    md: '行内公式：$E = mc^2$\n\n$$\n\\int_0^1 x^2 dx = \\frac{1}{3}\n$$',
  },
];

let guideBinded = false;

/** 打开提示页弹窗；insertFn(md) 用于把示例插入编辑器 */
export function openMdGuide(insertFn) {
  const modal = $('#mdguide-modal');
  if (!modal) return;
  modal.hidden = false;
  if (guideBinded) return;
  guideBinded = true;

  const listEl = $('#mdguide-list');
  const renderEl = $('#mdguide-render');

  MD_GUIDE_ITEMS.forEach((item, idx) => {
    const row = document.createElement('div');
    row.className = 'mg-item';
    row.dataset.idx = String(idx);
    row.innerHTML =
      '<div class="mg-title">' + item.title + '</div>' +
      '<div class="mg-desc">' + item.desc + '</div>' +
      '<pre class="mg-code"></pre>' +
      '<div class="mg-actions">' +
      '  <button class="mg-btn mg-insert" data-idx="' + idx + '">插入示例</button>' +
      '  <button class="mg-btn ghost mg-copy" data-idx="' + idx + '">复制</button>' +
      '</div>';
    listEl.appendChild(row);
  });

  /* 每一项下面放源码文本，方便直接照抄 */
  $$('#mdguide-list .mg-item').forEach((row, i) => {
    const code = row.querySelector('.mg-code');
    if (code && MD_GUIDE_ITEMS[i]) code.textContent = MD_GUIDE_ITEMS[i].md;
    // 让源码在列表中可读：改成小字号展示
    if (code) { code.style.display = 'block'; code.style.fontSize = '11.5px'; code.style.margin = '5px 0 0'; code.style.padding = '6px 8px'; code.style.borderRadius = '6px'; code.style.background = '#1f1e1c'; code.style.color = '#e8e4da'; code.style.whiteSpace = 'pre-wrap'; code.style.fontFamily = 'var(--mono)'; code.style.lineHeight = '1.5'; }
  });

  listEl.addEventListener('click', (e) => {
    const btn = e.target.closest('.mg-btn');
    if (btn) {
      const idx = parseInt(btn.dataset.idx, 10);
      const item = MD_GUIDE_ITEMS[idx];
      if (!item) return;
      if (btn.classList.contains('mg-insert')) {
        if (typeof insertFn === 'function') {
          insertFn(item.md);
          modal.hidden = true;
          toast('已插入示例：' + item.title, 'ok');
        }
      } else if (btn.classList.contains('mg-copy')) {
        try {
          api.clipboard.write(item.md);
          toast('已复制示例', 'ok');
        } catch (err) {
          toast('复制失败', 'err');
        }
      }
      return;
    }
    const row = e.target.closest('.mg-item');
    if (!row) return;
    showItem(parseInt(row.dataset.idx, 10));
  });

  /* 详情区按钮：插入当前选中项的示例 / 复制当前写法 */
  const insBtn = $('#mdguide-insert');
  const copyBtn = $('#mdguide-copy');
  if (insBtn) insBtn.onclick = () => {
    const item = currentItem();
    if (!item || typeof insertFn !== 'function') { toast('请先打开一篇笔记再插入', 'err'); return; }
    insertFn(item.md);
    modal.hidden = true;
    toast('已插入示例：' + item.title, 'ok');
  };
  if (copyBtn) copyBtn.onclick = () => {
    const item = currentItem();
    if (!item) return;
    try { api.clipboard.write(item.md); toast('已复制示例', 'ok'); }
    catch (err) { toast('复制失败', 'err'); }
  };

  /* 点开第一项 */
  showItem(0);

  function currentItem() {
    const active = $('#mdguide-list .mg-item.active');
    const idx = active ? parseInt(active.dataset.idx, 10) : 0;
    return MD_GUIDE_ITEMS[idx] || MD_GUIDE_ITEMS[0];
  }

  function showItem(idx) {
    const item = MD_GUIDE_ITEMS[idx];
    if (!item) return;
    $$('#mdguide-list .mg-item').forEach(r => r.classList.toggle('active', parseInt(r.dataset.idx, 10) === idx));
    const cur = $('#mdguide-render');
    cur.innerHTML = '';
    renderMarkdownTo(cur, item.md, { enhance: false });
    const src = $('#mdguide-src');
    if (src) src.textContent = item.md;
  }
}

/** 打开提示页（全局快捷键/菜单调用） */
export function showMdGuide() {
  openMdGuide(null);
}
