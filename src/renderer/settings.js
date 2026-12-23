/* rainNote · 设置与软件更新 */
import { $, $$, toast, fmtBytes } from './util.js';
import { api, state } from './state.js';

let settingsBound = false;
let checking = false;
let installing = false;
let lastResult = null;     // 最近一次检查结果
let downloadedStage = '';  // 已下载解压的临时目录（重启后失效）

Object.defineProperty(window, '__rainUpdateState', { value: () => ({ checking, installing, lastResult, downloadedStage }) });

/* ---------------- 打开设置弹窗 ---------------- */
export function openSettings() {
  const modal = $('#settings-modal');
  if (!modal) return;
  modal.hidden = false;
  bindSettingsOnce();
  const cur = $('#upd-current');
  if (cur) cur.textContent = (state.appInfo && state.appInfo.version) || '1.0.0';
  const auto = $('#set-auto-update');
  if (auto) auto.checked = !(state.settings && state.settings.autoCheckUpdate === false);
  if (lastResult) renderResult(lastResult);
}

function bindSettingsOnce() {
  if (settingsBound) return;
  settingsBound = true;
  const btnCheck = $('#btn-check-update');
  if (btnCheck) btnCheck.onclick = () => doCheckUpdate(true);
  const btnDo = $('#btn-do-update');
  if (btnDo) btnDo.onclick = () => doDownloadAndInstall();
  const btnRelease = $('#btn-upd-release');
  if (btnRelease) btnRelease.onclick = () => {
    const url = (lastResult && lastResult.htmlUrl) || '';
    api.update.openRelease(url);
  };
  const btnRestart = $('#btn-upd-restart');
  if (btnRestart) btnRestart.onclick = () => { api.update.restart(); };
  const auto = $('#set-auto-update');
  if (auto) auto.onchange = () => {
    state.settings.autoCheckUpdate = auto.checked;
    api.store.setSettings({ autoCheckUpdate: auto.checked });
  };
}

/* ---------------- 界面状态 ---------------- */
function setStatus(text, kind = '') {
  const el = $('#upd-status');
  if (!el) return;
  el.textContent = text;
  el.className = 'upd-status' + (kind ? ' ' + kind : '');
}

function setBadge(text, kind = '') {
  const b = $('#upd-badge');
  if (!b) return;
  if (!text) { b.hidden = true; return; }
  b.hidden = false;
  b.textContent = text;
  b.className = 'upd-badge' + (kind ? ' ' + kind : '');
}

function setProgress(got, total) {
  const box = $('#upd-progress');
  if (!box) return;
  box.hidden = false;
  const pct = total > 0 ? Math.min(100, Math.round(got / total * 100)) : 0;
  const fill = $('#upd-fill');
  if (fill) fill.style.width = pct + '%';
  const label = $('#upd-pct');
  if (label) label.textContent = total > 0 ? pct + '%' : fmtBytes(got);
}

function hideProgress() {
  const box = $('#upd-progress');
  if (box) box.hidden = true;
  const fill = $('#upd-fill');
  if (fill) fill.style.width = '0%';
}

function showActions(opts = {}) {
  const box = $('#upd-actions');
  if (!box) return;
  box.hidden = false;
  const btnDo = $('#btn-do-update');
  const btnRel = $('#btn-upd-release');
  const btnRe = $('#btn-upd-restart');
  if (btnDo) btnDo.hidden = !opts.canUpdate;
  if (btnRel) btnRel.hidden = !opts.canOpenRelease;
  if (btnRe) btnRe.hidden = !opts.canRestart;
}

function renderResult(r) {
  if (!r) return;
  const curEl = $('#upd-current');
  if (curEl) curEl.textContent = r.current || (state.appInfo && state.appInfo.version) || '1.0.0';
  if (!r.ok) {
    setBadge('');
    setStatus('检查失败：' + (r.error || '未知错误'), 'err');
    const notes = $('#upd-notes'); if (notes) notes.hidden = true;
    showActions({ canOpenRelease: true, canUpdate: false });
    return;
  }
  if (r.latest && r.hasUpdate) {
    setBadge('有新版本 ' + r.latest, 'has');
    const btn = $('#btn-settings');
    if (btn) btn.classList.add('has-update');
    let msg = '发现新版本 ' + r.latest + '（当前 ' + r.current + '）';
    if (r.asset) msg += '，更新包 ' + fmtBytes(r.asset.size || 0);
    msg += '。';
    setStatus(msg, 'ok');
    const notes = $('#upd-notes');
    if (notes) {
      const body = (r.notes || '').trim();
      notes.hidden = !body;
      notes.textContent = body ? '更新说明：\n' + body : '';
    }
    showActions({ canUpdate: !!r.asset, canOpenRelease: true });
    if (!r.asset) setStatus(msg + ' 该版本没有提供更新包，请到发布页手动下载。', 'warn');
  } else {
    setBadge('');
    const btn = $('#btn-settings');
    if (btn) btn.classList.remove('has-update');
    setStatus(r.message || ('已是最新版本（' + r.current + '）'), 'ok');
    const notes = $('#upd-notes');
    if (notes) { notes.hidden = true; notes.textContent = ''; }
    showActions({ canOpenRelease: false, canUpdate: false });
  }
}

/* ---------------- 检查更新 ---------------- */
export async function doCheckUpdate(manual = false) {
  if (checking || installing) return null;
  if (!api.update || typeof api.update.check !== 'function') {
    if (manual) setStatus('当前环境不支持在线更新，请到 GitHub 发布页手动下载。', 'warn');
    return null;
  }
  checking = true;
  hideProgress();
  const btnCheck = $('#btn-check-update');
  if (btnCheck) { btnCheck.disabled = true; btnCheck.textContent = '检查中…'; }
  if (manual) setStatus('正在连接 GitHub 检查更新…');
  else if (!$('#upd-card')) { /* 静默检查不操作界面 */ }
  try {
    const r = await api.update.check().catch(() => null);
    if (!r) {
      // 当前运行环境没有更新后端（例如测试用的精简主进程），静默忽略
      if (manual) setStatus('当前环境不支持在线更新，请到 GitHub 发布页手动下载。', 'warn');
      return null;
    }
    lastResult = r;
    if (manual || r.hasUpdate) {
      renderResult(r);
      if (r.ok && r.hasUpdate && !manual) {
        // 静默检查发现新版本：给一个可点击的提示
        const btn = $('#btn-settings');
        if (btn) btn.classList.add('has-update');
      }
    }
    return r;
  } catch (err) {
    const r = { ok: false, error: err.message || String(err), current: (state.appInfo && state.appInfo.version) || '' };
    lastResult = r;
    if (manual) renderResult(r);
    return r;
  } finally {
    checking = false;
    if (btnCheck) { btnCheck.disabled = false; btnCheck.textContent = '检查更新'; }
  }
}

/* ---------------- 下载并安装 ---------------- */
export async function doDownloadAndInstall() {
  if (installing) return;
  const r = lastResult;
  if (!r || !r.ok || !r.hasUpdate || !r.asset) {
    setStatus('当前没有可安装的更新。', 'warn');
    return;
  }
  installing = true;
  const btnDo = $('#btn-do-update');
  const btnCheck = $('#btn-check-update');
  if (btnDo) { btnDo.disabled = true; btnDo.textContent = '正在下载…'; }
  if (btnCheck) btnCheck.disabled = true;
  hideProgress();
  setStatus('正在下载更新包 ' + r.asset.name + '（' + fmtBytes(r.asset.size || 0) + '）…');
  const off = api.update.onProgress((p) => {
    if (!p) return;
    if (p.phase === 'download') {
      setProgress(p.got || 0, p.total || 0);
      if (p.total > 0) setStatus('正在下载更新包… ' + fmtBytes(p.got || 0) + ' / ' + fmtBytes(p.total));
    } else if (p.phase === 'extract') {
      setStatus('下载完成，正在解压更新包…');
      setProgress((p.total || 1), (p.total || 1));
    }
  });
  try {
    const res = await api.update.download({ asset: r.asset, version: r.latest });
    if (!res || !res.ok) throw new Error((res && res.error) || '下载失败');
    downloadedStage = res.stageDir || '';
    if (btnDo) { btnDo.disabled = false; btnDo.textContent = '安装并重启'; }
    setStatus('更新包已下载并校验完成。点击「安装并重启」，应用会关闭并自动替换为新版本。', 'ok');
    showActions({ canUpdate: false, canOpenRelease: true, canRestart: false });
    if (btnDo) { btnDo.hidden = false; btnDo.textContent = '安装并重启'; btnDo.onclick = () => doInstall(); }
  } catch (err) {
    if (btnDo) { btnDo.disabled = false; btnDo.textContent = '立即更新'; }
    setStatus('更新失败：' + (err.message || err), 'err');
  } finally {
    if (btnCheck) btnCheck.disabled = false;
    if (off) off();
    installing = false;
  }
}

export async function doInstall() {
  if (!downloadedStage) { setStatus('还没有下载更新包，请先点击「立即更新」。', 'warn'); return; }
  try {
    setStatus('正在准备替换文件，应用即将重启…');
    const res = await api.update.install({ stageDir: downloadedStage });
    if (!res || !res.ok) throw new Error((res && res.error) || '安装失败');
    setStatus('更新程序已启动，应用将自动退出并重新打开。', 'ok');
    toast('正在重启以完成更新…', 'info');
    // 给批处理脚本一点时间检测到本进程退出再替换
    setTimeout(() => { try { window.close(); } catch (e) {} }, 600);
  } catch (err) {
    setStatus('安装失败：' + (err.message || err), 'err');
  }
}

/* 供测试与外部调用 */
window.__rainUpdate = { openSettings, doCheckUpdate, doDownloadAndInstall, doInstall, getState: () => ({ checking, installing, lastResult, downloadedStage }) };
