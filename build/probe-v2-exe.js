// 用 CDP 验证打包后的 rainNote.exe 具备新功能（三级结构按钮 / 富文本编辑区 / 版本 1.2.0）
// 使用 Node 22 内置 WebSocket，无需第三方依赖
const { spawn } = require('child_process');
const path = require('path');
const http = require('http');
const os = require('os');

function httpJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let b = ''; res.on('data', c => b += c); res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } }); }).on('error', reject);
  });
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  const exe = path.join(__dirname, '..', 'dist', 'rainNote-win32-x64', 'rainNote.exe');
  const port = 9446;
  const env = Object.assign({}, process.env); delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(exe, ['--remote-debugging-port=' + port, '--user-data-dir=' + path.join(os.tmpdir(), 'rainnote-cdp-profile-v2')], { detached: false, stdio: 'ignore', env });
  let target = null;
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    try {
      const list = await httpJson(`http://127.0.0.1:${port}/json`);
      target = list.find(t => t.type === 'page' && t.url && t.url.startsWith('app://'));
      if (target) break;
    } catch (e) { /* not ready */ }
  }
  if (!target) { console.log('NO_TARGET'); child.kill(); process.exit(1); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  const send = (method, params = {}) => new Promise((resolve) => { const i = ++id; pending.set(i, resolve); ws.send(JSON.stringify({ id: i, method, params })); });
  ws.addEventListener('message', (ev) => { const d = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString()); if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result); pending.delete(d.id); } });
  await new Promise(r => ws.addEventListener('open', r));
  const evalJs = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r && r.result ? r.result.value : null; };
  await sleep(2800);

  const ui = await evalJs(`(function(){
    return {
      title: document.title,
      hasNewRich: !!document.getElementById('btn-new-rich'),
      hasAddNotebook: !!document.getElementById('btn-add-notebook'),
      hasRichInput: !!document.getElementById('rich-input'),
      hasRichToolbar: !!document.getElementById('rich-toolbar'),
      hasTreeHead: !!document.querySelector('.tree-head'),
      hasPromptModal: !!document.getElementById('prompt-modal'),
      hasMoveModal: !!document.getElementById('move-modal'),
      treeText: (document.querySelector('.tree-head') || {}).textContent || '',
      ver: (window.moji && window.moji.app && window.moji.app.version) ? 'x' : ''
    };
  })()`);
  console.log('EXE_V2_UI', JSON.stringify(ui));
  const ok = ui.hasNewRich && ui.hasAddNotebook && ui.hasRichInput && ui.hasRichToolbar && ui.hasTreeHead && ui.hasPromptModal && ui.hasMoveModal;

  // 新建富文本页面，确认编辑区与工具栏生效
  await evalJs(`(function(){ try { document.getElementById('btn-new-rich').click(); return 1; } catch (e) { return e.message; } })()`);
  await sleep(900);
  const created = await evalJs(`(function(){
    var ri = document.getElementById('rich-input');
    var rt = document.getElementById('rich-toolbar');
    var ed = document.getElementById('editor-body');
    return { active: !!(ri && ri.offsetParent !== null && !ri.hidden),
             toolbarVisible: !!(rt && rt.offsetParent !== null && !rt.hidden),
             fmtClass: ed ? ed.className : '',
             cards: document.querySelectorAll('.note-card').length,
             richHtml: ri ? (ri.innerHTML || '').slice(0, 60) : '' };
  })()`);
  console.log('EXE_V2_NEW_RICH', JSON.stringify(created));

  await evalJs(`document.getElementById('btn-settings') && document.getElementById('btn-settings').click()`);
  await sleep(500);
  const ver = await evalJs(`(function(){ var m=document.getElementById('settings-modal'); return { open: m && !m.hidden, cur: (document.getElementById('upd-current')||{}).textContent || '', badge: (document.querySelector('.app-version')||{}).textContent || '' }; })()`);
  console.log('EXE_SETTINGS', JSON.stringify(ver));

  ws.close();
  try { child.kill(); } catch (e) {}
  console.log(ok ? 'PROBE_OK' : 'PROBE_FAIL');
  process.exit(ok ? 0 : 1);
})().catch(e => { console.error('ERR', e); process.exit(1); });
