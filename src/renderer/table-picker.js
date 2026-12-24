/* rainNote · 插入表格：选择行数与列数 */
import { $, $$ } from './util.js';

/** 根据行数（不含表头）与列数生成 Markdown 表格 */
export function tableMarkdown(rows, cols) {
  rows = Math.max(1, Math.min(30, parseInt(rows, 10) || 1));
  cols = Math.max(1, Math.min(12, parseInt(cols, 10) || 1));
  const head = [];
  for (let c = 1; c <= cols; c++) head.push('列 ' + c);
  const sep = [];
  for (let c = 1; c <= cols; c++) sep.push('---');
  const lines = ['| ' + head.join(' | ') + ' |', '| ' + sep.join(' | ') + ' |'];
  for (let r = 0; r < rows; r++) {
    const cells = [];
    for (let c = 1; c <= cols; c++) cells.push('  ');
    lines.push('|' + cells.join('|') + '|');
  }
  return lines.join('\n');
}

let bound = false;
let currentInsert = null;

/** 打开「插入表格」弹窗；确认后回调 onInsert(rows, cols) */
export function openTablePicker(onInsert) {
  const modal = $('#table-modal');
  if (!modal) return;
  currentInsert = onInsert;
  modal.hidden = false;

  const rowsEl = $('#tp-rows');
  const colsEl = $('#tp-cols');
  const gridEl = $('#tp-grid');
  const tipEl = $('#tp-tip');

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, parseInt(v, 10) || lo));
  const redraw = () => {
    const r = clamp(rowsEl.value, 1, 30);
    const c = clamp(colsEl.value, 1, 12);
    rowsEl.value = r; colsEl.value = c;
    let html = '';
    for (let i = 0; i <= r; i++) {
      html += '<div class="tp-row-grid' + (i === 0 ? ' head' : '') + '">';
      for (let j = 0; j < c; j++) {
        html += '<span class="tp-cell">' + (i === 0 ? (j + 1) : '') + '</span>';
      }
      html += '</div>';
    }
    gridEl.innerHTML = html;
    if (tipEl) tipEl.textContent = `将插入 ${c} 列 × ${r + 1} 行（含表头），表头为「列 1 … 列 ${c}」`;
  };

  if (!bound) {
    bound = true;
    modal.querySelectorAll('[data-step]').forEach(btn => {
      btn.addEventListener('click', () => {
        const dir = btn.dataset.step;
        const el = dir.startsWith('rows') ? $('#tp-rows') : $('#tp-cols');
        const hi = dir.startsWith('rows') ? 30 : 12;
        let v = (parseInt(el.value, 10) || 1) + (dir.endsWith('+') ? 1 : -1);
        el.value = Math.max(1, Math.min(hi, v));
        redraw();
      });
    });
    [$('#tp-rows'), $('#tp-cols')].forEach(el => {
      el.addEventListener('input', redraw);
      el.addEventListener('change', redraw);
    });
    $('#btn-insert-table').addEventListener('click', () => {
      const r = clamp($('#tp-rows').value, 1, 30);
      const c = clamp($('#tp-cols').value, 1, 12);
      modal.hidden = true;
      if (typeof currentInsert === 'function') currentInsert(r, c);
    });
  }

  /* 打开时重置为上次使用过的值（默认 3 行 3 列） */
  redraw();
  rowsEl.focus();
  rowsEl.select && rowsEl.select();
}
