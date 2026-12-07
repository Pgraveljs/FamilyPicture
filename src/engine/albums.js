// Albums : copie de photos choisies dans un dossier (projet d'album photo, clé USB pour l'imprimeur…).
// Les photos de la bibliothèque ne bougent pas : on fait des copies.
const fsp = require('fs/promises');
const path = require('path');
const { constants: FS } = require('fs');
const { hashFile } = require('./library');
const { freeName } = require('./classify');

// Nom de dossier valable sous Windows : « Voyage : Gaspésie / 2026 » → « Voyage - Gaspésie - 2026 ».
function albumName(name) {
  const clean = String(name || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' - ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.-]+|[\s.]+$/g, '')
    .slice(0, 120)
    .trim();
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(clean)) return `${clean} (album)`;
  return clean;
}

// Albums déjà créés dans la bibliothèque, du plus récent au plus ancien.
async function listAlbums(lib) {
  let entries;
  try { entries = await fsp.readdir(lib.paths.albums, { withFileTypes: true }); } catch { return []; }
  const dirs = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const st = await fsp.stat(path.join(lib.paths.albums, e.name)).catch(() => null);
    dirs.push({ name: e.name, at: st ? st.mtimeMs : 0 });
  }
  return dirs.sort((a, b) => b.at - a.at).map((d) => d.name);
}

// Un dossier choisi par la personne : refusé s'il est dans les dossiers gérés par l'app
// (les copies y seraient prises pour des doublons, ou reclassées).
function checkDestination(lib, dir) {
  const norm = (p) => path.resolve(p).toLowerCase();
  const d = norm(dir);
  const root = norm(lib.root);
  const inside = (p) => d === p || d.startsWith(p + path.sep);
  if (!inside(root)) return null;
  if (inside(norm(lib.paths.albums))) return null;
  return 'Choisissez un dossier en dehors de vos photos rangées (par exemple une clé USB, le Bureau, ou « Albums »).';
}

/**
 * Copie les photos choisies (empreintes) dans destDir.
 * Une photo déjà copiée là (même contenu) n'est pas recopiée : on peut compléter un album plus tard.
 * Renvoie { dir, copied, same, errors }.
 */
async function copyToFolder(lib, ids, destDir, onProgress = () => {}) {
  const report = { dir: destDir, copied: 0, same: 0, errors: [] };
  await fsp.mkdir(destDir, { recursive: true });
  const total = ids.length;
  let done = 0;
  for (const id of ids) {
    const rec = lib.items[id];
    done++;
    if (!rec || rec.trashed) continue;
    const src = lib.abs(rec.path);
    const { name, ext } = path.parse(src);
    try {
      let dest = path.join(destDir, name + ext);
      try {
        await fsp.copyFile(src, dest, FS.COPYFILE_EXCL);
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        if ((await hashFile(dest)) === id) { report.same++; onProgress({ done, total, file: name + ext }); continue; }
        dest = await freeName(destDir, name, ext);
        await fsp.copyFile(src, dest, FS.COPYFILE_EXCL);
      }
      // Les photos venues d'un disque externe ou d'Amazon sont souvent en lecture seule :
      // la copie de l'album, elle, doit pouvoir être modifiée ou supprimée librement.
      await fsp.chmod(dest, 0o666).catch(() => {});
      report.copied++;
    } catch (e) {
      report.errors.push({ file: name + ext, message: e.code === 'ENOSPC' ? 'plus de place sur le disque' : e.message });
    }
    onProgress({ done, total, file: name + ext });
  }
  await lib.log({ action: 'album', dossier: destDir, copiees: report.copied, deja: report.same, erreurs: report.errors.length });
  return report;
}

module.exports = { albumName, listAlbums, checkDestination, copyToFolder };
