// La bibliothèque : dossiers, index des photos (empreintes) et journal des opérations.
// Tout est stocké dans le dossier de la bibliothèque, à côté de l'app.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const FOLDERS = {
  inbox: '📥 À classer',
  review: '⚠️ À vérifier',
  duplicates: '🔁 Doublons',
  data: '.photos-de-famille',
  other: '🗂️ Autres fichiers', // créé seulement si besoin
  trash: '🗑️ Corbeille', // créé seulement si besoin
  exports: '📤 Copies à exporter', // copies de photos choisies, pour les exporter ; créé seulement si besoin
};
const CREATED_AT_OPEN = ['inbox', 'review', 'duplicates', 'data'];

function hashFile(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file)
      .on('data', (c) => h.update(c))
      .on('error', reject)
      .on('end', () => resolve(h.digest('hex')));
  });
}

async function* walk(dir) {
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(full);
    else if (e.isFile()) yield full;
  }
}

// L'index est une petite base SQLite (intégrée à Node/Electron, rien à installer).
// Une fiche par photo : on n'écrit que ce qui change, même avec des dizaines de milliers de photos.
// En mémoire, lib.items garde toutes les fiches ; toute modification d'une fiche
// (rec.favorite = true, delete rec.trashed…) est enregistrée automatiquement.
class Library {
  constructor(root) {
    this.root = path.resolve(root);
    this.paths = Object.fromEntries(
      Object.entries(FOLDERS).map(([k, v]) => [k, path.join(this.root, v)]),
    );
    this.dbFile = path.join(this.paths.data, 'photos.db');
    this.backupFile = path.join(this.paths.data, 'photos.copie-de-secours.db');
    this.legacyIndex = path.join(this.paths.data, 'index.json'); // ancien format (avant SQLite)
    this.journalFile = path.join(this.paths.data, 'journal.jsonl');
    this.items = Object.create(null); // empreinte -> { path (relatif), type, date, make, model, favorite, trashed }
    // Albums : des regroupements par thème, sans copie ni déplacement. nom -> { created, ids: Set d'empreintes }
    this.albums = new Map();
    this.recovered = null; // null | 'backup' | 'rebuild' : l'index a dû être réparé à l'ouverture
    this.db = null;
    this._dirty = new Set();
    this._removed = new Set();
    this._flushTimer = null;
  }

  // Y a-t-il déjà une bibliothèque dans ce dossier ?
  static async exists(root) {
    return exists(path.join(path.resolve(root), FOLDERS.data));
  }

  async open() {
    for (const k of CREATED_AT_OPEN) await fsp.mkdir(this.paths[k], { recursive: true });
    if (process.platform === 'win32') {
      // Cache le dossier technique dans l'Explorateur.
      require('child_process').spawnSync('attrib', ['+h', this.paths.data], { windowsHide: true });
    }
    const isNew = !(await exists(this.dbFile));
    this.db = await this._openDatabase();
    for (const row of this.db.prepare('SELECT hash, data FROM items').iterate()) {
      this.items[row.hash] = this._track(row.hash, JSON.parse(row.data));
    }
    for (const row of this.db.prepare('SELECT name, data FROM albums').iterate()) {
      const a = JSON.parse(row.data);
      this.albums.set(row.name, { created: a.created, ids: new Set(a.ids) });
    }
    // Anciens noms du dossier des copies à exporter : renommé une seule fois.
    for (const old of ['📤 Regroupements temporaires', '📚 Albums']) {
      const oldExports = path.join(this.root, old);
      if ((await exists(oldExports)) && !(await exists(this.paths.exports))) {
        await fsp.rename(oldExports, this.paths.exports).catch(() => {});
      }
    }
    // Seulement à la création de la base : une bibliothèque vidée ne doit pas ressusciter l'ancien index.
    if (isNew) await this._migrateLegacyIndex();
    // Base lisible : copie de secours pour la prochaine fois (copie cohérente, même base ouverte).
    await fsp.rm(this.backupFile, { force: true });
    this.db.exec(`VACUUM INTO '${this.backupFile.replace(/'/g, "''")}'`);
    if (this.recovered) await this.log({ action: 'index réparé', depuis: this.recovered });
    return this;
  }

  // Ouvre la base ; si elle est abîmée, la met de côté et repart de la copie de secours.
  // (Les photos manquantes ou en trop seront ensuite retrouvées par la synchronisation, sync.js.)
  async _openDatabase() {
    if (!(await exists(this.dbFile))) return openDb(this.dbFile);
    const healthy = tryOpenDb(this.dbFile);
    if (healthy) return healthy;
    const stamp = Date.now();
    await fsp.rename(this.dbFile, `${this.dbFile}.abime-${stamp}`); // échec = erreur affichée, rien n'est écrasé
    for (const ext of ['-wal', '-shm']) {
      await fsp.rename(this.dbFile + ext, `${this.dbFile}${ext}.abime-${stamp}`).catch(() => {});
    }
    const backup = (await exists(this.backupFile)) && tryOpenDb(this.backupFile);
    if (backup) {
      backup.close();
      await fsp.copyFile(this.backupFile, this.dbFile);
      this.recovered = 'backup';
    } else {
      this.recovered = 'rebuild';
    }
    return openDb(this.dbFile);
  }

  // Bibliothèque créée avec une version précédente : on reprend son index.json (favoris compris).
  async _migrateLegacyIndex() {
    const legacyBackup = path.join(this.paths.data, 'index.copie-de-secours.json');
    const legacy = (await readIndex(this.legacyIndex)) || (await readIndex(legacyBackup));
    if (!legacy) return;
    for (const [hash, rec] of Object.entries(legacy)) this.add(hash, rec);
    this._flush();
    for (const f of [this.legacyIndex, legacyBackup]) await fsp.rename(f, `${f}.ancien`).catch(() => {});
    await this.log({ action: 'index converti en base SQLite', photos: Object.keys(legacy).length });
  }

  // Chaque fiche est « surveillée » : la modifier la marque à enregistrer.
  _track(hash, rec) {
    return new Proxy(rec, {
      set: (t, k, v) => { t[k] = v; this._touch(hash); return true; },
      deleteProperty: (t, k) => { delete t[k]; this._touch(hash); return true; },
    });
  }

  _touch(hash) {
    this._dirty.add(hash);
    this._removed.delete(hash);
    this._schedule();
  }

  // Les changements rapprochés sont regroupés en une seule écriture.
  _schedule() {
    if (this._flushTimer) return;
    this._flushTimer = setImmediate(() => {
      this._flushTimer = null;
      // Disque débranché ou plein : on garde les changements en attente, le prochain save() réessaie
      // (et signale l'erreur) ; surtout pas de plantage en arrière-plan.
      try { this._flush(); } catch (e) { console.error('Index non enregistré :', e.message); }
    });
  }

  _flush() {
    if (this._flushTimer) { clearImmediate(this._flushTimer); this._flushTimer = null; }
    if (!this.db || (!this._dirty.size && !this._removed.size)) return;
    const upsert = this.db.prepare('INSERT OR REPLACE INTO items (hash, data) VALUES (?, ?)');
    const del = this.db.prepare('DELETE FROM items WHERE hash = ?');
    this.db.exec('BEGIN');
    try {
      for (const h of this._dirty) if (this.items[h]) upsert.run(h, JSON.stringify(this.items[h]));
      for (const h of this._removed) del.run(h);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    this._dirty.clear();
    this._removed.clear();
  }

  has(hash) { return Object.prototype.hasOwnProperty.call(this.items, hash); }

  add(hash, record) {
    this.items[hash] = this._track(hash, record);
    this._touch(hash);
  }

  remove(hash) {
    delete this.items[hash];
    this._dirty.delete(hash);
    this._removed.add(hash);
    this._schedule();
  }

  // ---------- Albums (regroupements sans copie) ----------
  // Les photos restent où elles sont : un album n'est qu'une liste d'empreintes dans l'index.
  // Une photo déplacée ou renommée garde son empreinte, donc reste dans ses albums.

  albumList() {
    return [...this.albums].map(([name, a]) => ({ name, created: a.created, ids: [...a.ids] }))
      .sort((x, y) => x.name.localeCompare(y.name, 'fr', { sensitivity: 'base' }));
  }

  // Nom existant, sans tenir compte des majuscules : « vacances » retrouve « Vacances ».
  findAlbum(name) {
    const key = cleanAlbumName(name).toLowerCase();
    for (const n of this.albums.keys()) if (n.toLowerCase() === key) return n;
    return null;
  }

  // Ajoute des photos à un album (créé s'il n'existe pas). Renvoie { name, added }.
  addToAlbum(name, ids) {
    const clean = cleanAlbumName(name);
    if (!clean) throw new Error('Donnez un nom à l’album.');
    const existing = this.findAlbum(clean);
    const key = existing || clean;
    if (!existing) this.albums.set(key, { created: new Date().toISOString(), ids: new Set() });
    const album = this.albums.get(key);
    let added = 0;
    for (const id of ids) if (this.has(id) && !album.ids.has(id)) { album.ids.add(id); added++; }
    this._saveAlbum(key);
    return { name: key, added };
  }

  removeFromAlbum(name, ids) {
    const album = this.albums.get(name);
    if (!album) return 0;
    let removed = 0;
    for (const id of ids) if (album.ids.delete(id)) removed++;
    this._saveAlbum(name);
    return removed;
  }

  renameAlbum(name, newName) {
    const clean = cleanAlbumName(newName);
    if (!clean) throw new Error('Donnez un nom à l’album.');
    if (!this.albums.has(name)) throw new Error('Cet album n’existe plus.');
    const other = this.findAlbum(clean);
    if (other && other !== name) throw new Error(`Un album « ${other} » existe déjà.`);
    const album = this.albums.get(name);
    this.albums.delete(name);
    this.albums.set(clean, album);
    this._saveAlbum(name);
    this._saveAlbum(clean);
    return clean;
  }

  // Supprime l'album seulement : les photos ne sont pas touchées.
  deleteAlbum(name) {
    this.albums.delete(name);
    this._saveAlbum(name);
  }

  // Retire des albums les photos qui ne sont plus dans la bibliothèque (corbeille vidée, supprimées à la main).
  pruneAlbums() {
    for (const [name, a] of this.albums) {
      let changed = false;
      for (const id of a.ids) if (!this.has(id)) { a.ids.delete(id); changed = true; }
      if (changed) this._saveAlbum(name);
    }
  }

  _saveAlbum(name) {
    const a = this.albums.get(name);
    if (!a) this.db.prepare('DELETE FROM albums WHERE name = ?').run(name);
    else this.db.prepare('INSERT OR REPLACE INTO albums (name, data) VALUES (?, ?)').run(name, JSON.stringify({ created: a.created, ids: [...a.ids] }));
  }

  // Enregistre tout de suite ce qui est en attente.
  async save() { this._flush(); }

  close() {
    if (!this.db) return;
    try {
      this._flush();
    } finally {
      this.db.close();
      this.db = null;
    }
  }

  async log(entry) {
    await fsp.appendFile(this.journalFile, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n');
  }

  rel(p) { return path.relative(this.root, p); }

  abs(rel) { return path.join(this.root, rel); }

  // Liste compacte envoyée à l'interface.
  list() {
    return Object.entries(this.items).map(([id, r]) => ({
      id,
      type: r.type,
      date: r.date,
      // Précision de la date : 'month' (jour inconnu, ou déduite du dossier), 'day' (sans heure), null (complète).
      precision: r.datePrecision || (r.dateSource === 'dossier' ? 'month' : null),
      name: path.basename(r.path),
      device: deviceLabel(r.make, r.model),
      fav: !!r.favorite,
      trashed: !!r.trashed,
    }));
  }

  // Nombre de photos/vidéos qui attendent dans « À classer ».
  async countInbox() {
    const { mediaType } = require('./media');
    let n = 0;
    for await (const f of walk(this.paths.inbox)) if (mediaType(f)) n++;
    return n;
  }
}

async function exists(p) { try { await fsp.access(p); return true; } catch { return false; } }

// node:sqlite affiche un avertissement « expérimental » au premier usage : sans intérêt ici.
function loadSqlite() {
  const emit = process.emitWarning;
  process.emitWarning = (w, ...rest) => { if (!String(w).includes('SQLite')) emit.call(process, w, ...rest); };
  try { return require('node:sqlite'); } finally { process.emitWarning = emit; }
}

function openDb(file) {
  const { DatabaseSync } = loadSqlite();
  const db = new DatabaseSync(file);
  try {
    // WAL : écritures rapides et sûres en cas de coupure ; NORMAL suffit (la synchronisation rattrape le reste).
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    db.exec('CREATE TABLE IF NOT EXISTS items (hash TEXT PRIMARY KEY, data TEXT NOT NULL)');
    db.exec('CREATE TABLE IF NOT EXISTS albums (name TEXT PRIMARY KEY, data TEXT NOT NULL)');
    return db;
  } catch (e) {
    db.close(); // sinon le fichier reste verrouillé et ne peut pas être mis de côté
    throw e;
  }
}

// Ouvre la base seulement si elle est saine, sinon null.
function tryOpenDb(file) {
  let db;
  try {
    db = openDb(file);
    if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error('base abîmée');
    db.prepare('SELECT count(*) AS n FROM items').get();
    return db;
  } catch {
    try { db?.close(); } catch { /* déjà fermée par openDb */ }
    return null;
  }
}

// Nom d'album : espaces nettoyés, longueur raisonnable.
function cleanAlbumName(name) {
  return String(name || '').replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}

async function readIndex(file) {
  try {
    const data = JSON.parse(await fsp.readFile(file, 'utf8'));
    if (!data || typeof data.items !== 'object') return null;
    return Object.assign(Object.create(null), data.items);
  } catch {
    return null;
  }
}

// « Apple iPhone 13 » plutôt que « Apple » + « iPhone 13 »; évite « Samsung SM-G991B SM-G991B ».
function deviceLabel(make, model) {
  make = (make || '').trim();
  model = (model || '').trim();
  if (!model) return make || null;
  if (!make || model.toLowerCase().startsWith(make.split(' ')[0].toLowerCase())) return model;
  const m = make.replace(/\b(CORPORATION|CORP\.?|COMPANY|CO\.,? ?LTD\.?|ELECTRONICS)\b/gi, '').trim();
  return `${m.charAt(0).toUpperCase()}${m.slice(1).toLowerCase()} ${model}`;
}

module.exports = { Library, FOLDERS, hashFile, walk };
