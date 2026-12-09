// Synchronisation : remet l'index d'accord avec ce qu'il y a VRAIMENT sur le disque.
// Utile quand quelqu'un a supprimé, déplacé ou ajouté des photos avec l'Explorateur,
// quand l'app a été fermée en plein classement, ou quand l'index a été abîmé.
const fsp = require('fs/promises');
const path = require('path');
const { mediaType } = require('./media');
const { findDate, toIso } = require('./dates');
const { hashFile, walk } = require('./library');
const { readTags, safeMove, freeName, stamp } = require('./classify');

const YEAR_DIR = /^\d{4}$/;
const MONTH_DIR = /^(\d{4})-(\d{2})\b/;

// Dossiers rangés par l'app : les années, et « À vérifier ».
async function libraryFolders(lib) {
  const dirs = [lib.paths.review];
  for (const e of await fsp.readdir(lib.root, { withFileTypes: true })) {
    if (e.isDirectory() && YEAR_DIR.test(e.name)) dirs.push(path.join(lib.root, e.name));
  }
  return dirs;
}

// Date déduite du dossier (2024\2024-07 Juillet) quand le fichier lui-même n'en a pas.
function dateFromFolder(rel) {
  const parts = rel.split(path.sep);
  if (!YEAR_DIR.test(parts[0])) return null;
  const year = +parts[0];
  const m = parts.length > 2 ? MONTH_DIR.exec(parts[1]) : null;
  const month = m && +m[1] === year && +m[2] >= 1 && +m[2] <= 12 ? +m[2] : 1;
  return { year, month, day: 1, hour: 12, minute: 0, second: 0, hasTime: false };
}

const key = (rel) => rel.toLowerCase(); // Windows ne distingue pas majuscules/minuscules

/**
 * onProgress({ done, total }) est appelé pendant le calcul des empreintes des nouveaux fichiers.
 * onStart(total) est appelé une fois, seulement s'il y a des fichiers à examiner.
 * Renvoie { ajoutees, retirees, deplacees, doublons }.
 */
async function syncLibrary(lib, { onStart = () => {}, onProgress = () => {} } = {}) {
  const report = { ajoutees: 0, retirees: 0, deplacees: 0, doublons: 0 };

  const known = new Map(); // chemin -> empreinte
  for (const [hash, rec] of Object.entries(lib.items)) known.set(key(rec.path), hash);

  // 1. Ce qui est réellement sur le disque
  const seen = new Set();
  const unknown = [];
  for (const dir of await libraryFolders(lib)) {
    for await (const f of walk(dir)) {
      if (!mediaType(f)) continue;
      const k = key(lib.rel(f));
      if (known.has(k)) seen.add(k); else unknown.push(f);
    }
  }
  // La corbeille : on y reconnaît les photos supprimées, sans jamais y ajouter de nouvelles.
  for await (const f of walk(lib.paths.trash)) seen.add(key(lib.rel(f)));

  // 2. Ce que l'index croit avoir mais qui n'est plus là
  const missing = new Map();
  for (const [hash, rec] of Object.entries(lib.items)) {
    if (!seen.has(key(rec.path))) missing.set(hash, rec);
  }

  // 3. Les fichiers inconnus : déplacés, doublons, ou nouveaux
  if (unknown.length) onStart(unknown.length);
  const batch = stamp();
  let done = 0;
  for (const file of unknown) {
    try {
      const rel = lib.rel(file);
      const hash = await hashFile(file);
      // Copie d'une photo qui est dans la corbeille : c'est celle-ci qu'on garde.
      if (lib.has(hash) && lib.items[hash].trashed && !missing.has(hash)) lib.remove(hash);
      if (missing.has(hash)) {
        // Même photo, simplement déplacée ou renommée (ou ressortie de la corbeille à la main).
        const rec = missing.get(hash);
        missing.delete(hash);
        rec.path = rel;
        delete rec.trashed;
        if (!rec.date) { const d = dateFromFolder(rel); if (d) { rec.date = toIso(d); rec.dateSource = 'dossier'; } }
        report.deplacees++;
      } else if (lib.has(hash)) {
        // Deuxième exemplaire d'une photo déjà dans la bibliothèque : on le met de côté.
        const dest = path.join(lib.paths.duplicates, batch, rel);
        await safeMove(file, await freeName(path.dirname(dest), path.parse(dest).name, path.extname(dest)), hash);
        await lib.log({ action: 'doublon (synchronisation)', from: rel, same: lib.items[hash].path });
        report.doublons++;
      } else {
        // Photo ajoutée à la main (ou classement interrompu) : on l'inscrit.
        const type = mediaType(file);
        const inReview = rel.startsWith(path.relative(lib.root, lib.paths.review) + path.sep);
        const tags = await readTags(file);
        const found = findDate(tags, file, type);
        const date = inReview ? null : (found ? found.date : dateFromFolder(rel));
        lib.add(hash, {
          path: rel,
          type,
          date: date ? toIso(date) : null,
          dateSource: date ? (found ? found.source : 'dossier') : null,
          ...(date && found && !found.date.hasTime ? { datePrecision: 'day' } : {}),
          make: tags.Make || null,
          model: tags.Model || null,
          added: new Date().toISOString(),
        });
        report.ajoutees++;
      }
    } catch { /* fichier illisible pour l'instant : on réessaiera à la prochaine synchronisation */ }
    done++;
    onProgress({ done, total: unknown.length });
  }

  // 4. Ce qui a vraiment disparu (supprimé dans l'Explorateur).
  // Prudence : si le disque a été débranché, on ne retire rien (l'accès échoue et la sync s'arrête).
  await fsp.access(lib.root);
  for (const [hash, rec] of missing) {
    try { await fsp.access(lib.abs(rec.path)); continue; } catch { /* vraiment absente */ }
    lib.remove(hash);
    report.retirees++;
  }
  if (report.retirees) lib.pruneAlbums();

  if (report.ajoutees || report.retirees || report.deplacees || report.doublons) {
    await lib.save();
    await lib.log({ action: 'synchronisation', ...report });
  }
  return report;
}

module.exports = { syncLibrary };
