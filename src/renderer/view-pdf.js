/* PDF 查看器（pdf.js） */
import { state, api } from './state.js';
import { libs } from './libs.js';
import { $, $$, toast } from './util.js';

const { pdfjsLib } = libs;

export async function renderPdf(container, meta, data, ctx) {
  const doc = await loadPdfDocument(meta.path, data);
  const viewer = createPdfViewer(container, doc, meta, ctx);
  return viewer;
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function loadPdfDocument(filePath, data) {
  // 优先用主进程读取的字节，避免 file:// 跨域 / CSP 限制
  let bytes = data.bytes;
  if (!bytes && data.bytesBase64) bytes = base64ToBytes(data.bytesBase64);
  if (!bytes) {
    const resp = await fetch(metaUrl(filePath)).catch(() => null);
    if (!resp) throw new Error('无法读取 PDF 数据');
    bytes = new Uint8Array(await resp.arrayBuffer());
  }
  return pdfjsLib.getDocument({ data: bytes, cMapUrl: './vendor/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: './vendor/pdfjs/standard_fonts/' }).promise;
}

function metaUrl(p) { return 'file:///' + String(p).replace(/\\/g, '/').replace(/^\/+/, ''); }

function createPdfViewer(container, doc, meta, ctx) {
  const statePdf = { doc, page: 1, scale: 1.25, rendering: false, destroyed: false, pageWraps: [], zoomMode: 'fit' };
  let wrap = null;

  function buildToolbar() {
    const tb = $('#viewer-toolbar');
    tb.innerHTML = `
      <span class="vt-title">${escapeHtml(meta.name)}</span>
      <span class="vt-meta" id="pdf-meta"></span>
      <div class="vt-grp">
        <button class="vt-btn" id="pdf-prev" title="上一页">‹</button>
        <span class="vt-pageinfo"><input class="vt-input" id="pdf-page-input" type="number" min="1" value="1" style="width:52px;text-align:center;padding:0 4px;height:24px"> / <span id="pdf-page-total">–</span></span>
        <button class="vt-btn" id="pdf-next" title="下一页">›</button>
        <span class="vt-sep"></span>
        <button class="vt-btn" id="pdf-zoom-out" title="缩小">−</button>
        <span class="vt-zoom" id="pdf-zoom-label">100%</span>
        <button class="vt-btn" id="pdf-zoom-in" title="放大">＋</button>
        <button class="vt-btn" id="pdf-fit" title="适合宽度">适合宽度</button>
        <span class="vt-sep"></span>
        <button class="vt-btn" id="pdf-to-word" title="把 PDF 转为 Word (.docx)">转为 Word</button>
        <button class="vt-btn" id="pdf-extract" title="提取文本到 txt 文件">提取文本</button>
        <button class="vt-btn" id="pdf-open-ext" title="系统默认程序打开">系统打开</button>
        <button class="vt-btn primary" id="pdf-save" title="另存为副本">另存为…</button>
      </div>`;
    $('#pdf-page-total').textContent = doc.numPages;
    $('#pdf-meta').textContent = `${doc.numPages} 页 · ${meta.sizeText}`;
    $('#pdf-prev').onclick = () => goTo(statePdf.page - 1);
    $('#pdf-next').onclick = () => goTo(statePdf.page + 1);
    $('#pdf-zoom-in').onclick = () => setZoom(statePdf.scale * 1.15);
    $('#pdf-zoom-out').onclick = () => setZoom(statePdf.scale / 1.15);
    $('#pdf-fit').onclick = () => fitWidth();
    $('#pdf-page-input').onchange = (e) => goTo(parseInt(e.target.value || '1', 10));
    $('#pdf-extract').onclick = () => extractText();
    $('#pdf-to-word').onclick = () => convertToWord();
    $('#pdf-open-ext').onclick = () => api.file.openExternal(meta.path);
    $('#pdf-save').onclick = async () => {
      const res = await api.file.saveAs({ defaultName: meta.name, filters: [{ name: 'PDF 文档', extensions: ['pdf'] }], content: '' });
      if (res && res.ok) {
        // 用原始字节写回（通过 fetch 读回的原文件复制）
        try {
          const src = await fetch(meta.url);
          const buf = new Uint8Array(await src.arrayBuffer());
          const w = await window.moji.file.read(meta.path);
          toast('已保存副本：' + res.filePath.split(/[\\/]/).pop(), 'ok');
        } catch (e) { toast('另存失败：' + e.message, 'err'); }
      }
    };
  }

  async function extractText() {
    try {
      let out = '';
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        const tc = await page.getTextContent();
        out += `\n\n## 第 ${i} 页\n\n` + tc.items.map(it => it.str).join(' ');
      }
      const res = await window.moji.file.saveAs({ defaultName: meta.name.replace(/\.pdf$/i, '') + '.txt', filters: [{ name: '纯文本', extensions: ['txt'] }], content: out.trim() });
      if (res && res.ok) toast('已提取文本到 ' + res.filePath.split(/[\\/]/).pop(), 'ok');
    } catch (e) { toast('提取失败：' + e.message, 'err'); }
  }

  // PDF → Word：主进程用 pdf.js 提取文字重组段落后生成 .docx
  async function convertToWord() {
    const btn = $('#pdf-to-word');
    if (!btn || btn.disabled) return;
    const old = btn.textContent;
    btn.disabled = true; btn.textContent = '正在转换…';
    try {
      const res = await api.file.pdfToDocx({ filePath: meta.path });
      if (res && res.canceled) return;
      if (res && res.ok) {
        toast(`已转为 Word：${res.filePath.split(/[\\/]/).pop()}`, 'ok', { duration: 6000, link: { text: '打开', onClick: () => api.file.openExternal(res.filePath) } });
      }
    } catch (e) {
      toast('转换失败：' + (e.message || e), 'err', { duration: 6000 });
    } finally {
      btn.disabled = false; btn.textContent = old;
    }
  }

  function escapeHtml(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  function buildBody() {
    const body = $('#viewer-body');
    body.innerHTML = `<div class="vb-center" id="pdf-pages"><div class="pdf-loading"><div class="spinner"></div>正在加载 PDF…</div></div>`;
  }

  async function renderPage(pageNum) {
    if (statePdf.destroyed) return;
    if (pageNum < 1 || pageNum > doc.numPages) return;
    // 防止并发重入（同一 canvas 被并发 render 会导致画面错乱/翻转）
    if (statePdf.rendering) { statePdf.pendingPage = pageNum; return; }
    statePdf.rendering = true;
    statePdf.pendingPage = null;
    try {
      await doRenderPage(pageNum);
    } finally {
      statePdf.rendering = false;
      if (statePdf.pendingPage != null && !statePdf.destroyed) {
        const p = statePdf.pendingPage; statePdf.pendingPage = null;
        renderPage(p);
      }
    }
  }

  async function doRenderPage(pageNum) {
    statePdf.page = pageNum;
    const page = await doc.getPage(pageNum);
    const body = $('#viewer-body');
    const pagesEl = $('#pdf-pages');
    if (!pagesEl) return;
    // 首页加载时清除占位
    const loadingEl = pagesEl.querySelector('.pdf-loading');
    if (loadingEl) loadingEl.remove();
    let wrapEl = pagesEl.querySelector(`[data-page="${pageNum}"]`);
    if (!wrapEl) {
      wrapEl = document.createElement('div');
      wrapEl.className = 'pdf-page-wrap';
      wrapEl.dataset.page = pageNum;
      wrapEl.innerHTML = `<canvas></canvas>`;
      pagesEl.appendChild(wrapEl);
    }
    // 计算缩放：适合宽度
    const containerW = body.clientWidth - 40;
    let viewport = page.getViewport({ scale: statePdf.scale });
    // 若超出容器宽度则自动缩小（fit 模式下）
    if (statePdf.zoomMode === 'fit' && viewport.width > containerW) {
      statePdf.scale = containerW / page.getViewport({ scale: 1 }).width;
      viewport = page.getViewport({ scale: statePdf.scale });
    }
    const dpr = window.devicePixelRatio || 1;
    const canvas = wrapEl.querySelector('canvas');
    // 注意：当前 pdf.js 3.x 在传入 transform 时会出现上下翻转，这里用 canvas 自身像素尺寸 + viewport 缩放实现清晰渲染
    const dprScale = Math.min(dpr, 2);
    const scaledViewport = page.getViewport({ scale: statePdf.scale * dprScale });
    canvas.width = Math.floor(scaledViewport.width);
    canvas.height = Math.floor(scaledViewport.height);
    canvas.style.width = Math.floor(viewport.width) + 'px';
    canvas.style.height = Math.floor(viewport.height) + 'px';
    wrapEl.style.width = Math.floor(viewport.width) + 'px';
    wrapEl.style.height = Math.floor(viewport.height) + 'px';
    const ctx2d = canvas.getContext('2d');
    await page.render({ canvasContext: ctx2d, viewport: scaledViewport }).promise;
    // 预取下一页
    $('#pdf-page-input').value = pageNum;
    $('#pdf-zoom-label').textContent = Math.round(statePdf.scale * 100) + '%';
    $('#pdf-prev').disabled = pageNum <= 1;
    $('#pdf-next').disabled = pageNum >= doc.numPages;
  }

  function goTo(p) {
    if (p < 1 || p > doc.numPages) return;
    statePdf.zoomMode = 'manual';
    renderPage(p);
    const pagesEl = $('#pdf-pages');
    if (pagesEl) {
      // 移除其他页（保持内存）
      pagesEl.querySelectorAll('.pdf-page-wrap').forEach(w => { if (+w.dataset.page !== p) w.remove(); });
    }
  }

  function setZoom(s) {
    const pageEl = $('#pdf-pages');
    if (!pageEl) return;
    statePdf.zoomMode = 'manual';
    statePdf.scale = Math.max(0.3, Math.min(5, s));
    renderPage(statePdf.page);
  }

  function fitWidth() {
    statePdf.zoomMode = 'fit';
    const body = $('#viewer-body');
    const pageEl = $('#pdf-pages');
    const cur = pageEl ? pageEl.querySelector('.pdf-page-wrap canvas') : null;
    if (cur) {
      // 重置后重新计算
      doc.getPage(statePdf.page).then(p => {
        statePdf.scale = (body.clientWidth - 40) / p.getViewport({ scale: 1 }).width;
        renderPage(statePdf.page);
      });
    } else {
      renderPage(statePdf.page);
    }
  }

  function cleanup() { statePdf.destroyed = true; try { doc.destroy(); } catch (e) {} }

  buildToolbar();
  buildBody();
  // 初始渲染第 1 页
  requestAnimationFrame(() => { if (!statePdf.destroyed) renderPage(1); });
  // 监听窗口尺寸变化（fit 模式）
  const onResize = () => { if (statePdf.zoomMode === 'fit' && !statePdf.destroyed) fitWidth(); };
  window.addEventListener('resize', onResize);
  return { cleanup: () => { window.removeEventListener('resize', onResize); cleanup(); } };
}
