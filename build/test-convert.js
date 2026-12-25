// 自测：Word ↔ PDF 转换核心（docx → 可打印 HTML、PDF → docx）
// 运行：node build/test-convert.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const JSZip = require('jszip');
const mammoth = require('mammoth');
const { docxToPrintHtml, pdfToDocx, linesToBlocks, blocksToHtml } = require('../src/main/core/convert.js');

const FIX = path.join(__dirname, 'fixtures');
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra != null ? extra : ''); }
}
async function expectReject(name, fn, includes) {
  try { await fn(); ok(name, false, '没有抛出异常'); }
  catch (e) { ok(name, !includes || String(e.message || e).includes(includes), String(e.message || e)); }
}

(async () => {
  /* ---------- 1. Word → 可打印 HTML ---------- */
  const h = await docxToPrintHtml(path.join(FIX, 'summary.docx'));
  ok('docx→printHtml 生成完整 HTML', /^<!DOCTYPE html>/.test(h.html) && /<style>/.test(h.html) && h.html.includes('</html>'));
  ok('docx→printHtml 含 A4 打印样式', h.html.includes('@page') && h.html.includes('size: A4'));
  ok('docx→printHtml 标题为文件名', h.title === 'summary');
  const bodyHtml = h.html.slice(h.html.indexOf('<body>'));
  ok('docx→printHtml 正文含标题与段落', bodyHtml.includes('季度总结') && bodyHtml.includes('工作回顾') && bodyHtml.includes('本季度完成了'));
  ok('docx→printHtml 保留列表', bodyHtml.includes('<ul>') && bodyHtml.includes('项目 A'));
  ok('docx→printHtml 保留表格与加粗', bodyHtml.includes('<table>') && bodyHtml.includes('<strong>'));
  await expectReject('docxToPrintHtml 拒绝非 docx', () => docxToPrintHtml(path.join(FIX, 'minutes.txt')), '.docx');
  await expectReject('docxToPrintHtml 拒绝不存在文件', () => docxToPrintHtml(path.join(FIX, 'no-such-file.docx')), '不存在');

  /* ---------- 2. PDF → Word ---------- */
  const r = await pdfToDocx(path.join(FIX, 'report.pdf'), { title: 'report' });
  ok('pdf→docx 返回非空 buffer', Buffer.isBuffer(r.buffer) && r.buffer.length > 2000, r.buffer && r.buffer.length);
  ok('pdf→docx 统计页数/标题/段落/表格', r.pages === 1 && r.headings >= 3 && r.paragraphs >= 4 && r.tables === 1, JSON.stringify({ pages: r.pages, headings: r.headings, paragraphs: r.paragraphs, tables: r.tables }));
  ok('pdf→docx 中文文字完整', ['产品需求文档', '背景', '目标', '越来越多用户希望在同一个工具中完成笔记记录与文档阅读', '支持 Markdown 笔记', '一键导出 Word / PDF', '预计 12 月完成第一版'].every(s => r.text.includes(s)), r.text);

  const zip = await JSZip.loadAsync(r.buffer);
  const names = Object.keys(zip.files);
  ok('docx 是合法 OOXML 包', ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/numbering.xml', 'word/_rels/document.xml.rels', 'docProps/core.xml'].every(n => names.includes(n)), names.join(','));
  const docXml = await zip.file('word/document.xml').async('string');
  const coreXml = await zip.file('docProps/core.xml').async('string');
  ok('docx 含标题层级（Heading1 / Heading2）', docXml.includes('w:val="Heading1"') && docXml.includes('w:val="Heading2"'));
  ok('docx 含真实表格（w:tbl + 单元格）', docXml.includes('<w:tbl>') && docXml.includes('模块') && docXml.includes('完成'));
  ok('docx 不额外插入文件名标题段落', !docXml.includes('<w:t>report</w:t>') && coreXml.includes('<dc:title>report</dc:title>'));
  ok('docx 含加粗/字号/颜色格式', docXml.includes('<w:b/>') && docXml.includes('<w:sz w:val="48"/>') && docXml.includes('<w:color w:val="0f172a"/>'));

  const back = await mammoth.convertToHtml({ buffer: r.buffer });
  ok('生成的 docx 可被 mammoth 解析回 HTML', back.value.includes('<h1>') && back.value.includes('<h2>') && back.value.includes('<table>') && back.value.includes('产品需求文档'));

  /* ---------- 3. 结构启发式（多页 / 列表 / 段落续行） ---------- */
  const pp = (y, h, segs) => ({ y, height: h, xMin: segs[0][1], xEnd: segs[segs.length - 1][1] + segs[segs.length - 1][2], segments: segs.map(([text, xMin, w]) => ({ text, xMin, xEnd: xMin + w })), text: segs.map(s => s[0]).join(' ') });
  const fakePages = [{
    width: 595,
    lines: [
      pp(780, 22, [['第一章 总则', 30, 200]]),
      pp(740, 12, [['这是一段很长的正文，用来验证段落续行逻辑，', 30, 300]]),
      pp(720, 12, [['因为上一行没有结束标点且贴近右边界，', 30, 290]]),
      pp(700, 12, [['所以应该被合并到同一个段落里。', 30, 220]]),
      pp(670, 12, [['- 第一项要点', 30, 90]]),
      pp(650, 12, [['- 第二项要点', 30, 90]]),
      pp(630, 12, [['1. 有序步骤一', 30, 100]]),
      pp(610, 12, [['2. 有序步骤二', 30, 100]]),
    ],
  }];
  const blocks = linesToBlocks(fakePages);
  const html = blocksToHtml(blocks);
  ok('多级标题识别为 h1', html.includes('<h1>第一章 总则</h1>'));
  ok('连续正文行合并为一段', (html.match(/<p>/g) || []).length === 1 && html.includes('所以应该被合并到同一个段落里'));
  ok('无序/有序列表识别', html.includes('<ul><li>第一项要点</li><li>第二项要点</li></ul>') && html.includes('<ol><li>有序步骤一</li><li>有序步骤二</li></ol>'), html);

  /* ---------- 4. 错误处理 ---------- */
  await expectReject('pdfToDocx 拒绝非 PDF 字节', () => pdfToDocx(Buffer.from('not a pdf')), 'PDF');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moji-convert-'));
  const badDocx = path.join(tmp, 'bad.docx');
  fs.writeFileSync(badDocx, 'not a zip');
  await expectReject('docxToPrintHtml 对损坏 docx 报解析失败', () => docxToPrintHtml(badDocx), '解析失败');

  console.log(`\n${pass + fail} 项测试：PASS ${pass} / FAIL ${fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('测试异常', e); process.exit(1); });
