// Processus principal : fenêtre, bibliothèque, classement.
const path = require('path');
const fsp = require('fs/promises');
const { app, BrowserWindow, ipcMain, protocol, shell, dialog } = require('electron');
const { Library } = require('./engine/library');
const { classifyInbox, setDate, exiftool } = require('./engine/classify');
const { createHandler } = require('./media-server');

protocol.registerSchemesAsPrivileged([
  { scheme: 'fp', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

// La bibliothèque est le dossier où se trouve l'app (.exe portable).
function libraryRoot() {
  if (process.env.PORTABLE_EXECUTABLE_DIR) return process.env.PORTABLE_EXECUTABLE_DIR;
  if (app.isPackaged) return path.dirname(process.execPath);
  return process.env.FP_LIBRARY || path.join(__dirname, '..', 'test-library');
}

let lib = null;
let win = null;
let busy = false;

function send(channel, data) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, data);
}

async function runClassify() {
  if (busy) return null;
  busy = true;
  try {
    send('classify:start');
    let last = 0;
    const summary = await classifyInbox(lib, (p) => {
      const now = Date.now();
      if (now - last > 100 || p.done === p.total) { last = now; send('classify:progress', p); }
    });
    return summary;
  } finally {
    busy = false;
  }
}

function registerIpc() {
  ipcMain.handle('library:info', async () => ({
    root: lib.root,
    inbox: await lib.countInbox(),
  }));
  ipcMain.handle('library:list', () => lib.list());
  ipcMain.handle('classify:run', () => runClassify());

  // Photos glissées sur la fenêtre : on les COPIE dans « À classer » (les originaux ne bougent pas),
  // puis on lance le classement.
  ipcMain.handle('import:drop', async (_e, paths) => {
    if (busy) return null;
    send('import:copying');
    for (const p of paths) {
      const dest = path.join(lib.paths.inbox, path.basename(p));
      await fsp.cp(p, dest, { recursive: true, errorOnExist: false, force: false });
    }
    return runClassify();
  });

  ipcMain.handle('item:favorite', async (_e, id, fav) => {
    if (!lib.items[id]) return false;
    lib.items[id].favorite = !!fav;
    await lib.save();
    return true;
  });
  ipcMain.handle('item:setDate', async (_e, id, date) => {
    await setDate(lib, id, date);
    return lib.list().find((i) => i.id === id);
  });
  ipcMain.handle('item:show', (_e, id) => {
    if (lib.items[id]) shell.showItemInFolder(lib.abs(lib.items[id].path));
  });
  ipcMain.handle('folder:open', (_e, which) => shell.openPath(lib.paths[which] || lib.root));
}

async function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#f6f3ee',
    title: 'Photos de famille',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  win.removeMenu();
  // Liens externes : navigateur, jamais dans l'app.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  await win.loadFile(path.join(__dirname, 'ui', 'index.html'));

  // Développement uniquement : FP_SCREENSHOT=fichier.png [FP_SCRIPT="code js"] capture la fenêtre et quitte.
  if (!app.isPackaged && process.env.FP_SCREENSHOT) {
    await new Promise((r) => setTimeout(r, 2500));
    if (process.env.FP_SCRIPT) {
      await win.webContents.executeJavaScript(process.env.FP_SCRIPT);
      await new Promise((r) => setTimeout(r, 2500));
    }
    const img = await win.webContents.capturePage();
    await fsp.writeFile(process.env.FP_SCREENSHOT, img.toPNG());
    app.quit();
  }
}

app.whenReady().then(async () => {
  try {
    lib = await new Library(libraryRoot()).open();
  } catch (e) {
    dialog.showErrorBox('Photos de famille',
      `Impossible d'ouvrir la bibliothèque dans :\n${libraryRoot()}\n\n${e.message}\n\n` +
      'Placez l’application dans un dossier où vous pouvez écrire (par ex. sur le disque des photos).');
    app.quit();
    return;
  }
  protocol.handle('fp', createHandler(() => lib));
  registerIpc();
  await createWindow();
});

app.on('window-all-closed', async () => {
  await exiftool.end().catch(() => {});
  app.quit();
});
