// Regroupements temporaires : COPIES de photos choisies, pour les exporter
// (imprimeur, clé USB, projet de livre photo…). Les photos de la bibliothèque ne bougent pas.
// À ne pas confondre avec les albums (library.js), qui regroupent sans rien copier.
const fsp = require('fs/promises');
const path = require('path');
const { constants: FS } = require('fs');
const { hashFile, walk } = require('./library');
const { freeName } = require('./classify');

// Nom de dossier valable sous Windows : « Voyage : Gaspésie / 2026 » → « Voyage - Gaspésie - 2026 ».
function groupName(name) {
  const clean = String(name || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' - ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.-]+|[\s.]+$/g, '')
    .slice(0, 120)
    .trim();
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(clean)) return `${clean} (regroupement)`;
  return clean;
}

// Regroupements présents dans la bibliothèque, du plus récent au plus ancien.
async function listGroups(lib) {
  let entries;
  try { entries = await fsp.readdir(lib.paths.exports, { withFileTypes: true }); } catch { return []; }
  const groups = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const dir = path.join(lib.paths.exports, e.name);
    const st = await fsp.stat(dir).catch(() => null);
    let count = 0;
    let bytes = 0;
    for await (const f of walk(dir)) {
      count++;
      bytes += (await fsp.stat(f).catch(() => ({ size: 0 }))).size;
    }
    groups.push({ name: e.name, count, bytes, at: st ? st.mtimeMs : 0 });
  }
  return groups.sort((a, b) => b.at - a.at);
}

// Un dossier choisi par la personne : refusé s'il est dans les dossiers gérés par l'app
// (les copies y seraient prises pour des doublons, ou reclassées).
function checkDestination(lib, dir) {
  const norm = (p) => path.resolve(p).toLowerCase();
  const d = norm(dir);
  const inside = (p) => d === p || d.startsWith(p + path.sep);
  if (!inside(norm(lib.root))) return null;
  if (inside(norm(lib.paths.exports))) return null;
  return 'Choisissez un dossier en dehors de vos photos rangées (par exemple une clé USB ou le Bureau).';
}

/**
 * Copie les photos choisies (empreintes) dans destDir.
 * Une photo déjà copiée là (même contenu) n'est pas recopiée : on peut compléter un regroupement plus tard.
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
      // la copie, elle, doit pouvoir être modifiée ou effacée librement.
      await fsp.chmod(dest, 0o666).catch(() => {});
      report.copied++;
    } catch (e) {
      report.errors.push({ file: name + ext, message: e.code === 'ENOSPC' ? 'plus de place sur le disque' : e.message });
    }
    onProgress({ done, total, file: name + ext });
  }
  await lib.log({ action: 'regroupement temporaire', dossier: destDir, copiees: report.copied, deja: report.same, erreurs: report.errors.length });
  return report;
}

// Chemin d'un regroupement de la bibliothèque, seulement s'il est bien directement dans « Regroupements temporaires ».
function groupDir(lib, name) {
  const dir = path.join(lib.paths.exports, String(name || ''));
  if (!name || path.dirname(dir) !== lib.paths.exports || path.basename(dir) !== name) {
    throw new Error('Regroupement introuvable.');
  }
  return dir;
}

/**
 * Efface un regroupement temporaire : ce ne sont que des copies, les photos originales ne sont pas touchées.
 * Par prudence, on vérifie d'abord que chaque photo du dossier est bien la copie d'une photo de la bibliothèque ;
 * les autres fichiers (ajoutés à la main) sont gardés. Renvoie { deleted, kept }.
 */
async function deleteGroup(lib, name, onProgress = () => {}) {
  const dir = groupDir(lib, name);
  let deleted = 0;
  let kept = 0;
  const files = [];
  for await (const f of walk(dir)) files.push(f);
  let done = 0;
  for (const f of files) {
    onProgress({ done: done++, total: files.length, file: path.basename(f) });
    let hash = null;
    try { hash = await hashFile(f); } catch { /* illisible : gardé */ }
    if (hash && lib.has(hash) && lib.abs(lib.items[hash].path).toLowerCase() !== f.toLowerCase()) {
      await fsp.chmod(f, 0o666).catch(() => {});
      await fsp.unlink(f);
      deleted++;
    } else {
      kept++;
    }
  }
  // Dossier encore ouvert dans l'Explorateur : Windows refuse de le retirer ; il reste vide, sans gravité.
  if (!kept) await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  await lib.log({ action: 'regroupement temporaire effacé', dossier: name, effacees: deleted, gardees: kept });
  return { deleted, kept };
}

module.exports = { groupName, listGroups, checkDestination, copyToFolder, groupDir, deleteGroup };
