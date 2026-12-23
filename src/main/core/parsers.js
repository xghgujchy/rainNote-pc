'use strict';
/**
 * 各种文件类型的解析/提取（主进程侧，纯 Node，无需浏览器环境）
 *  - 文本类：直接读（自动 BOM / UTF-8 / GBK 处理交给外层）
 *  - 图片 / 音视频：返回 file:// 地址给渲染层
 *  - RAR/ZIP 等：仅提示
 */
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const { kindOf } = require('./filetypes');

/** 检测文本编码并读取 */
function readTextSmart(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) return buf.slice(2).toString('utf16le');
  if (buf.length >= 2 && buf[0] === 0xFE && buf[1] === 0xFF) {
    const swapped = Buffer.from(buf.slice(2));
    for (let i = 0; i + 1 < swapped.length; i += 2) { const t = swapped[i]; swapped[i] = swapped[i + 1]; swapped[i + 1] = t; }
    return swapped.toString('utf16le');
  }
  if (buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) return buf.slice(3).toString('utf8');
  // 无 BOM：先按 UTF-8 尝试，失败则用 GBK 兜底（Windows 中文文本常见）
  const utf8 = buf.toString('utf8');
  if (!utf8.includes('\uFFFD')) return utf8;
  try {
    const dec = new TextDecoder('gbk');
    const s = dec.decode(buf);
    if (!s.includes('\uFFFD')) return s;
  } catch (e) { /* 无 gbk 支持时忽略 */ }
  return utf8;
}

function fmtSize(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(2) + ' MB';
  return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

/** 读取给定文件并返回富信息（渲染层按 kind 选择展示组件） */
async function describeFile(filePath) {
  const st = fs.statSync(filePath);
  const kind = kindOf(filePath);
  const info = {
    path: filePath,
    name: path.basename(filePath),
    dir: path.dirname(filePath),
    ext: path.extname(filePath).replace('.', '').toLowerCase(),
    kind,
    size: st.size,
    sizeText: fmtSize(st.size),
    mtime: st.mtimeMs,
    url: 'file:///' + filePath.replace(/\\/g, '/').replace(/^\/+/, ''),
  };
  if (kind === 'image' || kind === 'audio' || kind === 'video') return info;

  if (kind === 'csv') {
    const text = readTextSmart(filePath);
    info.text = text;
    try {
      const wb = XLSX.read(text, { type: 'string', raw: true });
      const ws = wb.Sheets[wb.SheetNames[0]];
      info.sheets = wb.SheetNames;
      info.csvData = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', blankrows: false });
    } catch (e) { info.csvData = [] }
    return info;
  }
  if (kind === 'xlsx' || kind === 'xls') {
    const buf = fs.readFileSync(filePath);
    const wb = XLSX.read(buf, { type: 'buffer', cellDates: true });
    info.sheets = wb.SheetNames;
    info.workbook = {};
    for (const sn of wb.SheetNames) {
      const ws = wb.Sheets[sn];
      info.workbook[sn] = {
        rows: XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', blankrows: false }),
        merges: (ws['!merges'] || []).map(m => ({ s: { r: m.s.r, c: m.s.c }, e: { r: m.e.r, c: m.e.c } })),
        cols: (ws['!cols'] || []).map(c => c && c.wch ? c.wch : 0),
      };
    }
    return info;
  }
  if (kind === 'pptx' || kind === 'ppt') {
    info.slides = await parsePptx(filePath);
    return info;
  }
  if (kind === 'epub') {
    info.epub = await parseEpub(filePath);
    return info;
  }
  if (kind === 'txt' || kind === 'md' || kind === 'html' || kind === 'code' || kind === 'json' || kind === 'rtf' || kind === 'svg') {
    info.text = readTextSmart(filePath);
    return info;
  }
  if (kind === 'pdf' || kind === 'docx') {
    // 渲染层需要的二进制内容：用 base64 传输，避免 CSP / file:// 跨域限制
    info.bytesBase64 = fs.readFileSync(filePath).toString('base64');
    return info;
  }
  return info;
}

/** 解析 pptx：返回每页文本与图片（用 jszip 直接读 XML） */
async function parsePptx(filePath) {
  const JSZip = require('jszip');
  const zip = await JSZip.loadAsync(fs.readFileSync(filePath));
  const slideNames = Object.keys(zip.files)
    .filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => parseInt(a.match(/\d+/)[0]) - parseInt(b.match(/\d+/)[0]));
  const slides = [];
  for (let i = 0; i < slideNames.length; i++) {
    const xml = await zip.file(slideNames[i]).async('string');
    const texts = [];
    const tRe = /<a:t>([\s\S]*?)<\/a:t>/g;
    let m;
    while ((m = tRe.exec(xml))) texts.push(decodeXml(m[1]));
    // 关联图片
    const relPath = slideNames[i].replace('slides/', 'slides/_rels/') + '.rels';
    const imgs = [];
    const relFile = zip.file(relPath);
    if (relFile) {
      const relXml = await relFile.async('string');
      const rRe = /<Relationship[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"[^>]*>/g;
      let rm;
      while ((rm = rRe.exec(relXml))) {
        if (/media\//i.test(rm[2])) {
          const target = 'ppt/' + rm[2].replace(/^\.\.\//, '').replace(/^slides\//, '');
          const f = zip.file(target) || zip.file('ppt/slides/' + rm[2].replace(/^\.\.\//, ''));
          if (f) {
            const b64 = await f.async('base64');
            const ext = (target.split('.').pop() || 'png').toLowerCase();
            const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', emf: 'image/emf', wmf: 'image/wmf', svg: 'image/svg+xml' }[ext] || 'image/png';
            imgs.push(`data:${mime};base64,${b64}`);
          }
        }
      }
    }
    slides.push({ index: i + 1, texts, images: imgs });
  }
  return slides;
}

function decodeXml(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

/** 解析 epub：返回目录（书名、章节标题与正文 HTML） */
async function parseEpub(filePath) {
  const JSZip = require('jszip');
  const zip = await JSZip.loadAsync(fs.readFileSync(filePath));
  const containerFile = zip.file('META-INF/container.xml');
  let opfPath = '';
  if (containerFile) {
    const c = await containerFile.async('string');
    const m = /full-path="([^"]+)"/.exec(c);
    if (m) opfPath = m[1];
  }
  let title = path.basename(filePath, '.epub');
  let author = '';
  const chapters = [];
  if (opfPath) {
    const opf = await zip.file(opfPath).async('string');
    const baseDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
    const t = /<dc:title[^>]*>([\s\S]*?)<\/dc:title>/.exec(opf); if (t) title = decodeXml(t[1].trim());
    const a = /<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/.exec(opf); if (a) author = decodeXml(a[1].trim());
    const manifest = {};
    const itemRe = /<item\b[^>]*>/g; let im;
    while ((im = itemRe.exec(opf))) {
      const id = /id="([^"]+)"/.exec(im[0]); const href = /href="([^"]+)"/.exec(im[0]); const mt = /media-type="([^"]+)"/.exec(im[0]);
      if (id && href) manifest[id[1]] = { href: href[1], type: mt ? mt[1] : '' };
    }
    const spineRe = /<itemref\b[^>]*idref="([^"]+)"[^>]*\/?>/g; let sm;
    const files = [];
    while ((sm = spineRe.exec(opf))) if (manifest[sm[1]]) files.push(manifest[sm[1]].href);
    for (const href of files) {
      const full = decodeURIComponent((baseDir + href).replace(/^\.\//, ''));
      const f = zip.file(full) || zip.file(baseDir + href);
      if (!f) continue;
      let html = await f.async('string');
      // 内联图片 → data URI
      const imgRe = /<img\b[^>]*src="([^"]+)"[^>]*>/gi; let mm;
      const dir = full.includes('/') ? full.slice(0, full.lastIndexOf('/') + 1) : '';
      const pending = [];
      while ((mm = imgRe.exec(html))) {
        const src = mm[1];
        if (/^(http|data):/.test(src)) continue;
        const imgPath = decodeURIComponent((dir + src).replace(/\/\.\//g, '/'));
        const imgFile = zip.file(imgPath) || zip.file(dir + src);
        if (imgFile) {
          const b64 = await imgFile.async('base64');
          const ext = (imgPath.split('.').pop() || 'png').toLowerCase();
          const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml' }[ext] || 'image/png';
          pending.push([src, `data:${mime};base64,${b64}`]);
        }
      }
      for (const [src, uri] of pending) html = html.split(`src="${src}"`).join(`src="${uri}"`);
      // 提取标题
      const titleM = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(html);
      const chTitle = titleM ? titleM[1].replace(/<[^>]+>/g, '').trim() : `第 ${chapters.length + 1} 章`;
      // 提取正文 body 内部
      const bodyM = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html);
      chapters.push({ title: decodeXml(chTitle), html: bodyM ? bodyM[1] : html });
    }
  }
  return { title, author, chapters };
}

module.exports = { readTextSmart, describeFile, fmtSize };
