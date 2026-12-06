// Fabrique build/splash.bmp (image affichée pendant l'ouverture de l'exe portable)
// à partir de build/splash.html.  Utilisation : npx electron scripts/make-splash.js
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow } = require('electron');

const W = 520;
const H = 300;

// BMP 24 bits, lignes de bas en haut, chaque ligne alignée sur 4 octets.
function toBmp(bgra, width, height) {
  const row = Math.ceil((width * 3) / 4) * 4;
  const size = 54 + row * height;
  const buf = Buffer.alloc(size);
  buf.write('BM', 0);
  buf.writeUInt32LE(size, 2);
  buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(height, 22);
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(24, 28);
  buf.writeUInt32LE(row * height, 34);
  for (let y = 0; y < height; y++) {
    const dst = 54 + (height - 1 - y) * row;
    for (let x = 0; x < width; x++) {
      const s = (y * width + x) * 4;
      buf[dst + x * 3] = bgra[s];
      buf[dst + x * 3 + 1] = bgra[s + 1];
      buf[dst + x * 3 + 2] = bgra[s + 2];
    }
  }
  return buf;
}

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: W, height: H, show: false, frame: false, useContentSize: true,
    webPreferences: { offscreen: true, zoomFactor: 1 },
  });
  await win.loadFile(path.join(__dirname, '..', 'build', 'splash.html'));
  await new Promise((r) => setTimeout(r, 800)); // police chargée
  const img = (await win.webContents.capturePage()).resize({ width: W, height: H });
  const out = path.join(__dirname, '..', 'build', 'splash.bmp');
  fs.writeFileSync(out, toBmp(img.toBitmap(), W, H));
  fs.writeFileSync(out.replace('.bmp', '-apercu.png'), img.toPNG());
  console.log('écrit :', out);
  app.quit();
});
