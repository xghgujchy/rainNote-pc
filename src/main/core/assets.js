'use strict';
/**
 * 本地图片资源库：插入笔记的图片统一复制到 <userData>/assets/images/ 下
 * 正文中用 rain-asset://assets/images/<文件名> 引用，导出时再还原为绝对路径
 */
const fs = require('fs');
const path = require('path');

const IMG_EXT = {
  png: 'png', jpg: 'jpg', jpeg: 'jpg', gif: 'gif', bmp: 'bmp', webp: 'webp',
  svg: 'svg', ico: 'ico', avif: 'avif',
};
const MAX_SIZE = 30 * 1024 * 1024; // 30MB

function uniqueName(ext) {
  return 'img_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8) + '.' + ext;
}

class Assets {
  constructor(docsDir) {
    this.docsDir = docsDir;
    this.dir = path.join(docsDir, 'assets', 'images');
    fs.mkdirSync(this.dir, { recursive: true });
  }
  meta(fileName, size, origName) {
    return {
      name: origName || fileName,
      file: fileName,
      rel: 'assets/images/' + fileName,
      url: 'rain-asset://assets/images/' + encodeURIComponent(fileName),
      size,
    };
  }
  /** 从本地文件复制一张图片进资源库 */
  importFile(srcPath) {
    if (!srcPath || !fs.existsSync(srcPath)) throw new Error('图片不存在: ' + srcPath);
    const ext0 = (path.extname(srcPath).slice(1) || '').toLowerCase();
    const ext = IMG_EXT[ext0] || (ext0 === 'jpeg' ? 'jpg' : '');
    if (!ext) throw new Error('不支持的图片格式: ' + (ext0 || '未知'));
    const st = fs.statSync(srcPath);
    if (!st.isFile()) throw new Error('不是文件: ' + srcPath);
    if (st.size > MAX_SIZE) throw new Error('图片过大（超过 30MB）');
    const fileName = uniqueName(ext);
    fs.copyFileSync(srcPath, path.join(this.dir, fileName));
    return this.meta(fileName, st.size, path.basename(srcPath));
  }
  /** 保存 base64 dataURL（粘贴 / 拖拽图片 / 截图） */
  saveDataUrl(dataUrl, origName) {
    const m = /^data:image\/([a-zA-Z0-9+.-]+);base64,([\s\S]+)$/.exec(String(dataUrl || ''));
    if (!m) throw new Error('无效的图片数据');
    let ext = m[1].toLowerCase();
    if (ext === 'jpeg') ext = 'jpg';
    if (ext === 'svg+xml') ext = 'svg';
    if (!IMG_EXT[ext]) ext = 'png';
    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length) throw new Error('图片数据为空');
    if (buf.length > MAX_SIZE) throw new Error('图片过大（超过 30MB）');
    const fileName = uniqueName(ext);
    fs.writeFileSync(path.join(this.dir, fileName), buf);
    return this.meta(fileName, buf.length, origName || ('图片.' + ext));
  }
  /** 资源是否仍被某段正文引用（用于清理） */
  isReferenced(fileName, allContents) {
    const needle = encodeURIComponent(fileName);
    return (allContents || []).some(c => c && (c.includes(fileName) || c.includes(needle)));
  }
  /** 删除未被引用的图片，返回删除数量 */
  gc(allContents) {
    let removed = 0;
    try {
      for (const f of fs.readdirSync(this.dir)) {
        if (!this.isReferenced(f, allContents)) {
          try { fs.unlinkSync(path.join(this.dir, f)); removed++; } catch (e) { /* ignore */ }
        }
      }
    } catch (e) { /* ignore */ }
    return removed;
  }
  count() {
    try { return fs.readdirSync(this.dir).length; } catch (e) { return 0; }
  }
}

module.exports = { Assets, IMG_EXT };
