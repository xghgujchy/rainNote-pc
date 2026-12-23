// 自测：验证 导出管线（MD/TXT/HTML/DOCX/CSV/XLSX）与 docx 结构
const fs = require('fs');
const os = require('os');
const path = require('path');
const { exportNote, stripMarkdown, makeDocxBuffer } = require('../src/main/core/exporters.js');

const md = [
  '# 测试笔记',
  '',
  '这是一段**加粗**和*斜体*文字，还有 `inline code`。',
  '',
  '## 二级标题',
  '',
  '- 项目一',
  '- 项目二',
  '  - 子项',
  '- [x] 已完成任务',
  '- [ ] 待办任务',
  '',
  '1. 第一',
  '2. 第二',
  '',
  '> 引用一段话',
  '',
  '| 姓名 | 年龄 | 城市 |',
  '| --- | --- | --- |',
  '| 张三 | 25 | 北京 |',
  '| 李四 | 30 | 上海 |',
  '',
  '```python',
  'def hello(name):',
  '    print(f"hi {name}")',
  '```',
  '',
  '行内公式 $E=mc^2$，块级：',
  '',
  '$$',
  '\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}',
  '$$',
  '',
  '---',
  '',
  '![测试图片](https://example.com/x.png)',
  '',
].join('\n');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moji-test-'));
  for (const t of ['md', 'txt', 'html', 'docx', 'csv', 'xlsx']) {
    try {
      const r = await exportNote({ target: t, note: { title: '测试笔记', content: md }, filePath: path.join(dir, 'out.' + t) });
      console.log('export', t, 'OK', r.size);
    } catch (e) { console.log('export', t, 'FAIL', e.stack); }
  }
  // 校验 docx 是合法 zip 且包含关键部件
  try {
    const JSZip = require('jszip');
    const buf = fs.readFileSync(path.join(dir, 'out.docx'));
    const zip = await JSZip.loadAsync(buf);
    const names = Object.keys(zip.files);
    console.log('docx parts:', names.join(', '));
    const docXml = await zip.file('word/document.xml').async('string');
    console.log('docx size:', buf.length, 'has table:', docXml.includes('<w:tbl>'), 'has heading:', docXml.includes('Heading1'), 'has numbering:', docXml.includes('<w:numPr>'));
    const bad = /&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/.exec(docXml);
    console.log('xml entity issue:', bad ? bad[0] : 'none');
  } catch (e) { console.log('docx check FAIL', e.stack); }
  console.log('DIR=' + dir);
})();
