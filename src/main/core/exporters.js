'use strict';
/**
 * 导出管线：Markdown 笔记 → MD / DOCX / PDF / HTML / TXT / CSV
 */
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const { markdownToHtml, htmlToDocumentHtml, escapeHtml } = require('./md2html');
const { pathToFileURL } = require('url');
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

/** 把 rain-asset://<相对路径> 还原为可读取的绝对路径（富文本里插入的本地图片） */
function resolveAssetUrl(html, opts) {
  if (!html) return html;
  const docsDir = (opts && opts.docsDir) || '';
  return String(html).replace(/rain-asset:\/\/([^"'\s<>)]+)/gi, (m, p) => {
    try {
      const abs = path.join(docsDir, decodeURIComponent(p));
      return pathToFileURL(abs).toString();
    } catch (e) { return m; }
  });
}

/** 正文 HTML：富文本页面直接使用，Markdown 页面先渲染 */
function contentBody(note, target) {
  if (note.format === 'html') {
    return resolveAssetUrl(note.content || '', { docsDir: note.docsDir || '' });
  }
  return markdownToHtml(note.content || '', { title: '', inline: false });
}

/** 生成 HTML（独立文件） */
function makeHtmlFile(markdown, title, opts = {}) {
  const src = opts && opts.docsDir;
  const mdResolved = opts && opts.format === 'html'
    ? resolveAssetUrl(markdown || '', { docsDir: src })
    : null;
  if (mdResolved != null) return htmlToDocumentHtml(mdResolved, { title: safeName(title), inline: true });
  return markdownToHtml(markdown || '', { title: safeName(title), inline: true });
}

/** 生成 docx buffer（支持富文本 HTML，图片经 baseDir 读取本地 assets） */
async function makeDocxBuffer(markdown, title, opts = {}) {
  const isHtml = opts && opts.format === 'html';
  let body;
  if (isHtml) {
    body = resolveAssetUrl(markdown || '', { docsDir: opts.docsDir || '' });
  } else {
    const html = markdownToHtml(markdown || '', { title: opts.title || '', inline: false });
    // html2docx 只需要正文片段（去掉 <style> 与 <article> 外壳）
    body = stripDocCss(html);
  }
  // 首行若已是同级标题（通常 Markdown 首行即 # 标题），不再额外追加文档标题，避免重复
  let needTitle = false;
  if (title) {
    if (isHtml) {
      needTitle = true;
    } else {
      const md = String(markdown || '').trimStart();
      const firstHeading = /^#\s+([^\n]+)/.exec(md);
      needTitle = !(firstHeading && firstHeading[1].trim() === String(title).trim());
    }
  }
  return buildDocx(body, { title: needTitle ? title : '', baseDir: (opts && opts.docsDir) || '' });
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

/** HTML 正文 → 纯文本（用于富文本页面的 TXT 导出） */
function htmlToText(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<img[^>]*alt=["']([^"']*)["'][^>]*>/gi, '$1')
    .replace(/<img[^>]*>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|tr|blockquote|pre)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<\/t[dh]>/gi, '\t')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim() + '\n';
}

/** 主进程导出：写文件到目标路径 */
async function exportNote(payload) {
  const { target, note, filePath } = payload;
  const title = note.title || '未命名笔记';
  const md = note.content || '';
  const isHtml = note.format === 'html';
  const exportOpts = { format: isHtml ? 'html' : 'md', docsDir: note.docsDir || '' };
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });

  if (target === 'md') {
    let content = isHtml ? htmlToText(md) : md;
    if (note.frontmatter) content = note.frontmatter + '\n\n' + content;
    fs.writeFileSync(filePath, content, 'utf8');
    return { ok: true, filePath, size: fs.statSync(filePath).size };
  }
  if (target === 'txt') {
    fs.writeFileSync(filePath, isHtml ? htmlToText(md) : stripMarkdown(md), 'utf8');
    return { ok: true, filePath, size: fs.statSync(filePath).size };
  }
  if (target === 'html') {
    fs.writeFileSync(filePath, makeHtmlFile(md, title, exportOpts), 'utf8');
    return { ok: true, filePath, size: fs.statSync(filePath).size };
  }
  if (target === 'docx') {
    const buf = await makeDocxBuffer(md, title, exportOpts);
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

module.exports = { exportNote, stripMarkdown, htmlToText, makeHtmlFile, makeDocxBuffer, resolveAssetUrl, contentBody, sheetToCsv, safeName };
