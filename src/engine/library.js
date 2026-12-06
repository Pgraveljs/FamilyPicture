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

class Library {
  constructor(root) {
    this.root = path.resolve(root);
    this.paths = Object.fromEntries(
      Object.entries(FOLDERS).map(([k, v]) => [k, path.join(this.root, v)]),
    );
    this.indexFile = path.join(this.paths.data, 'index.json');
    this.backupFile = path.join(this.paths.data, 'index.copie-de-secours.json');
    this.journalFile = path.join(this.paths.data, 'journal.jsonl');
    this.items = Object.create(null); // empreinte -> { path (relatif), type, date, make, model, favorite }
    this.recovered = null; // null | 'backup' | 'rebuild' : l'index a dû être réparé à l'ouverture
    this._pending = null;
    this._running = null;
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
    const main = await readIndex(this.indexFile);
    if (main) {
      this.items = main;
      // Index lisible : on en garde une copie de secours pour la prochaine fois.
      await fsp.copyFile(this.indexFile, this.backupFile).catch(() => {});
    } else if (await exists(this.indexFile)) {
      // Index abîmé : on le met de côté et on repart de la copie de secours si possible.
      // Les photos manquantes ou en trop seront retrouvées par la synchronisation (sync.js).
      await fsp.rename(this.indexFile, `${this.indexFile}.abime-${Date.now()}`).catch(() => {});
      const backup = await readIndex(this.backupFile);
      this.items = backup || Object.create(null);
      this.recovered = backup ? 'backup' : 'rebuild';
      await this.log({ action: 'index réparé', depuis: this.recovered });
    }
    return this;
  }

  has(hash) { return Object.prototype.hasOwnProperty.call(this.items, hash); }

  add(hash, record) { this.items[hash] = record; }

  remove(hash) { delete this.items[hash]; }

  // Les sauvegardes passent une par une ; plusieurs demandes rapprochées n'en font qu'une.
  save() {
    if (this._pending) return this._pending;
    const previous = this._running || Promise.resolve();
    const job = previous.catch(() => {}).then(async () => {
      this._pending = null;
      this._running = job;
      try {
        const tmp = `${this.indexFile}.tmp`;
        await fsp.writeFile(tmp, JSON.stringify({ version: 1, items: this.items }));
        await fsp.rename(tmp, this.indexFile);
      } finally {
        if (this._running === job) this._running = null;
      }
    });
    this._pending = job;
    return job;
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
