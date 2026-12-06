// Processus principal : fenêtre, bibliothèque, classement, synchronisation.
const path = require('path');
const fsp = require('fs/promises');
const { app, BrowserWindow, ipcMain, protocol, shell, dialog } = require('electron');
const { Library } = require('./engine/library');
const { classifyInbox, setDate, exiftool } = require('./engine/classify');
const { syncLibrary } = require('./engine/sync');
const { importPaths } = require('./engine/import');
const { createHandler } = require('./media-server');

// Une seule fenêtre de l'app à la fois : deux copies écriraient l'index en même temps.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
}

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
let ready = null; // promesse : première synchronisation terminée

function send(channel, data) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, data);
}

// ---------- Une seule opération lourde à la fois ----------
let busy = false;
async function exclusive(fn) {
  if (busy) return { busy: true };
  busy = true;
  try { return await fn(); } finally { busy = false; }
}

function throttle(fn, ms = 100) {
  let last = 0;
  return (p) => {
    const now = Date.now();
    if (now - last > ms || p.done === p.total) { last = now; fn(p); }
  };
}

// ---------- Synchronisation avec le disque ----------
let lastSync = 0;
async function runSync({ quiet }) {
  let shown = false;
  try {
    return await syncLibrary(lib, {
      onStart: (total) => { if (!quiet || total > 20) { shown = true; send('sync:start', { total }); } },
      onProgress: throttle((p) => { if (shown) send('sync:progress', p); }),
    });
  } finally {
    lastSync = Date.now();
    if (shown) send('sync:end');
  }
}

// Au retour sur la fenêtre (après un passage dans l'Explorateur), on revérifie discrètement.
async function syncOnFocus() {
  if (busy || Date.now() - lastSync < 10000) return;
  const r = await exclusive(() => runSync({ quiet: true })).catch(() => null);
  if (r && !r.busy && (r.ajoutees || r.retirees || r.deplacees || r.doublons)) send('library:changed', r);
}

// ---------- Classement ----------
async function runClassify(extraErrors = []) {
  send('classify:start');
  const summary = await classifyInbox(lib, throttle((p) => send('classify:progress', p)));
  summary.erreurs.unshift(...extraErrors);
  return summary;
}

// Photos glissées sur la fenêtre : copiées dans « À classer », puis classées.
async function importDropped(paths) {
  send('import:copying');
  const report = await importPaths(lib, paths, throttle((p) => send('import:progress', p), 150));
  const errs = report.errors.map((e) => ({ file: e.file, message: `copie impossible : ${e.message}` }));
  return runClassify(errs);
}

// Toute erreur revient à l'interface sous forme lisible, au lieu de bloquer l'écran.
function safeHandle(channel, fn) {
  ipcMain.handle(channel, async (...args) => {
    try { return await fn(...args); } catch (e) { return { error: e.message || String(e) }; }
  });
}

function registerIpc() {
  safeHandle('library:info', async () => ({ root: lib.root, inbox: await lib.countInbox() }));
  safeHandle('library:list', async () => {
    const notice = await ready;
    return { items: lib.list(), notice };
  });
  safeHandle('classify:run', () => exclusive(() => runClassify()));
  safeHandle('import:drop', (_e, paths) => exclusive(() => importDropped(paths)));

  safeHandle('item:favorite', async (_e, id, fav) => {
    if (!lib.items[id]) return false;
    lib.items[id].favorite = !!fav;
    await lib.save();
    return true;
  });
  safeHandle('item:setDate', (_e, id, date) => exclusive(async () => {
    await setDate(lib, id, date);
    return { item: lib.list().find((i) => i.id === id) };
  }));
  safeHandle('item:show', (_e, id) => {
    if (lib.items[id]) shell.showItemInFolder(lib.abs(lib.items[id].path));
  });
  safeHandle('folder:open', (_e, which) => shell.openPath(lib.paths[which] || lib.root));
}

async function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#f3f1ec',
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
  win.on('focus', () => { syncOnFocus(); });
  await win.loadFile(path.join(__dirname, 'ui', 'index.html'));
}

// Première synchronisation, une fois l'interface prête à afficher la progression.
// Renvoie un message à montrer, ou null.
async function firstSync() {
  const report = await exclusive(() => runSync({ quiet: false }));
  if (lib.recovered === 'backup') {
    return 'Le fichier de suivi de la bibliothèque était abîmé. Il a été réparé à partir de sa copie de secours. Vos photos n’ont pas été touchées.';
  }
  if (lib.recovered === 'rebuild') {
    return `Le fichier de suivi de la bibliothèque était abîmé. Il a été reconstruit : ${report.ajoutees} photos retrouvées. Vos photos n’ont pas été touchées, mais les favoris sont à refaire.`;
  }
  return null;
}

async function devScreenshot() {
  // Développement uniquement : FP_SCREENSHOT=fichier.png [FP_SCRIPT="code js"] capture la fenêtre et quitte.
  if (app.isPackaged || !process.env.FP_SCREENSHOT) return;
  await ready;
  await new Promise((r) => setTimeout(r, 2500));
  if (process.env.FP_SCRIPT) {
    await win.webContents.executeJavaScript(process.env.FP_SCRIPT);
    await new Promise((r) => setTimeout(r, 2500));
  }
  const img = await win.webContents.capturePage();
  await fsp.writeFile(process.env.FP_SCREENSHOT, img.toPNG());
  app.quit();
}

app.whenReady().then(async () => {
  if (!app.hasSingleInstanceLock()) return;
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
  let releaseReady;
  ready = new Promise((r) => { releaseReady = r; });
  registerIpc();
  await createWindow();
  firstSync().then(releaseReady, (e) => releaseReady(`La vérification de la bibliothèque a échoué : ${e.message}`));
  devScreenshot();
});

app.on('window-all-closed', async () => {
  await exiftool.end().catch(() => {});
  app.quit();
});
