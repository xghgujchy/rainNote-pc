'use strict';
/**
 * 文档格式双向转换：
 *   · Word (.docx) → PDF ：mammoth 把 docx 转成语义 HTML（图片内嵌 data URL），
 *     由主进程的隐藏窗口 printHtmlToPdf 打印成 A4 PDF。
 *   · PDF → Word (.docx) ：pdf.js 按坐标提取文字并重组段落 / 标题 / 列表 / 表格，
 *     再交给 html2docx.buildDocx 生成标准 .docx。
 *
 * 说明：本模块只做「内容转换」，不弹对话框、不打印（打印由 main.js 调用）。
 */
const fs = require('fs');
const path = require('path');
const { buildDocx } = require('./html2docx');

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* =====================================================================
 * 1. Word (.docx) → 用于打印的完整 HTML
 * ===================================================================== */

const DOCX_PRINT_CSS = `
@page { size: A4; margin: 18mm 16mm 16mm 16mm; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; }
body {
  font-family: "Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Source Han Sans SC", "SimSun", sans-serif;
  font-size: 10.5pt; line-height: 1.72; color: #1f2328;
  word-wrap: break-word; overflow-wrap: anywhere;
}
p { margin: 0 0 8pt; }
h1, h2, h3, h4, h5, h6 { color: #0f172a; line-height: 1.35; margin: 14pt 0 7pt; page-break-after: avoid; }
h1 { font-size: 20pt; margin-top: 0; }
h2 { font-size: 16pt; }
h3 { font-size: 13.5pt; }
h4 { font-size: 12pt; }
h5 { font-size: 11pt; }
h6 { font-size: 10.5pt; }
strong, b { font-weight: 700; }
a { color: #2563eb; text-decoration: underline; }
ul, ol { margin: 0 0 8pt; padding-left: 22pt; }
li { margin: 2pt 0; }
table { border-collapse: collapse; width: 100%; margin: 8pt 0 10pt; page-break-inside: avoid; }
th, td { border: 1px solid #9aa4b2; padding: 4pt 6pt; vertical-align: top; text-align: left; word-break: break-word; }
th { background: #eef2f7; font-weight: 700; }
blockquote { margin: 8pt 0; padding: 4pt 10pt; border-left: 3pt solid #3b82f6; background: #f1f5ff; color: #334155; }
pre { margin: 8pt 0; padding: 8pt 10pt; background: #f6f8fa; border: 1px solid #e2e8f0; border-radius: 3pt; font-family: Consolas, "Courier New", monospace; font-size: 9pt; line-height: 1.5; white-space: pre-wrap; word-break: break-all; page-break-inside: avoid; }
code { font-family: Consolas, "Courier New", monospace; font-size: 9.5pt; background: #f1f5f9; padding: 0 3pt; border-radius: 2pt; }
pre code { background: transparent; padding: 0; }
img { max-width: 100%; height: auto; page-break-inside: avoid; }
hr { border: 0; border-top: 1px solid #cbd5e1; margin: 12pt 0; }
sub, sup { font-size: 75%; line-height: 0; }
`;

/** 把 mammoth 产出的正文 HTML 包成可打印的完整 HTML 文档 */
function wrapDocxPrintHtml(title, bodyHtml) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${esc(title || '文档')}</title>
<style>${DOCX_PRINT_CSS}</style>
</head>
<body>${bodyHtml || ''}</body>
</html>`;
}

/**
 * Word (.docx) → 可打印 HTML
 * @param {string} filePath .docx 路径
 * @returns {Promise<{html:string,title:string,warnings:number}>}
 */
async function docxToPrintHtml(filePath) {
  if (!filePath || !fs.existsSync(filePath)) throw new Error('文件不存在: ' + filePath);
  const ext = path.extname(filePath).toLowerCase();
  if (ext !== '.docx') throw new Error('仅支持 .docx 格式的 Word 文档（.doc 旧格式请先用 Word/WPS 另存为 .docx）');
  let mammoth;
  try { mammoth = require('mammoth'); } catch (e) { throw new Error('缺少 Word 解析依赖 mammoth'); }
  let res;
  try {
    res = await mammoth.convertToHtml({ path: filePath });
  } catch (e) {
    throw new Error('Word 文档解析失败：' + (e.message || e));
  }
  const bodyHtml = String((res && res.value) || '').trim();
  if (!bodyHtml) throw new Error('Word 文档中没有可转换为 PDF 的内容');
  const title = path.basename(filePath, path.extname(filePath));
  return { html: wrapDocxPrintHtml(title, bodyHtml), title, warnings: (res.messages || []).length };
}

/* =====================================================================
 * 2. PDF → 文字结构 → Word (.docx)
 * ===================================================================== */

const SENT_END = /[。！？!?；;：:…]["'”’」』）)\]】》.]*$/;
const BULLET_RE = /^[•·▪◦●○■□◆◇▫‣⁃\-–—*]\s*/;
const ORDERED_RE = /^(?:\d{1,3}|[一二三四五六七八九十]{1,3})\s*[.、．)）]\s*/;
const CHAPTER_HINT = /^(第\s*[0-9０-９零〇一二三四五六七八九十百千万两]+\s*[章节回卷集篇部幕]|(?:\d+(?:\.\d+){0,3})\s+\S|Chapter\s+[0-9IVXLC]+|序章|序言|前言|引言|楔子|尾声|后记|附录|目录)/i;

function isCjkChar(ch) {
  return /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/.test(ch || '');
}

function weightedMedian(list) {
  if (!list.length) return 0;
  const arr = list.slice().sort((a, b) => a.s - b.s);
  let total = 0;
  for (const it of arr) total += it.n;
  let acc = 0;
  for (const it of arr) { acc += it.n; if (acc >= total / 2) return it.s; }
  return arr[arr.length - 1].s;
}

/** 把一组文字项（同一行）按 x 排序并合并成若干「单元格片段」（远距离空隙视为分列） */
function buildSegments(items) {
  const sorted = items.slice().sort((a, b) => a.x - b.x);
  const segs = [];
  for (const it of sorted) {
    const size = it.size || 12;
    const s = it.str;
    if (!s || !s.trim()) continue;
    const last = segs[segs.length - 1];
    if (!last || it.x - last.xEnd > size * 2.2) {
      segs.push({ text: s, xMin: it.x, xEnd: it.x + it.w });
    } else {
      const gap = it.x - last.xEnd;
      if (gap > size * 0.18) {
        const a = last.text.slice(-1), b = s.slice(0, 1);
        // 中文与中文之间不补空格（PDF 常见逐字断项）；其余缺字距时补一个空格
        if (!(isCjkChar(a) && isCjkChar(b))) last.text += ' ';
      }
      last.text += s;
      last.xEnd = Math.max(last.xEnd, it.x + it.w);
    }
  }
  for (const sg of segs) sg.text = sg.text.replace(/\s+/g, ' ').trim();
  return segs.filter(sg => sg.text);
}

/** 用 pdf.js 逐页提取文字，并按 y 坐标合并成「行」 */
async function extractPdfLines(pdfPathOrBuffer) {
  const pdfjs = require('pdfjs-dist/legacy/build/pdf.js');
  const root = path.dirname(require.resolve('pdfjs-dist/package.json'));
  const data = Buffer.isBuffer(pdfPathOrBuffer) ? new Uint8Array(pdfPathOrBuffer) : new Uint8Array(fs.readFileSync(pdfPathOrBuffer));
  let doc;
  try {
    doc = await pdfjs.getDocument({
      data,
      cMapUrl: path.join(root, 'cmaps') + path.sep,
      cMapPacked: true,
      standardFontDataUrl: path.join(root, 'standard_fonts') + path.sep,
      useSystemFonts: true,
      disableFontFace: true,
      isEvalSupported: false,
      verbosity: 0,
    }).promise;
  } catch (e) {
    if (e && /password/i.test(e.name || e.message || '')) throw new Error('PDF 已加密，无法转换');
    throw new Error('PDF 解析失败：' + (e.message || e));
  }
  const pages = [];
  let totalChars = 0;
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const view = page.view || [0, 0, 595, 842];
    const pageWidth = Math.abs((view[2] || 595) - (view[0] || 0));
    const tc = await page.getTextContent();
    const lines = [];
    let cur = null; // 当前行 { y, height, items:[] }
    const flush = () => {
      if (!cur) return;
      const segs = buildSegments(cur.items);
      if (segs.length) {
        const xMin = Math.min(...segs.map(s => s.xMin));
        const xEnd = Math.max(...segs.map(s => s.xEnd));
        const height = cur.height || 12;
        const text = segs.map(s => s.text).join(' ');
        if (text) {
          lines.push({ y: cur.y, xMin, xEnd, height, width: Math.max(1, pageWidth), segments: segs, text });
          totalChars += text.length;
        }
      }
      cur = null;
    };
    for (const it of (tc.items || [])) {
      if (typeof it.str !== 'string') continue;
      const tr = it.transform || [1, 0, 0, 1, 0, 0];
      const x = tr[4], y = tr[5];
      const size = Math.abs(it.height || Math.hypot(tr[2], tr[3])) || 12;
      const w = Math.abs(it.width || 0) || (it.str.length * size);
      if (!it.str || !it.str.trim()) {
        if (it.hasEOL) flush();
        continue;
      }
      if (!cur) {
        cur = { y, height: size, items: [{ str: it.str, x, w, size }] };
      } else {
        const tol = Math.max(2, Math.min(cur.height, size) * 0.45);
        if (Math.abs(y - cur.y) > tol) {
          flush();
          cur = { y, height: size, items: [{ str: it.str, x, w, size }] };
        } else {
          cur.items.push({ str: it.str, x, w, size });
          cur.height = Math.max(cur.height, size);
        }
      }
      if (it.hasEOL) flush();
    }
    flush();
    // 按阅读顺序：y 从大到小；同一行再按 x
    lines.sort((a, b) => (Math.abs(b.y - a.y) > 1.5 ? b.y - a.y : a.xMin - b.xMin));
    pages.push({ page: p, width: pageWidth, lines });
  }
  try { doc.destroy(); } catch (e) {}
  return { pages, totalChars };
}

function joinPdfText(a, b) {
  if (!a) return b;
  if (!b) return a;
  // 英文断词：行尾连字符 + 小写开头 → 直接拼接
  if (/[A-Za-z]-$/.test(a) && /^[a-z]/.test(b)) return a.slice(0, -1) + b;
  if (/[A-Za-z0-9,.;:!?)]$/.test(a) && /^[A-Za-z0-9(]/.test(b)) return a + ' ' + b;
  return a + b;
}

/** 该行是否像表格行（2 列及以上，列间距明显大于正常字距） */
function isTableLikeLine(ln) {
  if (!ln.segments || ln.segments.length < 2) return false;
  if (ln.segments.some(s => s.text.length > 80)) return false;
  for (let i = 1; i < ln.segments.length; i++) {
    if (ln.segments[i].xMin - ln.segments[i - 1].xEnd > Math.max(14, ln.height * 2.2)) return true;
  }
  return false;
}

/** 连续表格行 → 按列对齐的二维表 */
function buildTableBlock(run) {
  const colX = [];
  for (const ln of run) for (const sg of ln.segments) {
    if (!colX.some(x => Math.abs(x - sg.xMin) <= 12)) colX.push(sg.xMin);
  }
  colX.sort((a, b) => a - b);
  const rows = run.map(ln => {
    const cells = new Array(colX.length).fill('');
    for (const sg of ln.segments) {
      let best = 0, bestD = Infinity;
      for (let i = 0; i < colX.length; i++) {
        const d = Math.abs(colX[i] - sg.xMin);
        if (d < bestD) { bestD = d; best = i; }
      }
      cells[best] = cells[best] ? cells[best] + ' ' + sg.text : sg.text;
    }
    return cells;
  }).filter(r => r.some(c => c));
  return { type: 'table', rows, text: rows.map(r => r.join('\t')).join('\n') };
}

/** 行 → 语义块（标题 / 段落 / 列表项 / 表格） */
function linesToBlocks(pages) {
  const sizeStat = [];
  for (const pg of pages) for (const ln of pg.lines) sizeStat.push({ s: ln.height, n: ln.text.length });
  const bodySize = weightedMedian(sizeStat) || 12;
  const blocks = [];
  for (const pg of pages) {
    const lines = pg.lines;
    if (!lines.length) continue;
    let pageLeft = Infinity, pageRight = 0;
    for (const ln of lines) { pageLeft = Math.min(pageLeft, ln.xMin); pageRight = Math.max(pageRight, ln.xEnd); }
    const textWidth = Math.max(1, pageRight - pageLeft);
    let open = null;
    const close = () => { if (open) { blocks.push(open); open = null; } };
    for (let idx = 0; idx < lines.length; idx++) {
      const ln = lines[idx];
      const t = ln.text.replace(/\s+/g, ' ').trim();
      if (!t) continue;
      // 表格：连续 2 行及以上的多列行
      if (isTableLikeLine(ln)) {
        const run = [];
        while (idx < lines.length && isTableLikeLine(lines[idx])) { run.push(lines[idx]); idx++; }
        idx--;
        if (run.length >= 2) { close(); blocks.push(buildTableBlock(run)); continue; }
        // 只有一行多列 → 当普通文本处理（继续走下方逻辑）
        const lnOnly = run[0];
        if (!lnOnly) continue;
        // 单行多列退化为普通行
        const tOnly = lnOnly.text;
        if (isHeadingLine(tOnly, lnOnly.height, bodySize)) {
          close();
          const level = headingLevel(tOnly, lnOnly.height, bodySize);
          blocks.push({ type: 'h', level, text: tOnly });
        } else {
          if (open && !SENT_END.test(open.text) && open.endsNearRight) open.text = joinPdfText(open.text, tOnly);
          else { close(); open = { type: 'p', text: tOnly, endsNearRight: (lnOnly.xEnd - pageLeft) >= textWidth * 0.8 }; }
        }
        continue;
      }
      if (isHeadingLine(t, ln.height, bodySize)) {
        close();
        blocks.push({ type: 'h', level: headingLevel(t, ln.height, bodySize), text: t });
        continue;
      }
      const isBulletItem = BULLET_RE.test(t);
      const isOrderedItem = !isBulletItem && ORDERED_RE.test(t) && t.length <= 220;
      if (isBulletItem || isOrderedItem) {
        close();
        open = {
          type: 'li', ordered: isOrderedItem,
          text: t.replace(isOrderedItem ? ORDERED_RE : BULLET_RE, ''),
          endsNearRight: (ln.xEnd - pageLeft) >= textWidth * 0.8,
        };
        continue;
      }
      if (open && !SENT_END.test(open.text) && open.endsNearRight) {
        open.text = joinPdfText(open.text, t);
        open.endsNearRight = (ln.xEnd - pageLeft) >= textWidth * 0.8;
        continue;
      }
      close();
      open = { type: 'p', text: t, endsNearRight: (ln.xEnd - pageLeft) >= textWidth * 0.8 };
    }
    close();
  }
  return blocks;
}

function isHeadingLine(t, height, bodySize) {
  const ratio = height / bodySize;
  if (t.length > 80) return false;
  if (SENT_END.test(t) || BULLET_RE.test(t)) return false;
  return ratio >= 1.22 || (ratio >= 1.08 && CHAPTER_HINT.test(t));
}

function headingLevel(t, height, bodySize) {
  const ratio = height / bodySize;
  if (ratio >= 1.75 || /^第\s*[0-9０-９零〇一二三四五六七八九十百千万两]+\s*[章篇卷部回]/.test(t)) return 1;
  if (ratio >= 1.4) return 2;
  return 3;
}

function blocksToHtml(blocks) {
  let html = '';
  let list = null;
  const closeList = () => {
    if (list) { html += list.ordered ? '</ol>' : '</ul>'; list = null; }
  };
  for (const b of blocks) {
    if (b.type === 'li') {
      if (!list || list.ordered !== b.ordered) {
        closeList();
        list = { ordered: b.ordered };
        html += b.ordered ? '<ol>' : '<ul>';
      }
      html += `<li>${esc(b.text)}</li>`;
      continue;
    }
    closeList();
    if (b.type === 'h') {
      html += `<h${b.level}>${esc(b.text)}</h${b.level}>`;
    } else if (b.type === 'table') {
      if (!b.rows.length) continue;
      const cols = Math.max(...b.rows.map(r => r.length));
      html += '<table>';
      b.rows.forEach((row, ri) => {
        const tag = ri === 0 ? 'th' : 'td';
        html += '<tr>';
        for (let c = 0; c < cols; c++) html += `<${tag}>${esc(row[c] || '')}</${tag}>`;
        html += '</tr>';
      });
      html += '</table>';
    } else {
      html += `<p>${esc(b.text)}</p>`;
    }
  }
  closeList();
  return html;
}

/**
 * PDF → Word (.docx)
 * @param {string|Buffer} pdfPathOrBuffer PDF 路径或字节
 * @param {{title?:string}} opts
 * @returns {Promise<{buffer:Buffer,pages:number,blocks:number,headings:number,paragraphs:number,chars:number,text:string}>}
 */
async function pdfToDocx(pdfPathOrBuffer, opts = {}) {
  const { pages, totalChars } = await extractPdfLines(pdfPathOrBuffer);
  if (!totalChars || totalChars < 5) {
    throw new Error('未能从 PDF 中提取到文字内容（可能是扫描版 / 纯图片 PDF，需要先做 OCR 识别）');
  }
  const blocks = linesToBlocks(pages);
  if (!blocks.length) throw new Error('未能从 PDF 中提取到可编辑的段落');
  const bodyHtml = blocksToHtml(blocks);
  const title = opts.title || '';
  const buffer = await buildDocx(bodyHtml, { title: '', docTitle: title || '文档' });
  const text = blocks.map(b => b.text || '').join('\n');
  return {
    buffer,
    pages: pages.length,
    blocks: blocks.length,
    headings: blocks.filter(b => b.type === 'h').length,
    paragraphs: blocks.filter(b => b.type === 'p').length,
    tables: blocks.filter(b => b.type === 'table').length,
    chars: totalChars,
    text,
  };
}

module.exports = { docxToPrintHtml, pdfToDocx, wrapDocxPrintHtml, linesToBlocks, blocksToHtml };
