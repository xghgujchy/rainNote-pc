/*
 * rainNote · 桌面端打包脚本（不依赖 electron-builder，纯 Node 实现）
 * 产物：dist/rainNote-win32-x64/
 *   rainNote.exe            Electron 运行时（重命名自 electron.exe）
 *   resources/app/          应用源码 + 生产依赖（package.json / src / node_modules）
 *   resources/default_app.asar 等运行时文件
 * 运行：node build/pack.js
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { execFileSync } from 'child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(DIST, 'rainNote-win32-x64');
const APP_DIR = path.join(OUT, 'resources', 'app');
const ELECTRON_DIST = path.join(ROOT, 'node_modules', 'electron', 'dist');

function log(msg) { console.log('[pack] ' + msg); }
function sleep(ms) { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch (e) { /* ignore */ } }
function rmrf(p, retries = 4) {
  if (!fs.existsSync(p)) return;
  for (let i = 0; ; i++) {
    try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); return; }
    catch (e) { if (i >= retries) throw e; sleep(250); }
  }
}
// 找出正在从旧打包目录（dist/rainNote-win32-x64）里运行的程序（主要是 rainNote.exe）
function findRunningFromOut() {
  if (process.platform !== 'win32') return [];
  try {
    const dir = OUT.replace(/'/g, "''");
    const ps = [
      "$ErrorActionPreference='SilentlyContinue';",
      "Get-Process | ForEach-Object { $p=$_; try {",
      `  if ($p.Path -and $p.Path.StartsWith('${dir}', [System.StringComparison]::OrdinalIgnoreCase)) { $p.Id }`,
      "} catch {} }",
    ].join(' ');
    const r = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 20000,
    });
    return r.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  } catch (e) { return []; }
}
function killProcs(pids) {
  for (const pid of pids) {
    try { execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', timeout: 15000 }); } catch (e) { /* 进程可能已退出 */ }
  }
}
function copyDir(src, dst, filter) {
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    if (filter && !filter(s, ent)) continue;
    if (ent.isDirectory()) copyDir(s, d, filter);
    else if (ent.isFile()) fs.copyFileSync(s, d);
  }
}

/* ---------- 1. Electron 运行时 ---------- */
if (!fs.existsSync(path.join(ELECTRON_DIST, 'electron.exe'))) {
  console.error('未找到 node_modules/electron/dist/electron.exe，请先执行 npm install');
  process.exit(1);
}
log('清理输出目录 ' + OUT);
// 旧版程序还在运行会锁住 dist 目录导致 EPERM，先结束这些进程
let running = findRunningFromOut();
if (running.length) {
  log(`检测到旧版程序正在运行（PID ${running.join(', ')}），先结束以释放目录…`);
  killProcs(running);
  for (let i = 0; i < 25 && running.length; i++) { sleep(200); running = findRunningFromOut(); }
  if (running.length) {
    console.error(`无法结束占用目录的进程（PID ${running.join(', ')}）。\n请手动完全退出 rainNote（含托盘/后台进程），或执行 taskkill /IM rainNote.exe /F 后重试。`);
    process.exit(1);
  }
}
try { rmrf(OUT); } catch (e) {
  console.error(`无法清理旧打包目录：${OUT}\n原因：${e.code || ''} ${e.message}\n请关闭正在运行的 rainNote.exe 后重试。`);
  process.exit(1);
}
fs.mkdirSync(OUT, { recursive: true });

log('复制 Electron 运行时');
// locales 只保留中英文，减小体积
const KEEP_LOCALES = new Set(['zh-CN.pak', 'en-US.pak']);
for (const ent of fs.readdirSync(ELECTRON_DIST, { withFileTypes: true })) {
  const s = path.join(ELECTRON_DIST, ent.name);
  const d = path.join(OUT, ent.name);
  if (ent.isDirectory() && ent.name === 'locales') {
    fs.mkdirSync(d, { recursive: true });
    for (const f of fs.readdirSync(s)) {
      if (KEEP_LOCALES.has(f)) fs.copyFileSync(path.join(s, f), path.join(d, f));
    }
  } else if (ent.isDirectory() && ent.name === 'resources') {
    // 运行时 resources 目录（不含 default_app.asar，稍后自建 app 目录）
    fs.mkdirSync(d, { recursive: true });
    for (const f of fs.readdirSync(s)) {
      if (f === 'default_app.asar') continue;
      copyDir(path.join(s, f), path.join(d, f));
    }
  } else if (ent.isFile()) {
    if (ent.name === 'electron.exe') continue; // 单独改名复制
    fs.copyFileSync(s, d);
  }
}
fs.copyFileSync(path.join(ELECTRON_DIST, 'electron.exe'), path.join(OUT, 'rainNote.exe'));
// 去掉 electron 默认应用入口
rmrf(path.join(OUT, 'resources', 'default_app.asar'));
// 确保 resources 下有空的 app 目录（后面填充）
fs.mkdirSync(APP_DIR, { recursive: true });

/* ---------- 2. 应用源码 + package.json ---------- */
log('复制应用源码');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
// 产物 package.json 保留 name/productName/version/main/dependencies，去掉 devDependencies/scripts
const prodPkg = {
  name: pkg.name,
  productName: pkg.productName,
  version: pkg.version,
  description: pkg.description,
  main: pkg.main,
  author: pkg.author,
  license: pkg.license,
  dependencies: pkg.dependencies,
};
fs.writeFileSync(path.join(APP_DIR, 'package.json'), JSON.stringify(prodPkg, null, 2), 'utf8');
copyDir(path.join(ROOT, 'src'), path.join(APP_DIR, 'src'));

/* ---------- 3. 生产依赖闭包 ---------- */
log('解析生产依赖闭包');
const seen = new Map(); // realpath -> 相对路径
function resolvePkgDir(name, fromDir) {
  let dir = fromDir;
  while (true) {
    const cand = path.join(dir, 'node_modules', name);
    if (fs.existsSync(path.join(cand, 'package.json'))) return cand;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}
function walk(name, fromDir) {
  const dir = resolvePkgDir(name, fromDir);
  if (!dir) { console.warn('  [warn] 未找到依赖 ' + name + ' (from ' + fromDir + ')'); return; }
  const real = fs.realpathSync(dir);
  if (seen.has(real)) return;
  seen.set(real, path.relative(ROOT, dir));
  let pkgJson;
  try { pkgJson = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch (e) { return; }
  for (const dep of Object.keys(pkgJson.dependencies || {})) walk(dep, dir);
}
for (const dep of Object.keys(pkg.dependencies || {})) walk(dep, ROOT);

let depCount = 0; let depBytes = 0;
for (const [real, rel] of seen) {
  const target = path.join(APP_DIR, rel);
  copyDir(real, target, (p, ent) => {
    // 跳过明显的测试/文档/映射文件以减小体积
    const base = ent.name.toLowerCase();
    if (ent.isFile() && (base.endsWith('.map') || base === 'readme.md' || base === 'changelog.md' || base.startsWith('license'))) { return false; }
    if (ent.isDirectory() && (base === 'test' || base === 'tests' || base === '__tests__' || base === 'docs' || base === 'doc')) { return false; }
    return true;
  });
  depCount++;
  const sz = (function sum(dir) {
    let t = 0;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) t += sum(p); else if (e.isFile()) t += fs.statSync(p).size;
    }
    return t;
  })(target);
  depBytes += sz;
}
log(`生产依赖 ${depCount} 个, 约 ${(depBytes / 1048576).toFixed(1)} MB`);

/* ---------- 4. 生成启动说明 ---------- */
const readme = `rainNote v${pkg.version} · 桌面端（Windows x64）
=====================================
启动方式：
  双击本目录下的 rainNote.exe

功能：
  · Markdown 笔记（编辑 / 分栏 / 预览、公式、代码高亮、任务清单、表格）
  · 打开并查看 md / txt / 代码 / PDF / Word(docx) / Excel(xlsx) / PPTX / EPUB / CSV / 图片 / 音视频 / SVG / HTML
  · 导出为 Markdown / TXT / HTML / Word(docx) / CSV / XLSX / PDF

数据保存位置：
  %APPDATA%\\rainNote\\   （笔记与设置自动保存，卸载时不会删除）

说明：
  本目录是绿色版，不需要安装；可整体复制到其他位置或 U 盘运行。
`;
fs.writeFileSync(path.join(OUT, '使用说明.txt'), readme, 'utf8');

/* ---------- 5. 汇总 ---------- */
let total = 0;
(function sum(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sum(p); else if (e.isFile()) total += fs.statSync(p).size;
  }
})(OUT);
log('打包完成: ' + OUT);
log(`总大小约 ${(total / 1048576).toFixed(1)} MB`);
log('可执行文件: ' + path.join(OUT, 'rainNote.exe'));

/* ---------- 6. 生成在线更新包（只含 resources/app，体积小、下载快） ---------- */
const UPDATE_ZIP = path.join(DIST, `rainNote-app-v${pkg.version}.zip`);
log('生成更新包 ' + path.basename(UPDATE_ZIP));
rmrf(UPDATE_ZIP);
const tarExe = process.env.SystemRoot ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
try {
  // Windows 10+ 自带 bsdtar，支持 -a 按扩展名自动选择 zip 格式
  execFileSync(tarExe, ['-a', '-cf', UPDATE_ZIP, '-C', APP_DIR, '.'], { stdio: 'pipe' });
  const zsz = fs.statSync(UPDATE_ZIP).size;
  log(`更新包约 ${(zsz / 1048576).toFixed(1)} MB: ${UPDATE_ZIP}`);
} catch (err) {
  log('更新包生成失败（可手动压缩 resources/app 为 ' + path.basename(UPDATE_ZIP) + '）: ' + (err.message || err));
}
