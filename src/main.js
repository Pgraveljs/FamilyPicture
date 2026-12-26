// Processus principal : fenêtre, bibliothèque, classement, synchronisation.
const path = require('path');
const fsp = require('fs/promises');
const { app, BrowserWindow, ipcMain, protocol, shell, dialog } = require('electron');
const { Library } = require('./engine/library');
const { classifyInbox, setDate, setDateMany, exiftool } = require('./engine/classify');
const { syncLibrary } = require('./engine/sync');
const { importPaths } = require('./engine/import');
const { trashItem, trashMany, restoreMany, restoreItem, emptyTrash, deleteDuplicates, folderStats } = require('./engine/trash');
const { groupName, listGroups, checkDestination, copyToFolder, groupDir, deleteGroup } = require('./engine/regroupements');
const { createHandler, startPrewarm } = require('./media-server');
const { nearestPlace } = require('./engine/places');

// Infos d'une photo (visionneuse) : lieu, appareil, réglages… lues dans le fichier à la demande.
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
async function itemDetails(id) {
  const rec = lib.items[id];
  if (!rec) throw new Error('Photo introuvable');
  const file = lib.abs(rec.path);
  const [t, st] = await Promise.all([exiftool.read(file).catch(() => ({})), fsp.stat(file).catch(() => null)]);
  const lat = num(t.GPSLatitude);
  const lon = num(t.GPSLongitude);
  const place = lat != null && lon != null ? nearestPlace(lat, lon) : null;
  const make = String(t.Make || '').trim();
  let model = String(t.Model || '').trim();
  // « NIKON » + « COOLPIX AW120 » → « NIKON COOLPIX AW120 » ; « Canon EOS R6 » est déjà complet.
  const brand = make.split(' ')[0];
  if (brand && model && !model.toLowerCase().startsWith(brand.toLowerCase())) model = `${brand} ${model}`;
  const w = num(t.ImageWidth) || num(t.ExifImageWidth);
  const h = num(t.ImageHeight) || num(t.ExifImageHeight);
  return {
    place: place ? { ...place, lat, lon } : null,
    camera: model || make || null,
    lens: t.LensModel && !/^[\d.]+ ?mm$/.test(String(t.LensModel)) ? String(t.LensModel) : null,
    fnumber: num(t.FNumber),
    exposure: t.ExposureTime != null ? String(t.ExposureTime) : null,
    iso: num(t.ISO),
    focal: t.FocalLength != null ? `${parseFloat(String(t.FocalLength)).toLocaleString('fr-CA', { maximumFractionDigits: 1 })} mm` : null,
    width: w, height: h,
    duration: num(t.Duration),
    bytes: st ? st.size : null,
    name: path.basename(file),
    folder: path.dirname(rec.path),
  };
}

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

// L'app est installée dans un dossier « Application » ; la bibliothèque est le dossier qui le contient :
//   D:\Photos de famille\Application\Photos de famille.exe  →  bibliothèque D:\Photos de famille
const APP_DIR_NAME = 'Application';
const installedExe = () => (app.isPackaged ? process.execPath : null);

function libraryRoot() {
  if (app.isPackaged) {
    const appDir = path.dirname(process.execPath);
    return path.basename(appDir).toLowerCase() === APP_DIR_NAME.toLowerCase() ? path.dirname(appDir) : appDir;
  }
  return process.env.FP_LIBRARY || path.join(__dirname, '..', 'test-library');
}

// Après « Choisir un autre dossier », la nouvelle copie efface l'ancienne (celle sortie du .zip).
// Prudence : on n'efface que le dossier « Application » de l'ancienne copie, et seulement s'il
// contient bien cette application ; les fichiers du .zip à côté (lanceur, mode d'emploi) aussi.
// Le dossier qui les contenait est retiré seulement s'il est vide : on ne touche à rien d'autre.
const OLD_COPY_FLAG = '--retirer-ancienne-copie';
const ZIP_EXTRAS = ['Ouvrir Photos de famille.cmd', 'LISEZ-MOI - Photos de famille.txt'];

async function removeOldCopy(oldDir) {
  // original-fs : le fs sans la magie d'Electron, qui voit app.asar comme un dossier.
  const ofs = require('original-fs');
  const exeName = path.basename(process.execPath);
  const real = (p) => { try { return ofs.realpathSync.native(p); } catch { return path.resolve(p); } };
  const here = real(path.dirname(process.execPath)).toLowerCase();
  const dir = path.resolve(oldDir);
  const low = real(dir).toLowerCase();
  if (!path.isAbsolute(oldDir) || path.basename(dir).toLowerCase() !== APP_DIR_NAME.toLowerCase()) return;
  if (low === here || here.startsWith(low + path.sep) || low.startsWith(here + path.sep)) return;
  if (!ofs.existsSync(path.join(dir, exeName)) || !ofs.existsSync(path.join(dir, 'resources', 'app.asar'))) return;
  // L'ancienne copie est en train de se fermer : ses fichiers peuvent être encore occupés.
  for (let i = 0; i < 40; i++) {
    try { await ofs.promises.rm(dir, { recursive: true, force: true }); break; } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  if (ofs.existsSync(dir)) return; // pas réussi (disque protégé…) : tant pis, rien de grave
  const parent = path.dirname(dir);
  for (const name of ZIP_EXTRAS) await ofs.promises.rm(path.join(parent, name), { force: true }).catch(() => {});
  await ofs.promises.rmdir(parent).catch(() => {}); // seulement s'il est vide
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
  if (!lib || busy || Date.now() - lastSync < 10000) return;
  const r = await exclusive(() => runSync({ quiet: true })).catch(() => null);
  if (r && !r.busy && (r.ajoutees || r.retirees || r.deplacees || r.doublons)) send('library:changed', r);
}

// ---------- Classement ----------
let stopClassify = false;
async function runClassify(extraErrors = []) {
  stopClassify = false;
  send('classify:start');
  const summary = await classifyInbox(lib, throttle((p) => send('classify:progress', p)), {
    shouldStop: () => stopClassify,
  });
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
  safeHandle('library:info', async () => ({
    root: lib.root,
    inbox: await lib.countInbox(),
    duplicates: await folderStats(lib.paths.duplicates),
  }));

  // Corbeille de l'app et doublons
  safeHandle('item:trash', (_e, id) => exclusive(async () => ({ ids: await trashItem(lib, id) })));
  safeHandle('item:restore', (_e, id) => exclusive(async () => ({ ids: await restoreItem(lib, id) })));
  safeHandle('trash:empty', () => exclusive(() => emptyTrash(lib)));
  safeHandle('duplicates:delete', () => exclusive(() => {
    send('duplicates:start');
    return deleteDuplicates(lib, throttle((p) => send('duplicates:progress', p)));
  }));
  // Les photos s'affichent tout de suite, d'après l'index ; la vérification du disque se fait
  // ensuite, en arrière-plan (« library:synced » quand elle est finie).
  safeHandle('library:list', async () => {
    await opened;
    const notice = syncNotice;
    syncNotice = null; // montré une seule fois
    return { items: lib.list(), albums: lib.albumList(), notice, syncing: !firstSyncDone };
  });
  safeHandle('classify:run', () => exclusive(() => runClassify()));
  safeHandle('classify:stop', () => { stopClassify = true; });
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
  // Lots : une date pour plusieurs photos (et un nom, si on veut), ou la corbeille.
  safeHandle('items:setDate', (_e, ids, date, name) => exclusive(async () => {
    const res = await setDateMany(lib, ids, date, { name, onProgress: throttle((p) => send('batch:progress', p)) });
    const changed = new Set(res.done);
    return { ...res, items: lib.list().filter((i) => changed.has(i.id)) };
  }));
  safeHandle('items:restore', (_e, ids) => exclusive(() => restoreMany(lib, ids, throttle((p) => send('batch:progress', p)))));
  safeHandle('items:trash', (_e, ids) => exclusive(() => trashMany(lib, ids, throttle((p) => send('batch:progress', p)))));
  safeHandle('item:details', (_e, id) => itemDetails(id));
  // Carte : seulement quand la personne clique ; s'ouvre dans son navigateur.
  safeHandle('map:open', (_e, lat, lon) => {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    const la = lat.toFixed(5);
    const lo = lon.toFixed(5);
    return shell.openExternal(`https://www.openstreetmap.org/?mlat=${la}&mlon=${lo}#map=15/${la}/${lo}`);
  });
  safeHandle('item:show', (_e, id) => {
    if (lib.items[id]) shell.showItemInFolder(lib.abs(lib.items[id].path));
  });
  safeHandle('item:openExternal', async (_e, id) => {
    if (!lib.items[id]) return;
    const err = await shell.openPath(lib.abs(lib.items[id].path)); // application par défaut de Windows
    if (err) throw new Error(err);
  });
  safeHandle('folder:open', (_e, which) => shell.openPath(lib.paths[which] || lib.root));

  // ---------- Albums : regroupements par thème, sans copie ni déplacement ----------
  const albums = () => ({ albums: lib.albumList() });
  safeHandle('albums:add', (_e, name, ids) => ({ ...lib.addToAlbum(name, ids), ...albums() }));
  safeHandle('albums:remove', (_e, name, ids) => ({ removed: lib.removeFromAlbum(name, ids), ...albums() }));
  safeHandle('albums:rename', (_e, name, newName) => ({ name: lib.renameAlbum(name, newName), ...albums() }));
  safeHandle('albums:delete', (_e, name) => { lib.deleteAlbum(name); return albums(); });

  // ---------- Regroupements temporaires : copies pour exporter ----------
  // Dans « Regroupements temporaires\<nom> », ou dans un dossier choisi (autre disque, clé USB…).
  safeHandle('groups:list', () => listGroups(lib));
  safeHandle('groups:copy', async (_e, ids, { name, choose } = {}) => {
    let dir;
    if (choose) {
      const res = await dialog.showOpenDialog(win, {
        title: 'Où copier les photos choisies ?',
        buttonLabel: 'Copier ici',
        defaultPath: lastGroupDir || app.getPath('desktop'),
        properties: ['openDirectory', 'createDirectory'],
      });
      if (res.canceled || !res.filePaths[0]) return { canceled: true };
      dir = path.resolve(res.filePaths[0]);
      // Un nom tapé : on crée son dossier à l'endroit choisi (E:\Vacances Gaspésie).
      const clean = groupName(name);
      if (clean && path.basename(dir).toLowerCase() !== clean.toLowerCase()) dir = path.join(dir, clean);
      const problem = checkDestination(lib, dir);
      if (problem) throw new Error(problem);
    } else {
      const clean = groupName(name);
      if (!clean) throw new Error('Donnez un nom au regroupement.');
      dir = path.join(lib.paths.exports, clean);
    }
    return exclusive(async () => {
      send('groups:start', { total: ids.length });
      const report = await copyToFolder(lib, ids, dir, throttle((p) => send('groups:progress', p)));
      lastGroupDir = dir;
      return report;
    });
  });
  // Sans nom : le dernier regroupement copié (qui peut être sur une clé USB).
  safeHandle('groups:open', async (_e, name) => {
    const dir = name ? groupDir(lib, name) : lastGroupDir;
    if (dir) { const err = await shell.openPath(dir); if (err) throw new Error(err); }
  });
  safeHandle('groups:delete', (_e, name) => exclusive(() => {
    send('groups:deleting');
    return deleteGroup(lib, name, throttle((p) => send('groups:progress', p)));
  }));
}
let lastGroupDir = null;

async function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#f3f1ec',
    title: 'Photos de famille',
    // Une fois construite, l'app porte son icône dans l'exe ; en développement on la donne ici.
    icon: app.isPackaged ? undefined : path.join(__dirname, '..', 'build', 'icon.png'),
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
  firstSyncChanged = !!(report && (report.ajoutees || report.retirees || report.deplacees || report.doublons));
  if (lib.recovered === 'backup') {
    return 'Le fichier de suivi de la bibliothèque était abîmé. Il a été réparé à partir de sa copie de secours. Vos photos n’ont pas été touchées.';
  }
  if (lib.recovered === 'rebuild') {
    return `Le fichier de suivi de la bibliothèque était abîmé. Il a été reconstruit : ${report.ajoutees} photos retrouvées. Vos photos n’ont pas été touchées, mais les favoris et les albums sont à refaire.`;
  }
  return null;
}

// ---------- Premier lancement ----------
let releaseReady;
let opened = null;          // promesse : index ouvert (les photos peuvent s'afficher)
let firstSyncDone = false;  // vérification du disque au démarrage terminée
let firstSyncChanged = false;
let syncNotice = null;      // message à montrer une fois (index réparé…)
let pendingRoot = null; // dossier proposé, pas encore confirmé

// Ouvre la bibliothèque (crée ses dossiers si besoin) puis lance la première synchronisation.
async function startLibrary(root) {
  lib = await new Library(root).open();
  pendingRoot = null;
  firstSyncDone = false;
  firstSync()
    .catch((e) => `La vérification de la bibliothèque a échoué : ${e.message}`)
    .then((notice) => {
      firstSyncDone = true;
      syncNotice = notice || null;
      releaseReady(notice);
      send('library:synced', { changed: firstSyncChanged || !!notice });
    });
}

// Le dossier choisi est-il un endroit risqué pour garder ses photos ?
function locationWarning(root) {
  const inside = (dir) => {
    try { const d = app.getPath(dir).toLowerCase(); const r = root.toLowerCase(); return r === d || r.startsWith(d + path.sep); } catch { return false; }
  };
  if (inside('temp')) return 'Ce dossier est un dossier temporaire : Windows peut le vider. Choisissez un autre dossier.';
  if (inside('downloads')) return 'Ce dossier est « Téléchargements ». Il vaut mieux un dossier réservé à vos photos, par exemple « Photos de famille » sur votre disque.';
  if (inside('desktop')) return 'Ce dossier est le Bureau. Il vaut mieux un dossier réservé à vos photos, par exemple « Photos de famille » sur votre disque.';
  return null;
}

// ---------- Raccourcis ----------
const SHORTCUT_NAME = 'Photos de famille.lnk';
const LAUNCHER_FILES = ['Ouvrir Photos de famille.cmd', 'LISEZ-MOI - Photos de famille.txt']; // fournis dans le .zip, inutiles ensuite

function writeShortcut(file, target) {
  if (process.platform !== 'win32' || !target) return false;
  // 'create' crée le raccourci, ou le remplace s'il existe déjà.
  return shell.writeShortcutLink(file, 'create', {
    target, cwd: path.dirname(target), description: 'Mes photos et vidéos de famille', icon: target, iconIndex: 0,
  });
}

function createDesktopShortcut(target) {
  return writeShortcut(path.join(app.getPath('desktop'), SHORTCUT_NAME), target);
}

// Dans le dossier des photos : un raccourci bien visible vers l'app (au lieu du lanceur .cmd).
async function ensureLibraryShortcut() {
  const exe = installedExe();
  if (!lib || !exe) return;
  const link = path.join(lib.root, SHORTCUT_NAME);
  try { await fsp.access(link); } catch { writeShortcut(link, exe); }
  try { await fsp.access(link); } catch { return; } // raccourci impossible : on garde le lanceur
  for (const f of LAUNCHER_FILES) await fsp.unlink(path.join(lib.root, f)).catch(() => {});
}

function registerSetupIpc() {
  safeHandle('setup:status', async () => {
    await opened?.catch(() => {});
    return {
    isNew: !lib,
    root: lib ? lib.root : pendingRoot,
    warning: lib ? null : locationWarning(pendingRoot),
    canShortcut: !!installedExe(),
    };
  });

  safeHandle('setup:confirm', async (_e, { shortcut } = {}) => {
    try {
      await startLibrary(pendingRoot);
    } catch (e) {
      throw new Error(`Impossible de créer la bibliothèque ici (${e.code || e.message}). Choisissez un autre dossier.`);
    }
    if (shortcut) createDesktopShortcut(installedExe());
    await ensureLibraryShortcut();
    return { ok: true };
  });

  // Autre dossier : l'app copie son dossier « Application » dans le dossier choisi
  // (la bibliothèque est toujours autour de l'app), crée le raccourci, puis redémarre depuis là.
  safeHandle('setup:choose', async (_e, { shortcut } = {}) => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Où ranger vos photos ?',
      buttonLabel: 'Ranger mes photos ici',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return { canceled: true };
    const dir = path.resolve(res.filePaths[0]);
    const exe = installedExe();
    const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
    if (!exe || same(dir, pendingRoot)) {
      // Développement (pas d'app installée), ou même dossier : on utilise directement ce dossier.
      if (!exe) pendingRoot = dir;
      return { root: dir, warning: locationWarning(dir) };
    }
    const appDir = path.dirname(exe);
    if ((dir.toLowerCase() + path.sep).startsWith(appDir.toLowerCase() + path.sep)) {
      throw new Error('Choisissez un dossier en dehors du dossier « Application ».');
    }
    send('setup:copying');
    const targetDir = path.join(dir, APP_DIR_NAME);
    // Electron voit app.asar comme un dossier : sans noAsar, la copie le casse (« Invalid package »).
    const noAsar = process.noAsar;
    process.noAsar = true;
    try {
      await fsp.cp(appDir, targetDir, { recursive: true, force: true });
    } catch (e) {
      throw new Error(`Impossible de copier l’application dans ce dossier (${e.code || e.message}). Choisissez un autre dossier.`);
    } finally {
      process.noAsar = noAsar;
    }
    const target = path.join(targetDir, path.basename(exe));
    if (shortcut) createDesktopShortcut(target);
    app.releaseSingleInstanceLock();
    require('child_process').spawn(target, [OLD_COPY_FLAG, appDir], { detached: true, stdio: 'ignore' }).unref();
    setTimeout(() => app.quit(), 300);
    return { relaunching: true, root: dir };
  });
}

async function devScreenshot() {
  // Développement uniquement : FP_SCREENSHOT=fichier.png [FP_SCRIPT="code js"] capture la fenêtre et quitte.
  if (app.isPackaged || !process.env.FP_SCREENSHOT) return;
  // Les erreurs de l'interface s'affichent dans le terminal.
  win.webContents.on('console-message', (e, level, message) => { const lv = e.level ?? level; const msg = e.message ?? message; if (lv === 'error' || lv === 'warning' || lv >= 2) console.log('[interface]', msg); });
  if (lib) await ready;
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
  const root = path.resolve(libraryRoot());
  ready = new Promise((r) => { releaseReady = r; });
  protocol.handle('fp', createHandler(() => lib));
  startPrewarm(() => lib, () => busy);
  registerIpc();
  registerSetupIpc();
  const flag = process.argv.indexOf(OLD_COPY_FLAG);
  if (app.isPackaged && flag > 0 && process.argv[flag + 1]) removeOldCopy(process.argv[flag + 1]).catch(() => {});

  if (await Library.exists(root)) {
    // Bibliothèque déjà là : on l'ouvre pendant que la fenêtre s'affiche (panneau d'attente).
    opened = startLibrary(root).then(() => { ensureLibraryShortcut().catch(() => {}); });
    opened.catch((e) => {
      dialog.showErrorBox('Photos de famille',
        `Impossible d'ouvrir la bibliothèque dans :\n${root}\n\n${e.message}\n\n` +
        'Placez l’application dans un dossier où vous pouvez écrire (par ex. sur le disque des photos).');
      app.quit();
    });
  } else {
    // Premier lancement ici : rien n'est créé avant que la personne ait confirmé l'emplacement.
    pendingRoot = root;
  }
  await createWindow();
  devScreenshot();
});

// Fermeture propre de l'index dans tous les cas (fenêtre fermée, relance après changement de dossier…).
app.on('will-quit', () => {
  try { lib?.close(); } catch { /* déjà fermée */ }
});

app.on('window-all-closed', async () => {
  try { lib?.close(); } catch { /* déjà fermée */ }
  await exiftool.end().catch(() => {});
  app.quit();
});
