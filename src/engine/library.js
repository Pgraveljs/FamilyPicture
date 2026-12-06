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
};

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
    this.journalFile = path.join(this.paths.data, 'journal.jsonl');
    this.items = {}; // empreinte -> { path (relatif), type, date, make, model }
  }

  async open() {
    for (const p of Object.values(this.paths)) await fsp.mkdir(p, { recursive: true });
    if (process.platform === 'win32') {
      // Cache le dossier technique dans l'Explorateur.
      require('child_process').spawnSync('attrib', ['+h', this.paths.data], { windowsHide: true });
    }
    try {
      this.items = JSON.parse(await fsp.readFile(this.indexFile, 'utf8')).items || {};
    } catch {
      this.items = {};
    }
    return this;
  }

  has(hash) { return Object.prototype.hasOwnProperty.call(this.items, hash); }

  add(hash, record) { this.items[hash] = record; }

  async save() {
    const tmp = this.indexFile + '.tmp';
    await fsp.writeFile(tmp, JSON.stringify({ version: 1, items: this.items }));
    await fsp.rename(tmp, this.indexFile);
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
