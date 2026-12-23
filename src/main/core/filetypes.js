'use strict';
/**
 * 文件类型识别 —— 桌面端与手机端保持同一套分类规则
 */
const path = require('path');

const KIND_META = {
  md:     { label: 'Markdown 笔记', color: '#3b82f6', icon: 'md',   text: true  },
  txt:    { label: '纯文本',        color: '#64748b', icon: 'txt',  text: true  },
  rtf:    { label: '富文本文档',    color: '#64748b', icon: 'rtf',  text: false },
  html:   { label: '网页 / HTML',   color: '#f97316', icon: 'html', text: true  },
  docx:   { label: 'Word 文档',     color: '#2563eb', icon: 'docx', text: false },
  doc:    { label: 'Word 97-2003',  color: '#2563eb', icon: 'doc',  text: false },
  xlsx:   { label: 'Excel 表格',    color: '#16a34a', icon: 'xlsx', text: true  },
  xls:    { label: 'Excel 97-2003', color: '#16a34a', icon: 'xls',  text: false },
  csv:    { label: 'CSV 表格',      color: '#16a34a', icon: 'csv',  text: true  },
  pptx:   { label: 'PowerPoint 演示', color: '#ea580c', icon: 'pptx', text: false },
  ppt:    { label: 'PowerPoint 97-2003', color: '#ea580c', icon: 'ppt', text: false },
  pdf:    { label: 'PDF 文档',      color: '#dc2626', icon: 'pdf',  text: false },
  epub:   { label: 'EPUB 电子书',   color: '#7c3aed', icon: 'epub', text: false },
  image:  { label: '图片',          color: '#0ea5e9', icon: 'img',  text: false },
  audio:  { label: '音频',          color: '#d946ef', icon: 'audio', text: false },
  video:  { label: '视频',          color: '#e11d48', icon: 'video', text: false },
  code:   { label: '代码',          color: '#0f766e', icon: 'code', text: true  },
  json:   { label: 'JSON 数据',     color: '#0891b2', icon: 'json', text: true  },
  svg:    { label: 'SVG 矢量图',    color: '#0ea5e9', icon: 'svg',  text: true  },
  archive:{ label: '压缩包',        color: '#a16207', icon: 'zip',  text: false },
  other:  { label: '文件',          color: '#64748b', icon: 'file', text: false },
};

const EXT_KIND = {
  md: 'md', markdown: 'md', mdown: 'md', mkd: 'md', mdx: 'md',
  txt: 'txt', log: 'txt', text: 'txt', ini: 'txt', conf: 'txt', env: 'txt',
  rtf: 'rtf',
  html: 'html', htm: 'html', xhtml: 'html',
  docx: 'docx', docm: 'docx', dotx: 'docx',
  doc: 'doc', dot: 'doc',
  xlsx: 'xlsx', xlsm: 'xlsx', xlsb: 'xlsx', xltx: 'xlsx',
  xls: 'xls',
  csv: 'csv', tsv: 'csv',
  pptx: 'pptx', pptm: 'pptx', ppsx: 'pptx', potx: 'pptx',
  ppt: 'ppt', pps: 'ppt',
  pdf: 'pdf',
  epub: 'epub', mobi: 'epub', azw3: 'epub',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', bmp: 'image', webp: 'image',
  ico: 'image', tif: 'image', tiff: 'image', avif: 'image', heic: 'image', jfif: 'image',
  svg: 'svg',
  mp3: 'audio', wav: 'audio', flac: 'audio', m4a: 'audio', aac: 'audio', ogg: 'audio', wma: 'audio', opus: 'audio',
  mp4: 'video', mkv: 'video', mov: 'video', avi: 'video', wmv: 'video', webm: 'video', flv: 'video', m4v: 'video',
  js: 'code', mjs: 'code', cjs: 'code', ts: 'code', tsx: 'code', jsx: 'code',
  java: 'code', kt: 'code', py: 'code', c: 'code', h: 'code', cpp: 'code', hpp: 'code', cc: 'code',
  cs: 'code', go: 'code', rs: 'code', rb: 'code', php: 'code', swift: 'code', sql: 'code',
  sh: 'code', bash: 'code', bat: 'code', ps1: 'code', css: 'code', scss: 'code', less: 'code',
  vue: 'code', yaml: 'code', yml: 'code', toml: 'code', xml: 'code', gradle: 'code', dockerfile: 'code',
  json: 'json', jsonc: 'json', json5: 'json',
  zip: 'archive', rar: 'archive', '7z': 'archive', tar: 'archive', gz: 'archive', bz2: 'archive', xz: 'archive',
};

const EXT_LABEL = {
  md: 'MD', markdown: 'MD', txt: 'TXT', log: 'LOG', html: 'HTML', htm: 'HTML', rtf: 'RTF',
  docx: 'DOCX', doc: 'DOC', xlsx: 'XLSX', xls: 'XLS', csv: 'CSV', tsv: 'TSV',
  pptx: 'PPTX', ppt: 'PPT', pdf: 'PDF', epub: 'EPUB', mobi: 'MOBI',
  png: 'PNG', jpg: 'JPG', jpeg: 'JPG', gif: 'GIF', webp: 'WEBP', svg: 'SVG', bmp: 'BMP',
  mp3: 'MP3', wav: 'WAV', mp4: 'MP4', mov: 'MOV', mkv: 'MKV', webm: 'WEBM',
  json: 'JSON', js: 'JS', ts: 'TS', py: 'PY', java: 'JAVA', kt: 'KT', c: 'C', cpp: 'CPP', go: 'GO', rs: 'RS', sql: 'SQL',
  zip: 'ZIP', rar: 'RAR', '7z': '7Z', xml: 'XML', yml: 'YML', yaml: 'YAML', css: 'CSS',
};

function extOf(p) {
  const e = path.extname(p || '').replace(/^\./, '').toLowerCase();
  return e;
}

function kindOf(p) {
  const base = path.basename(p || '').toLowerCase();
  if (base === 'dockerfile' || base === 'makefile') return 'code';
  const e = extOf(p);
  return EXT_KIND[e] || 'other';
}

function labelOf(p) {
  const e = extOf(p);
  if (EXT_LABEL[e]) return EXT_LABEL[e];
  if (!e) return 'FILE';
  return e.slice(0, 5).toUpperCase();
}

/** 可在内置编辑器中编辑并保存的类型 */
const EDITABLE_KINDS = new Set(['md', 'txt', 'html', 'code', 'json', 'svg', 'csv']);

/** 可直接按文本读取的类型 */
const TEXT_KINDS = new Set(['md', 'txt', 'html', 'code', 'json', 'svg', 'csv', 'rtf']);

function isEditable(p) { return EDITABLE_KINDS.has(kindOf(p)); }
function isText(p) { return TEXT_KINDS.has(kindOf(p)); }

/** 打开文件对话框过滤器 */
const DIALOG_FILTERS = [
  { name: '所有支持的文件', extensions: ['md', 'markdown', 'txt', 'rtf', 'html', 'htm', 'docx', 'doc', 'xlsx', 'xls', 'csv', 'pptx', 'ppt', 'pdf', 'epub', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'mp3', 'wav', 'mp4', 'mkv', 'mov', 'webm', 'json', 'xml', 'js', 'ts', 'py', 'java', 'kt', 'c', 'cpp', 'go', 'rs', 'sql', 'log', 'zip'] },
  { name: 'Markdown / 文本', extensions: ['md', 'markdown', 'txt', 'log', 'csv', 'json'] },
  { name: 'Word 文档', extensions: ['docx', 'doc', 'rtf'] },
  { name: 'PDF / 电子书', extensions: ['pdf', 'epub'] },
  { name: '表格', extensions: ['xlsx', 'xls', 'csv', 'tsv'] },
  { name: '演示文稿', extensions: ['pptx', 'ppt'] },
  { name: '网页', extensions: ['html', 'htm'] },
  { name: '图片', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'] },
  { name: '音频 / 视频', extensions: ['mp3', 'wav', 'm4a', 'flac', 'mp4', 'mkv', 'mov', 'webm'] },
  { name: '全部文件', extensions: ['*'] },
];

const EXPORT_TARGETS = {
  md:   { name: 'Markdown 笔记', ext: 'md',   desc: '保留标题、列表、表格、公式等 Markdown 语法' },
  docx: { name: 'Word 文档',     ext: 'docx', desc: '带样式的 .docx，可用 Word / WPS 打开编辑' },
  pdf:  { name: 'PDF 文档',      ext: 'pdf',  desc: 'A4 排版，打印级输出' },
  html: { name: 'HTML 网页',     ext: 'html', desc: '独立网页，可直接用浏览器打开' },
  txt:  { name: '纯文本',        ext: 'txt',  desc: '去除格式的纯文本内容' },
  csv:  { name: 'CSV 表格',      ext: 'csv',  desc: '仅表格类笔记适用' },
};

module.exports = { KIND_META, EXT_KIND, extOf, kindOf, labelOf, isEditable, isText, DIALOG_FILTERS, EXPORT_TARGETS };
