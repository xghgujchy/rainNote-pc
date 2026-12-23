// 用 Electron 打开导出的 HTML（与 PDF 同一份），截图检查排版与公式渲染
const { app, BrowserWindow } = require('electron');
const path = require('path'); const fs = require('fs'); const os = require('os');
app.commandLine.appendSwitch('disable-gpu');
app.whenReady().then(async () => {
  const file = path.join(os.tmpdir(), 'moji-smoke-out', 'smoke.html');
  const win = new BrowserWindow({ show: false, width: 1000, height: 1300, webPreferences: { sandbox: true, offscreen: true } });
  await win.loadFile(file);
  await new Promise(r => setTimeout(r, 2500));
  const img = await win.webContents.capturePage();
  const out = path.join(os.tmpdir(), 'moji-smoke-out', 'smoke-html.png');
  fs.writeFileSync(out, img.toPNG());
  console.log('CAPTURED', out, img.getSize());
  win.destroy(); app.exit(0);
});
