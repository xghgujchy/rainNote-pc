'use strict';
/**
 * 轻量 HTML → DOCX 生成器（零额外依赖，直接产出标准 OOXML 包）
 * 支持: 标题 h1-h6 / 段落 / 有序无序列表 / 任务列表 / 表格 / 代码块 / 引用 / 分割线 / 图片(本地) / 粗体斜体删除线行内代码 / 超链接文字
 */
const JSZip = require('jszip');
const fs = require('fs');
const path = require('path');

const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function rPr(fmt = {}) {
  let out = '';
  if (fmt.code) out += '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:eastAsia="Microsoft YaHei"/>';
  if (fmt.b) out += '<w:b/><w:bCs/>';
  if (fmt.i) out += '<w:i/><w:iCs/>';
  if (fmt.strike) out += '<w:strike/>';
  if (fmt.color) out += `<w:color w:val="${fmt.color}"/>`;
  if (fmt.size) out += `<w:sz w:val="${fmt.size}"/><w:szCs w:val="${fmt.size}"/>`;
  if (fmt.highlight) out += `<w:highlight w:val="${fmt.highlight}"/>`;
  if (fmt.shd) out += `<w:shd w:val="clear" w:color="auto" w:fill="${fmt.shd}"/>`;
  if (fmt.underline) out += '<w:u w:val="single"/>';
  return out ? `<w:rPr>${out}</w:rPr>` : '';
}

function run(text, fmt = {}) {
  if (text == null || text === '') return '';
  return `<w:r>${rPr(fmt)}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
}

function para(runsXml, opts = {}) {
  let pPr = '';
  const style = [];
  if (opts.style) pPr += `<w:pStyle w:val="${opts.style}"/>`;
  if (opts.keepNext) pPr += '<w:keepNext/>';
  if (opts.spacing) pPr += opts.spacing;
  if (opts.ind) pPr += opts.ind;
  if (opts.jc) pPr += `<w:jc w:val="${opts.jc}"/>`;
  if (opts.borderLeft) pPr += `<w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="${opts.borderLeft}"/></w:pBdr>`;
  if (opts.shd) pPr += `<w:shd w:val="clear" w:color="auto" w:fill="${opts.shd}"/>`;
  if (opts.numPr) pPr += opts.numPr;
  if (!runsXml) runsXml = '';
  return `<w:p><w:pPr>${pPr}</w:pPr>${runsXml}</w:p>`;
}

/** 简单 HTML 解析：返回 token 流 */
function parseHtml(html) {
  const out = [];
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*?)(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(html))) {
    if (m[5] !== undefined) { out.push({ type: 'text', text: decode(m[5]) }); continue; }
    const tag = m[2].toLowerCase();
    out.push({ type: m[1] ? 'close' : 'open', tag, attrs: m[3] || '', self: !!m[4] });
  }
  return out;
}

function decode(s) {
  return s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

function attr(attrs, name) {
  const m = new RegExp(name + '\\s*=\\s*"([^"]*)"', 'i').exec(attrs || '');
  return m ? m[1] : '';
}

/**
 * 把 HTML 转成 WordprocessingML body 片段
 * @param {string} html
 * @param {{images?: Array<{relId:string, id:number, w:number, h:number, cx:number, cy:number}>}} ctx
 */
function htmlToBody(html, ctx) {
  const body = [];
  const stack = []; // {tag, fmt, list?}
  let fmt = { b: false, i: false, strike: false, code: false, color: null, underline: false };
  const defaultFmt = { ...fmt };
  const resetFmt = () => { fmt = { ...defaultFmt }; };
  let inPre = false, preText = '';
  let quoteDepth = 0;
  let curList = null; // {type:'ul'|'ol', level, items:[]}
  let listStack = [];
  let tableState = null; // {rows:[], curRow:null, curCell:null, isHead:false}
  let cellBuf = [];
  let listItemDepth = 0;
  let linkHref = '';

  function runsToXml(runs, forceFmt = {}) {
    return runs.map(r => {
      if (r.img) return run(r.img.token, {});
      return run(r.text, { ...r.fmt, ...forceFmt });
    }).join('');
  }
  function pushInline(text, img) {
    const item = img ? { img, fmt: {} } : { text, fmt: { ...fmt } };
    if (tableState && tableState.curCell) { tableState.curCell.runs.push(item); return; }
    if (body._heading) { body._heading.runs.push(item); return; }
    if (!body._para) { body._para = { runs: [], fmt: { ...fmt }, list: curList ? { type: curList.type, level: curList.level } : null, quote: quoteDepth }; }
    body._para.runs.push(item);
  }
  function flushPara() {
    const p = body._para;
    if (!p) return;
    body._para = null;
    const runsXml = runsToXml(p.runs);
    const isList = p.list;
    let opts = { spacing: '<w:spacing w:before="60" w:after="120" w:line="400" w:lineRule="auto"/>' };
    let numPr = '';
    if (isList) {
      numPr = `<w:numPr><w:ilvl w:val="${Math.min(isList.level, 8)}"/><w:numId w:val="${isList.type === 'ol' ? 2 : 1}"/></w:numPr>`;
      opts = { spacing: '<w:spacing w:before="40" w:after="40" w:line="380" w:lineRule="auto"/>', numPr };
    }
    if (p.quote) opts = { ...opts, borderLeft: '3b82f6', shd: 'f1f5ff', ind: '<w:ind w:left="240"/>' };
    body.push(para(runsXml, opts));
  }

  function flushCell() {
    if (tableState && tableState.curCell) {
      const runsXml = runsToXml(tableState.curCell.runs, tableState.isHead ? { b: true } : {});
      tableState.curRow.cells.push(runsXml || run(' '));
      tableState.curCell = null;
    }
  }

  function restoreFmt() {
    const top = stack[stack.length - 1];
    if (top && top.fmt) fmt = { ...top.fmt };
    else if (!stack.some(x => x.fmt)) resetFmt();
  }

  for (const tk of parseHtml(html)) {
    if (tk.type === 'text') {
      if (inPre) { preText += tk.text; continue; }
      // 压缩空白
      let t = tk.text.replace(/[ \t\r\n]+/g, ' ');
      if (!t.trim() && !body._para) continue;
      if (tableState && !tableState.curCell) continue; // 表格结构空白
      pushInline(t);
      continue;
    }
    const { tag, attrs, self } = tk;
    if (tk.type === 'open') {
      switch (tag) {
        case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6':
          flushPara(); stack.push({ tag, kind: 'heading', level: +tag[1] }); body._heading = { level: +tag[1], runs: [] }; continue;
        case 'p': case 'div': case 'section': case 'article': case 'header': case 'footer':
          if (tag === 'div' || tag === 'section') { stack.push({ tag }); continue; }
          flushPara(); stack.push({ tag, kind: 'p' }); continue;
        case 'br': pushInline('\n'); continue;
        case 'hr': flushPara(); body.push(para('', { spacing: '<w:spacing w:before="120" w:after="120"/>' }) .replace('<w:pPr>', '<w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="cbd5e1"/></w:pBdr>')); continue;
        case 'strong': case 'b': fmt = { ...fmt, b: true }; stack.push({ fmt: { ...fmt } }); continue;
        case 'em': case 'i': fmt = { ...fmt, i: true }; stack.push({ fmt: { ...fmt } }); continue;
        case 'del': case 's': case 'strike': fmt = { ...fmt, strike: true }; stack.push({ fmt: { ...fmt } }); continue;
        case 'mark': fmt = { ...fmt, highlight: 'yellow' }; stack.push({ fmt: { ...fmt } }); continue;
        case 'code': fmt = { ...fmt, code: true, color: 'be123c' }; stack.push({ fmt: { ...fmt } }); continue;
        case 'pre': inPre = true; preText = ''; stack.push({ tag }); continue;
        case 'blockquote': flushPara(); quoteDepth++; stack.push({ tag }); continue;
        case 'ul': case 'ol':
          flushPara();
          listStack.push({ type: tag, level: listStack.length });
          curList = listStack[listStack.length - 1];
          stack.push({ tag }); continue;
        case 'li':
          flushPara();
          stack.push({ tag, kind: 'li' }); continue;
        case 'table':
          flushPara();
          tableState = { rows: [], curRow: null, curCell: null, isHead: false };
          stack.push({ tag }); continue;
        case 'thead': if (tableState) tableState.headMode = true; stack.push({ tag }); continue;
        case 'tbody': if (tableState) tableState.headMode = false; stack.push({ tag }); continue;
        case 'tr':
          if (tableState) { tableState.curRow = { cells: [], isHead: !!tableState.headMode }; }
          stack.push({ tag }); continue;
        case 'th': case 'td':
          if (tableState) {
            if (!tableState.curRow) tableState.curRow = { cells: [], isHead: tag === 'th' };
            tableState.isHead = tag === 'th';
            tableState.curCell = { runs: [] };
          }
          stack.push({ tag }); continue;
        case 'img': {
          const src = attr(attrs, 'src');
          const alt = attr(attrs, 'alt');
          const img = resolveImage(src, ctx);
          if (img) {
            if (tableState && tableState.curCell) tableState.curCell.runs.push({ text: alt || '[图片]', fmt: {} });
            else pushInline('', img);
          } else if (alt) pushInline(`[图片: ${alt}]`);
          continue;
        }
        case 'a': linkHref = attr(attrs, 'href'); stack.push({ tag }); continue;
        case 'span': case 'u': case 'small': case 'sub': case 'sup': case 'kbd': case 'abbr':
          if (tag === 'u') fmt = { ...fmt, underline: true };
          stack.push({ tag, fmt: { ...fmt } }); continue;
        default: stack.push({ tag }); continue;
      }
    } else {
      // close
      switch (tag) {
        case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': {
          const h = body._heading;
          body._heading = null;
          const lvl = h ? h.level : 1;
          const sizes = { 1: 48, 2: 36, 3: 30, 4: 26, 5: 24, 6: 22 };
          const runsXml = h ? runsToXml(h.runs, { b: true, size: sizes[lvl], color: lvl <= 2 ? '0f172a' : '1e293b' }) : '';
          body.push(`<w:p><w:pPr><w:pStyle w:val="Heading${lvl}"/><w:spacing w:before="${lvl <= 2 ? 360 : 240}" w:after="140"/><w:keepNext/></w:pPr>${runsXml}</w:p>`);
          restoreFmt(); stack.pop(); continue;
        }
        case 'p': case 'div': case 'section': case 'article': case 'header': case 'footer':
          restoreFmt(); stack.pop(); continue;
        case 'strong': case 'b': case 'em': case 'i': case 'del': case 's': case 'strike': case 'mark': case 'code': case 'u': case 'span': case 'a':
          restoreFmt(); stack.pop(); continue;
        case 'pre': {
          inPre = false;
          const lines = preText.replace(/\n$/, '').split('\n');
          stack.pop();
          for (const ln of lines) {
            body.push(`<w:p><w:pPr><w:pStyle w:val="Code"/><w:shd w:val="clear" w:color="auto" w:fill="0f172a"/><w:spacing w:before="0" w:after="0" w:line="280" w:lineRule="auto"/></w:pPr>${run(ln || ' ', { code: true, color: 'e2e8f0', size: 19 })}</w:p>`);
          }
          body.push(para('', { spacing: '<w:spacing w:after="60"/>' }));
          continue;
        }
        case 'blockquote': quoteDepth = Math.max(0, quoteDepth - 1); flushPara(); restoreFmt(); stack.pop(); continue;
        case 'ul': case 'ol':
          flushPara(); listStack.pop(); curList = listStack[listStack.length - 1] || null; restoreFmt(); stack.pop(); continue;
        case 'li': flushPara(); restoreFmt(); stack.pop(); continue;
        case 'table': {
          flushCell();
          stack.pop();
          if (tableState) { const ts = tableState; tableState = null; body.push(tableXml(ts)); }
          continue;
        }
        case 'thead': case 'tbody': restoreFmt(); stack.pop(); continue;
        case 'tr':
          if (tableState && tableState.curRow) { flushCell(); tableState.rows.push(tableState.curRow); tableState.curRow = null; }
          restoreFmt(); stack.pop(); continue;
        case 'th': case 'td':
          flushCell(); restoreFmt(); stack.pop(); continue;
        default: restoreFmt(); stack.pop(); continue;
      }
    }
  }
  flushPara();
  return body.join('');
}

function tableXml(ts) {
  const rows = ts.rows.filter(r => r.cells.length);
  if (!rows.length) return '';
  const cols = Math.max(...rows.map(r => r.cells.length));
  const width = Math.floor(9000 / cols);
  let xml = `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>` +
    ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(s => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="dbe2ea"/>`).join('') +
    `</w:tblBorders><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${Array.from({ length: cols }).map(() => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>`;
  for (const r of rows) {
    xml += '<w:tr>';
    for (let i = 0; i < cols; i++) {
      const cell = r.cells[i] || '';
      const shade = r.isHead ? '<w:shd w:val="clear" w:color="auto" w:fill="f1f5f9"/>' : '';
      xml += `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${shade}</w:tcPr><w:p><w:pPr><w:spacing w:before="40" w:after="40"/></w:pPr>${cell}</w:p></w:tc>`;
    }
    xml += '</w:tr>';
  }
  xml += '</w:tbl>';
  return xml;
}

function resolveImage(src, ctx) {
  if (!ctx || !src) return null;
  if (src.startsWith('data:image/')) {
    try {
      const m = /^data:image\/([a-zA-Z0-9+.-]+);base64,(.*)$/.exec(src);
      if (!m) return null;
      const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
      const buf = Buffer.from(m[2], 'base64');
      if (buf.length > 8 * 1024 * 1024) return null;
      return ctx.addImage(buf, ext, src);
    } catch (e) { return null; }
  }
  if (/^https?:\/\//i.test(src)) return null;
  try {
    let p = decodeURIComponent(src.replace(/^file:\/\/\//i, '').replace(/^file:\/\//i, ''));
    if (!path.isAbsolute(p) && ctx.baseDir) p = path.join(ctx.baseDir, p);
    if (!fs.existsSync(p)) return null;
    const st = fs.statSync(p);
    if (st.size > 8 * 1024 * 1024) return null;
    const ext = (path.extname(p).slice(1) || 'png').toLowerCase().replace('jpeg', 'jpg');
    if (!/^(png|jpg|gif|bmp|webp)$/.test(ext)) return null;
    return ctx.addImage(fs.readFileSync(p), ext, src);
  } catch (e) { return null; }
}

/** 构建 .docx（标准 OOXML 包），返回 Promise<Buffer> */
function buildDocx(html, opts = {}) {
  const images = [];
  let imageSeq = 0;
  const ctx = {
    baseDir: opts.baseDir || '',
    addImage(buf, ext, src) {
      imageSeq++;
      const img = { seq: imageSeq, ext, buf, src };
      img.relId = 'rIdImg' + img.seq;
      img.fileName = `media/image${img.seq}.${img.ext}`;
      images.push(img);
      const cx = 4.6 * 914400; // 最大宽度约 4.6 英寸
      const cy = Math.round(cx * 0.62);
      return {
        token: `\u0001DRAW${img.relId}|${img.seq}|${cx}|${cy}\u0001`,
        relId: img.relId, seq: img.seq, cx, cy,
      };
    },
  };
  let bodyXml = htmlToBody(html, ctx);
  // 把占位符文本替换为真正的图片 drawing XML
  for (const img of images) {
    const cx = 4.6 * 914400, cy = Math.round(4.6 * 914400 * 0.62);
    const token = `\u0001DRAW${img.relId}|${img.seq}|${cx}|${cy}\u0001`;
    const runRe = new RegExp('<w:r>\\s*<w:t[^>]*>' + escapeRe(esc(token)) + '</w:t>\\s*</w:r>');
    bodyXml = bodyXml.replace(runRe, () => drawingRun(img.relId, img.seq, cx, cy));
  }

  // 文档属性里的标题（与正文标题分开，PDF 转 Word 时正文不再额外插入文件名标题）
  const title = esc(opts.docTitle != null ? opts.docTitle : (opts.title || '文档'));
  const footer = opts.footer !== false;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${W_NS}><w:body>
${opts.title ? `<w:p><w:pPr><w:jc w:val="left"/><w:spacing w:after="240"/></w:pPr>${run(opts.title, { b: true, size: 40, color: '0f172a' })}</w:p>` : ''}
${bodyXml}
<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="851" w:footer="992" w:gutter="0"/>${footer ? '<w:footerReference w:type="default" r:id="rIdFooter1"/>' : ''}</w:sectPr>
</w:body></w:document>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Microsoft YaHei" w:eastAsia="Microsoft YaHei" w:hAnsi="Microsoft YaHei" w:cs="Microsoft YaHei"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="360" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="48"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:sz w:val="30"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:outlineLvl w:val="3"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading5"><w:name w:val="heading 5"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:outlineLvl w:val="4"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading6"><w:name w:val="heading 6"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:outlineLvl w:val="5"/></w:pPr><w:rPr><w:b/><w:sz w:val="22"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code Block"/><w:basedOn w:val="Normal"/><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="19"/></w:rPr></w:style>
</w:styles>`;

  const footerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:jc w:val="center"/></w:pPr>${run('— ', { color: '94a3b8', size: 18 })}<w:r><w:rPr><w:color w:val="94a3b8"/><w:sz w:val="18"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:rPr><w:color w:val="94a3b8"/><w:sz w:val="18"/></w:rPr><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:rPr><w:color w:val="94a3b8"/><w:sz w:val="18"/></w:rPr><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:rPr><w:color w:val="94a3b8"/><w:sz w:val="18"/></w:rPr><w:t>1</w:t></w:r><w:r><w:rPr><w:color w:val="94a3b8"/><w:sz w:val="18"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r>${run(' —', { color: '94a3b8', size: 18 })}</w:p></w:ftr>`;

  const numberingXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${[0, 1, 2, 3, 4, 5, 6, 7, 8].map(l => `<w:lvl w:ilvl="${l}"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="${['', '', '▪', '◦'][Math.min(l, 3)] || '▪'}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${420 + l * 420}" w:hanging="420"/></w:pPr><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:hint="default"/></w:rPr></w:lvl>`).join('')}</w:abstractNum>
<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${[0, 1, 2, 3, 4, 5, 6, 7, 8].map(l => `<w:lvl w:ilvl="${l}"><w:start w:val="1"/><w:numFmt w:val="${['decimal', 'lowerLetter', 'lowerRoman'][l % 3]}"/><w:lvlText w:val="%${l + 1}."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${420 + l * 420}" w:hanging="420"/></w:pPr></w:lvl>`).join('')}</w:abstractNum>
<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
</w:numbering>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Default Extension="png" ContentType="image/png"/>
<Default Extension="jpg" ContentType="image/jpeg"/>
<Default Extension="jpeg" ContentType="image/jpeg"/>
<Default Extension="gif" ContentType="image/gif"/>
<Default Extension="bmp" ContentType="image/bmp"/>
<Default Extension="webp" ContentType="image/webp"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

  let docRels = `<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
<Relationship Id="rIdNum" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>`;
  if (footer) docRels += `<Relationship Id="rIdFooter1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>`;
  for (const img of images) {
    docRels += `<Relationship Id="${img.relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${img.fileName}"/>`;
  }

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${docRels}</Relationships>`;

  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const coreXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:title>${title}</dc:title><dc:creator>rainNote</dc:creator><cp:lastModifiedBy>rainNote</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;
  const appXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>rainNote</Application></Properties>`;

  const zip = new JSZip();
  zip.file('[Content_Types].xml', contentTypes);
  zip.file('_rels/.rels', rootRels);
  zip.file('docProps/core.xml', coreXml);
  zip.file('docProps/app.xml', appXml);
  zip.file('word/document.xml', documentXml);
  zip.file('word/styles.xml', stylesXml);
  zip.file('word/numbering.xml', numberingXml);
  if (footer) zip.file('word/footer1.xml', footerXml);
  zip.file('word/_rels/document.xml.rels', docRelsXml);
  for (const img of images) zip.file('word/' + img.fileName, img.buf, { binary: true });
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

function drawingRun(relId, id, cx, cy) {
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${id}" name="Picture ${id}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="image${id}.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}

module.exports = { buildDocx };
