/*
 * 软件更新模块单元测试（Node 直接跑，不依赖 Electron）
 * 用本地 HTTP 服务模拟 GitHub Releases API + 更新包下载
 * 运行：node test-updater.js
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');

process.env.RAINNOTE_UPDATE_OWNER = 'mockuser';
process.env.RAINNOTE_UPDATE_REPO = 'rainNote-pc';
process.env.RAINNOTE_UPDATE_API = 'http://127.0.0.1:1'; // 稍后覆盖为实际端口

const updater = require('../src/main/updater.js');

/* ---------- 构造一个最小 zip（含 src/main/main.js 与 package.json） ---------- */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(buf) { let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function makeZip(files) {
  const chunks = []; const central = []; let offset = 0;
  for (const [name, contentRaw] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const content = Buffer.from(contentRaw, 'utf8');
    const comp = zlib.deflateRawSync(content);
    const crc = crc32(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, comp);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(8, 10); cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(content.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28); cen.writeUInt16LE(0, 30); cen.writeUInt16LE(0, 32);
    cen.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([cen, nameBuf]));
    offset += local.length + nameBuf.length + comp.length;
  }
  const cenBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(0, 4); end.writeUInt16LE(0, 6);
  end.writeUInt16LE(central.length, 8); end.writeUInt16LE(central.length, 10);
  end.writeUInt32LE(cenBuf.length, 12); end.writeUInt32LE(offset, 16); end.writeUInt16LE(0, 20);
  return Buffer.concat([...chunks, cenBuf, end]);
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log((ok ? '[PASS] ' : '[FAIL] ') + name + (detail !== undefined ? ': ' + JSON.stringify(detail) : ''));
}

(async () => {
  /* ---------- 版本比较 ---------- */
  check('version parse', JSON.stringify(updater.parseVersion('v1.2.3')) === JSON.stringify({ parts: [1, 2, 3] }));
  check('1.10.0 > 1.2.0', updater.compareVersions('1.10.0', '1.2.0') === 1);
  check('isNewer v1.1.0 > 1.0.0', updater.isNewer('v1.1.0', '1.0.0') === true);
  check('same version not newer', updater.isNewer('v1.0.0', '1.0.0') === false);
  check('older not newer', updater.isNewer('v0.9.9', '1.0.0') === false);

  /* ---------- 更新包（zip） ---------- */
  const zipBuf = makeZip({
    'package.json': JSON.stringify({ name: 'rain-note-pc', version: '1.1.0', main: 'src/main/main.js' }),
    'src/main/main.js': '// mock new version\n',
    'src/renderer/index.html': '<html>new</html>',
  });

  let server; let baseUrl;
  let mode = 'has-update';
  server = http.createServer((req, res) => {
    if (req.url === '/repos/mockuser/rainNote-pc/releases/latest') {
      if (mode === 'none') { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ message: 'Not Found' })); return; }
      const rel = {
        tag_name: mode === 'has-update' ? 'v1.1.0' : 'v1.0.0',
        name: 'rainNote v1.1.0',
        html_url: 'https://github.com/mockuser/rainNote-pc/releases/tag/v1.1.0',
        body: '修复若干问题\n新增软件更新功能',
        published_at: '2026-12-23T00:00:00Z',
        assets: [{ name: 'rainNote-app-v1.1.0.zip', size: zipBuf.length, browser_download_url: `${baseUrl}/download/rainNote-app-v1.1.0.zip`, url: `${baseUrl}/download/rainNote-app-v1.1.0.zip`, content_type: 'application/zip' }],
      };
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(rel)); return;
    }
    if (req.url === '/repos/mockuser/rainNote-pc/releases?per_page=5') {
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('[]'); return;
    }
    if (req.url === '/download/rainNote-app-v1.1.0.zip') {
      // 先返回一个 302 验证重定向跟随
      res.writeHead(302, { Location: `${baseUrl}/download2/rainNote-app-v1.1.0.zip` }); res.end(); return;
    }
    if (req.url === '/download2/rainNote-app-v1.1.0.zip') {
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': zipBuf.length });
      res.end(zipBuf); return;
    }
    res.writeHead(404); res.end('nf');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  baseUrl = `http://127.0.0.1:${port}`;
  process.env.RAINNOTE_UPDATE_API = baseUrl;

  /* ---------- 检查更新 ---------- */
  const r1 = await updater.checkUpdate('1.0.0');
  check('checkUpdate 发现新版本', r1.ok && r1.hasUpdate && r1.latest === 'v1.1.0' && !!r1.asset, { latest: r1.latest, hasUpdate: r1.hasUpdate, asset: r1.asset && r1.asset.name });
  check('更新说明保留', (r1.notes || '').indexOf('软件更新') >= 0);

  const r2 = await updater.checkUpdate('1.1.0');
  check('已是最新版本时 hasUpdate=false', r2.ok && !r2.hasUpdate, { latest: r2.latest, msg: r2.message });

  mode = 'none';
  const r3 = await updater.checkUpdate('1.0.0');
  check('没有 Release 时给出友好提示', r3.ok && !r3.hasUpdate && (r3.message || '').length > 0, { msg: r3.message });
  mode = 'has-update';

  /* ---------- 下载并解压 ---------- */
  const events = [];
  const fakeWin = { isDestroyed: () => false, webContents: { send: (ch, p) => events.push({ ch, p }) } };
  const staged = await updater.downloadAndStage({ asset: r1.asset, version: r1.latest }, fakeWin);
  check('下载并解压成功', staged.ok && fs.existsSync(path.join(staged.stagedApp, 'src', 'main', 'main.js')), { stagedApp: staged.stagedApp });
  check('解压内容正确', fs.readFileSync(path.join(staged.stagedApp, 'src', 'renderer', 'index.html'), 'utf8') === '<html>new</html>');
  check('有下载进度事件', events.some(e => e.ch === 'update:progress' && e.p.phase === 'download'), { count: events.length });

  /* ---------- applyAndRestart：只生成脚本不真的重启（替换干跑） ---------- */
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rainnote-apply-'));
  const fakeApp = path.join(work, 'resources', 'app');
  const newApp = path.join(work, 'newapp');
  fs.mkdirSync(path.join(fakeApp, 'src', 'main'), { recursive: true });
  fs.mkdirSync(path.join(newApp, 'src', 'main'), { recursive: true });
  fs.writeFileSync(path.join(fakeApp, 'src', 'main', 'main.js'), 'old');
  fs.writeFileSync(path.join(newApp, 'src', 'main', 'main.js'), 'new');
  fs.writeFileSync(path.join(work, 'rainNote.exe'), 'fake-exe');
  let spawned = null;
  // 拦截启动：不真的运行 bat，只记录命令并读取脚本文本
  const ar = updater.applyAndRestart(newApp, {
    appDir: fakeApp, exePath: path.join(work, 'rainNote.exe'), installRoot: work,
    launch: (cmd, args) => { spawned = { cmd, args }; },
  });
  const bat = spawned && spawned.args ? spawned.args[spawned.args.length - 1] : '';
  const batText = fs.existsSync(bat) ? fs.readFileSync(bat, 'utf8') : '';
  check('生成更新脚本', ar.ok && /apply-update\.bat$/.test(bat), { cmd: spawned && spawned.cmd, bat });
  check('脚本包含等待旧进程/替换/重启', ['PID', 'OLD', 'NEW', 'xcopy', 'start ""'].every(k => batText.indexOf(k) >= 0));
  check('非法 appDir 被拒绝', (() => { try { updater.applyAndRestart(newApp, { appDir: 'D:/somewhere/else', exePath: path.join(work, 'rainNote.exe') }); return false; } catch (e) { return true; } })());

  server.close();
  const failed = results.filter(r => !r.ok);
  console.log('\n' + (failed.length ? 'FAILED: ' + failed.length : 'ALL ' + results.length + ' PASS'));
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error('ERR', e); process.exit(1); });
