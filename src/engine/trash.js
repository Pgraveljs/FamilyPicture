// Corbeille de l'app et ménage des doublons.
//
// Pourquoi une corbeille à nous plutôt que celle de Windows ? Sur une clé USB ou certains
// disques externes, Windows n'a pas de corbeille : la photo serait effacée pour de bon.
// Ici, une photo supprimée est simplement déplacée dans « Corbeille » (même disque, instantané)
// et peut être remise en place tant que la corbeille n'a pas été vidée.
const fsp = require('fs/promises');
const path = require('path');
const { hashFile, walk } = require('./library');
const { safeMove, freeName } = require('./classify');

// La vidéo d'une Live Photo (même dossier, même nom) part et revient avec sa photo.
function twinsOf(lib, hash) {
  const rec = lib.items[hash];
  const stem = (p) => path.join(path.dirname(p), path.parse(p).name).toLowerCase();
  const key = stem(rec.path);
  return Object.entries(lib.items)
    .filter(([h, r]) => h !== hash && !r.trashed && stem(r.path) === key)
    .map(([h]) => h);
}

/** Met une photo (et sa vidéo Live Photo) dans la corbeille de l'app. Renvoie les ids retirés. */
async function trashItem(lib, hash) {
  const rec = lib.items[hash];
  if (!rec) throw new Error('Photo introuvable');
  if (rec.trashed) return [];
  const ids = [hash, ...twinsOf(lib, hash)];
  for (const id of ids) {
    const r = lib.items[id];
    const dest = path.join(lib.paths.trash, r.path);
    const free = await freeName(path.dirname(dest), path.parse(dest).name, path.extname(dest));
    await safeMove(lib.abs(r.path), free, id);
    r.trashed = { from: r.path, at: new Date().toISOString() };
    r.path = lib.rel(free);
    await lib.log({ action: 'mise à la corbeille', from: r.trashed.from });
  }
  await lib.save();
  return ids;
}

/** Met tout un lot à la corbeille. Renvoie { ids: [ids mis à la corbeille], errors: [{ id, message }] }. */
async function trashMany(lib, ids, onProgress = () => {}) {
  const out = [];
  const errors = [];
  for (let i = 0; i < ids.length; i++) {
    const rec = lib.items[ids[i]];
    onProgress({ done: i, total: ids.length, file: rec ? path.basename(rec.path) : '' });
    try { out.push(...await trashItem(lib, ids[i])); } catch (e) { errors.push({ id: ids[i], message: e.message }); }
  }
  onProgress({ done: ids.length, total: ids.length, file: '' });
  return { ids: out, errors };
}

/** Remet tout un lot. Renvoie { ids: [ids remis], errors }. */
async function restoreMany(lib, ids, onProgress = () => {}) {
  const out = [];
  const errors = [];
  for (let i = 0; i < ids.length; i++) {
    onProgress({ done: i, total: ids.length, file: '' });
    if (out.includes(ids[i])) continue; // déjà remise avec sa jumelle
    try { out.push(...await restoreItem(lib, ids[i])); } catch (e) { errors.push({ id: ids[i], message: e.message }); }
  }
  onProgress({ done: ids.length, total: ids.length, file: '' });
  return { ids: out, errors };
}

/** Remet une photo (et sa jumelle) à sa place d'origine. Renvoie les ids remis. */
async function restoreItem(lib, hash) {
  const rec = lib.items[hash];
  if (!rec || !rec.trashed) return [];
  const stem = (p) => path.join(path.dirname(p), path.parse(p).name).toLowerCase();
  const key = stem(rec.trashed.from);
  const ids = Object.entries(lib.items)
    .filter(([, r]) => r.trashed && stem(r.trashed.from) === key)
    .map(([h]) => h);
  for (const id of ids) {
    const r = lib.items[id];
    const back = lib.abs(r.trashed.from);
    const free = await freeName(path.dirname(back), path.parse(back).name, path.extname(back));
    await safeMove(lib.abs(r.path), free, id);
    r.path = lib.rel(free);
    delete r.trashed;
    await lib.log({ action: 'remise en place', to: r.path });
  }
  await lib.save();
  await removeEmptyDirs(lib.paths.trash, lib.paths.trash);
  return ids;
}

async function folderStats(dir) {
  let count = 0;
  let bytes = 0;
  for await (const f of walk(dir)) {
    try { bytes += (await fsp.stat(f)).size; count++; } catch { /* fichier disparu entre-temps */ }
  }
  return { count, bytes };
}

async function removeEmptyDirs(dir, keep) {
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) if (e.isDirectory()) await removeEmptyDirs(path.join(dir, e.name), keep);
  if (dir !== keep && (await fsp.readdir(dir)).length === 0) await fsp.rmdir(dir).catch(() => {});
}

/** Vide la corbeille de l'app : suppression définitive. Renvoie { count, bytes }. */
async function emptyTrash(lib) {
  const stats = await folderStats(lib.paths.trash);
  for (const [h, r] of Object.entries(lib.items)) if (r.trashed) lib.remove(h);
  lib.pruneAlbums();
  await lib.save();
  for await (const f of walk(lib.paths.trash)) await fsp.unlink(f).catch(() => {});
  await removeEmptyDirs(lib.paths.trash, lib.paths.trash);
  await lib.log({ action: 'corbeille vidée', ...stats });
  return stats;
}

/**
 * Supprime les doublons, mais seulement ceux dont on revérifie qu'ils sont la copie exacte
 * d'une photo toujours présente dans la bibliothèque. Les autres sont gardés.
 * Renvoie { deleted, bytes, kept }.
 */
async function deleteDuplicates(lib, onProgress = () => {}) {
  const files = [];
  for await (const f of walk(lib.paths.duplicates)) files.push(f);
  const report = { deleted: 0, bytes: 0, kept: 0 };
  let done = 0;
  for (const f of files) {
    try {
      const hash = await hashFile(f);
      const original = lib.items[hash];
      let originalThere = false;
      if (original && !original.trashed) {
        try { await fsp.access(lib.abs(original.path)); originalThere = true; } catch { /* original absent */ }
      }
      if (originalThere) {
        const { size } = await fsp.stat(f);
        await fsp.unlink(f);
        report.deleted++;
        report.bytes += size;
      } else {
        report.kept++;
      }
    } catch {
      report.kept++;
    }
    onProgress({ done: ++done, total: files.length });
  }
  await removeEmptyDirs(lib.paths.duplicates, lib.paths.duplicates);
  await lib.log({ action: 'doublons supprimés', ...report });
  return report;
}

module.exports = { trashItem, trashMany, restoreMany, restoreItem, emptyTrash, deleteDuplicates, folderStats };
