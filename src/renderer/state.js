/* 全局状态 */
const api = window.moji;

export const state = {
  notes: [],            // 笔记 {id,title,content,format,createdAt,updatedAt,notebookId,sectionId}
  notebooks: [],        // 笔记本 [{id,name,sections:[{id,name}]}]
  currentNotebookId: '', // 当前选中的笔记本
  currentSectionId: '',  // 当前选中的分区（新建页面归属）
  collapsedNotebooks: {}, // 折叠状态 {nbId: true}
  collapsedSections: {},  // 折叠状态 {secId: true}
  settings: {},
  activeNoteId: null,
  activeNote: null,     // 当前编辑中的笔记对象（含保存路径）
  dirty: false,
  view: 'welcome',      // welcome | editor | viewer
  editorMode: 'split',  // edit | split | preview
  sidebarCollapsed: false,
  sideTab: 'notes',
  folder: { open: false, path: '', entries: [] },
  recent: [],
  currentFile: null,    // 当前查看/编辑的文件路径
  currentMeta: null,
  viewer: null,         // 当前查看器实例（含清理方法）
  exportTarget: 'docx',
  lastSavedAt: 0,
  notePath: null,       // 当前笔记对应的磁盘文件（若来自文件）
};

export const bus = new EventTarget();
export function emit(type, detail) { bus.dispatchEvent(new CustomEvent(type, { detail })); }
export function on(type, fn) { bus.addEventListener(type, e => fn(e.detail)); }

export { api };

/* 文件类型元数据（与主进程 filetypes.js 保持一致） */
export const KIND_META = {
  md: { label: 'Markdown 笔记', color: '#3b82f6', bg: '#eff6ff' },
  txt: { label: '纯文本', color: '#64748b', bg: '#f1f5f9' },
  rtf: { label: '富文本文档', color: '#64748b', bg: '#f1f5f9' },
  html: { label: '网页 / HTML', color: '#f97316', bg: '#fff7ed' },
  docx: { label: 'Word 文档', color: '#2563eb', bg: '#eff6ff' },
  doc: { label: 'Word 97-2003', color: '#2563eb', bg: '#eff6ff' },
  xlsx: { label: 'Excel 表格', color: '#16a34a', bg: '#f0fdf4' },
  xls: { label: 'Excel 97-2003', color: '#16a34a', bg: '#f0fdf4' },
  csv: { label: 'CSV 表格', color: '#16a34a', bg: '#f0fdf4' },
  pptx: { label: 'PowerPoint 演示', color: '#ea580c', bg: '#fff7ed' },
  ppt: { label: 'PowerPoint 97-2003', color: '#ea580c', bg: '#fff7ed' },
  pdf: { label: 'PDF 文档', color: '#dc2626', bg: '#fef2f2' },
  epub: { label: 'EPUB 电子书', color: '#7c3aed', bg: '#f5f3ff' },
  image: { label: '图片', color: '#0ea5e9', bg: '#f0f9ff' },
  audio: { label: '音频', color: '#d946ef', bg: '#fdf4ff' },
  video: { label: '视频', color: '#e11d48', bg: '#fff1f2' },
  code: { label: '代码', color: '#0f766e', bg: '#f0fdfa' },
  json: { label: 'JSON 数据', color: '#0891b2', bg: '#ecfeff' },
  svg: { label: 'SVG 矢量图', color: '#0ea5e9', bg: '#f0f9ff' },
  archive: { label: '压缩包', color: '#a16207', bg: '#fefce8' },
  other: { label: '文件', color: '#64748b', bg: '#f1f5f9' },
};

/* 导出目标 */
export const EXPORT_TARGETS = {
  docx: { name: 'Word 文档', ext: 'docx', badge: '#2563eb', desc: '带样式 .docx，可用 Word / WPS 编辑' },
  pdf: { name: 'PDF 文档', ext: 'pdf', badge: '#dc2626', desc: 'A4 排版，打印级输出' },
  md: { name: 'Markdown 笔记', ext: 'md', badge: '#3b82f6', desc: '保留 Markdown 语法，便于继续编辑' },
  html: { name: 'HTML 网页', ext: 'html', badge: '#f97316', desc: '独立网页，浏览器直接打开' },
  txt: { name: '纯文本', ext: 'txt', badge: '#64748b', desc: '去除格式的纯文本内容' },
  csv: { name: 'CSV 表格', ext: 'csv', badge: '#16a34a', desc: '提取笔记中的第一个表格' },
};
