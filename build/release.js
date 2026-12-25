/*
 * rainNote · 电脑端「发布」脚本
 * 作用：打包 → 提交推送源码 → 创建 GitHub Release → 上传更新包 zip
 * 用法（在 computer 目录）：
 *   node build/release.js                  发布 package.json 里的当前版本
 *   node build/release.js --skip-pack      跳过打包（已有 dist/rainNote-app-v<ver>.zip）
 *   node build/release.js --title "说明"   自定义 Release 标题
 *   node build/release.js --notes-file body.md  用文件内容作为更新说明
 * 令牌：优先环境变量 GITHUB_TOKEN；否则从本机 git 凭据管理器读取（Windows 已登录 GitHub 时可直接用）
 *       PowerShell:  $env:GITHUB_TOKEN="ghp_xxx"; node build\release.js
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { execFileSync, spawnSync } from 'child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OWNER = process.env.RAINNOTE_UPDATE_OWNER || 'xghgujchy';
const REPO = process.env.RAINNOTE_UPDATE_REPO || 'rainNote-pc';
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const VERSION = pkg.version;
const TAG = 'v' + VERSION;
const ASSET = path.join(ROOT, 'dist', `rainNote-app-v${VERSION}.zip`);

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const val = (f, def) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : def; };

function log(m) { console.log('[release] ' + m); }
function run(cmd, cmdArgs, opts = {}) {
  const r = spawnSync(cmd, cmdArgs, { cwd: ROOT, encoding: 'utf8', stdio: opts.stdio || 'pipe', ...opts });
  if (r.error) throw r.error;
  return r;
}

/* ---------- 1. 打包 ---------- */
if (!has('--skip-pack')) {
  log('打包（node build/pack.js）…');
  const r = run(process.execPath, ['build/pack.js'], { stdio: 'inherit' });
  if (r.status !== 0) { console.error('打包失败'); process.exit(1); }
}
if (!fs.existsSync(ASSET)) {
  console.error(`未找到更新包：${ASSET}\n请先执行 node build\\pack.js（需要 package.json 版本为 ${VERSION}）`);
  process.exit(1);
}
// --skip-pack 时防止误发旧包：源码/package.json 比更新包新就拒绝发布
if (has('--skip-pack')) {
  let newest = 0;
  const scan = (p) => {
    try {
      const st = fs.statSync(p);
      if (st.isDirectory()) { for (const name of fs.readdirSync(p)) scan(path.join(p, name)); }
      else if (st.isFile() && st.mtimeMs > newest) newest = st.mtimeMs;
    } catch (e) { /* ignore */ }
  };
  scan(path.join(ROOT, 'package.json'));
  scan(path.join(ROOT, 'src'));
  scan(path.join(ROOT, 'build', 'pack.js'));
  if (fs.statSync(ASSET).mtimeMs < newest) {
    console.error(`--skip-pack 检测到源码比更新包（${path.basename(ASSET)}）新，旧包不含最新改动。\n请去掉 --skip-pack，直接执行：node build\\release.js`);
    process.exit(1);
  }
}
log(`更新包: ${ASSET} (${(fs.statSync(ASSET).size / 1048576).toFixed(1)} MB)`);

/* ---------- 2. 取令牌 ---------- */
function getToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN.trim();
  // 从 git 凭据管理器读取（不落盘、不打印）
  const r = spawnSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
  if (r.status === 0 && r.stdout) {
    const m = r.stdout.match(/^password=(.+)$/m);
    if (m) return m[1].trim();
  }
  return '';
}
const token = getToken();
if (!token) {
  console.error('没有找到 GitHub 令牌。请设置环境变量 GITHUB_TOKEN（需要 repo 权限）后重试。');
  process.exit(1);
}

async function gh(method, apiPath, { body, raw, headers } = {}) {
  const url = apiPath.startsWith('http') ? apiPath : 'https://api.github.com' + apiPath;
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      'User-Agent': 'rainNote-Releaser',
      Accept: headers && headers.Accept ? headers.Accept : 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body && !(body instanceof Buffer) ? { 'Content-Type': 'application/json' } : {}),
      ...(headers || {}),
    },
    body: body instanceof Buffer ? body : (body ? JSON.stringify(body) : undefined),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (e) { /* not json */ }
  return { status: res.status, json, text };
}

/* ---------- 3. 提交并推送源码 ---------- */
async function gitStep() {
  const remote = `https://github.com/${OWNER}/${REPO}.git`;
  let status = run('git', ['status', '--porcelain']).stdout.trim();
  if (status) {
    log('提交源码改动…');
    run('git', ['add', '-A']);
    const msg = `release: v${VERSION}`;
    run('git', ['commit', '-m', msg]);
    // 优先用令牌地址推送（即使没在凭据管理器里存过也能推）；失败则回退普通方式
    const authRemote = `https://x-access-token:${encodeURIComponent(token)}@github.com/${OWNER}/${REPO}.git`;
    let push = spawnSync('git', ['push', authRemote, 'HEAD:main'], { cwd: ROOT, encoding: 'utf8' });
    if (push.status !== 0) {
      log('令牌推送失败，尝试使用本机 git 凭据推送…');
      push = spawnSync('git', ['push', remote, 'HEAD:main'], { cwd: ROOT, encoding: 'utf8' });
    }
    if (push.status !== 0) { console.error('git push 失败:\n' + ((push.stderr || push.stdout || '') + '').slice(0, 400)); return false; }
    log('源码已推送到 ' + remote);
  } else {
    log('源码没有改动，跳过提交');
  }
  return true;
}

/* ---------- 4. 创建 Release 并上传 ---------- */
async function releaseStep() {
  const title = val('--title', `rainNote v${VERSION}`);
  const notesFile = val('--notes-file', '');
  let body = '';
  if (notesFile && fs.existsSync(notesFile)) body = fs.readFileSync(notesFile, 'utf8');
  else body = `rainNote 桌面端 v${VERSION}\n\n- 新增「设置 → 软件更新」：自动检查 GitHub Releases 上的新版本，一键下载并重启更新\n- 帮助菜单新增「检查更新」\n\n安装包：下载 rainNote-app-v${VERSION}.zip 解压覆盖到现有安装目录的 resources\\app（或等待应用内自动更新）`;

  // 已存在同 tag 的 Release 则先删除（避免重复上传报错）
  const exist = await gh('GET', `/repos/${OWNER}/${REPO}/releases/tags/${encodeURIComponent(TAG)}`);
  if (exist.status === 200 && exist.json && exist.json.id) {
    log(`已存在 ${TAG} 的 Release，先删除旧的上传记录…`);
    await gh('DELETE', `/repos/${OWNER}/${REPO}/releases/${exist.json.id}`);
    const ref = await gh('GET', `/repos/${OWNER}/${REPO}/git/ref/tags/${encodeURIComponent(TAG)}`);
    if (ref.status === 200 && ref.json && ref.json.ref) {
      await gh('DELETE', `/repos/${OWNER}/${REPO}/git/refs/tags/${encodeURIComponent(TAG)}`);
    }
  }
  log(`创建 Release ${TAG}…`);
  const created = await gh('POST', `/repos/${OWNER}/${REPO}/releases`, {
    body: { tag_name: TAG, target_commitish: 'main', name: title, body, draft: false, prerelease: false },
  });
  if (created.status !== 201 || !created.json || !created.json.id) {
    console.error('创建 Release 失败: HTTP ' + created.status + ' ' + (created.text || '').slice(0, 300));
    return false;
  }
  const rel = created.json;
  log('Release 已创建: ' + (rel.html_url || ''));

  log('上传更新包 ' + path.basename(ASSET) + ' …');
  const buf = fs.readFileSync(ASSET);
  const up = await fetch(rel.upload_url.replace('{?name,label}', '?name=' + encodeURIComponent(path.basename(ASSET))), {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'User-Agent': 'rainNote-Releaser',
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/zip',
      'Content-Length': String(buf.length),
    },
    body: buf,
  });
  const upText = await up.text();
  if (up.status !== 201) {
    console.error('上传失败: HTTP ' + up.status + ' ' + upText.slice(0, 300));
    return false;
  }
  let upJson = null;
  try { upJson = JSON.parse(upText); } catch (e) { /* ignore */ }
  log('上传完成: ' + (upJson && upJson.browser_download_url ? upJson.browser_download_url : '(ok)'));
  log('发布成功 → ' + rel.html_url);
  return true;
}

(async () => {
  try {
    await gitStep();
    const ok = await releaseStep();
    if (!ok) process.exit(1);
    log('全部完成。应用内「设置 → 软件更新」现在应能检测到 ' + TAG);
  } catch (err) {
    console.error('[release] 出错: ' + (err.message || err));
    process.exit(1);
  }
})();
