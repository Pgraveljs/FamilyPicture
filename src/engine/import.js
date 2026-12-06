// Copie des photos/vidéos glissées sur la fenêtre vers « À classer ».
// Les originaux ne bougent pas. On ne copie que les photos et vidéos,
// et on ignore les dossiers système (carte SD, clé USB, disque entier).
const fsp = require('fs/promises');
const path = require('path');
const { constants: FS } = require('fs');
const { mediaType } = require('./media');

const SKIP_DIRS = new Set(['system volume information', '$recycle.bin', '.trashes', '.spotlight-v100', '.fseventsd']);

async function copyMedia(src, destDir, report, notify = () => {}) {
  let st;
  try { st = await fsp.stat(src); } catch (e) { report.errors.push({ file: src, message: e.message }); return; }
  if (st.isDirectory()) {
    const name = path.basename(src) || `Disque ${src[0].toUpperCase()}`; // E:\ -> « Disque E »
    if (SKIP_DIRS.has(name.toLowerCase())) return;
    let entries;
    try { entries = await fsp.readdir(src); } catch (e) { report.errors.push({ file: src, message: e.message }); return; }
    for (const e of entries) await copyMedia(path.join(src, e), path.join(destDir, name), report, notify);
    return;
  }
  if (!mediaType(src)) return;
  try {
    await fsp.mkdir(destDir, { recursive: true });
    await fsp.copyFile(src, path.join(destDir, path.basename(src)), FS.COPYFILE_EXCL);
    report.copied++;
    notify({ done: report.copied, total: 0, file: path.basename(src) });
  } catch (e) {
    if (e.code !== 'EEXIST') report.errors.push({ file: src, message: e.message });
  }
}

/** Copie une liste de fichiers/dossiers dans « À classer ». Renvoie { copied, errors }. */
async function importPaths(lib, paths, notify) {
  const report = { copied: 0, errors: [] };
  const inLibrary = (p) => path.resolve(p).toLowerCase().startsWith(lib.root.toLowerCase() + path.sep);
  for (const p of paths) {
    if (inLibrary(p)) continue; // déjà dans la bibliothèque
    await copyMedia(p, lib.paths.inbox, report, notify);
  }
  return report;
}

module.exports = { importPaths };
