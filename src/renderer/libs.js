/*
 * 第三方库桥接（渲染层 ESM 入口）
 * 所有库已由 build/bundle-libs.mjs 打包成独立 ESM，无需构建工具即可直接使用
 */
import hljs from './vendor/bundle/highlight.js';
import DOMPurify from './vendor/bundle/dompurify.js';
import XLSX from './vendor/bundle/xlsx.js';
import mammoth from './vendor/bundle/mammoth.js';
import * as docxPreview from './vendor/bundle/docxpreview.js';
import Papa from './vendor/bundle/papaparse.js';
import pdfjsLib from './vendor/bundle/pdfjs.js';
import JSZip from './vendor/bundle/jszip.js';
import { createMarkdown } from './vendor/bundle/markdown.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = './vendor/pdfjs/pdf.worker.min.js';

const mdEngine = createMarkdown();

export const libs = { XLSX, mammoth, docxPreview, Papa, hljs, DOMPurify, pdfjsLib, JSZip, mdEngine };

const ALLOWED_TAGS = ['mjx-container', 'use', 'defs', 'svg', 'g', 'line', 'rect', 'path', 'mark', 'semantics', 'annotation'];

// rain-asset:// 本地图片协议：DOMPurify 默认不认识，需要放行
const ALLOWED_URI_REGEXP = /^(?:(?:https?|mailto|tel|file|data|blob|app|rain-asset):|[^a-z]|[a-z+.-]+(?:[^a-z+.-:]|$))/i;
const ALLOWED_ATTR = ['data-lang', 'target', 'style', 'class', 'id', 'd', 'viewBox', 'xmlns', 'aria-hidden', 'focusable', 'role', 'width', 'height', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'transform', 'fill', 'stroke', 'stroke-width', 'preserveAspectRatio', 'mathvariant', 'displaystyle', 'scriptlevel', 'columnalign', 'rowspacing', 'columnspacing', 'columnalign', 'rowlines', 'frame', 'framespacing', 'equalrows', 'equalcolumns', 'minlabelspacing', 'side', 'linethickness', 'stretchy', 'symmetric', 'maxsize', 'minsize', 'movablelimits', 'accent', 'accentunder', 'lspace', 'rspace', 'voffset', 'scriptminsize', 'scriptsizemultiplier', 'mathsize', 'mathcolor', 'mathbackground', 'dir', 'data-docx-img', 'data-path', 'encoding'];

export function sanitize(html) {
  return DOMPurify.sanitize(html || '', {
    ADD_TAGS: ALLOWED_TAGS,
    ADD_ATTR: ALLOWED_ATTR,
    ALLOW_DATA_ATTR: true,
    ALLOW_UNKNOWN_PROTOCOLS: true,
    ALLOWED_URI_REGEXP,
  });
}
