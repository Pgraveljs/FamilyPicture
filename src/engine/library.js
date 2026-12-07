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
  albums: '📚 Albums', // copies de photos choisies (projets d'album) ; créé seulement si besoin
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
