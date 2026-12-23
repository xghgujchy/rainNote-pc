'use strict';
/**
 * 导出管线：Markdown 笔记 → MD / DOCX / PDF / HTML / TXT / CSV
 */
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const { markdownToHtml, escapeHtml } = require('./md2html');
const { buildDocx } = require('./html2docx');

function stripMarkdown(md) {
  // 用于生成纯文本版本
  return String(md || '')
    .replace(/```[\s\S]*?```/g, m => m.replace(/```[a-zA-Z]*\n?/g, '').trim())
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/gm, '• ')
    .replace(/^\s*[-*+]\s+/gm, '• ')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/^\s*\|.*\|\s*$/gm, m => m.replace(/\|/g, ' ').replace(/\s+/g, ' ').trim())
    .replace(/^\s*---+\s*$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim() + '\n';
}

function safeName(name) {
  return String(name || '未命名').replace(/[\\/:*?"<>|]/g, '_').slice(0, 100) || '未命名';
}

/** 生成 HTML（独立文件） */
function makeHtmlFile(markdown, title) {
  return markdownToHtml(markdown || '', { title: safeName(title), inline: true });
}

/** 生成 docx buffer */
async function makeDocxBuffer(markdown, title) {
  const html = markdownToHtml(markdown || '', { title: '', inline: false });
  // html2docx 只需要正文片段（去掉 <style> 与 <article> 外壳）
  const body = stripDocCss(html);
  // 首行若已是同级标题（通常 Markdown 首行即 # 标题），不再额外追加文档标题，避免重复
  const md = String(markdown || '').trimStart();
  const firstHeading = /^#\s+([^\n]+)/.exec(md);
  const needTitle = !!title && !(firstHeading && firstHeading[1].trim() === String(title).trim());
  return buildDocx(body, { title: needTitle ? title : '', baseDir: '' });
}

/** 去掉 <style> 与 <article> 外壳，只留正文 HTML */
function stripDocCss(html) {
  return String(html || '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<\/?article[^>]*>/gi, '').trim();
}

/** 表格数据 → CSV */
function sheetToCsv(rows) {
  return (rows || []).map(r => (r || []).map(c => {
    const s = c == null ? '' : String(c);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }).join(',')).join('\r\n');
}

/** 主进程导出：写文件到目标路径 */
async function exportNote(payload) {
  const { target, note, filePath } = payload;
  const title = note.title || '未命名笔记';
  const md = note.content || '';
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });

  if (target === 'md') {
    let content = md;
    if (note.frontmatter) content = note.frontmatter + '\n\n' + md;
    fs.writeFileSync(filePath, content, 'utf8');
    return { ok: true, filePath, size: fs.statSync(filePath).size };
  }
  if (target === 'txt') {
    fs.writeFileSync(filePath, stripMarkdown(md), 'utf8');
    return { ok: true, filePath, size: fs.statSync(filePath).size };
  }
  if (target === 'html') {
    fs.writeFileSync(filePath, makeHtmlFile(md, title), 'utf8');
    return { ok: true, filePath, size: fs.statSync(filePath).size };
  }
  if (target === 'docx') {
    const buf = await makeDocxBuffer(md, title);
    fs.writeFileSync(filePath, buf);
    return { ok: true, filePath, size: buf.length };
  }
  if (target === 'csv') {
    const rows = note.tableData || [];
    const csv = rows.length ? sheetToCsv(rows) : csvFromMarkdown(md);
    fs.writeFileSync(filePath, '\uFEFF' + csv, 'utf8');
    return { ok: true, filePath, size: fs.statSync(filePath).size };
  }
  if (target === 'xlsx') {
    const rows = note.tableData || [];
    const data = rows.length ? rows : csvFromMarkdown(md).split(/\r?\n/).map(l => l.split(','));
    const ws = XLSX.utils.aoa_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    fs.writeFileSync(filePath, buf);
    return { ok: true, filePath, size: buf.length };
  }
  if (target === 'pdf') {
    // PDF 由渲染进程通过 printToPDF 生成，这里不应被直接调用
    throw new Error('PDF 导出需要在窗口渲染进程完成');
  }
  throw new Error('不支持的导出目标: ' + target);
}

/** 从 markdown 中找第一张表 */
function csvFromMarkdown(md) {
  const lines = String(md || '').split(/\r?\n/);
  const out = [];
  let inTable = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (/^\|.*\|$/.test(l)) {
      if (/^\|[\s:|-]+\|$/.test(l)) { inTable = true; continue; }
      out.push(l.slice(1, -1).split('|').map(s => s.trim()));
    } else if (inTable && !/^\|/.test(l)) { break; }
  }
  return sheetToCsv(out);
}

module.exports = { exportNote, stripMarkdown, makeHtmlFile, makeDocxBuffer, sheetToCsv, safeName };
