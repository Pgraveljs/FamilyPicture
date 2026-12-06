// Fabrique build/icon.png (512×512, fond transparent) à partir de build/icon.html.
// electron-builder en tire l'icône Windows (.ico) de l'app et des raccourcis.
// Utilisation : npm run make-icon
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow } = require('electron');

const SIZE = 512;

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: SIZE, height: SIZE, show: false, frame: false, transparent: true, useContentSize: true,
    webPreferences: { offscreen: true },
  });
  await win.loadFile(path.join(__dirname, '..', 'build', 'icon.html'));
  await new Promise((r) => setTimeout(r, 500));
  const img = (await win.webContents.capturePage()).resize({ width: SIZE, height: SIZE });
  const out = path.join(__dirname, '..', 'build', 'icon.png');
  fs.writeFileSync(out, img.toPNG());
  console.log('écrit :', out);
  app.quit();
});
