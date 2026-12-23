'use strict';
/**
 * rainNote · 桌面端软件更新模块
 * 更新源：GitHub Releases（公开仓库，无需登录）
 *   GET https://api.github.com/repos/<owner>/<repo>/releases/latest
 * 更新包：Release 附件中的 rainNote-app-v<版本>.zip（只含 resources/app，体积小、下载快）
 *   —— 换掉 resources/app 即可生效，不必重下整个 Electron 运行时。
 * 也兼容直接上传完整绿色包 zip（顶层为 rainNote/ 或 rainNote-win32-x64/ 目录）。
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const https = require('https');
const http = require('http');
const { spawn } = require('child_process');

const DEFAULT_OWNER = 'xghgujchy';
const DEFAULT_REPO = 'rainNote-pc';
const API_BASE = 'https://api.github.com';
const UA = 'rainNote-Updater';

/* ---------------- 版本工具 ---------------- */
function parseVersion(v) {
  const m = String(v == null ? '' : v).trim().replace(/^v/i, '').match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!m) return null;
  return { parts: [parseInt(m[1], 10) || 0, parseInt(m[2], 10) || 0, parseInt(m[3], 10) || 0] };
}

/** 比较两个版本号：a>b 返回 1，a<b 返回 -1，相等返回 0 */
function compareVersions(a, b) {
  const pa = parseVersion(a), pb = parseVersion(b);
  if (!pa && !pb) return 0;
  if (!pa) return -1;
  if (!pb) return 1;
  for (let i = 0; i < 3; i++) {
    const d = (pa.parts[i] || 0) - (pb.parts[i] || 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

function isNewer(remote, current) {
  return compareVersions(remote, current) > 0;
}

/* ---------------- 基础请求 ---------------- */
function request(url, opts = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { reject(new Error('无效地址: ' + url)); return; }
    const client = u.protocol === 'http:' ? http : https;
    const req = client.request({
      hostname: u.hostname,
      port: u.port || (u.protocol === 'http:' ? 80 : 443),
      path: u.pathname + (u.search || ''),
      method: 'GET',
      headers: {
        'User-Agent': UA,
        'Accept': opts.accept || 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      timeout: opts.timeout || 15000,
    }, (res) => {
      // 跟随重定向（GitHub 资源地址会 302 到 objects.githubusercontent.com）
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        if (opts._redirects >= 5) { reject(new Error('重定向次数过多')); return; }
        request(next, { ...opts, _redirects: (opts._redirects || 0) + 1 }).then(resolve, reject);
        return;
      }
      if (res.statusCode !== 200) {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', c => { if (body.length < 2000) body += c; });
        res.on('end', () => {
          let msg = body;
          try { const j = JSON.parse(body); msg = j.message || body; } catch (e) { /* plain */ }
          const err = new Error('HTTP ' + res.statusCode + (msg ? ' ' + String(msg).slice(0, 120) : ''));
          err.status = res.statusCode;
          reject(err);
        });
        return;
      }
      if (opts.binary) {
        const chunks = [];
        let total = parseInt(res.headers['content-length'] || '0', 10) || 0;
        let got = 0;
        res.on('data', (c) => {
          chunks.push(c); got += c.length;
          if (opts.onProgress) opts.onProgress(got, total);
        });
        res.on('end', () => resolve({ buf: Buffer.concat(chunks), total }));
        res.on('error', reject);
      } else {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', c => { body += c; });
        res.on('end', () => resolve(body));
        res.on('error', reject);
      }
    });
    req.on('timeout', () => { try { req.destroy(); } catch (e) {} reject(new Error('请求超时')); });
    req.on('error', reject);
    req.end();
  });
}

/* ---------------- 更新源配置 ---------------- */
function repoConfig() {
  // 允许用环境变量临时指向测试仓库
  const owner = process.env.RAINNOTE_UPDATE_OWNER || DEFAULT_OWNER;
  const repo = process.env.RAINNOTE_UPDATE_REPO || DEFAULT_REPO;
  return { owner, repo, apiBase: process.env.RAINNOTE_UPDATE_API || API_BASE };
}

function compareVersionTags(a, b) {
  // "v1.2.0" > "v1.1.9"；非版本号退化为字符串比较
  const c = compareVersions(a, b);
  return c !== 0 ? c : String(a || '').localeCompare(String(b || ''));
}

/** 检查最新版本。返回 { ok, current, latest, hasUpdate, notes, htmlUrl, asset, publishedAt, error? } */
async function checkUpdate(currentVersion, opts = {}) {
  const cfg = repoConfig();
  const base = { current: currentVersion, latest: '', hasUpdate: false, notes: '', htmlUrl: '', asset: null, publishedAt: '', owner: cfg.owner, repo: cfg.repo };
  try {
    let release = null;
    // 优先看 releases/latest；若为空（只有 prerelease 或没设 latest）则取列表里第一个正式 Release
    try {
      const raw = await request(`${cfg.apiBase}/repos/${cfg.owner}/${cfg.repo}/releases/latest`, { timeout: opts.timeout });
      release = JSON.parse(raw);
    } catch (err) {
      if (err.status === 404) {
        const raw = await request(`${cfg.apiBase}/repos/${cfg.owner}/${cfg.repo}/releases?per_page=5`, { timeout: opts.timeout });
        const list = JSON.parse(raw);
        if (Array.isArray(list)) release = list.find(r => !r.draft) || null;
      } else {
        throw err;
      }
    }
    if (!release) return { ...base, ok: true, message: '仓库还没有发布任何版本' };

    const tag = String(release.tag_name || release.name || '').trim();
    const assets = Array.isArray(release.assets) ? release.assets : [];
    // 找一个可用的更新包：优先 rainNote-app-*.zip，其次名称含 rainNote 的 .zip
    let asset = assets.find(a => /^rainNote-app-.*\.zip$/i.test(a.name || ''));
    if (!asset) asset = assets.find(a => /rainNote.*\.zip$/i.test(a.name || ''));
    if (!asset) asset = assets.find(a => /\.zip$/i.test(a.name || ''));
    const body = String(release.body || '').trim();
    const info = {
      ...base,
      ok: true,
      latest: tag,
      hasUpdate: isNewer(tag, currentVersion),
      notes: body,
      htmlUrl: release.html_url || `https://github.com/${cfg.owner}/${cfg.repo}/releases`,
      publishedAt: release.published_at || '',
      asset: asset ? {
        name: asset.name, size: asset.size, url: asset.browser_download_url || asset.url,
        downloadUrl: asset.url, contentType: asset.content_type,
      } : null,
    };
    if (!info.hasUpdate) info.message = '已经是最新版本';
    return info;
  } catch (err) {
    const friendly = err.status === 404 ? '没有找到发布页面'
      : err.status === 403 ? 'GitHub 访问受限（可能触发了频率限制，请稍后再试）'
      : /超时|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONN|socket/i.test(err.message || '') ? '网络连接失败，请检查网络后重试'
      : (err.message || String(err));
    return { ...base, ok: false, error: friendly, rawError: err.message || String(err) };
  }
}

/* ---------------- 下载与安装 ---------------- */
function emit(win, channel, payload) {
  try { if (win && !win.isDestroyed()) win.webContents.send(channel, payload); } catch (e) { /* ignore */ }
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name), d = path.join(dst, ent.name);
    if (ent.isDirectory()) copyDir(s, d);
    else if (ent.isFile()) fs.copyFileSync(s, d);
  }
}

function rmrf(p) {
  try { if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* ignore */ }
}

function unzipWithPowerShell(zipPath, destDir) {
  return new Promise((resolve, reject) => {
    const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
      `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory(${JSON.stringify(zipPath)}, ${JSON.stringify(destDir)})`],
      { windowsHide: true });
    let err = '';
    ps.stderr.on('data', d => { err += d; });
    ps.on('error', reject);
    ps.on('close', code => code === 0 ? resolve() : reject(new Error('解压失败: ' + (err || ('exit ' + code)).slice(0, 200))));
  });
}

function unzipWithTar(zipPath, destDir) {
  return new Promise((resolve, reject) => {
    const tar = process.env.SystemRoot ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
    const ps = spawn(tar, ['-xf', zipPath, '-C', destDir], { windowsHide: true });
    let err = '';
    ps.stderr.on('data', d => { err += d; });
    ps.on('error', reject);
    ps.on('close', code => code === 0 ? resolve() : reject(new Error('解压失败: ' + (err || ('exit ' + code)).slice(0, 200))));
  });
}

async function extractZip(zipPath, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  let lastErr = null;
  const candidates = [
    () => unzipWithTar(zipPath, destDir),
    () => unzipWithPowerShell(zipPath, destDir),
    async () => {
      // 最后兜底：用工程里的 jszip（生产依赖中有 jszip）
      const JSZip = require('jszip');
      const data = fs.readFileSync(zipPath);
      const zip = await JSZip.loadAsync(data);
      for (const name of Object.keys(zip.files)) {
        const f = zip.files[name];
        const rel = name.replace(/\\/g, '/').split('/').filter(Boolean);
        if (!rel.length) continue;
        const target = path.join(destDir, ...rel);
        if (f.dir) { fs.mkdirSync(target, { recursive: true }); continue; }
        fs.mkdirSync(path.dirname(target), { recursive: true });
        const buf = await f.async('nodebuffer');
        fs.writeFileSync(target, buf);
      }
    },
  ];
  for (const fn of candidates) {
    try { await fn(); return; } catch (e) { lastErr = e; rmrf(destDir); fs.mkdirSync(destDir, { recursive: true }); }
  }
  throw lastErr || new Error('解压失败');
}

/** 在解压目录中找到真正的 app 根目录（含 package.json 的那一层） */
function findAppRoot(dir) {
  if (fs.existsSync(path.join(dir, 'src', 'main', 'main.js'))) return dir;
  const entries = fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory());
  for (const e of entries) {
    const p = path.join(dir, e.name);
    const found = findAppRoot(p);
    if (found) return found;
  }
  return null;
}

function spawnDetached(cmd, args, opts = {}) {
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true, ...opts });
  child.unref();
  return child;
}

/**
 * 下载更新包并准备替换
 * opts: { asset:{url,name}, version, onProgress(got,total), appRoot, exePath, installRoot }
 * 返回 { ok, stageDir, stagedApp, version, requireRestart, message }
 */
async function downloadAndStage(opts, win) {
  const asset = opts.asset;
  if (!asset || !asset.url) throw new Error('该版本没有提供更新包');
  const stageDir = path.join(os.tmpdir(), 'rainNote-update-' + Date.now());
  const zipPath = path.join(stageDir, 'update.zip');
  fs.mkdirSync(stageDir, { recursive: true });

  emit(win, 'update:progress', { phase: 'download', got: 0, total: asset.size || 0 });
  let lastSent = 0;
  const { buf, total } = await request(asset.url, {
    binary: true,
    accept: 'application/octet-stream',
    timeout: 120000,
    onProgress: (got, tot) => {
      const now = Date.now();
      if (now - lastSent > 120 || got === tot) {
        lastSent = now;
        emit(win, 'update:progress', { phase: 'download', got, total: tot || asset.size || 0 });
      }
    },
  });
  fs.writeFileSync(zipPath, buf);
  emit(win, 'update:progress', { phase: 'extract', got: buf.length, total: buf.length });

  const unpack = path.join(stageDir, 'unpacked');
  await extractZip(zipPath, unpack);
  const stagedApp = findAppRoot(unpack);
  if (!stagedApp) throw new Error('更新包格式不正确（没有找到应用文件）');
  // 校验：必须包含入口文件，避免下到坏包后无法启动
  if (!fs.existsSync(path.join(stagedApp, 'src', 'main', 'main.js'))) throw new Error('更新包内容不完整');
  fs.rmSync(zipPath, { force: true });
  return { ok: true, stageDir, stagedApp, version: opts.version || '' };
}

/** 生成并运行「等待旧进程退出 → 替换 resources/app → 重启」的脚本 */
function applyAndRestart(stagedApp, opts = {}) {
  const appDir = opts.appDir || path.join(process.resourcesPath, 'app');
  const exePath = opts.exePath || process.execPath;
  const installRoot = opts.installRoot || path.dirname(exePath);
  const stageRoot = path.dirname(stagedApp);
  const pid = process.pid;
  const batch = path.join(stageRoot, 'apply-update.bat');
  // 注意：bat 需用 ANSI/UTF-8 无 BOM 保存；这里全部用 ASCII 路径与英文命令，避免中文乱码
  const lines = [
    '@echo off',
    'chcp 65001 >nul',
    'setlocal',
    'set PID=' + pid,
    'set OLD=' + appDir,
    'set NEW=' + stagedApp,
    'set ROOT=' + installRoot,
    'set EXE=' + exePath,
    ':wait',
    'tasklist /FI "PID eq %PID%" 2>nul | find "%PID%" >nul',
    'if not errorlevel 1 (',
    '  timeout /t 1 /nobreak >nul',
    '  goto wait',
    ')',
    'timeout /t 1 /nobreak >nul',
    'if exist "%OLD%.bak" rmdir /s /q "%OLD%.bak"',
    'if exist "%OLD%" move "%OLD%" "%OLD%.bak" >nul 2>nul',
    'if exist "%OLD%.bak" (',
    '  xcopy "%NEW%\\*" "%OLD%\\" /E /I /Y /Q >nul 2>nul',
    ')',
    'if not exist "%OLD%\\src\\main\\main.js" (',
    '  if exist "%OLD%.bak" (',
    '    if exist "%OLD%" rmdir /s /q "%OLD%"',
    '    move "%OLD%.bak" "%OLD%" >nul 2>nul',
    '  )',
    ') else (',
    '  if exist "%OLD%.bak" rmdir /s /q "%OLD%.bak" >nul 2>nul',
    ')',
    'start "" "%EXE%"',
    'endlocal',
  ];
  fs.writeFileSync(batch, lines.join('\r\n') + '\r\n', 'utf8');
  // 先验证 appDir 符合预期（resources\app），否则拒绝执行，避免误删
  if (!/[\\/]resources[\\/]app$/i.test(appDir)) throw new Error('安装目录异常，已取消更新: ' + appDir);
  const launch = typeof opts.launch === 'function' ? opts.launch : spawnDetached;
  launch('cmd.exe', ['/c', 'start', '""', '/min', batch], { cwd: stageRoot });
  return { ok: true, batch };
}

module.exports = { parseVersion, compareVersions, isNewer, checkUpdate, downloadAndStage, applyAndRestart, repoConfig, _internals: { request, extractZip, findAppRoot } };
