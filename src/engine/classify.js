// Moteur de classement : vide le dossier « À classer » et range chaque photo/vidéo
// dans Année\Mois, en détectant les doublons. Ne supprime jamais une photo :
// les doublons sont déplacés dans « Doublons ».
const fsp = require('fs/promises');
const path = require('path');
const { ExifTool } = require('exiftool-vendored');
const { mediaType } = require('./media');
const { findDate, monthFolder, baseName, toIso } = require('./dates');
const { hashFile, walk } = require('./library');

const exiftool = new ExifTool({ taskTimeoutMillis: 60000 });

// Déplacement sûr. Sur le même disque, un renommage est instantané et atomique.
// Entre deux disques : copie, vérification de l'empreinte, puis suppression de l'original.
async function safeMove(src, dest, expectedHash) {
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  try {
    await fsp.rename(src, dest);
    return;
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
  }
  await fsp.copyFile(src, dest, require('fs').constants.COPYFILE_EXCL);
  const check = await hashFile(dest);
  if (check !== expectedHash) {
    await fsp.unlink(dest).catch(() => {});
    throw new Error('La copie ne correspond pas à l’original');
  }
  await fsp.unlink(src);
}

// Trouve un nom libre : 2024-07-14_153022.jpg, puis _2, _3...
async function freeName(dir, base, ext) {
  for (let i = 1; ; i++) {
    const name = i === 1 ? `${base}${ext}` : `${base}_${i}${ext}`;
    try { await fsp.access(path.join(dir, name)); } catch { return path.join(dir, name); }
  }
}

// Deux dates à moins de 2 minutes d'écart (une Live Photo dure 3 secondes).
function sameMoment(a, b) {
  const t = (d) => new Date(d.year, d.month - 1, d.day, d.hour, d.minute, d.second).getTime();
  return Math.abs(t(a) - t(b)) <= 2 * 60 * 1000;
}

// Fichiers créés par Windows ou macOS, sans valeur : on peut les supprimer.
const SYSTEM_JUNK = /^(thumbs\.db|desktop\.ini|\.ds_store|\._.*|\.picasa\.ini|ehthumbs(_vista)?\.db)$/i;

async function readTags(file) {
  try { return await exiftool.read(file); } catch { return {}; }
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}h${p(d.getMinutes())}`;
}

async function removeEmptyDirs(dir, keep) {
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) if (e.isDirectory()) await removeEmptyDirs(path.join(dir, e.name), keep);
  if (dir !== keep && (await fsp.readdir(dir)).length === 0) await fsp.rmdir(dir).catch(() => {});
}

/**
 * Classe tout le contenu du dossier « À classer ».
 * onProgress({ done, total, file, status }) est appelé après chaque fichier.
 * shouldStop() : si elle renvoie vrai, on s'arrête après le fichier en cours (le reste attend dans « À classer »).
 * Renvoie un résumé { classes, doublons, aVerifier, ignores, enAttente, arrete, restants, erreurs: [] }.
 */
async function classifyInbox(lib, onProgress = () => {}, { shouldStop = () => false } = {}) {
  const summary = { classes: 0, doublons: 0, aVerifier: 0, ignores: 0, enAttente: 0, arrete: false, restants: 0, erreurs: [] };
  const batch = stamp();

  const files = [];
  for await (const f of walk(lib.paths.inbox)) files.push(f);

  // Live Photos iPhone : IMG_1234.HEIC + IMG_1234.MOV doivent rester ensemble.
  // On traite les photos d'abord, et la vidéo jumelle reprend le nom de sa photo.
  const order = (f) => (mediaType(f) === 'photo' ? 0 : 1);
  files.sort((a, b) => order(a) - order(b));
  const twinOf = new Map(); // "dossier/nom-sans-extension" -> { date, destBase, destDir }
  const twinKey = (f) => path.join(path.dirname(f), path.parse(f).name).toLowerCase();

  let done = 0;
  for (const file of files) {
    if (shouldStop()) {
      summary.arrete = true;
      summary.restants = files.length - done;
      break;
    }
    let status;
    try {
      const type = mediaType(file);
      if (!type) {
        // Pas une photo ni une vidéo : on ne le laisse pas traîner dans « À classer ».
        if (SYSTEM_JUNK.test(path.basename(file))) {
          await fsp.unlink(file).catch(() => {});
        } else {
          const dest = path.join(lib.paths.other, batch, path.relative(lib.paths.inbox, file));
          await fsp.mkdir(path.dirname(dest), { recursive: true });
          await fsp.rename(file, await freeName(path.dirname(dest), path.parse(dest).name, path.extname(dest)));
          await lib.log({ action: 'autre fichier', from: path.relative(lib.paths.inbox, file) });
          summary.ignores++;
        }
        status = 'ignoré';
      } else {
        const hash = await hashFile(file);
        // Photo réimportée alors que son ancienne copie est dans la corbeille : on la reprend.
        if (lib.has(hash) && lib.items[hash].trashed) lib.remove(hash);
        if (lib.has(hash)) {
          const dest = path.join(lib.paths.duplicates, batch, path.relative(lib.paths.inbox, file));
          await safeMove(file, await freeName(path.dirname(dest), path.parse(dest).name, path.extname(dest)), hash);
          await lib.log({ action: 'doublon', from: path.relative(lib.paths.inbox, file), same: lib.items[hash].path });
          summary.doublons++;
          status = 'doublon';
        } else {
          const tags = await readTags(file);
          const own = findDate(tags, file, type);
          // Jumelle d'une Live Photo seulement si les dates concordent (ou si la vidéo n'en a pas) :
          // le compteur IMG_xxxx de l'iPhone recommence après 9999.
          let twin = type === 'video' ? twinOf.get(twinKey(file)) : null;
          if (twin && own && !sameMoment(own.date, twin.date)) twin = null;
          const found = twin ? { date: twin.date, source: 'live photo' } : own;
          const ext = path.extname(file).toLowerCase();
          let dest;
          if (found) {
            const dir = path.join(lib.root, monthFolder(found.date));
            dest = twin
              ? await freeName(twin.destDir, twin.destBase, ext)
              : await freeName(dir, baseName(found.date, path.parse(file).name), ext);
            if (type === 'photo') {
              twinOf.set(twinKey(file), { date: found.date, destDir: dir, destBase: path.parse(dest).name });
            }
          } else {
            dest = await freeName(lib.paths.review, path.parse(file).name, ext);
          }
          await safeMove(file, dest, hash);
          lib.add(hash, {
            path: lib.rel(dest),
            type,
            date: found ? toIso(found.date) : null,
            dateSource: found ? found.source : null,
            ...(found && !found.date.hasTime ? { datePrecision: 'day' } : {}), // jour connu, pas l'heure
            make: tags.Make || null,
            model: tags.Model || null,
            added: new Date().toISOString(),
          });
          await lib.log({ action: found ? 'classé' : 'à vérifier', from: path.relative(lib.paths.inbox, file), to: lib.rel(dest) });
          if (found) { summary.classes++; status = 'classé'; } else { summary.aVerifier++; status = 'à vérifier'; }
        }
      }
    } catch (e) {
      if (e.code === 'EBUSY' || e.code === 'EPERM') {
        // Fichier encore ouvert (copie de Windows pas finie) : il reste dans « À classer », classé au prochain passage.
        summary.enAttente++;
        status = 'en attente';
      } else {
        summary.erreurs.push({ file: path.relative(lib.paths.inbox, file), message: e.message });
        status = 'erreur';
      }
    }
    done++;
    if (done % 25 === 0) await lib.save(); // sauvegarde régulière de l'index
    onProgress({ done, total: files.length, file: path.relative(lib.paths.inbox, file), status });
  }

  await lib.save();
  await removeEmptyDirs(lib.paths.inbox, lib.paths.inbox);
  return summary;
}

/**
 * Donne une date à la main à une photo (par ex. depuis « À vérifier ») et la range au bon mois.
 * date = { year, month, day, hour?, minute? }
 */
// Date choisie à la main. Le jour peut être inconnu (vieille photo scannée) : rangée dans le bon mois,
// affichée « Juillet 2004 », sans faux jour dans le nom du fichier.
// Nom choisi par la personne : on retire ce que Windows refuse dans un nom de fichier.
function cleanFileName(name) {
  return String(name || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 60);
}

// opts.name : nouveau nom (sans la date ni l'extension). opts.save = false : enregistrer plus tard.
async function setDate(lib, hash, date, opts = {}) {
  const rec = lib.items[hash];
  if (!rec) throw new Error('Photo introuvable');
  const { year, month } = date;
  const dayKnown = !!date.day;
  const maxDay = month >= 1 && month <= 12 ? new Date(year, month, 0).getDate() : 0;
  if (!Number.isInteger(year) || year < 1800 || year > new Date().getFullYear() + 1
    || !Number.isInteger(month) || !maxDay || (dayKnown && (date.day < 1 || date.day > maxDay))) {
    throw new Error('Cette date n’existe pas.');
  }
  const d = {
    year, month, day: date.day || 1,
    hour: date.hour ?? 12, minute: date.minute ?? 0, second: 0,
    hasTime: date.hour != null,
  };
  const src = lib.abs(rec.path);
  const ext = path.extname(src).toLowerCase();
  const stem = cleanFileName(opts.name) || path.parse(src).name.replace(/^\d{4}-\d{2}(-\d{2})?_/, '');
  const name = dayKnown ? baseName(d, stem) : `${year}-${String(month).padStart(2, '0')}_${stem}`;
  const twins = twinsOf(lib, hash);
  const dest = await freeName(path.join(lib.root, monthFolder(d)), name, ext);
  await safeMove(src, dest, hash);
  const from = rec.path;
  const apply = (r, p) => {
    r.path = lib.rel(p);
    r.date = toIso(d);
    r.dateSource = 'manuel';
    if (d.hasTime) delete r.datePrecision;
    else r.datePrecision = dayKnown ? 'day' : 'month';
  };
  apply(rec, dest);
  for (const id of twins) {
    const t = lib.items[id];
    const tsrc = lib.abs(t.path);
    const tdest = await freeName(path.dirname(dest), path.parse(dest).name, path.extname(tsrc).toLowerCase());
    try { await safeMove(tsrc, tdest, id); apply(t, tdest); } catch { /* la photo est rangée ; la vidéo reste où elle était */ }
  }
  if (opts.save !== false) await lib.save();
  await lib.log({ action: 'date choisie', from, to: rec.path });
  if (opts.moved) for (const id of twins) opts.moved.add(id);
  return rec;
}

// Fichiers jumeaux d'une photo (Live Photo : IMG_0001.HEIC + IMG_0001.MOV dans le même dossier).
function twinsOf(lib, hash) {
  const stemKey = (p) => path.join(path.dirname(p), path.parse(p).name).toLowerCase();
  const key = stemKey(lib.items[hash].path);
  return Object.entries(lib.items)
    .filter(([h, r]) => h !== hash && !r.trashed && stemKey(r.path) === key)
    .map(([h]) => h);
}

/**
 * Même date pour tout un lot. Avec un nom : « Noël 01 », « Noël 02 »… dans l'ordre reçu.
 * Une photo qui pose problème n'arrête pas les autres. Renvoie { done: [ids], errors: [{ id, message }] }.
 */
async function setDateMany(lib, ids, date, { name = '', onProgress = () => {} } = {}) {
  const base = cleanFileName(name);
  const moved = new Set(); // vidéos jumelles déjà déplacées avec leur photo
  const width = Math.max(2, String(ids.length).length);
  const done = [];
  const errors = [];
  let n = 0;
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    const rec = lib.items[id];
    onProgress({ done: i, total: ids.length, file: rec ? path.basename(rec.path) : '' });
    if (moved.has(id)) { done.push(id); continue; }
    try {
      if (!rec || rec.trashed) throw new Error('Photo introuvable');
      n++;
      const stem = base && ids.length > 1 ? `${base} ${String(n).padStart(width, '0')}` : base;
      await setDate(lib, id, date, { name: stem, save: false, moved });
      done.push(id, ...[...moved].filter((m) => !done.includes(m) && !ids.includes(m)));
    } catch (e) {
      errors.push({ id, message: e.message });
      if (e.message === 'Cette date n’existe pas.') break; // inutile d'essayer les suivantes
    }
  }
  await lib.save();
  onProgress({ done: ids.length, total: ids.length, file: '' });
  return { done, errors };
}

module.exports = { classifyInbox, setDate, setDateMany, cleanFileName, exiftool, readTags, safeMove, freeName, stamp };
