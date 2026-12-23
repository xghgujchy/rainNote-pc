// 用 CDP 验证打包后的 rainNote.exe：能启动、齿轮按钮存在、设置弹窗可打开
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
  const port = 9444;
  const env = Object.assign({}, process.env); delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(exe, ['--remote-debugging-port=' + port, '--user-data-dir=' + path.join(os.tmpdir(), 'rainnote-cdp-profile')], { detached: false, stdio: 'ignore', env });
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
  await sleep(2500);
  const info = await evalJs(`(function(){ return { title: document.title, hasGear: !!document.getElementById('btn-settings'), hasSettings: !!document.getElementById('settings-modal') }; })()`);
  console.log('EXE_UI', JSON.stringify(info));
  await evalJs(`document.getElementById('btn-settings') && document.getElementById('btn-settings').click()`);
  await sleep(600);
  const opened = await evalJs(`(function(){ var m=document.getElementById('settings-modal'); return { open: m && !m.hidden, version: (document.getElementById('upd-current')||{}).textContent, fmt: (typeof window.__rainUtil==='object'&&window.__rainUtil.fmtBytes)?window.__rainUtil.fmtBytes(27700000):null }; })()`);
  console.log('EXE_SETTINGS', JSON.stringify(opened));
  ws.close();
  try { child.kill(); } catch (e) {}
  process.exit(0);
})().catch(e => { console.error('ERR', e); process.exit(1); });
